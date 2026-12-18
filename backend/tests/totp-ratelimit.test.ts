import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { generateTotpCode } from '../src/services/totp.js';
import { MemoryStore } from '../src/store/memory.js';

async function setupApp() {
  const store = new MemoryStore();
  await store.ensureAccount({
    accountId: 'fake-a',
    providerId: 'fake',
    sponsorId: 'fake-sponsor-a',
    mode: 'SYNTHETIC',
    environment: 'TEST',
  });
  const registrar = new FakeRegistrarAdapter();
  const auth = new AuthService(store, { exposeDevPreviewOtp: true });
  const domains = new DomainService(store, registrar);
  const app = buildApp(domains, auth, { store });
  return { app, store, auth };
}

function extractSessionCookie(headers: Record<string, unknown>): string {
  const raw = headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
  const session = list.find((c) => c.startsWith('zoiko_session='));
  if (!session) throw new Error('Expected zoiko_session cookie');
  return session.split(';')[0]!;
}

async function registerCustomer(app: ReturnType<typeof buildApp>, email: string, password: string) {
  const signup = await app.inject({
    method: 'POST',
    url: '/v1/auth/signup',
    payload: {
      account: { firstName: 'Test', lastName: 'User', email, password },
      profile: {
        accountType: 'personal',
        country: 'US',
        phoneCountryCode: 'US',
        phoneDialCode: '+1',
        phoneNumber: '5550101234',
        addressLine1: '100 Main St',
        city: 'Austin',
        stateRegion: 'TX',
        postalCode: '78701',
        acceptedTerms: true,
      },
    },
  });
  expect(signup.statusCode).toBe(201);
  const { devPreviewCode } = signup.json<{ devPreviewCode: string }>();

  const verify = await app.inject({
    method: 'POST',
    url: '/v1/auth/signup/verify-otp',
    payload: { email, code: devPreviewCode },
  });
  expect(verify.statusCode).toBe(200);
  const cookie = extractSessionCookie(verify.headers);

  const complete = await app.inject({
    method: 'POST',
    url: '/v1/auth/signup/complete',
    headers: { cookie },
    payload: { twoFactorEnabled: false },
  });
  expect(complete.statusCode).toBe(200);
  return cookie;
}

