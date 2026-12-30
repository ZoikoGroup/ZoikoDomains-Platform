import {
  ChangePasswordSchema,
  ForgotPasswordEmailSchema,
  LoginRequestSchema,
  OtpVerificationSchema,
  ResetPasswordSchema,
  SignupAccountSchema,
  SignupProfileSchema,
  UpdateEmailPreferencesSchema,
  UpdateProfileSchema,
  type AuthSessionDeviceDto,
  type AuthSessionResponse,
  type AuthUser,
  type ChangePasswordInput,
  type EmailDeliveryHistoryItemDto,
  type EmailPreferencesDto,
  type LinkSocialAccountInput,
  type LoginRequest,
  type OAuthConnectionDto,
  type SignupAccountInput,
  type SignupProfileInput,
  type StepUpMethod,
  type StepUpStatusDto,
  type UpdateEmailPreferencesInput,
  type UpdateProfileInput,
} from '@zoiko/shared';

export interface SignupPayload {
  account: SignupAccountInput;
  profile: SignupProfileInput;
}

export interface TwoFactorOptions {
  twoFactorEnabled: boolean;
  twoFactorMethod?: 'authenticator' | 'email';
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL
  ? `${process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, '')}/v1`
  : '/api/v1';

async function parseError(res: Response, fallback: string): Promise<Error> {
  try {
    const body = (await res.json()) as { detail?: string; message?: string };
    return new Error(body.detail ?? body.message ?? fallback);
  } catch {
    return new Error(fallback);
  }
}

async function postJson<T>(path: string, body: unknown, fallbackError: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await parseError(res, fallbackError);
  return (await res.json()) as T;
}

class ApiAuthAdapter {
  async signInWithPassword(
    input: LoginRequest,
  ): Promise<{ requiresTwoFactor: true; challengeToken: string } | { requiresTwoFactor?: false; user: AuthUser }> {
    const parsed = LoginRequestSchema.parse(input);
    const res = await postJson<
      { requiresTwoFactor: true; challengeToken: string } | { requiresTwoFactor?: false; user: AuthUser }
    >('/auth/login', parsed, 'Unable to sign in right now');
    this.invalidateSessionCache();
    return res;
  }

  async verifyTwoFactorLogin(challengeToken: string, code: string): Promise<AuthUser> {
    const data = await postJson<{ user: AuthUser }>(
      '/auth/login/verify-2fa',
      { challengeToken, code: code.trim() },
      'Invalid 6-digit authenticator code',
    );
    this.invalidateSessionCache();
    return data.user;
  }

  async setupTotp(): Promise<{ secret: string; otpauthUrl: string; qrDataUrl: string }> {
    return postJson<{ secret: string; otpauthUrl: string; qrDataUrl: string }>(
      '/account/2fa/totp/setup',
      {},
      'Unable to generate authenticator setup',
    );
  }

  async enableTotp(secret: string, code: string): Promise<AuthUser> {
    const data = await postJson<{ user: AuthUser }>(
      '/account/2fa/totp/enable',
      { secret, code: code.trim() },
      'Unable to verify authenticator code',
    );
    return data.user;
  }

  async disableTotp(code: string): Promise<AuthUser> {
    const data = await postJson<{ user: AuthUser }>(
      '/account/2fa/totp/disable',
      { code: code.trim() },
      'Unable to disable authenticator 2FA',
    );
    return data.user;
  }

  async startSignup(payload: SignupPayload): Promise<{ email: string; devPreviewCode?: string }> {
    const account = SignupAccountSchema.parse(payload.account);
    const profile = SignupProfileSchema.parse(payload.profile);
    return postJson<{ email: string; devPreviewCode?: string }>(
      '/auth/signup',
      { account, profile },
      'Unable to start account registration',
    );
  }

  async resendSignupOtp(email: string): Promise<{ email: string; devPreviewCode?: string }> {
    const parsed = ForgotPasswordEmailSchema.parse({ email });
    return postJson<{ email: string; devPreviewCode?: string }>(
      '/auth/signup/resend-otp',
      parsed,
      'Unable to resend verification code',
    );
  }

  async verifySignupOtp(email: string, code: string): Promise<AuthUser> {
    const parsedEmail = ForgotPasswordEmailSchema.parse({ email });
    const parsedCode = OtpVerificationSchema.parse({ code });
    const data = await postJson<{ user: AuthUser }>(
      '/auth/signup/verify-otp',
      { email: parsedEmail.email, code: parsedCode.code },
      'Verification code is invalid',
    );
    return data.user;
  }

