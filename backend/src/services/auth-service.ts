import { createHash, createHmac, randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';
import QRCode from 'qrcode';
import {
  ChangePasswordSchema,
  DisableTotpSchema,
  EnableTotpSchema,
  ForgotPasswordEmailSchema,
  LinkSocialAccountSchema,
  LoginRequestSchema,
  OtpVerificationSchema,
  ResetPasswordSchema,
  SignupAccountSchema,
  SignupProfileSchema,
  UpdateProfileSchema,
  UpdateUsernameSchema,
  VerifyStepUpSchema,
  VerifyTwoFactorLoginSchema,
  type AuthSessionDeviceDto,
  type AuthUser,
  type ChangePasswordInput,
  type LinkSocialAccountInput,
  type OAuthConnectionDto,
  type SignupAccountInput,
  type SignupProfileInput,
  type StepUpMethod,
  type StepUpStatusDto,
  type UpdateProfileInput,
  currencyForCountry,
  normalizeTaxId,
} from '@zoiko/shared';
import type { Store, StoredUser } from '../store/types.js';
import type { EmailService } from './email-service.js';
import { ProblemError } from './errors.js';
import { isNonPublicIp, lookupIpLocation } from './geo-ip.js';
import { buildOtpAuthUri, generateTotpSecret, verifyTotpCode } from './totp.js';

const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const TWO_FACTOR_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MAX_TWO_FACTOR_ATTEMPTS = 5;
const SHORT_SESSION_SEC = 24 * 60 * 60;
const REMEMBER_SESSION_SEC = 30 * 24 * 60 * 60;
const STEP_UP_TTL_MS = 10 * 60 * 1000;
// Dedicated key for signing step-up tokens (never shared with Stripe). Production requires it
// (see config.ts); locally a per-process key is fine: tokens just reset on restart.
const STEP_UP_SECRET = process.env.STEP_UP_SECRET || randomBytes(32).toString('hex');

export class AuthService {
  constructor(
    private readonly store: Store,
    private readonly opts: { exposeDevPreviewOtp: boolean; adminTwoFactorDisabled?: boolean },
    private readonly emailService?: EmailService,
  ) {}

  async startSignup(input: {
    account: SignupAccountInput;
    profile: SignupProfileInput;
  }): Promise<{ email: string; challengeSent: true; devPreviewCode?: string }> {
    const account = SignupAccountSchema.parse(input.account);
    const profile = SignupProfileSchema.parse(input.profile);
    const email = account.email.trim().toLowerCase();

    const passwordHash = hashPassword(account.password);
    const existing = await this.store.findUserByEmail(email);

    if (existing && existing.emailVerified) {
      throw new ProblemError(409, 'EMAIL_ALREADY_REGISTERED', 'An account with this email already exists. Sign in instead.');
    }

    const customerId = existing?.customerId ?? (await this.generateUniqueCustomerId());
    const tenantId = existing?.tenantId ?? customerId;

    const phone = `${profile.phoneDialCode} ${profile.phoneNumber}`;
    if (existing) {
      await this.store.updateUser(existing.userId, {
        customerId,
        passwordHash,
        displayName: `${account.firstName} ${account.lastName}`,
        firstName: account.firstName,
        lastName: account.lastName,
        accountType: profile.accountType,
        companyName: profile.companyName,
        country: profile.country,
        phone,
        addressLine1: profile.addressLine1,
        city: profile.city,
        stateRegion: profile.stateRegion,
        postalCode: profile.postalCode,
        defaultCurrency: currencyForCountry(profile.country),
      });
    } else {
      const created = await this.store.createUser({
        tenantId,
        customerId,
        email,
        passwordHash,
        displayName: `${account.firstName} ${account.lastName}`,
        firstName: account.firstName,
        lastName: account.lastName,
        accountType: profile.accountType,
        companyName: profile.companyName,
        country: profile.country,
        phone,
        addressLine1: profile.addressLine1,
        city: profile.city,
        stateRegion: profile.stateRegion,
        postalCode: profile.postalCode,
        emailVerified: false,
        onboardingCompleted: false,
        twoFactorEnabled: false,
      });
      // Prices default to the currency of the country they signed up with.
      await this.store.updateUser(created.userId, { defaultCurrency: currencyForCountry(profile.country) });
    }

    const code = generateOtp();
    await this.store.createOtpChallenge({
      email,
      purpose: 'signup_verify',
      codeHash: hashOtp(code),
      expiresAt: new Date(Date.now() + OTP_TTL_MS).toISOString(),
    });
    await this.emailService?.sendOtpEmail({
      to: email,
      name: account.firstName,
      code,
      purpose: 'signup_verify',
    });

    return {
      email,
      challengeSent: true,
      ...(this.opts.exposeDevPreviewOtp ? { devPreviewCode: code } : {}),
    };
  }

  async resendSignupOtp(emailInput: string): Promise<{ email: string; challengeSent: true; devPreviewCode?: string }> {
    const { email } = ForgotPasswordEmailSchema.parse({ email: emailInput });
    const clean = email.trim().toLowerCase();
    const user = await this.store.findUserByEmail(clean);
    if (!user || user.emailVerified) {
      throw new ProblemError(400, 'VERIFICATION_NOT_PENDING', 'No pending verification for this email');
    }
    const code = generateOtp();
    await this.store.createOtpChallenge({
      email: clean,
      purpose: 'signup_verify',
      codeHash: hashOtp(code),
      expiresAt: new Date(Date.now() + OTP_TTL_MS).toISOString(),
    });
    await this.emailService?.sendOtpEmail({
      userId: user.userId,
      to: clean,
      name: user.firstName ?? user.displayName,
      code,
      purpose: 'signup_verify',
    });
    return {
      email: clean,
      challengeSent: true,
      ...(this.opts.exposeDevPreviewOtp ? { devPreviewCode: code } : {}),
    };
  }

  async verifySignupOtp(
    emailInput: string,
    codeInput: string,
    meta?: { userAgent?: string; ipAddress?: string; location?: string },
  ): Promise<{ user: AuthUser; rawToken: string; maxAgeSec: number }> {
    const { email } = ForgotPasswordEmailSchema.parse({ email: emailInput });
    const { code } = OtpVerificationSchema.parse({ code: codeInput });
    const clean = email.trim().toLowerCase();

    const user = await this.store.findUserByEmail(clean);
    if (!user) throw new ProblemError(404, 'ACCOUNT_NOT_FOUND', 'Account not found');

    const challenge = await this.store.getLatestOtpChallenge(clean, 'signup_verify');
    await this.validateAndConsumeOtp(challenge, code);

    const updated = await this.store.updateUser(user.userId, { emailVerified: true });
    await this.store.createNotification({
      tenantId: updated.tenantId,
      category: 'account',
      title: 'Email address verified',
      detail: 'Your Zoiko Domains email address has been verified.',
      targetRoute: '/account',
      actionRequired: false,
    });

    const session = await this.issueSession(updated.userId, false, meta);
    return { user: toPublicUser(updated), ...session };
  }

  async completeTwoFactorSetup(
    userId: string,
    input: { twoFactorEnabled: boolean; twoFactorMethod?: 'authenticator' | 'email' },
  ): Promise<AuthUser> {
    const current = await this.store.findUserById(userId);
    if (!current) throw new ProblemError(404, 'USER_NOT_FOUND', 'User not found');
    if (!input.twoFactorEnabled && current.totpSecret) {
      // Turning off an authenticator must go through /2fa/totp/disable, which checks a current code.
      throw new ProblemError(409, 'TOTP_DISABLE_REQUIRES_CODE', 'Enter a code from your authenticator app to turn off two-factor authentication');
    }
    const normalizedMethod = input.twoFactorMethod ?? 'authenticator';
    const updated = await this.store.updateUser(userId, {
      onboardingCompleted: true,
      twoFactorEnabled: input.twoFactorEnabled,
      twoFactorMethod: input.twoFactorEnabled ? normalizedMethod : null,
    });

    if (updated.twoFactorEnabled) {
      void this.store.createNotification({
        tenantId: updated.tenantId,
        category: 'security',
        title: 'Two-factor authentication enabled',
        detail: `Protected via ${updated.twoFactorMethod ?? 'authenticator'} verification.`,
        targetRoute: '/account',
        actionRequired: false,
      }).catch(() => undefined);
    } else {
      void this.store.createNotification({
        tenantId: updated.tenantId,
        category: 'security',
        title: 'Two-factor authentication recommended',
        detail: 'Enable 2FA to safeguard domain transfers and DNS configuration.',
        targetRoute: '/account',
        actionRequired: true,
      }).catch(() => undefined);
    }

    if (!current.onboardingCompleted) void this.store.createNotification({
      tenantId: updated.tenantId,
      category: 'account',
      title: 'Welcome to Zoiko Domains',
      detail: 'Your workspace is verified and ready for domain search and registrations.',
      targetRoute: '/domains/search',
      actionRequired: false,
    }).catch(() => undefined);

    return toPublicUser(updated);
  }

  async loginOrRegisterOAuth(
    input: {
      provider: 'google' | 'microsoft';
      email: string;
      displayName?: string;
      firstName?: string;
      lastName?: string;
    },
    meta?: { userAgent?: string; ipAddress?: string; location?: string },
  ): Promise<{ user: AuthUser; rawToken: string; maxAgeSec: number }> {
    const email = input.email.trim().toLowerCase();
    let user = await this.store.findUserByEmail(email);

    if (!user) {
      const customerId = await this.generateUniqueCustomerId();
      const firstName = (input.firstName ?? input.displayName?.split(/\s+/)[0] ?? email.split('@')[0] ?? 'User').slice(0, 80);
      const lastName = (input.lastName ?? input.displayName?.split(/\s+/).slice(1).join(' ') ?? '').slice(0, 80);
      const displayName = (input.displayName ?? `${firstName} ${lastName}`.trim()) || firstName;
      user = await this.store.createUser({
        tenantId: customerId,
        customerId,
        email,
        passwordHash: hashPassword(randomBytes(24).toString('hex')),
        displayName,
        firstName,
        lastName,
        accountType: 'personal',
        country: 'US',
        emailVerified: true,
        onboardingCompleted: false,
        twoFactorEnabled: false,
      });
    } else if (!user.emailVerified) {
      const updated = await this.store.updateUser(user.userId, { emailVerified: true });
      if (updated) user = updated;
    }

    const session = await this.issueSession(user.userId, true, meta);
    return { user: toPublicUser(user), ...session };
  }

  async login(
    input: {
      email: string;
      password: string;
      rememberMe?: boolean;
    },
    meta?: { userAgent?: string; ipAddress?: string; location?: string },
  ): Promise<
    | { requiresTwoFactor: true; challengeToken: string }
    | { requiresTwoFactor?: false; user: AuthUser; rawToken: string; maxAgeSec: number }
  > {
    const parsed = LoginRequestSchema.parse(input);
    const email = parsed.email.trim().toLowerCase();
    const user = await this.store.findUserByEmail(email);

    // Always run the hash, even for unknown emails, so response time does not reveal accounts.
    if (!verifyPassword(parsed.password, user?.passwordHash ?? DUMMY_PASSWORD_HASH) || !user) {
      throw new ProblemError(401, 'INVALID_CREDENTIALS', 'Invalid email address or password');
    }
    if (user.role === 'admin') {
      throw new ProblemError(403, 'USE_ADMIN_SIGNIN', 'Administrator accounts must sign in via /admin/signin');
    }
    if (!user.emailVerified) {
      throw new ProblemError(403, 'EMAIL_NOT_VERIFIED', 'Verify your email address before signing in');
    }

    const usesEmail2Fa = user.twoFactorEnabled && user.twoFactorMethod === 'email';
    if (user.twoFactorEnabled && (user.totpSecret || usesEmail2Fa)) {
      const challengeToken = randomBytes(32).toString('hex');
      await this.store.createTwoFactorChallenge({
        userId: user.userId,
        tokenHash: hashToken(challengeToken),
        rememberMe: Boolean(parsed.rememberMe),
        expiresAt: new Date(Date.now() + TWO_FACTOR_CHALLENGE_TTL_MS).toISOString(),
      });
      if (usesEmail2Fa) {
        const otpCode = generateOtp();
        await this.store.createOtpChallenge({
          email: user.email,
          purpose: 'step_up',
          codeHash: hashOtp(otpCode),
          expiresAt: new Date(Date.now() + OTP_TTL_MS).toISOString(),
        });
        await this.emailService?.sendOtpEmail({
          userId: user.userId,
          to: user.email,
          name: user.displayName,
          code: otpCode,
          purpose: 'step_up',
        });
      }
      return { requiresTwoFactor: true, challengeToken };
    }

    const deviceName = parseDeviceName(meta?.userAgent);
    const location = await resolveLocationAsync(meta?.ipAddress, meta?.location);
    const session = await this.issueSession(user.userId, parsed.rememberMe, { ...meta, location });
    await this.store.createNotification({
      tenantId: user.tenantId,
      category: 'security',
      title: 'New device sign-in',
      detail: `Signed in from ${deviceName} (${location}).`,
      targetRoute: '/account?tab=security',
      actionRequired: false,
    });
    void this.emailService
      ?.sendCustomerLoginAlertEmail({
        userId: user.userId,
        to: user.email,
        name: user.displayName,
        deviceName,
        location,
        timestamp: new Date().toISOString(),
      })
      .catch(() => undefined);
    return { user: toPublicUser(user), ...session };
  }

  async loginAdmin(
    input: {
      email: string;
      password: string;
      rememberMe?: boolean;
    },
    meta?: { userAgent?: string; ipAddress?: string; location?: string },
  ): Promise<
    | { requiresTwoFactor: true; challengeToken: string; method: 'totp' | 'email'; devPreviewCode?: string }
    | { requiresTwoFactor?: false; user: AuthUser; rawToken: string; maxAgeSec: number }
  > {
    const parsed = LoginRequestSchema.parse(input);
    const email = parsed.email.trim().toLowerCase();
    let user = await this.store.findUserByEmail(email);

    // Always run the hash, even for unknown emails, so response time does not reveal accounts.
    if (!verifyPassword(parsed.password, user?.passwordHash ?? DUMMY_PASSWORD_HASH) || !user) {
      throw new ProblemError(401, 'INVALID_CREDENTIALS', 'Invalid administrator email or password');
    }
    if (user.role !== 'admin') {
      throw new ProblemError(403, 'ADMIN_REQUIRED', 'Only administrator accounts can sign in here');
    }
    if (!user.emailVerified) {
      throw new ProblemError(403, 'EMAIL_NOT_VERIFIED', 'Verify your email address before signing in');
    }
    // BREAK-GLASS: when ADMIN_2FA_DISABLED is set, admin login is password-only (no second
    // factor). This is an explicit, env-gated operational escape hatch for recovering access
    // when email delivery is unavailable. It weakens admin security (a leaked password alone
    // grants access) and should be turned off again once a proper 2FA path is restored.
    if (this.opts.adminTwoFactorDisabled) {
      const deviceName = parseDeviceName(meta?.userAgent);
      const location = await resolveLocationAsync(meta?.ipAddress, meta?.location);
      const session = await this.issueSession(user.userId, Boolean(parsed.rememberMe), { ...meta, location });
      return { user: toPublicUser(user), ...session };
    }
    // Admin accounts MUST always clear a second factor; a password alone is never enough.
    // Use the authenticator app if the admin has enrolled one, otherwise force a one-time
    // email code. This makes a leaked/phished admin password insufficient on its own, while
    // not locking out admins who never enrolled TOTP.
    const hasTotp = Boolean(user.totpSecret);
    const challengeToken = randomBytes(32).toString('hex');
    await this.store.createTwoFactorChallenge({
      userId: user.userId,
      tokenHash: hashToken(challengeToken),
      rememberMe: Boolean(parsed.rememberMe),
      expiresAt: new Date(Date.now() + TWO_FACTOR_CHALLENGE_TTL_MS).toISOString(),
    });
    let devPreviewCode: string | undefined;
    if (!hasTotp) {
      const otpCode = generateOtp();
      await this.store.createOtpChallenge({
        email: user.email,
        purpose: 'step_up',
        codeHash: hashOtp(otpCode),
        expiresAt: new Date(Date.now() + OTP_TTL_MS).toISOString(),
      });
      await this.emailService?.sendOtpEmail({
        userId: user.userId,
        to: user.email,
        name: user.displayName,
        code: otpCode,
        purpose: 'step_up',
      });
      if (this.opts.exposeDevPreviewOtp) devPreviewCode = otpCode;
    }
    // Admins always complete a second factor; the session is issued by verifyTwoFactorLogin.
    return {
      requiresTwoFactor: true,
      challengeToken,
      method: hasTotp ? 'totp' : 'email',
      ...(devPreviewCode ? { devPreviewCode } : {}),
    };
  }

  async verifyTwoFactorLogin(
    input: {
      challengeToken: string;
      code: string;
      scope: 'customer' | 'admin';
    },
    meta?: { userAgent?: string; ipAddress?: string; location?: string },
  ): Promise<{ user: AuthUser; rawToken: string; maxAgeSec: number }> {
    const parsed = VerifyTwoFactorLoginSchema.parse({
      challengeToken: input.challengeToken,
      code: input.code,
    });
    const challenge = await this.store.findTwoFactorChallengeByTokenHash(hashToken(parsed.challengeToken));
    if (!challenge || challenge.consumedAt) {
      throw new ProblemError(401, 'TWO_FACTOR_CHALLENGE_INVALID', 'Your verification session is invalid or already used');
    }
    if (Date.now() > Date.parse(challenge.expiresAt)) {
      throw new ProblemError(410, 'TWO_FACTOR_CHALLENGE_EXPIRED', 'Verification session expired. Please sign in again.');
    }
    if (challenge.attempts >= MAX_TWO_FACTOR_ATTEMPTS) {
      throw new ProblemError(429, 'TWO_FACTOR_ATTEMPTS_EXCEEDED', 'Too many invalid codes. Please sign in again.');
    }

    const user = await this.store.findUserById(challenge.userId);
    // Admins are always challenged (see loginAdmin): without an enrolled authenticator they
    // verify via the one-time email code, even if they never configured an email-2FA method.
    const forceEmailForAdmin = input.scope === 'admin' && Boolean(user) && !user!.totpSecret;
    const usesEmail2Fa = forceEmailForAdmin || user?.twoFactorMethod === 'email';
    if (!user || (!user.totpSecret && !usesEmail2Fa)) {
      throw new ProblemError(401, 'TWO_FACTOR_CHALLENGE_INVALID', 'Your verification session is invalid');
    }
    if (input.scope === 'admin' && user.role !== 'admin') {
      throw new ProblemError(403, 'ADMIN_REQUIRED', 'Only administrator accounts can sign in here');
    }
    if (input.scope === 'customer' && user.role === 'admin') {
      throw new ProblemError(403, 'USE_ADMIN_SIGNIN', 'Administrator accounts must sign in via /admin/signin');
    }

    if (usesEmail2Fa) {
      const otpChallenge = await this.store.getLatestOtpChallenge(user.email, 'step_up');
      try {
        await this.validateAndConsumeOtp(otpChallenge, parsed.code);
      } catch {
        const attempts = await this.store.incrementTwoFactorAttempts(challenge.challengeId);
        if (attempts >= MAX_TWO_FACTOR_ATTEMPTS) {
          await this.store.consumeTwoFactorChallenge(challenge.challengeId);
        }
        throw new ProblemError(401, 'INVALID_TWO_FACTOR_CODE', 'Invalid 6-digit email verification code');
      }
    } else if (!user.totpSecret || !verifyTotpCode(user.totpSecret, parsed.code)) {
      const attempts = await this.store.incrementTwoFactorAttempts(challenge.challengeId);
      if (attempts >= MAX_TWO_FACTOR_ATTEMPTS) {
        await this.store.consumeTwoFactorChallenge(challenge.challengeId);
      }
      throw new ProblemError(401, 'INVALID_TWO_FACTOR_CODE', 'Invalid 6-digit authenticator code');
    }

    await this.store.consumeTwoFactorChallenge(challenge.challengeId);
    const deviceName = parseDeviceName(meta?.userAgent);
    const location = await resolveLocationAsync(meta?.ipAddress, meta?.location);
    const session = await this.issueSession(user.userId, challenge.rememberMe, { ...meta, location });
    await this.store.createNotification({
      tenantId: user.tenantId,
      category: 'security',
      title: input.scope === 'admin' ? 'New administrator sign-in' : 'New device sign-in',
      detail: `Signed in from ${deviceName} (${location}).`,
      targetRoute: '/account?tab=security',
      actionRequired: false,
    });
    if (input.scope === 'admin') {
      void this.emailService
        ?.sendAdminLoginAlertEmail({
          userId: user.userId,
          to: user.email,
          name: user.displayName,
          deviceName,
          location,
          timestamp: new Date().toISOString(),
        })
        .catch(() => undefined);
    } else {
      void this.emailService
        ?.sendCustomerLoginAlertEmail({
          userId: user.userId,
          to: user.email,
          name: user.displayName,
          deviceName,
          location,
          timestamp: new Date().toISOString(),
        })
        .catch(() => undefined);
    }
    return { user: toPublicUser(user), ...session };
  }

  async setupTotp(userId: string): Promise<{ secret: string; otpauthUrl: string; qrDataUrl: string }> {
    const user = await this.store.findUserById(userId);
    if (!user) {
      throw new ProblemError(404, 'USER_NOT_FOUND', 'User not found');
    }
    const secret = generateTotpSecret();
    const otpauthUrl = buildOtpAuthUri({
      issuer: 'Zoiko Domains',
      email: user.email,
      secret,
    });
    const qrDataUrl = await QRCode.toDataURL(otpauthUrl, { width: 220, margin: 2 });
    return { secret, otpauthUrl, qrDataUrl };
  }

  async enableTotp(userId: string, input: { secret: string; code: string }): Promise<AuthUser> {
    const parsed = EnableTotpSchema.parse(input);
    const user = await this.store.findUserById(userId);
    if (!user) {
      throw new ProblemError(404, 'USER_NOT_FOUND', 'User not found');
    }
    const cleanSecret = parsed.secret.trim().toUpperCase().replace(/[^A-Z2-7]/g, '');
    if (cleanSecret.length < 16 || !verifyTotpCode(cleanSecret, parsed.code)) {
      throw new ProblemError(400, 'INVALID_TOTP_CODE', 'The 6-digit code did not match. Check your authenticator clock and try again.');
    }
    const updated = await this.store.updateUser(userId, {
      totpSecret: cleanSecret,
      twoFactorEnabled: true,
      twoFactorMethod: 'authenticator',
    });
    void this.emailService
      ?.sendTotpStatusEmail({
        userId: updated.userId,
        to: updated.email,
        name: updated.displayName,
        enabled: true,
        timestamp: new Date().toISOString(),
      })
      .catch(() => undefined);
    return toPublicUser(updated);
  }

  async disableTotp(userId: string, input: { code: string }): Promise<AuthUser> {
    const parsed = DisableTotpSchema.parse(input);
    const user = await this.store.findUserById(userId);
    if (!user) {
      throw new ProblemError(404, 'USER_NOT_FOUND', 'User not found');
    }
    if (user.totpSecret && !verifyTotpCode(user.totpSecret, parsed.code)) {
      throw new ProblemError(401, 'INVALID_TOTP_CODE', 'Invalid 6-digit authenticator code');
    }
    const updated = await this.store.updateUser(userId, {
      totpSecret: null,
      twoFactorEnabled: false,
      twoFactorMethod: null,
    });
    void this.emailService
      ?.sendTotpStatusEmail({
        userId: updated.userId,
        to: updated.email,
        name: updated.displayName,
        enabled: false,
        timestamp: new Date().toISOString(),
      })
      .catch(() => undefined);
    return toPublicUser(updated);
  }

  async adminDisableCustomerTwoFactor(userId: string): Promise<AuthUser> {
    const user = await this.store.findUserById(userId);
    if (!user) {
      throw new ProblemError(404, 'USER_NOT_FOUND', 'User not found');
    }
    if (user.role === 'admin') {
      throw new ProblemError(403, 'ADMIN_2FA_REQUIRED', 'Administrator accounts cannot disable two-factor authentication');
    }
    const updated = await this.store.updateUser(userId, {
      totpSecret: null,
      twoFactorEnabled: false,
      twoFactorMethod: null,
    });
    void this.emailService
      ?.sendTotpStatusEmail({
        userId: updated.userId,
        to: updated.email,
        name: updated.displayName,
        enabled: false,
        timestamp: new Date().toISOString(),
      })
      .catch(() => undefined);
    return toPublicUser(updated);
  }

  async requestPasswordReset(
    emailInput: string,
  ): Promise<{ sent: true; devPreviewCode?: string }> {
    const { email } = ForgotPasswordEmailSchema.parse({ email: emailInput });
    const clean = email.trim().toLowerCase();
    const user = await this.store.findUserByEmail(clean);
    if (!user) {
      // Never disclose account existence in public responses.
      return { sent: true };
    }
    const code = generateOtp();
    await this.store.createOtpChallenge({
      email: clean,
      purpose: 'password_reset',
      codeHash: hashOtp(code),
      expiresAt: new Date(Date.now() + OTP_TTL_MS).toISOString(),
    });
    await this.emailService?.sendOtpEmail({
      userId: user.userId,
      to: clean,
      name: user.displayName,
      code,
      purpose: 'password_reset',
    });
    return {
      sent: true,
      ...(this.opts.exposeDevPreviewOtp ? { devPreviewCode: code } : {}),
    };
  }

  async verifyPasswordResetOtp(emailInput: string, codeInput: string): Promise<boolean> {
    const { email } = ForgotPasswordEmailSchema.parse({ email: emailInput });
    const { code } = OtpVerificationSchema.parse({ code: codeInput });
    const clean = email.trim().toLowerCase();

    const challenge = await this.store.getLatestOtpChallenge(clean, 'password_reset');
    await this.validateOtpOnly(challenge, code);
    return true;
  }

  async confirmPasswordReset(input: {
    email: string;
    code: string;
    password: string;
    confirmPassword: string;
  }): Promise<void> {
    const { email } = ForgotPasswordEmailSchema.parse({ email: input.email });
    const { code } = OtpVerificationSchema.parse({ code: input.code });
    const parsedPass = ResetPasswordSchema.parse({
      password: input.password,
      confirmPassword: input.confirmPassword,
    });
    const clean = email.trim().toLowerCase();

    const user = await this.store.findUserByEmail(clean);
    if (!user) throw new ProblemError(400, 'INVALID_RESET_CODE', 'Invalid or expired reset code');

    const challenge = await this.store.getLatestOtpChallenge(clean, 'password_reset');
    await this.validateAndConsumeOtp(challenge, code);

    await this.store.updateUser(user.userId, {
      passwordHash: hashPassword(parsedPass.password),
      passwordUpdatedAt: new Date().toISOString(),
    });
    await this.store.revokeAllUserSessions(user.userId);
    await this.store.createNotification({
      tenantId: user.tenantId,
      category: 'security',
      title: 'Your password was changed',
      detail: 'All previous active sessions were signed out after your password reset.',
      targetRoute: '/account',
      actionRequired: false,
    });
    void this.emailService
      ?.sendPasswordChangedEmail({
        userId: user.userId,
        to: user.email,
        name: user.displayName,
      })
      .catch(() => undefined);
  }

  async getSessionUser(rawToken: string | undefined): Promise<AuthUser | null> {
    if (!rawToken) return null;
    const found = await this.store.findSessionByTokenHash(hashToken(rawToken));
    return found ? toPublicUser(found.user) : null;
  }

  /**
   * Keeps a signed-in person signed in while they are using the site: each time the session is used and has
   * lost more than an hour of its life, its expiry moves forward again. A session that was started with
   * "remember me" keeps its 30 days, any other keeps 24 hours. Returns the new cookie life, or null when
   * nothing changed. Only an explicit sign out, a password reset, or no use for the whole window ends it.
   */
  async renewSession(rawToken: string | undefined): Promise<{ maxAgeSec: number } | null> {
    if (!rawToken) return null;
    const tokenHash = hashToken(rawToken);
    const found = await this.store.findSessionByTokenHash(tokenHash);
    if (!found) return null;
    const remainingSec = (Date.parse(found.expiresAt) - Date.now()) / 1000;
    const windowSec = remainingSec > SHORT_SESSION_SEC ? REMEMBER_SESSION_SEC : SHORT_SESSION_SEC;
    if (remainingSec > windowSec - 60 * 60) return null;
    await this.store.extendSessionExpiry(tokenHash, new Date(Date.now() + windowSec * 1000).toISOString());
    return { maxAgeSec: windowSec };
  }

  async revokeSession(rawToken: string | undefined): Promise<void> {
    if (!rawToken) return;
    await this.store.revokeSessionByTokenHash(hashToken(rawToken));
  }

  async updateProfile(userId: string, input: UpdateProfileInput): Promise<AuthUser> {
    const profile = UpdateProfileSchema.parse(input);
    const phone = `${profile.phoneDialCode} ${profile.phoneNumber}`;
    const current = await this.store.findUserById(userId);
    if (!current) throw new ProblemError(404, 'USER_NOT_FOUND', 'User not found');
    const currentCurrency = current.defaultCurrency ?? 'USD';
    let defaultCurrency = profile.defaultCurrency ?? currentCurrency;
    // Moving country: follow the new country's currency, unless the customer had picked a
    // currency other than their old country's (a deliberate choice is kept).
    const countryChanged = profile.country.toUpperCase() !== (current.country ?? '').toUpperCase();
    const followsCountry = currentCurrency === currencyForCountry(current.country);
    if (countryChanged && followsCountry && defaultCurrency === currentCurrency) {
      defaultCurrency = currencyForCountry(profile.country);
    }
    const updated = await this.store.updateUser(userId, {
      displayName: `${profile.firstName} ${profile.lastName}`,
      firstName: profile.firstName,
      lastName: profile.lastName,
      accountType: profile.accountType,
      companyName: profile.accountType === 'business' ? profile.companyName : undefined,
      // Tax IDs are only meaningful for businesses; switching to personal clears it.
      // Omitted = unchanged; empty string = remove.
      taxId:
        profile.accountType !== 'business'
          ? null
          : profile.taxId === undefined
            ? undefined
            : profile.taxId
              ? normalizeTaxId(profile.taxId)
              : null,
      country: profile.country,
      phone,
      secondaryPhone: profile.secondaryPhone ? profile.secondaryPhone.trim() : null,
      defaultCurrency,
      addressLine1: profile.addressLine1,
      city: profile.city,
      stateRegion: profile.stateRegion,
      postalCode: profile.postalCode,
      // Registrant details changed: the next domain gets a fresh registrar contact with the new details.
      ...(registrantChanged(current as unknown as Record<string, unknown>, { ...profile, phone }) ? { registrarContactHandle: null } : {}),
    });
    void this.emailService
      ?.sendProfileUpdatedEmail({
        userId: updated.userId,
        to: updated.email,
        name: updated.displayName,
        timestamp: new Date().toISOString(),
      })
      .catch(() => undefined);
    return toPublicUser(updated);
  }

  async changePassword(
    userId: string,
    input: ChangePasswordInput,
    currentRawToken?: string,
  ): Promise<void> {
    const parsed = ChangePasswordSchema.parse(input);
    const user = await this.store.findUserById(userId);
    if (!user) {
      throw new ProblemError(404, 'ACCOUNT_NOT_FOUND', 'Account not found');
    }
    if (!verifyPassword(parsed.currentPassword, user.passwordHash)) {
      throw new ProblemError(400, 'INVALID_CURRENT_PASSWORD', 'Current password is incorrect');
    }
    if (verifyPassword(parsed.newPassword, user.passwordHash)) {
      throw new ProblemError(400, 'PASSWORD_UNCHANGED', 'New password must not match your current password');
    }
    await this.store.updateUser(user.userId, {
      passwordHash: hashPassword(parsed.newPassword),
      passwordUpdatedAt: new Date().toISOString(),
    });
    await this.store.revokeAllUserSessions(
      user.userId,
      currentRawToken ? hashToken(currentRawToken) : undefined,
    );
    await this.store.createNotification({
      tenantId: user.tenantId,
      category: 'security',
      title: 'Your password was changed',
      detail: 'Your account password was updated from Account Security settings.',
      targetRoute: '/account?tab=security',
      actionRequired: false,
    });
    void this.emailService
      ?.sendPasswordChangedEmail({
        userId: user.userId,
        to: user.email,
        name: user.displayName,
      })
      .catch(() => undefined);
  }

  async updateUsername(userId: string, usernameInput: string): Promise<AuthUser> {
    const parsed = UpdateUsernameSchema.parse({ username: usernameInput });
    const clean = parsed.username.trim();
    const existing = await this.store.findUserByUsername(clean);
    if (existing && existing.userId !== userId) {
      throw new ProblemError(409, 'USERNAME_TAKEN', 'This username is already taken. Choose another one.');
    }
    const updated = await this.store.updateUser(userId, { username: clean });
    return toPublicUser(updated);
  }

  async listSocialConnections(userId: string): Promise<OAuthConnectionDto[]> {
    return this.store.listOAuthConnections(userId);
  }

  /**
   * Linking requires proving ownership of the provider account through a real OAuth
   * authorization-code flow. Accepting a typed email (the previous behaviour) let anyone
   * attach someone else's identity, so linking is refused until OAuth/Zoiko iD is wired.
   */
  async linkSocialConnection(
    _userId: string,
    input: LinkSocialAccountInput,
  ): Promise<OAuthConnectionDto> {
    LinkSocialAccountSchema.parse(input);
    throw new ProblemError(
      501,
      'SOCIAL_LOGIN_UNAVAILABLE',
      'Social sign-in is not available yet. It will arrive with Zoiko iD single sign-on.',
    );
  }

  async revokeSocialConnection(userId: string, connectionId: string): Promise<void> {
    const revoked = await this.store.revokeOAuthConnection(userId, connectionId);
    if (!revoked) {
      throw new ProblemError(404, 'SOCIAL_CONNECTION_NOT_FOUND', 'Social login connection not found');
    }
  }

  getStepUpStatus(
    user: AuthUser,
    rawToken: string | undefined,
    opts?: { maxAgeMs?: number },
  ): StepUpStatusDto {
    const availableMethods: StepUpMethod[] = ['email_otp'];
    if (user.totpConfigured) availableMethods.push('totp');
    const expiresAt = verifyStepUpToken(user.userId, rawToken);
    let verified = expiresAt !== null;
    // Some high-risk actions (e.g. domain transfers) require a *fresh* step-up, not just an
    // unexpired one. The token carries only its expiry, so the verification time is derived as
    // (expiry - STEP_UP_TTL_MS); reject it when that is older than the caller's maxAgeMs.
    if (verified && expiresAt && opts?.maxAgeMs !== undefined) {
      const verifiedAtMs = new Date(expiresAt).getTime() - STEP_UP_TTL_MS;
      if (Date.now() - verifiedAtMs > opts.maxAgeMs) verified = false;
    }
    return {
      verified,
      expiresAt,
      availableMethods,
    };
  }

  async requestStepUpOtp(
    userId: string,
  ): Promise<{ sent: true; email: string; devPreviewCode?: string }> {
    const user = await this.store.findUserById(userId);
    if (!user) {
      throw new ProblemError(404, 'ACCOUNT_NOT_FOUND', 'Account not found');
    }
    const code = generateOtp();
    await this.store.createOtpChallenge({
      email: user.email,
      purpose: 'step_up',
      codeHash: hashOtp(code),
      expiresAt: new Date(Date.now() + OTP_TTL_MS).toISOString(),
    });
    await this.emailService?.sendOtpEmail({
      userId: user.userId,
      to: user.email,
      name: user.displayName,
      code,
      purpose: 'step_up',
    });
    return {
      sent: true,
      email: user.email,
      ...(this.opts.exposeDevPreviewOtp ? { devPreviewCode: code } : {}),
    };
  }

  async verifyStepUp(
    userId: string,
    input: { method: StepUpMethod; code: string },
  ): Promise<{ verified: true; stepUpToken: string; expiresAt: string; maxAgeSec: number }> {
    const parsed = VerifyStepUpSchema.parse(input);
    const user = await this.store.findUserById(userId);
    if (!user) {
      throw new ProblemError(404, 'ACCOUNT_NOT_FOUND', 'Account not found');
    }

    if (parsed.method === 'totp') {
      if (!user.totpSecret) {
        throw new ProblemError(400, 'TOTP_NOT_CONFIGURED', 'Authenticator app is not configured on this account');
      }
      if (!verifyTotpCode(user.totpSecret, parsed.code)) {
        throw new ProblemError(401, 'INVALID_STEP_UP_CODE', 'Invalid 6-digit authenticator code');
      }
    } else {
      const challenge = await this.store.getLatestOtpChallenge(user.email, 'step_up');
      await this.validateAndConsumeOtp(challenge, parsed.code);
    }

    const expiresAtMs = Date.now() + STEP_UP_TTL_MS;
    const stepUpToken = signStepUpToken(user.userId, expiresAtMs);
    return {
      verified: true,
      stepUpToken,
      expiresAt: new Date(expiresAtMs).toISOString(),
      maxAgeSec: Math.floor(STEP_UP_TTL_MS / 1000),
    };
  }

  async listUserSessions(
    userId: string,
    currentRawToken?: string,
  ): Promise<AuthSessionDeviceDto[]> {
    const rows = await this.store.listActiveUserSessions(userId);
    const currentHash = currentRawToken ? hashToken(currentRawToken) : null;
    return rows.map((row) => ({
      sessionId: row.sessionId,
      deviceName: row.deviceName ?? 'Web Browser',
      ipAddress: row.ipAddress,
      location: row.location ?? resolveLocationLabel(row.ipAddress ?? undefined),
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      current: currentHash === row.tokenHash,
    }));
  }

  async revokeUserSession(userId: string, sessionId: string): Promise<void> {
    const activeSessions = await this.store.listActiveUserSessions(userId);
    const target = activeSessions.find((s) => s.sessionId === sessionId);
    const revoked = await this.store.revokeUserSessionById(userId, sessionId);
    if (!revoked) {
      throw new ProblemError(404, 'SESSION_NOT_FOUND', 'Session not found');
    }
    const user = await this.store.findUserById(userId);
    if (user) {
      void this.emailService
        ?.sendSessionRevokedEmail({
          userId: user.userId,
          to: user.email,
          name: user.displayName,
          deviceName: target?.deviceName ?? 'Web Browser',
          timestamp: new Date().toISOString(),
        })
        .catch(() => undefined);
    }
  }
  private async generateUniqueCustomerId(): Promise<string> {
    for (let attempt = 0; attempt < 10; attempt++) {
      const candidate = String(randomInt(10_000_000, 100_000_000));
      const existing = await this.store.findUserByCustomerId(candidate);
      if (!existing) return candidate;
    }
    throw new Error('Unable to allocate unique customer ID');
  }

  /**
   * Create (or promote) an administrator account. Only an existing admin with the `admins.manage`
   * permission may call this; the route enforces that. The new account is verified and given the
   * requested admin role. It does NOT start a session — the new admin signs in themselves.
   */
  /**
   * Idempotent break-glass admin bootstrap from env (ADMIN_BOOTSTRAP_*). Creates the admin if
   * missing, otherwise resets its password and ensures admin/super_admin + verified email. Safe
   * to run on every startup. Unlike createAdminAccount, it does not reject an existing admin.
   */
  async ensureBootstrapAdmin(input: { email: string; password: string; name: string }): Promise<void> {
    const email = input.email.trim().toLowerCase();
    const passwordHash = hashPassword(input.password);
    const parts = input.name.trim().split(/\s+/).filter(Boolean);
    const firstName = parts[0] || 'Zoiko';
    const lastName = parts.slice(1).join(' ') || 'Admin';
    const existing = await this.store.findUserByEmail(email);
    let user: StoredUser;
    if (existing) {
      user = await this.store.updateUser(existing.userId, { passwordHash, role: 'admin', emailVerified: true });
    } else {
      const customerId = await this.generateUniqueCustomerId();
      user = await this.store.createUser({
        tenantId: customerId,
        customerId,
        email,
        passwordHash,
        displayName: input.name.trim() || 'Zoiko Admin',
        firstName,
        lastName,
        emailVerified: true,
        onboardingCompleted: true,
        twoFactorEnabled: false,
        role: 'admin',
      });
    }
    await this.store.setAdminRole(user.userId, 'super_admin');
  }

  async createAdminAccount(input: {
    email: string;
    password: string;
    firstName: string;
    lastName: string;
    adminRole: 'super_admin' | 'support' | 'finance';
  }): Promise<StoredUser> {
    const email = input.email.trim().toLowerCase();
    if (!email.includes('@')) {
      throw new ProblemError(400, 'INVALID_EMAIL', 'Enter a valid email address.');
    }
    if (input.password.length < 8) {
      throw new ProblemError(400, 'WEAK_PASSWORD', 'Use a password of at least 8 characters.');
    }
    const firstName = input.firstName.trim() || 'Admin';
    const lastName = input.lastName.trim() || (email.split('@')[1] ?? '').split('.')[0] || 'User';
    const existing = await this.store.findUserByEmail(email);
    if (existing && existing.role === 'admin') {
      throw new ProblemError(409, 'ALREADY_ADMIN', 'This account is already an administrator.');
    }
    const passwordHash = hashPassword(input.password);
    let user: StoredUser;
    if (existing) {
      // Promote an existing customer account; keep their details, set a fresh password + admin role.
      user = await this.store.updateUser(existing.userId, { passwordHash, role: 'admin', emailVerified: true });
    } else {
      const customerId = await this.generateUniqueCustomerId();
      user = await this.store.createUser({
        tenantId: customerId,
        customerId,
        email,
        passwordHash,
        displayName: `${firstName} ${lastName}`,
        firstName,
        lastName,
        emailVerified: true,
        onboardingCompleted: true,
        twoFactorEnabled: false,
        role: 'admin',
      });
    }
    // A brand-new admin defaults to super_admin (effectiveAdminRole treats null as super_admin), so
    // always set the requested role explicitly.
    user = await this.store.setAdminRole(user.userId, input.adminRole);
    return user;
  }

  /**
   * Revoke an administrator: turn the account back into a normal customer, clear its admin role,
   * and sign it out everywhere so the removed access takes effect immediately.
   */
  async revokeAdminAccount(userId: string): Promise<StoredUser> {
    const user = await this.store.revokeAdmin(userId);
    await this.store.revokeAllUserSessions(userId).catch(() => undefined);
    return user;
  }

  private async issueSession(
    userId: string,
    rememberMe: boolean,
    meta?: { userAgent?: string; ipAddress?: string; location?: string },
  ): Promise<{ rawToken: string; maxAgeSec: number }> {
    const account = await this.store.findUserById(userId);
    if (account?.suspendedAt) {
      throw new ProblemError(
        403,
        'ACCOUNT_SUSPENDED',
        'This account is suspended. Please contact support at support@zoikodomains.com.',
      );
    }
    const rawToken = randomBytes(32).toString('hex');
    const maxAgeSec = rememberMe ? REMEMBER_SESSION_SEC : SHORT_SESSION_SEC;
    const expiresAt = new Date(Date.now() + maxAgeSec * 1000).toISOString();
    await this.store.createSession(userId, hashToken(rawToken), expiresAt, {
      deviceName: parseDeviceName(meta?.userAgent),
      userAgent: meta?.userAgent,
      ipAddress: meta?.ipAddress,
      location: resolveLocationLabel(meta?.ipAddress, meta?.location),
    });
    return { rawToken, maxAgeSec };
  }

  private async validateOtpOnly(
    challenge: Awaited<ReturnType<Store['getLatestOtpChallenge']>>,
    code: string,
  ): Promise<void> {
    if (!challenge) {
      throw new ProblemError(400, 'INVALID_OTP', 'Verification code is invalid or expired');
    }
    if (challenge.attempts >= MAX_OTP_ATTEMPTS) {
      throw new ProblemError(429, 'OTP_LOCKED', 'Too many failed attempts. Request a new code.');
    }
    if (new Date(challenge.expiresAt).getTime() <= Date.now()) {
      throw new ProblemError(400, 'OTP_EXPIRED', 'Verification code has expired. Request a new code.');
    }
    if (!verifyOtpHash(code, challenge.codeHash)) {
      await this.store.incrementOtpAttempts(challenge.challengeId);
      throw new ProblemError(400, 'INVALID_OTP', 'Verification code is invalid');
    }
  }

  private async validateAndConsumeOtp(
    challenge: Awaited<ReturnType<Store['getLatestOtpChallenge']>>,
    code: string,
  ): Promise<void> {
    await this.validateOtpOnly(challenge, code);
    await this.store.consumeOtpChallenge(challenge!.challengeId);
  }
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

/** A real scrypt hash of a random password: verifying against it costs the same as a real account. */
const DUMMY_PASSWORD_HASH = hashPassword(randomBytes(16).toString('hex'));

function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hex] = parts;
  if (!salt || !hex) return false;
  const expected = Buffer.from(hex, 'hex');
  const actual = scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

function generateOtp(): string {
  return String(randomInt(100000, 1000000));
}

function hashOtp(code: string): string {
  const salt = randomBytes(16).toString('hex');
  const digest = createHash('sha256').update(`${salt}:${code}`).digest('hex');
  return `otp$${salt}$${digest}`;
}

function verifyOtpHash(code: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'otp') return false;
  const [, salt, hex] = parts;
  if (!salt || !hex) return false;
  const actual = Buffer.from(createHash('sha256').update(`${salt}:${code}`).digest('hex'), 'hex');
  const expected = Buffer.from(hex, 'hex');
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

function parseDeviceName(userAgent?: string): string {
  if (!userAgent) return 'Web Browser';
  const ua = userAgent;
  let browser = 'Web Browser';
  if (/Edg\//i.test(ua)) browser = 'Microsoft Edge';
  else if (/Brave/i.test(ua)) browser = 'Brave';
  else if (/OPR\//i.test(ua) || /Opera/i.test(ua)) browser = 'Opera';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua) && !/Chrome/i.test(ua)) browser = 'Safari';

  let os = '';
  if (/iPhone/i.test(ua)) os = 'iPhone';
  else if (/iPad/i.test(ua)) os = 'iPad';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  return os ? `${browser} on ${os}` : browser;
}

let cachedGeoLocation: { value: string; expiresAt: number } | null = null;

function isLoopbackOrPrivateIp(ip: string): boolean {
  return (
    ip === '127.0.0.1' ||
    ip === '::1' ||
    ip === '::ffff:127.0.0.1' ||
    ip.startsWith('192.168.') ||
    ip.startsWith('10.')
  );
}

function resolveLocationLabel(ipAddress?: string, headerLocation?: string): string {
  if (headerLocation && headerLocation.trim()) return headerLocation.trim();
  const ip = (ipAddress ?? '').trim();
  if (isLoopbackOrPrivateIp(ip)) {
    return 'Localhost (Development)';
  }
  return 'Unknown location';
}

export async function resolveLocationAsync(ipAddress?: string, headerLocation?: string): Promise<string> {
  // A place the edge already worked out with a city in it ("Hyderabad, IN") is used as it is.
  const fromEdge = headerLocation?.trim() || '';
  if (fromEdge.includes(',')) return fromEdge;
  const ip = (ipAddress ?? '').trim();
  // Otherwise look up the visitor's own address. An edge header with only a country is the fallback.
  if (ip && !isNonPublicIp(ip)) {
    const place = await lookupIpLocation(ip);
    return place ?? (fromEdge || 'Unknown location');
  }
  if (fromEdge) return fromEdge;
  const isLocal = isLoopbackOrPrivateIp(ip);
  if (!isLocal) return 'Unknown location';
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) {
    return 'Localhost (Development)';
  }
  if (cachedGeoLocation && cachedGeoLocation.expiresAt > Date.now()) {
    return cachedGeoLocation.value;
  }
  const urls = ['https://ipwho.is/', 'https://ipapi.co/json/'];
  try {
    const value = await Promise.any(
      urls.map(async (url) => {
        const res = await fetch(url, {
          signal: AbortSignal.timeout(500),
          headers: { Accept: 'application/json' },
        });
        if (!res.ok) throw new Error('GeoIP HTTP error');
        const data = (await res.json()) as {
          city?: string;
          country_name?: string;
          country_code?: string;
          country?: string;
        };
        const parts = [data.city, data.country_code || data.country_name || data.country]
          .map((p) => p?.trim())
          .filter(Boolean);
        if (parts.length === 0) throw new Error('Empty GeoIP response');
        return parts.join(', ');
      }),
    );
    cachedGeoLocation = { value, expiresAt: Date.now() + 15 * 60 * 1000 };
    return value;
  } catch {
    return 'Localhost (Development)';
  }
}

function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

function signStepUpToken(userId: string, expiresAtMs: number): string {
  const payload = `${userId}.${expiresAtMs}`;
  const sig = createHmac('sha256', STEP_UP_SECRET).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

function verifyStepUpToken(userId: string, token: string | undefined): string | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [tokenUserId, expStr, sig] = parts;
  if (!tokenUserId || !expStr || !sig || tokenUserId !== userId) return null;
  const expiresAtMs = Number(expStr);
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) return null;
  const expected = Buffer.from(
    createHmac('sha256', STEP_UP_SECRET).update(`${tokenUserId}.${expStr}`).digest('hex'),
    'hex',
  );
  const actual = Buffer.from(sig, 'hex');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  return new Date(expiresAtMs).toISOString();
}

function toPublicUser(user: StoredUser): AuthUser {
  const {
    passwordHash: _ignored,
    stripeCustomerId: _sc,
    totpSecret,
    taxExempt: _te,
    taxExemptReason: _ter,
    taxExemptBy: _teb,
    createdAt: _c,
    updatedAt: _u,
    ...rest
  } = user;
  const role = rest.role ?? 'customer';
  return {
    ...rest,
    totpConfigured: Boolean(totpSecret),
    role,
    adminRole: role === 'admin' ? (rest.adminRole ?? 'super_admin') : undefined,
  };
}

/** True when a field that goes into the domain registrant contact changed. */
function registrantChanged(
  current: Record<string, unknown>,
  next: { firstName?: string; lastName?: string; companyName?: string; accountType?: string; phone: string; addressLine1?: string; city?: string; stateRegion?: string; postalCode?: string; country?: string },
): boolean {
  const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();
  const fields = ['firstName', 'lastName', 'companyName', 'accountType', 'phone', 'addressLine1', 'city', 'stateRegion', 'postalCode', 'country'] as const;
  return fields.some((f) => norm(current[f]) !== norm((next as Record<string, unknown>)[f]));
}
