'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, EyeOff } from 'lucide-react';
import { LoginRequestSchema } from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { authAdapter } from '@/lib/auth-adapter';
import { AuthCard } from './AuthCard';

interface FieldErrors {
  email?: string;
  password?: string;
  form?: string;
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
      <div className="pt-[2px]">
        <h1 className="text-[28px] font-extrabold leading-[34px] tracking-[-0.72px] text-[#0e1a12] sm:text-[34px]">
          Sign in
        </h1>
        <p className="mt-[2px] text-[14.5px] font-normal leading-[normal] text-[#4b564d] sm:text-[15.5px]">
          Access your Zoiko Domains account.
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

      <form onSubmit={handleSubmit} noValidate className="mt-[10px]">
        {challengeToken ? (
          <div className="space-y-3.5">
            <div className="rounded-[6px] border border-[#e5e5e5] bg-[#fafafa] px-3 py-2.5 text-[12.5px] text-[#525252]">
              Two-factor authentication is enabled on <span className="font-medium text-[#171717]">{email}</span>.
              Enter the 6-digit code from your authenticator app.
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
                className="text-center text-[12.5px] font-medium text-[#525252] hover:text-[#171717] cursor-pointer"
              >
                Use a different account
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="space-y-[10px]">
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
                className="h-[46px] rounded-[10px] border-[1.5px] border-[#d5dad2] pl-[46px] pr-[16px] text-[15px] font-medium placeholder:text-[#8a938b]"
                leftElement={<img src="/figma-auth/icon-mail.svg" alt="" className="ml-1 h-5 w-5 dark:invert" />}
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
                className="h-[46px] rounded-[10px] border-[1.5px] border-[#d5dad2] pl-[46px] pr-[52px] text-[15px] font-medium placeholder:text-[#8a938b]"
                leftElement={<img src="/figma-auth/icon-lock.svg" alt="" className="ml-1 h-5 w-5 dark:invert" />}
                rightElement={
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="mr-0.5 flex h-[38px] w-[38px] items-center justify-center rounded-[8px] text-[#737373] transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:text-[#171717] focus-visible:outline-2 focus-visible:outline-[#171717] cursor-pointer"
                  >
                    {showPassword ? (
                      <EyeOff className="h-5 w-5" strokeWidth={1.5} />
                    ) : (
                      <img src="/figma-auth/icon-eye.svg" alt="" className="h-[22px] w-[22px] dark:invert" />
                    )}
                  </button>
                }
              />
            </div>

            <div className="mt-[10px] flex flex-wrap items-center justify-between gap-2 py-[2px]">
              <label className="inline-flex cursor-pointer items-center gap-[10px] select-none">
                <span className="relative flex h-[20px] w-[20px] items-center justify-center">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="peer sr-only"
                  />
                  <span className="flex h-[20px] w-[20px] items-center justify-center rounded-[2.5px] border border-[#767676] bg-white transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] peer-checked:border-[#65a30d] peer-checked:bg-[#65a30d] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#65a30d]">
                    {rememberMe && <Check className="h-3.5 w-3.5 text-white" strokeWidth={2.2} />}
                  </span>
                </span>
                <span className="text-[15.5px] font-normal leading-[normal] text-[#0e1a12]">
                  Remember me
                </span>
              </label>

              <Link
                href="/forgot-password"
                className="text-[15px] font-bold text-[#2f6b12] underline underline-offset-2 hover:opacity-85"
              >
                Forgot password?
              </Link>
            </div>

            <div className="mt-[10px] space-y-[10px]">
              <Button
                type="submit"
                variant="primary"
                fullWidth
                loading={submitting}
                className="h-[48px] rounded-[10px] bg-[#cff104] text-[18px] font-extrabold text-[#0e1a12] hover:bg-[#c2e303]"
              >
                Sign in
              </Button>

              <button
                type="button"
                onClick={() =>
                  setErrors({
                    form: 'Passkey sign-in requires a registered passkey on this device. Please sign in with your email and password.',
                  })
                }
                className="inline-flex h-[46px] w-full items-center justify-center gap-[12px] rounded-[10px] border-[1.5px] border-[#d5dad2] bg-white px-4 text-[16px] font-bold text-[#0e1a12] transition-colors hover:bg-[#f6f8f4] cursor-pointer"
              >
                <img src="/figma-auth/icon-passkey.svg" alt="" className="h-[24px] w-[24px] dark:invert" />
                <span>Use passkey instead</span>
              </button>
            </div>

            <div className="mt-[10px] flex justify-center">
              <span className="inline-flex items-center gap-[8px] rounded-full bg-[#f1f8e6] px-[16px] py-[6px] text-[14px] font-medium text-[#22301f]">
                <img src="/figma-auth/icon-mfa-shield.svg" alt="" className="h-[18px] w-[18px]" />
                MFA &amp; passkeys supported
              </span>
            </div>
          </>
        )}
      </form>

      <div className="mt-[10px] py-[2px]">
        <div className="h-px w-full bg-[#e6eae3]" />
      </div>

      <p className="mt-[8px] text-center text-[15.5px] font-normal leading-[normal] text-[#3c4a3f]">
        Don&apos;t have an account?{' '}
        <Link
          href="/signup"
          className="text-[16px] font-bold italic text-[#2f6b12] underline underline-offset-2 hover:opacity-85"
        >
          Create account
        </Link>
      </p>
    </AuthCard>
  );
}