  async completeTwoFactor(options: TwoFactorOptions): Promise<AuthUser> {
    const data = await postJson<{ user: AuthUser }>(
      '/auth/signup/complete',
      options,
      'Unable to finalize account security setup',
    );
    return data.user;
  }

  async sendPasswordResetOtp(email: string): Promise<{ sent: boolean; devPreviewCode?: string }> {
    const parsed = ForgotPasswordEmailSchema.parse({ email });
    return postJson<{ sent: boolean; devPreviewCode?: string }>(
      '/auth/password-reset/request',
      parsed,
      'Unable to send reset code',
    );
  }

  async verifyPasswordResetOtp(email: string, code: string): Promise<boolean> {
    const parsedEmail = ForgotPasswordEmailSchema.parse({ email });
    const parsedCode = OtpVerificationSchema.parse({ code });
    const data = await postJson<{ valid: boolean }>(
      '/auth/password-reset/verify',
      { email: parsedEmail.email, code: parsedCode.code },
      'Reset verification code is invalid',
    );
    return data.valid;
  }

  async resetPassword(
    email: string,
    code: string,
    password: string,
    confirmPassword: string,
  ): Promise<void> {
    const parsedEmail = ForgotPasswordEmailSchema.parse({ email });
    const parsedCode = OtpVerificationSchema.parse({ code });
    const parsedPass = ResetPasswordSchema.parse({ password, confirmPassword });
    await postJson<{ ok: boolean }>(
      '/auth/password-reset/confirm',
      {
        email: parsedEmail.email,
        code: parsedCode.code,
        password: parsedPass.password,
        confirmPassword: parsedPass.confirmPassword,
      },
      'Unable to reset password',
    );
  }

  private inFlightSession: Promise<AuthUser | null> | null = null;
  private cachedSession: { user: AuthUser | null; at: number } | null = null;

  invalidateSessionCache(): void {
    this.cachedSession = null;
  }

  async getSession(): Promise<AuthUser | null> {
    if (this.cachedSession && Date.now() - this.cachedSession.at < 15_000) {
      return this.cachedSession.user;
    }
    if (this.inFlightSession) {
      return this.inFlightSession;
    }
    this.inFlightSession = fetch(`${API_BASE}/auth/me`, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    })
      .then(async (res) => {
        // Only a clear "you are not signed in" answer signs the person out. A busy or restarting server
        // (5xx, 429, a dropped connection) must not look like a sign out: keep the person where they are.
        if (res.status === 401) return null;
        if (!res.ok) throw new Error(`Session check failed (${res.status})`);
        const data = (await res.json()) as AuthSessionResponse;
        return data.authenticated ? data.user : null;
      })
      .then((user) => {
        this.cachedSession = { user, at: Date.now() };
        return user;
      })
      .catch(() => this.cachedSession?.user ?? null)
      .finally(() => {
        this.inFlightSession = null;
      });
    return this.inFlightSession;
  }