describe('TOTP 2FA and Auth Rate Limiting', () => {
  it('enrolls TOTP via QR setup, enforces 2FA challenge on login, blocks replay, and disables with code', async () => {
    const { app } = await setupApp();
    const email = 'totp-user@example.com';
    const password = 'Password123!';
    const cookie = await registerCustomer(app, email, password);

    const setupRes = await app.inject({
      method: 'POST',
      url: '/v1/account/2fa/totp/setup',
      headers: { cookie },
    });
    expect(setupRes.statusCode).toBe(200);
    const setup = setupRes.json<{ secret: string; otpauthUrl: string; qrDataUrl: string }>();
    expect(setup.secret.length).toBeGreaterThanOrEqual(16);
    expect(setup.otpauthUrl).toContain('otpauth://totp/');
    expect(setup.qrDataUrl.startsWith('data:image/png;base64,')).toBe(true);

    const noStepUp = await app.inject({
      method: 'POST',
      url: '/v1/account/2fa/totp/enable',
      headers: { cookie },
      payload: { secret: setup.secret, code: generateTotpCode(setup.secret) },
    });
    expect(noStepUp.statusCode).toBe(403);
    expect(noStepUp.json().title).toBe('STEP_UP_REQUIRED');

    const badEnable = await app.inject({
      method: 'POST',
      url: '/v1/account/2fa/totp/enable',
      headers: { cookie: await obtainStepUpCookie(app, cookie) },
      payload: { secret: setup.secret, code: '000000' },
    });
    expect(badEnable.statusCode).toBe(400);

    const validCode = generateTotpCode(setup.secret);
    const enableRes = await app.inject({
      method: 'POST',
      url: '/v1/account/2fa/totp/enable',
      headers: { cookie: await obtainStepUpCookie(app, cookie) },
      payload: { secret: setup.secret, code: validCode },
    });
    expect(enableRes.statusCode).toBe(200);
    const enabledBody = enableRes.json<{ user: Record<string, unknown> }>();
    expect(enabledBody.user.twoFactorEnabled).toBe(true);
    expect(enabledBody.user.totpConfigured).toBe(true);
    expect(enabledBody.user.totpSecret).toBeUndefined();

    // Login now requires 2FA challenge and MUST NOT set a session cookie yet
    const loginRes = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email, password },
    });
    expect(loginRes.statusCode).toBe(200);
    expect(loginRes.headers['set-cookie']).toBeUndefined();
    const loginBody = loginRes.json<{ requiresTwoFactor: boolean; challengeToken: string }>();
    expect(loginBody.requiresTwoFactor).toBe(true);
    expect(loginBody.challengeToken.length).toBeGreaterThan(20);

    // Wrong 6-digit code fails
    const badVerify = await app.inject({
      method: 'POST',
      url: '/v1/auth/login/verify-2fa',
      payload: { challengeToken: loginBody.challengeToken, code: '000000' },
    });
    expect(badVerify.statusCode).toBe(401);

    // Valid code completes login and sets session cookie
    const goodVerify = await app.inject({
      method: 'POST',
      url: '/v1/auth/login/verify-2fa',
      payload: { challengeToken: loginBody.challengeToken, code: generateTotpCode(setup.secret) },
    });
    expect(goodVerify.statusCode).toBe(200);
    const nextCookie = extractSessionCookie(goodVerify.headers);
    expect(goodVerify.json<{ user: { totpConfigured: boolean } }>().user.totpConfigured).toBe(true);

    // Replaying the same challenge token fails
    const replay = await app.inject({
      method: 'POST',
      url: '/v1/auth/login/verify-2fa',
      payload: { challengeToken: loginBody.challengeToken, code: generateTotpCode(setup.secret) },
    });
    expect(replay.statusCode).toBe(401);

    // Disabling with wrong code fails, disabling with valid code succeeds
    const badDisable = await app.inject({
      method: 'POST',
      url: '/v1/account/2fa/totp/disable',
      headers: { cookie: nextCookie },
      payload: { code: '000000' },
    });
    expect(badDisable.statusCode).toBe(401);

    const goodDisable = await app.inject({
      method: 'POST',
      url: '/v1/account/2fa/totp/disable',
      headers: { cookie: nextCookie },
      payload: { code: generateTotpCode(setup.secret) },
    });
    expect(goodDisable.statusCode).toBe(200);
    expect(goodDisable.json<{ user: { twoFactorEnabled: boolean; totpConfigured: boolean } }>().user).toMatchObject({
      twoFactorEnabled: false,
      totpConfigured: false,
    });
  });

  it('locks a 2FA challenge after 5 wrong attempts', async () => {
    const { app } = await setupApp();
    const email = 'lockout@example.com';
    const password = 'Password123!';
    const cookie = await registerCustomer(app, email, password);

    const setupRes = await app.inject({
      method: 'POST',
      url: '/v1/account/2fa/totp/setup',
      headers: { cookie },
    });
    const { secret } = setupRes.json<{ secret: string }>();
    await app.inject({
      method: 'POST',
      url: '/v1/account/2fa/totp/enable',
      headers: { cookie: await obtainStepUpCookie(app, cookie) },
      payload: { secret, code: generateTotpCode(secret) },
    });

    const loginRes = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email, password },
    });
    const { challengeToken } = loginRes.json<{ challengeToken: string }>();

    for (let i = 0; i < 5; i += 1) {
      const attempt = await app.inject({
        method: 'POST',
        url: '/v1/auth/login/verify-2fa',
        payload: { challengeToken, code: '000000' },
      });
      expect(attempt.statusCode).toBe(401);
    }

    const afterLock = await app.inject({
      method: 'POST',
      url: '/v1/auth/login/verify-2fa',
      payload: { challengeToken, code: generateTotpCode(secret) },
    });
    expect(afterLock.statusCode).toBe(401);
  });

  it('enforces admin 2FA challenge and lets admins disable 2FA with a valid code', async () => {
    const { app, store } = await setupApp();
    await registerCustomer(app, 'admin@zoikodomains.com', 'AdminPass123!');
    const adminUser = await store.findUserByEmail('admin@zoikodomains.com');
    expect(adminUser).not.toBeNull();
    await store.updateUser(adminUser!.userId, {
      role: 'admin',
      twoFactorEnabled: true,
      twoFactorMethod: 'authenticator',
    });

    // No authenticator enrolled yet, so admin login must fall back to a forced one-time email
    // code — a password alone can never open an admin session. Complete that to bootstrap.
    const initialAdminLogin = await app.inject({
      method: 'POST',
      url: '/v1/admin/auth/login',
      payload: { email: 'admin@zoikodomains.com', password: 'AdminPass123!' },
    });
    expect(initialAdminLogin.statusCode).toBe(200);
    const bootstrap = initialAdminLogin.json<{ requiresTwoFactor: boolean; challengeToken: string; devPreviewCode: string }>();
    expect(bootstrap.requiresTwoFactor).toBe(true);
    expect(initialAdminLogin.headers['set-cookie']).toBeUndefined();
    const initialVerify = await app.inject({
      method: 'POST',
      url: '/v1/admin/auth/login/verify-2fa',
      payload: { challengeToken: bootstrap.challengeToken, code: bootstrap.devPreviewCode },
    });
    expect(initialVerify.statusCode).toBe(200);
    const adminCookie = extractSessionCookie(initialVerify.headers);

    const setupRes = await app.inject({
      method: 'POST',
      url: '/v1/account/2fa/totp/setup',
      headers: { cookie: adminCookie },
    });
    const { secret } = setupRes.json<{ secret: string }>();
    await app.inject({
      method: 'POST',
      url: '/v1/account/2fa/totp/enable',
      headers: { cookie: await obtainStepUpCookie(app, adminCookie) },
      payload: { secret, code: generateTotpCode(secret) },
    });

    // Subsequent admin login requires TOTP verification
    const adminChallengeRes = await app.inject({
      method: 'POST',
      url: '/v1/admin/auth/login',
      payload: { email: 'admin@zoikodomains.com', password: 'AdminPass123!' },
    });
    expect(adminChallengeRes.statusCode).toBe(200);
    expect(adminChallengeRes.headers['set-cookie']).toBeUndefined();
    const { challengeToken } = adminChallengeRes.json<{ challengeToken: string }>();

    const verifyAdmin = await app.inject({
      method: 'POST',
      url: '/v1/admin/auth/login/verify-2fa',
      payload: { challengeToken, code: generateTotpCode(secret) },
    });
    expect(verifyAdmin.statusCode).toBe(200);
    extractSessionCookie(verifyAdmin.headers);

    // Admins may turn 2FA off with a valid authenticator code
    const disableRes = await app.inject({
      method: 'POST',
      url: '/v1/account/2fa/totp/disable',
      headers: { cookie: adminCookie },
      payload: { code: generateTotpCode(secret) },
    });
    expect(disableRes.statusCode).toBe(200);
  });

  it('rate limits /v1/admin/auth/login after 20 requests per minute', async () => {
    const { app } = await setupApp();
    for (let i = 0; i < 20; i += 1) {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/admin/auth/login',
        payload: { email: 'nobody@zoikodomains.com', password: 'WrongPassword1!' },
      });
      expect(res.statusCode).toBe(401);
    }

    const limited = await app.inject({
      method: 'POST',
      url: '/v1/admin/auth/login',
      payload: { email: 'nobody@zoikodomains.com', password: 'WrongPassword1!' },
    });
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['retry-after']).toBeDefined();
  });
});

