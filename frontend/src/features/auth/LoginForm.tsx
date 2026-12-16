'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, EyeOff } from 'lucide-react';
import { LoginRequestSchema } from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { authAdapter } from '@/lib/auth-adapter';
import { AuthCard } from './AuthCard';

const API_BASE = process.env.NEXT_PUBLIC_API_URL
  ? `${process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, '')}/v1`
  : '/api/v1';

interface FieldErrors {
  email?: string;
  password?: string;
  form?: string;
  info?: string;
}

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState('');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oauthErr = params.get('oauth_error');
    const provider = params.get('provider');
    if (!oauthErr) return;
    const providerName = provider === 'microsoft' ? 'Microsoft' : provider === 'google' ? 'Google' : 'Single sign-on';
    if (oauthErr === 'not_configured') {
      setErrors({
        info: `${providerName} sign-in is not enabled yet. Please sign in with your email and password below.`,
      });
    } else {
      setErrors({
        form: `${providerName} sign-in could not be completed. Please try again or sign in with email and password.`,
      });
    }
  }, []);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrors({});

    if (challengeToken) {
      const clean = totpCode.replace(/\D/g, '');
      if (clean.length !== 6) {
        setErrors({ form: 'Enter the 6-digit code from your authenticator app' });
        return;
      }
      setSubmitting(true);
      try {
        const user = await authAdapter.verifyTwoFactorLogin(challengeToken, clean);
        router.push(user.onboardingCompleted ? '/overview' : '/onboarding');
      } catch (err) {
        setErrors({
          form: err instanceof Error ? err.message : 'Invalid authenticator code',
        });
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const parsed = LoginRequestSchema.safeParse({ email, password, rememberMe });
    if (!parsed.success) {
      const nextErrors: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (key === 'email' && !nextErrors.email) nextErrors.email = issue.message;
        if (key === 'password' && !nextErrors.password) nextErrors.password = issue.message;
      }
      setErrors(nextErrors);
      return;
    }

    setSubmitting(true);
    try {
      const result = await authAdapter.signInWithPassword(parsed.data);
      if ('requiresTwoFactor' in result && result.requiresTwoFactor) {
        setChallengeToken(result.challengeToken);
        setTotpCode('');
        return;
      }
      const user = result.user;
      router.push(user.onboardingCompleted ? '/overview' : '/onboarding');
    } catch (err) {
      setErrors({
        form: err instanceof Error ? err.message : 'Unable to sign in right now',
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthCard>
      <div>
        <h1 className="text-[28px] font-semibold leading-[1.1] tracking-[-1px] text-[#17203a] sm:text-[32px]">
          Welcome back!
        </h1>
        <p className="mt-[6px] text-[12.5px] font-normal text-[#5a6474]">
          Sign in to your Zoiko Domains account.
        </p>
      </div>

      {errors.form && (
        <div
          role="alert"
          className="mt-4 rounded-[6px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-3 py-2 text-[13px] leading-[20px] text-[#dc2626]"
        >
          {errors.form}
        </div>
      )}

      {errors.info && (
        <div
          role="status"
          className="mt-4 rounded-[6px] border border-[#1f4a8f]/25 bg-[#1f4a8f]/[0.06] px-3 py-2 text-[13px] leading-[20px] text-[#1f4a8f]"
        >
          {errors.info}
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="mt-[14px]">
        {challengeToken ? (
          <div className="space-y-3.5">
            <div className="rounded-[6px] border border-[#d7dbe0] bg-[#f7f8f9] px-3 py-2.5 text-[12.5px] text-[#5a6474]">
              Two-factor authentication is enabled on <span className="font-medium text-[#17203a]">{email}</span>.
              Enter the 6-digit code from your authenticator app or email.
            </div>
            <Input
              label="Authenticator Code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="123456"
              value={totpCode}
              onChange={(e) => {
                setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                if (errors.form) setErrors({});
              }}
            />
            <div className="mt-4 flex flex-col gap-2">
              <Button type="submit" variant="primary" fullWidth loading={submitting}>
                Verify and sign in
              </Button>
              <button
                type="button"
                onClick={() => {
                  setChallengeToken(null);
                  setTotpCode('');
                  setErrors({});
                }}
                className="text-center text-[12.5px] font-medium text-[#5a6474] hover:text-[#17203a] cursor-pointer"
              >
                Use a different account
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="space-y-[12px]">
              <Input
                label="Email address"
                type="email"
                name="email"
                autoComplete="email"
                placeholder="name@company.com"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (errors.email || errors.form) {
                    setErrors((prev) => ({ ...prev, email: undefined, form: undefined }));
                  }
                }}
                error={errors.email}
                className="h-[40px] rounded-[6px] border border-[#d7dbe0] bg-[#f7f8f9] px-[14px] text-[14px] text-[#17203a] shadow-[0px_1px_2px_0px_rgba(0,0,0,0.04)] placeholder:text-[#8a93a0]"
              />

              <Input
                label="Password"
                type={showPassword ? 'text' : 'password'}
                name="password"
                autoComplete="current-password"
                placeholder="Enter your password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (errors.password || errors.form) {
                    setErrors((prev) => ({ ...prev, password: undefined, form: undefined }));
                  }
                }}
                error={errors.password}
                className="h-[40px] rounded-[6px] border border-[#d7dbe0] bg-[#f7f8f9] pl-[14px] pr-[44px] text-[14px] text-[#17203a] shadow-[0px_1px_2px_0px_rgba(0,0,0,0.04)] placeholder:text-[#8a93a0]"
                rightElement={
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="mr-1 flex h-[32px] w-[32px] items-center justify-center rounded-[6px] text-[#5a6474] transition-colors hover:text-[#17203a] cursor-pointer"
                  >
                    {showPassword ? (
                      <EyeOff className="h-[18px] w-[18px]" strokeWidth={1.7} />
                    ) : (
                      <img src="/figma-signin/icon-eye.svg" alt="" className="h-[20px] w-[20px]" />
                    )}
                  </button>
                }
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex cursor-pointer items-center gap-[12px] select-none">
                  <span className="relative flex h-[22px] w-[22px] items-center justify-center">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="peer sr-only"
                    />
                    <span className="flex h-[22px] w-[22px] items-center justify-center rounded-[2.5px] bg-[#888] transition-colors peer-checked:bg-[#84d100] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#84d100]">
                      {rememberMe && <Check className="h-3.5 w-3.5 text-[#1b2410]" strokeWidth={2.5} />}
                    </span>
                  </span>
                  <span className="text-[14.5px] font-normal text-[#2a3342] sm:text-[15px]">
                    Remember me for 30 days
                  </span>
                </label>

                <Link
                  href="/forgot-password"
                  className="text-[14.5px] font-medium text-[#1f4a8f] hover:underline sm:text-[15px]"
                >
                  Forgot password?
                </Link>
              </div>

              <Button
                type="submit"
                variant="primary"
                fullWidth
                loading={submitting}
                className="h-[44px] rounded-[6px] bg-[#84d100] text-[16px] font-semibold text-[#1b2410] hover:bg-[#77bd00] sm:text-[17px]"
              >
                Sign in Securely
              </Button>
            </div>
          </>
        )}
      </form>

      {/* Divider */}
      <div className="my-[14px] flex items-center gap-[12px]">
        <div className="h-px flex-1 bg-[#d4d8dd]" />
        <span className="text-[13.5px] text-[#5a6474]">or continue with</span>
        <div className="h-px flex-1 bg-[#d4d8dd]" />
      </div>

      {/* Social Buttons */}
      <div className="space-y-[10px]">
        <button
          type="button"
          onClick={() => {
            window.location.href = `${API_BASE}/auth/oauth/microsoft`;
          }}
          className="flex h-[44px] w-full items-center gap-[16px] rounded-[8px] border border-[#d9dde2] bg-[#f8f9fa] px-[16px] text-left text-[15px] font-normal text-[#1c2433] transition-colors hover:bg-[#eff1f4] cursor-pointer"
        >
          <img src="/figma-signin/icon-microsoft.svg" alt="" className="h-[22px] w-[22px] shrink-0" />
          <span className="flex-1">Continue with Microsoft</span>
          <img src="/figma-signin/icon-chevron-right.svg" alt="" className="h-[16px] w-[16px] shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => {
            window.location.href = `${API_BASE}/auth/oauth/google`;
          }}
          className="flex h-[44px] w-full items-center gap-[16px] rounded-[8px] border border-[#d9dde2] bg-[#f8f9fa] px-[16px] text-left text-[15px] font-normal text-[#1c2433] transition-colors hover:bg-[#eff1f4] cursor-pointer"
        >
          <img src="/figma-signin/icon-google.svg" alt="" className="h-[22px] w-[22px] shrink-0" />
          <span className="flex-1">Continue with Google</span>
          <img src="/figma-signin/icon-chevron-right.svg" alt="" className="h-[16px] w-[16px] shrink-0" />
        </button>
      </div>

      <p className="mt-[12px] text-center text-[14.5px] font-normal text-[#1c2433] sm:text-[15px]">
        New to Zoiko Domains?{' '}
        <Link href="/signup" className="font-medium text-[#1f4a8f] hover:underline">
          Register
        </Link>
      </p>
    </AuthCard>
  );
}