  async updateProfile(input: UpdateProfileInput): Promise<AuthUser> {
    const parsed = UpdateProfileSchema.parse(input);
    const res = await fetch(`${API_BASE}/auth/profile`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(parsed),
    });
    if (!res.ok) {
      let message = 'Unable to update profile';
      try {
        const data = (await res.json()) as { detail?: string; message?: string };
        message = data.detail ?? data.message ?? message;
      } catch {
        // Use fallback
      }
      throw new Error(message);
    }
    const data = (await res.json()) as { user: AuthUser };
    this.cachedSession = { user: data.user, at: Date.now() };
    return data.user;
  }

  async getEmailPreferences(): Promise<EmailPreferencesDto> {
    const res = await fetch(`${API_BASE}/account/email-preferences`, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) {
      throw new Error('Unable to load email preferences');
    }
    const data = (await res.json()) as { preferences: EmailPreferencesDto };
    return data.preferences;
  }

  async getEmailHistory(): Promise<EmailDeliveryHistoryItemDto[]> {
    const res = await fetch(`${API_BASE}/account/email-history`, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) {
      throw new Error('Unable to load email history');
    }
    const data = (await res.json()) as { deliveries: EmailDeliveryHistoryItemDto[] };
    return data.deliveries ?? [];
  }

  async deleteEmailHistoryItem(deliveryId: string): Promise<void> {
    const res = await fetch(`${API_BASE}/account/email-history/${encodeURIComponent(deliveryId)}`, {
      method: 'DELETE',
      credentials: 'include',
    });
    if (!res.ok) {
      throw await parseError(res, 'Unable to delete email history item');
    }
  }

  async clearEmailHistory(): Promise<void> {
    const res = await fetch(`${API_BASE}/account/email-history`, {
      method: 'DELETE',
      credentials: 'include',
    });
    if (!res.ok) {
      throw await parseError(res, 'Unable to clear email history');
    }
  }

  async updateEmailPreferences(input: UpdateEmailPreferencesInput): Promise<EmailPreferencesDto> {
    const parsed = UpdateEmailPreferencesSchema.parse(input);
    const res = await fetch(`${API_BASE}/account/email-preferences`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(parsed),
    });
    if (!res.ok) {
      throw new Error('Unable to save email preferences');
    }
    const data = (await res.json()) as { preferences: EmailPreferencesDto };
    return data.preferences;
  }

  async changePassword(input: ChangePasswordInput): Promise<void> {
    const parsed = ChangePasswordSchema.parse(input);
    const res = await fetch(`${API_BASE}/auth/password/change`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(parsed),
    });
    if (!res.ok) {
      let message = 'Unable to update password';
      try {
        const data = (await res.json()) as { detail?: string; message?: string };
        message = data.detail ?? data.message ?? message;
      } catch {
        // Use fallback
      }
      throw new Error(message);
    }
  }

  async listSessions(): Promise<AuthSessionDeviceDto[]> {
    const res = await fetch(`${API_BASE}/auth/sessions`, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) {
      throw new Error('Unable to load active sessions');
    }
    const data = (await res.json()) as { sessions: AuthSessionDeviceDto[] };
    return data.sessions;
  }

  async revokeSession(sessionId: string): Promise<void> {
    const res = await fetch(`${API_BASE}/auth/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
      credentials: 'include',
    });
    if (!res.ok) {
      throw new Error('Unable to sign out session');
    }
  }

  async signOut(): Promise<void> {
    this.invalidateSessionCache();
    await fetch(`${API_BASE}/auth/logout`, {
      method: 'POST',
      credentials: 'include',
    }).catch(() => undefined);
  }

  async updateUsername(username: string): Promise<AuthUser> {
    const res = await fetch(`${API_BASE}/account/username`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ username }),
    });
    if (!res.ok) throw await parseError(res, 'Unable to update username');
    const data = (await res.json()) as { user: AuthUser };
    this.cachedSession = { user: data.user, at: Date.now() };
    return data.user;
  }

  async listSocialConnections(): Promise<OAuthConnectionDto[]> {
    const res = await fetch(`${API_BASE}/account/social-logins`, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) throw await parseError(res, 'Unable to load social login connections');
    const data = (await res.json()) as { connections: OAuthConnectionDto[] };
    return data.connections;
  }

  async linkSocialConnection(input: LinkSocialAccountInput): Promise<OAuthConnectionDto> {
    const data = await postJson<{ connection: OAuthConnectionDto }>(
      '/account/social-logins/link',
      input,
      'Unable to connect social account',
    );
    return data.connection;
  }

  async revokeSocialConnection(connectionId: string): Promise<void> {
    const res = await fetch(`${API_BASE}/account/social-logins/${encodeURIComponent(connectionId)}`, {
      method: 'DELETE',
      credentials: 'include',
    });
    if (!res.ok) throw await parseError(res, 'Unable to revoke social login');
  }

  async getStepUpStatus(maxAgeSec?: number): Promise<StepUpStatusDto> {
    // Some actions (e.g. domain transfers) demand a *fresh* step-up — pass maxAgeSec so the
    // server only reports `verified: true` when the last verification is within that window.
    const query =
      typeof maxAgeSec === 'number' && Number.isFinite(maxAgeSec)
        ? `?maxAgeSec=${Math.max(0, Math.floor(maxAgeSec))}`
        : '';
    const res = await fetch(`${API_BASE}/auth/step-up/status${query}`, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) throw await parseError(res, 'Unable to check verification status');
    return (await res.json()) as StepUpStatusDto;
  }

  async requestStepUpOtp(): Promise<{ sent: true; email: string; devPreviewCode?: string }> {
    return postJson<{ sent: true; email: string; devPreviewCode?: string }>(
      '/auth/step-up/request-otp',
      {},
      'Unable to send verification code',
    );
  }

  async verifyStepUp(
    method: StepUpMethod,
    code: string,
  ): Promise<{ verified: true; expiresAt: string }> {
    return postJson<{ verified: true; expiresAt: string }>(
      '/auth/step-up/verify',
      { method, code: code.trim() },
      'Invalid 6-digit verification code',
    );
  }
}

export const authAdapter = new ApiAuthAdapter();