function extractStepUpCookie(headers: Record<string, unknown>): string {
  const raw = headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
  const stepUp = list.find((c) => c.startsWith('zoiko_stepup='));
  if (!stepUp) throw new Error('Expected zoiko_stepup cookie');
  return stepUp.split(';')[0]!;
}

async function obtainStepUpCookie(app: ReturnType<typeof buildApp>, sessionCookie: string): Promise<string> {
  const reqOtp = await app.inject({
    method: 'POST',
    url: '/v1/auth/step-up/request-otp',
    headers: { cookie: sessionCookie },
  });
  expect(reqOtp.statusCode).toBe(200);
  const { devPreviewCode } = reqOtp.json<{ devPreviewCode: string }>();

  const verify = await app.inject({
    method: 'POST',
    url: '/v1/auth/step-up/verify',
    headers: { cookie: sessionCookie },
    payload: { method: 'email_otp', code: devPreviewCode },
  });
  expect(verify.statusCode).toBe(200);
  return `${sessionCookie}; ${extractStepUpCookie(verify.headers)}`;
}

describe('Account Security Info: Username, Password Timestamp, Step-Up & Social OAuth Logins', () => {
  it('enforces step-up verification, updates unique username, tracks passwordUpdatedAt, and links/revokes OAuth', async () => {
    const { app } = await setupApp();
    const cookie1 = await registerCustomer(app, 'acct1@example.com', 'Password123!');
    const cookie2 = await registerCustomer(app, 'acct2@example.com', 'Password123!');

    // Blocked without "Verify it's you" step-up cookie
    const blocked = await app.inject({
      method: 'PUT',
      url: '/v1/account/username',
      headers: { cookie: cookie1 },
      payload: { username: 'vigneshzoiko' },
    });
    expect(blocked.statusCode).toBe(403);

    const verifiedCookie1 = await obtainStepUpCookie(app, cookie1);
    const verifiedCookie2 = await obtainStepUpCookie(app, cookie2);

    // Update username
    const u1 = await app.inject({
      method: 'PUT',
      url: '/v1/account/username',
      headers: { cookie: verifiedCookie1 },
      payload: { username: 'vigneshzoiko' },
    });
    expect(u1.statusCode).toBe(200);
    expect(u1.json<{ user: { username: string; passwordUpdatedAt?: string } }>().user.username).toBe('vigneshzoiko');
    expect(u1.json<{ user: { passwordUpdatedAt?: string } }>().user.passwordUpdatedAt).toBeTruthy();

    // Duplicate username (case-insensitive) blocked with 409
    const u2 = await app.inject({
      method: 'PUT',
      url: '/v1/account/username',
      headers: { cookie: verifiedCookie2 },
      payload: { username: 'VigneshZoiko' },
    });
    expect(u2.statusCode).toBe(409);

    // Unverified linking (typed email, no OAuth proof) must be refused.
    const linkRes = await app.inject({
      method: 'POST',
      url: '/v1/account/social-logins/link',
      headers: { cookie: cookie1 },
      payload: { provider: 'google', providerEmail: 'vignesh@gmail.com' },
    });
    expect(linkRes.statusCode).toBe(501);
    expect(linkRes.json<{ type: string }>().type).toContain('social_login_unavailable');

    const listRes = await app.inject({
      method: 'GET',
      url: '/v1/account/social-logins',
      headers: { cookie: cookie1 },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json<{ connections: Array<{ connectionId: string }> }>().connections).toHaveLength(0);
  });
});

describe('2FA cannot be switched off with only a session', () => {
  it('requires step-up after onboarding and a TOTP code when an authenticator is paired', async () => {
    const { app } = await setupApp();
    const cookie = await registerCustomer(app, 'h1@example.com', 'Password123!');
    const stepped = await obtainStepUpCookie(app, cookie);
    const { secret } = (await app.inject({ method: 'POST', url: '/v1/account/2fa/totp/setup', headers: { cookie } })).json<{ secret: string }>();
    await app.inject({ method: 'POST', url: '/v1/account/2fa/totp/enable', headers: { cookie: stepped }, payload: { secret, code: generateTotpCode(secret) } });

    const noStepUp = await app.inject({ method: 'POST', url: '/v1/auth/signup/complete', headers: { cookie }, payload: { twoFactorEnabled: false } });
    expect(noStepUp.statusCode).toBe(403);
    expect(noStepUp.json().title).toBe('STEP_UP_REQUIRED');

    const withStepUp = await app.inject({ method: 'POST', url: '/v1/auth/signup/complete', headers: { cookie: stepped }, payload: { twoFactorEnabled: false } });
    expect(withStepUp.statusCode).toBe(409);
    expect(withStepUp.json().title).toBe('TOTP_DISABLE_REQUIRES_CODE');

    const me = await app.inject({ method: 'GET', url: '/v1/auth/me', headers: { cookie } });
    expect(me.json().user.twoFactorEnabled).toBe(true);
  });
});
