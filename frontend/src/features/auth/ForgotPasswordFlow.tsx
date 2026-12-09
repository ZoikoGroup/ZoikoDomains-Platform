'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Check, Eye, EyeOff } from 'lucide-react';
import {
  ForgotPasswordEmailSchema,
  OtpVerificationSchema,
  ResetPasswordSchema,
} from '@zoiko/shared';
import { AuthCard } from './AuthCard';
import { StepProgressHeader } from './StepProgressHeader';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { PasswordStrengthMeter } from '@/components/ui/PasswordStrengthMeter';
import { authAdapter } from '@/lib/auth-adapter';

type ResetStage = 'email' | 'otp' | 'password' | 'done';

const STAGE_TO_STEP: Record<ResetStage, number> = {
  email: 1,
  otp: 2,
  password: 3,
  done: 3,
};

const STEP_LABELS: Record<ResetStage, string> = {
  email: 'Reset password',
  otp: 'Verify email',
  password: 'New password',
  done: 'Complete',
};

const PREV_STAGE: Record<ResetStage, ResetStage | null> = {
  email: null,
  otp: 'email',
  password: 'otp',
  done: null,
};

export function ForgotPasswordFlow() {
  const [stage, setStage] = useState<ResetStage>('email');
  const [navDirection, setNavDirection] = useState<'none' | 'forward' | 'back'>('none');
  const historyDepthRef = useRef(0);
  const [submitting, setSubmitting] = useState(false);

  // Step 1: Email
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState<string | undefined>();

  // Step 2: OTP
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [otpPreviewHint, setOtpPreviewHint] = useState('');
  const [otpError, setOtpError] = useState<string | undefined>();
  const [resendSeconds, setResendSeconds] = useState(30);
  const otpRefs = useRef<Array<HTMLInputElement | null>>([]);

  // Step 3: New password
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [passwordErrors, setPasswordErrors] = useState<{
    password?: string;
    confirmPassword?: string;
    form?: string;
  }>({});

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.history.replaceState({ resetStage: 'email' }, '');

    const onPopState = (event: PopStateEvent) => {
      const next = event.state?.resetStage as ResetStage | undefined;
      if (next && next in STAGE_TO_STEP) {
        historyDepthRef.current = Math.max(0, historyDepthRef.current - 1);
        setNavDirection('back');
        setStage(next);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (stage !== 'otp' || resendSeconds <= 0) return;
    const id = window.setTimeout(() => setResendSeconds((s) => s - 1), 1000);
    return () => window.clearTimeout(id);
  }, [stage, resendSeconds]);

  function goToStage(next: ResetStage) {
    setNavDirection('forward');
    setStage(next);
    if (typeof window !== 'undefined') {
      historyDepthRef.current += 1;
      window.history.pushState({ resetStage: next }, '');
    }
  }

  function handleBack() {
    const prev = PREV_STAGE[stage];
    if (!prev) return;
    if (typeof window !== 'undefined' && historyDepthRef.current > 0) {
      window.history.back();
      return;
    }
    setNavDirection('back');
    setStage(prev);
  }

  async function handleEmailSubmit(e: React.FormEvent) {
    e.preventDefault();
    setEmailError(undefined);
    const parsed = ForgotPasswordEmailSchema.safeParse({ email });
    if (!parsed.success) {
      setEmailError(parsed.error.issues[0]?.message ?? 'Enter a valid email address');
      return;
    }

    setSubmitting(true);
    try {
      const res = await authAdapter.sendPasswordResetOtp(parsed.data.email);
      setOtpPreviewHint(res.devPreviewCode ?? '');
      setOtpDigits(['', '', '', '', '', '']);
      setOtpError(undefined);
      setResendSeconds(30);
      goToStage('otp');
      window.setTimeout(() => otpRefs.current[0]?.focus(), 50);
    } catch (err) {
      setEmailError(err instanceof Error ? err.message : 'Unable to send verification code');
    } finally {
      setSubmitting(false);
    }
  }

  async function verifyResetOtpCode(code: string) {
    if (submitting) return;
    setOtpError(undefined);
    const parsed = OtpVerificationSchema.safeParse({ code });
    if (!parsed.success) {
      setOtpError(parsed.error.issues[0]?.message ?? 'Enter the 6-digit code');
      return;
    }

    setSubmitting(true);
    try {
      await authAdapter.verifyPasswordResetOtp(email, parsed.data.code);
      setPasswordErrors({});
      goToStage('password');
    } catch (err) {
      setOtpError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setSubmitting(false);
    }
  }

  function handleOtpChange(index: number, raw: string) {
    const clean = raw.replace(/\D/g, '');
    if (clean.length > 1) {
      const next = [...otpDigits];
      for (let i = 0; i < 6; i++) {
        next[i] = clean[i] ?? '';
      }
      setOtpDigits(next);
      if (otpError) setOtpError(undefined);
      const focusIdx = Math.min(clean.length, 5);
      otpRefs.current[focusIdx]?.focus();
      if (next.every((d) => d.length === 1)) {
        void verifyResetOtpCode(next.join(''));
      }
      return;
    }

    const next = [...otpDigits];
    next[index] = clean;
    setOtpDigits(next);
    if (otpError) setOtpError(undefined);
    if (clean && index < 5) {
      otpRefs.current[index + 1]?.focus();
    }
    if (next.every((d) => d.length === 1)) {
      void verifyResetOtpCode(next.join(''));
    }
  }

  function handleOtpKeyDown(index: number, e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Backspace' && !otpDigits[index] && index > 0) {
      otpRefs.current[index - 1]?.focus();
    }
  }

  async function handleResendOtp() {
    if (resendSeconds > 0) return;
    const res = await authAdapter.sendPasswordResetOtp(email);
    setOtpPreviewHint(res.devPreviewCode ?? '');
    setOtpError(undefined);
    setResendSeconds(30);
  }

  async function handleOtpSubmit(e: React.FormEvent) {
    e.preventDefault();
    await verifyResetOtpCode(otpDigits.join(''));
  }

  async function handleResetSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPasswordErrors({});
    const parsed = ResetPasswordSchema.safeParse({ password, confirmPassword });
    if (!parsed.success) {
      const next: { password?: string; confirmPassword?: string } = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (key === 'password' && !next.password) next.password = issue.message;
        if (key === 'confirmPassword' && !next.confirmPassword) next.confirmPassword = issue.message;
      }
      setPasswordErrors(next);
      return;
    }

    setSubmitting(true);
    try {
      await authAdapter.resetPassword(
        email,
        otpDigits.join(''),
        parsed.data.password,
        parsed.data.confirmPassword,
      );
      goToStage('done');
    } catch (err) {
      setPasswordErrors({
        form: err instanceof Error ? err.message : 'Unable to update password right now',
      });
    } finally {
      setSubmitting(false);
    }
  }

  const currentStep = STAGE_TO_STEP[stage];
  const stepMotionClass =
    navDirection === 'forward'
      ? 'animate-step-forward'
      : navDirection === 'back'
        ? 'animate-step-back'
        : '';

  return (
    <AuthCard>
      <StepProgressHeader
        label={STEP_LABELS[stage]}
        step={currentStep}
        totalSteps={3}
        onBack={PREV_STAGE[stage] ? handleBack : undefined}
        backLinkHref={stage === 'email' ? '/login' : undefined}
        backLinkLabel="Sign in"
      />

      <div key={stage} className={stepMotionClass}>
        {/* STEP 1: Enter email */}
        {stage === 'email' && (
          <form onSubmit={handleEmailSubmit} noValidate>
            <h1 className="text-[28px] font-extrabold leading-[1.12] tracking-[-0.02em] text-[#0e1a12] sm:text-[32px]">
              Reset password
            </h1>
            <p className="mt-1 text-[13px] leading-[18px] text-[#525252]">
              Enter your email address and we will send a verification code
            </p>

            <div className="mt-5">
              <Input
                label="Email"
                type="email"
                name="email"
                autoComplete="email"
                placeholder="name@company.com"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (emailError) setEmailError(undefined);
                }}
                error={emailError}
              />
            </div>

            <div className="mt-5">
              <Button type="submit" variant="primary" fullWidth loading={submitting} loadingText="Sending code" className="font-bold">
                Send reset code
              </Button>
            </div>

            <p className="mt-4 text-center text-[13px] leading-[18px] text-[#525252]">
              Remembered your password?{' '}
              <Link
                href="/login"
                className="font-bold italic text-[#4d7c0f] underline-offset-4 hover:underline"
              >
                Sign in
              </Link>
            </p>
          </form>
        )}

        {/* STEP 2: Verify OTP */}
        {stage === 'otp' && (
          <form onSubmit={handleOtpSubmit} noValidate>
            <h1 className="text-[28px] font-extrabold leading-[1.12] tracking-[-0.02em] text-[#0e1a12] sm:text-[32px]">
              Enter verification code
            </h1>
            <p className="mt-1 text-[13px] leading-[18px] text-[#525252]">
              Enter the 6-digit code sent to{' '}
              <span className="font-medium text-[#171717]">{email}</span>
            </p>

            <div className="mt-5">
              <div
                className="grid grid-cols-6 gap-2"
                role="group"
                aria-label="6-digit reset verification code"
              >
                {otpDigits.map((digit, index) => (
                  <input
                    key={index}
                    ref={(el) => {
                      otpRefs.current[index] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    autoComplete={index === 0 ? 'one-time-code' : 'off'}
                    maxLength={6}
                    aria-label={`Digit ${index + 1}`}
                    value={digit}
                    onChange={(e) => handleOtpChange(index, e.target.value)}
                    onKeyDown={(e) => handleOtpKeyDown(index, e)}
                    className={`h-11 w-full rounded-[6px] border bg-white text-center font-[family-name:var(--font-mono)] text-[18px] font-medium tabular-nums text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-[border-color,box-shadow] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] focus:outline-none ${
                      otpError
                        ? 'border-[#dc2626] focus:border-[#dc2626] focus:ring-2 focus:ring-[#dc2626]/10'
                        : 'border-[#e5e5e5] hover:border-[#d4d4d4] focus:border-[#171717] focus:ring-2 focus:ring-[#171717]/8'
                    }`}
                  />
                ))}
              </div>

              {otpError && (
                <p role="alert" className="mt-2 text-[12px] leading-[16px] text-[#dc2626]">
                  {otpError}
                </p>
              )}

              {otpPreviewHint ? (
                <div className="mt-4 rounded-[6px] border border-[#e5e5e5] bg-[#f4f4f5] px-3 py-2 text-[12px] leading-[18px] text-[#525252]">
                  Development code:{' '}
                  <span className="font-[family-name:var(--font-mono)] font-medium tabular-nums text-[#171717]">
                    {otpPreviewHint}
                  </span>
                </div>
              ) : null}

              <div className="mt-4 flex items-center justify-between text-[13px] leading-[20px]">
                <button
                  type="button"
                  onClick={handleBack}
                  className="text-[#525252] transition-colors duration-150 hover:text-[#171717] cursor-pointer"
                >
                  Change email
                </button>
                <button
                  type="button"
                  disabled={resendSeconds > 0}
                  onClick={handleResendOtp}
                  className={`font-medium transition-colors duration-150 ${
                    resendSeconds > 0
                      ? 'cursor-default text-[#737373]'
                      : 'cursor-pointer text-[#171717] hover:underline'
                  }`}
                >
                  {resendSeconds > 0 ? `Resend in ${resendSeconds}s` : 'Resend code'}
                </button>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-3">
              <Button type="button" variant="secondary" onClick={handleBack}>
                Back
              </Button>
              <Button type="submit" variant="primary" loading={submitting} loadingText="Verifying">
                Verify code
              </Button>
            </div>
          </form>
        )}

        {/* STEP 3: New password */}
        {stage === 'password' && (
          <form onSubmit={handleResetSubmit} noValidate>
            <h1 className="text-[28px] font-extrabold leading-[1.12] tracking-[-0.02em] text-[#0e1a12] sm:text-[32px]">
              Choose a new password
            </h1>
            <p className="mt-1 text-[13px] leading-[18px] text-[#525252]">
              Set a new password for <span className="font-medium text-[#171717]">{email}</span>
            </p>

            {passwordErrors.form && (
              <div
                role="alert"
                className="mt-4 rounded-[6px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-3 py-2 text-[13px] leading-[20px] text-[#dc2626]"
              >
                {passwordErrors.form}
              </div>
            )}

            <div className="mt-4 space-y-3.5">
              <div>
                <Input
                  label="New password"
                  type={showPassword ? 'text' : 'password'}
                  name="password"
                  autoComplete="new-password"
                  placeholder="New password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (passwordErrors.password || passwordErrors.form) {
                      setPasswordErrors((prev) => ({ ...prev, password: undefined, form: undefined }));
                    }
                  }}
                  error={passwordErrors.password}
                  rightElement={
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="flex h-7 w-7 items-center justify-center rounded-[4px] text-[#737373] transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:text-[#171717] focus-visible:outline-2 focus-visible:outline-[#171717] cursor-pointer"
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" strokeWidth={1.5} />
                      ) : (
                        <Eye className="h-4 w-4" strokeWidth={1.5} />
                      )}
                    </button>
                  }
                />

                <PasswordStrengthMeter password={password} />
              </div>

              <Input
                label="Confirm password"
                type={showConfirm ? 'text' : 'password'}
                name="confirmPassword"
                autoComplete="new-password"
                placeholder="Confirm password"
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  if (passwordErrors.confirmPassword || passwordErrors.form) {
                    setPasswordErrors((prev) => ({ ...prev, confirmPassword: undefined, form: undefined }));
                  }
                }}
                error={passwordErrors.confirmPassword}
                rightElement={
                  <button
                    type="button"
                    onClick={() => setShowConfirm((prev) => !prev)}
                    aria-label={showConfirm ? 'Hide confirmation password' : 'Show confirmation password'}
                    className="flex h-7 w-7 items-center justify-center rounded-[4px] text-[#737373] transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:text-[#171717] focus-visible:outline-2 focus-visible:outline-[#171717] cursor-pointer"
                  >
                    {showConfirm ? (
                      <EyeOff className="h-4 w-4" strokeWidth={1.5} />
                    ) : (
                      <Eye className="h-4 w-4" strokeWidth={1.5} />
                    )}
                  </button>
                }
              />
            </div>

            <div className="mt-5 grid grid-cols-2 gap-3">
              <Button type="button" variant="secondary" onClick={handleBack}>
                Back
              </Button>
              <Button type="submit" variant="primary" loading={submitting} loadingText="Updating">
                Update password
              </Button>
            </div>
          </form>
        )}

        {/* Confirmation */}
        {stage === 'done' && (
          <div>
            <div className="mb-3 inline-flex h-9 w-9 items-center justify-center rounded-[6px] border border-[#e5e5e5] bg-[#f4f4f5] text-[#16a34a]">
              <Check className="h-4 w-4" strokeWidth={2} />
            </div>
            <h1 className="text-[28px] font-extrabold leading-[1.12] tracking-[-0.02em] text-[#0e1a12] sm:text-[32px]">
              Password updated
            </h1>
            <p className="mt-1.5 text-[13px] leading-[18px] text-[#525252]">
              Your password for <span className="font-medium text-[#171717]">{email}</span> has been reset. You can sign in now.
            </p>

            <div className="mt-5">
              <Link
                href="/login"
                className="inline-flex h-10 w-full items-center justify-center rounded-[6px] bg-[#D8EC36] px-4 text-[14px] font-medium leading-none font-semibold text-[#181a15] transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-[#cbe028] active:scale-[0.99]"
              >
                Back to sign in
              </Link>
            </div>
          </div>
        )}
      </div>
    </AuthCard>
  );
}
