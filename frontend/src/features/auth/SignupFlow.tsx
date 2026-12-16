'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff } from 'lucide-react';
import {
  OtpVerificationSchema,
  ResetPasswordSchema,
  SignupIdentitySchema,
  SignupProfileSchema,
  type SignupAccountInput,
  type SignupProfileInput,
} from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { PasswordStrengthMeter } from '@/components/ui/PasswordStrengthMeter';
import { authAdapter } from '@/lib/auth-adapter';
import { detectVisitorCountry } from '@/lib/geo';
import { COUNTRIES } from './countries';
import { AuthCard } from './AuthCard';
import {
  ContactProfileFields,
  INITIAL_CONTACT_PROFILE,
  type ContactProfileDraft,
} from './ContactProfileFields';
import { StepProgressHeader } from './StepProgressHeader';
import { TwoFactorStep } from './TwoFactorStep';

type StepNumber = 1 | 2 | 3 | 4 | 5;
type SignupStage = 'identity' | 'password' | 'details' | 'otp' | '2fa-choice' | '2fa-verify';

const STAGE_TO_STEP: Record<SignupStage, StepNumber> = {
  identity: 1,
  password: 2,
  details: 3,
  otp: 4,
  '2fa-choice': 5,
  '2fa-verify': 5,
};

const PREV_STAGE: Record<SignupStage, SignupStage | null> = {
  identity: null,
  password: 'identity',
  details: 'password',
  otp: 'details',
  '2fa-choice': 'otp',
  '2fa-verify': '2fa-choice',
};

const STEP_LABELS: Record<StepNumber, string> = {
  1: 'Account',
  2: 'Password',
  3: 'Contact details',
  4: 'Verify email',
  5: 'Security',
};

export function SignupFlow() {
  const router = useRouter();
  const [stage, setStage] = useState<SignupStage>('identity');
  const [navDirection, setNavDirection] = useState<'none' | 'forward' | 'back'>('none');
  const step = STAGE_TO_STEP[stage];
  const historyDepthRef = useRef(0);
  const [submitting, setSubmitting] = useState(false);

  // Step 1 state (Name & email)
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [step1Errors, setStep1Errors] = useState<Record<string, string>>({});

  // Step 2 state (Password)
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [step2Errors, setStep2Errors] = useState<Record<string, string>>({});

  // Step 3 state (ICANN / registrar registrant & billing details)
  const [profile, setProfile] = useState<ContactProfileDraft>(INITIAL_CONTACT_PROFILE);
  const [step3Errors, setStep3Errors] = useState<Record<string, string>>({});

  // Pre-select the visitor's country (from IP, else browser language); it also sets their
  // default currency at signup. Never overrides anything the visitor already entered.
  useEffect(() => {
    let active = true;
    void detectVisitorCountry().then((code) => {
      const country = code ? COUNTRIES.find((c) => c.code === code) : undefined;
      if (!active || !country) return;
      setProfile((prev) => {
        const untouched =
          prev.country === INITIAL_CONTACT_PROFILE.country && !prev.phoneNumber && !prev.city && !prev.stateRegion && !prev.postalCode;
        return untouched
          ? { ...prev, country: country.code, dialCountryCode: country.code, phoneDialCode: country.dialCode }
          : prev;
      });
    });
    return () => {
      active = false;
    };
  }, []);

  // Step 4 state (Email OTP)
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [otpPreviewHint, setOtpPreviewHint] = useState('');
  const [verifiedEmail, setVerifiedEmail] = useState<string | null>(null);
  const [otpError, setOtpError] = useState<string | undefined>();
  const [resendSeconds, setResendSeconds] = useState(30);
  const otpRefs = useRef<Array<HTMLInputElement | null>>([]);

  // Step 5 state (2FA)
  const [twoFactorMethod, setTwoFactorMethod] = useState<'authenticator' | 'email'>('authenticator');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.history.replaceState({ signupStage: 'identity' }, '');

    const onPopState = (event: PopStateEvent) => {
      const next = event.state?.signupStage as SignupStage | undefined;
      if (next && next in STAGE_TO_STEP) {
        historyDepthRef.current = Math.max(0, historyDepthRef.current - 1);
        setNavDirection('back');
        setStage(next);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  function goToStage(next: SignupStage) {
    setNavDirection('forward');
    setStage(next);
    if (typeof window !== 'undefined') {
      historyDepthRef.current += 1;
      window.history.pushState({ signupStage: next }, '');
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

  useEffect(() => {
    if (step !== 4 || resendSeconds <= 0) return;
    const id = window.setTimeout(() => setResendSeconds((s) => s - 1), 1000);
    return () => window.clearTimeout(id);
  }, [step, resendSeconds]);

  function getAccountPayload(): SignupAccountInput {
    return { firstName, lastName, email, password };
  }

  function getProfilePayload(): SignupProfileInput {
    return {
      accountType: profile.accountType,
      companyName: profile.accountType === 'business' ? profile.companyName : undefined,
      country: profile.country,
      phoneCountryCode: profile.dialCountryCode,
      phoneDialCode: profile.phoneDialCode,
      phoneNumber: profile.phoneNumber,
      addressLine1: profile.addressLine1,
      city: profile.city,
      stateRegion: profile.stateRegion,
      postalCode: profile.postalCode,
      acceptedTerms: profile.acceptedTerms as true,
    };
  }

  function clearError(setter: React.Dispatch<React.SetStateAction<Record<string, string>>>, field: string) {
    setter((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  function handleStep1Submit(e: React.FormEvent) {
    e.preventDefault();
    setStep1Errors({});
    const parsed = SignupIdentitySchema.safeParse({ firstName, lastName, email });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? 'form');
        if (!next[key]) next[key] = issue.message;
      }
      setStep1Errors(next);
      return;
    }
    goToStage('password');
  }

  function handleStep2PasswordSubmit(e: React.FormEvent) {
    e.preventDefault();
    setStep2Errors({});
    const parsed = ResetPasswordSchema.safeParse({ password, confirmPassword });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? 'form');
        if (!next[key]) next[key] = issue.message;
      }
      setStep2Errors(next);
      return;
    }
    goToStage('details');
  }

  async function handleStep3DetailsSubmit(e: React.FormEvent) {
    e.preventDefault();
    setStep3Errors({});
    const parsed = SignupProfileSchema.safeParse({
      accountType: profile.accountType,
      companyName: profile.accountType === 'business' ? profile.companyName : undefined,
      country: profile.country,
      phoneCountryCode: profile.dialCountryCode,
      phoneDialCode: profile.phoneDialCode,
      phoneNumber: profile.phoneNumber,
      addressLine1: profile.addressLine1,
      city: profile.city,
      stateRegion: profile.stateRegion,
      postalCode: profile.postalCode,
      acceptedTerms: profile.acceptedTerms,
    });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? 'form');
        if (!next[key]) next[key] = issue.message;
      }
      setStep3Errors(next);
      return;
    }

    const normalizedEmail = email.trim().toLowerCase();
    if (verifiedEmail === normalizedEmail) {
      goToStage('otp');
      return;
    }

    setSubmitting(true);
    try {
      const res = await authAdapter.startSignup({
        account: getAccountPayload(),
        profile: parsed.data,
      });
      setOtpPreviewHint(res.devPreviewCode ?? '');
      setOtpDigits(['', '', '', '', '', '']);
      setOtpError(undefined);
      setResendSeconds(30);
      goToStage('otp');
      window.setTimeout(() => otpRefs.current[0]?.focus(), 50);
    } catch (err) {
      setStep3Errors({
        form: err instanceof Error ? err.message : 'Unable to create account right now',
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function verifyOtpCode(code: string) {
    if (submitting) return;
    setOtpError(undefined);
    const parsed = OtpVerificationSchema.safeParse({ code });
    if (!parsed.success) {
      setOtpError(parsed.error.issues[0]?.message ?? 'Enter the 6-digit code');
      return;
    }

    setSubmitting(true);
    try {
      await authAdapter.verifySignupOtp(email, parsed.data.code);
      setVerifiedEmail(email.trim().toLowerCase());
      goToStage('2fa-choice');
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
        void verifyOtpCode(next.join(''));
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
      void verifyOtpCode(next.join(''));
    }
  }

  function handleOtpKeyDown(index: number, e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Backspace' && !otpDigits[index] && index > 0) {
      otpRefs.current[index - 1]?.focus();
    }
  }

  async function handleResendOtp() {
    if (resendSeconds > 0) return;
    try {
      const res = await authAdapter.resendSignupOtp(email);
      setOtpPreviewHint(res.devPreviewCode ?? '');
      setOtpError(undefined);
      setResendSeconds(30);
    } catch (err) {
      setOtpError(err instanceof Error ? err.message : 'Unable to resend verification code');
    }
  }

  async function handleStep4OtpSubmit(e: React.FormEvent) {
    e.preventDefault();
    const normalizedEmail = email.trim().toLowerCase();
    if (verifiedEmail === normalizedEmail && otpDigits.join('').length === 0) {
      goToStage('2fa-choice');
      return;
    }
    await verifyOtpCode(otpDigits.join(''));
  }

  async function finishOnboarding(twoFactorEnabled: boolean) {
    setSubmitting(true);
    try {
      await authAdapter.completeTwoFactor({
        twoFactorEnabled,
        twoFactorMethod: twoFactorEnabled ? twoFactorMethod : undefined,
      });
      router.push('/overview');
    } finally {
      setSubmitting(false);
    }
  }

  const stepMotionClass =
    navDirection === 'forward'
      ? 'animate-step-forward'
      : navDirection === 'back'
        ? 'animate-step-back'
        : '';

  return (
    <AuthCard maxWidthClass="max-w-[583px]">
      <StepProgressHeader
        label={STEP_LABELS[step]}
        step={step}
        totalSteps={5}
        onBack={stage !== 'identity' ? handleBack : undefined}
      />

      <div key={stage} className={stepMotionClass}>
      {/* STEP 1: Name and email */}
      {stage === 'identity' && (
        <form onSubmit={handleStep1Submit} noValidate>
          <h1 className="text-[28px] font-extrabold leading-[1.12] tracking-[-0.02em] text-[#0e1a12] sm:text-[32px]">
            Create account
          </h1>
          <p className="mt-1 text-[13.5px] leading-[20px] text-[#525252]">
            Start with your name and email address
          </p>

          <div className="mt-5 space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="First name"
                name="firstName"
                autoComplete="given-name"
                placeholder="Alex"
                value={firstName}
                onChange={(e) => {
                  setFirstName(e.target.value);
                  clearError(setStep1Errors, 'firstName');
                }}
                error={step1Errors.firstName}
              />
              <Input
                label="Last name"
                name="lastName"
                autoComplete="family-name"
                placeholder="Morgan"
                value={lastName}
                onChange={(e) => {
                  setLastName(e.target.value);
                  clearError(setStep1Errors, 'lastName');
                }}
                error={step1Errors.lastName}
              />
            </div>

            <Input
              label="Email"
              type="email"
              name="email"
              autoComplete="email"
              placeholder="name@company.com"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (verifiedEmail && e.target.value.trim().toLowerCase() !== verifiedEmail) {
                  setVerifiedEmail(null);
                }
                clearError(setStep1Errors, 'email');
              }}
              error={step1Errors.email}
            />
          </div>

          <div className="mt-5">
            <Button type="submit" variant="primary" fullWidth className="font-bold">
              Continue
            </Button>
          </div>

          <p className="mt-5 text-center text-[13px] leading-[20px] text-[#525252]">
            Already have an account?{' '}
            <Link
              href="/login"
              className="font-bold italic text-[#4d7c0f] underline-offset-4 hover:underline"
            >
              Sign in
            </Link>
          </p>
        </form>
      )}

      {/* STEP 2: Password */}
      {stage === 'password' && (
        <form onSubmit={handleStep2PasswordSubmit} noValidate>
          <h1 className="text-[28px] font-extrabold leading-[1.12] tracking-[-0.02em] text-[#0e1a12] sm:text-[32px]">
            Create a password
          </h1>
          <p className="mt-1 text-[13.5px] leading-[20px] text-[#525252]">
            Set a strong password for <span className="font-medium text-[#171717]">{email}</span>
          </p>

          <div className="mt-5 space-y-4">
            <div>
              <Input
                label="Password"
                type={showPassword ? 'text' : 'password'}
                name="password"
                autoComplete="new-password"
                placeholder="Password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  clearError(setStep2Errors, 'password');
                }}
                error={step2Errors.password}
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
                clearError(setStep2Errors, 'confirmPassword');
              }}
              error={step2Errors.confirmPassword}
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
            <Button type="submit" variant="primary">
              Continue
            </Button>
          </div>
        </form>
      )}

      {/* STEP 3: Profile, location, phone, address */}
      {stage === 'details' && (
        <form onSubmit={handleStep3DetailsSubmit} noValidate>
          <h1 className="text-[28px] font-extrabold leading-[1.12] tracking-[-0.02em] text-[#0e1a12] sm:text-[32px]">
            Contact and billing details
          </h1>
          <p className="mt-1 text-[13px] leading-[18px] text-[#525252]">
            Required for invoicing and domain registrant records
          </p>

          <div className="mt-3">
            {step3Errors.form && (
              <div
                role="alert"
                className="mb-3 rounded-[6px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-3 py-2 text-[13px] leading-[20px] text-[#dc2626]"
              >
                {step3Errors.form}
              </div>
            )}
            <ContactProfileFields
              value={profile}
              onChange={setProfile}
              errors={step3Errors}
              onClearError={(field) => clearError(setStep3Errors, field)}
            />
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3">
            <Button type="button" variant="secondary" onClick={handleBack}>
              Back
            </Button>
            <Button type="submit" variant="primary" loading={submitting} loadingText="Sending code">
              Verify email
            </Button>
          </div>
        </form>
      )}

      {/* STEP 4: Email OTP Verification */}
      {stage === 'otp' && (
        <form onSubmit={handleStep4OtpSubmit} noValidate>
          <h1 className="text-[28px] font-extrabold leading-[1.12] tracking-[-0.02em] text-[#0e1a12] sm:text-[32px]">
            Verify your email
          </h1>
          <p className="mt-1 text-[13px] leading-[18px] text-[#525252]">
            Enter the 6-digit code sent to{' '}
            <span className="font-medium text-[#171717]">{email}</span>
          </p>

          <div className="mt-5">
            <div
              className="grid grid-cols-6 gap-2"
              role="group"
              aria-label="6-digit email verification code"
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

            {verifiedEmail === email.trim().toLowerCase() ? (
              <div className="mt-4 rounded-[6px] border border-[#e5e5e5] bg-[#f4f4f5] px-3 py-2 text-[12px] leading-[18px] text-[#171717]">
                Email already verified for <span className="font-medium">{email}</span>
              </div>
            ) : otpPreviewHint ? (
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
                onClick={() => goToStage('identity')}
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
              {verifiedEmail === email.trim().toLowerCase() ? 'Continue' : 'Verify and continue'}
            </Button>
          </div>
        </form>
      )}

      {/* STEP 5: Optional Two-Factor Authentication */}
      {stage === '2fa-choice' && (
        <TwoFactorStep
          mode="choice"
          method={twoFactorMethod}
          onMethodChange={setTwoFactorMethod}
          phoneDisplay={`${profile.phoneDialCode} ${profile.phoneNumber}`}
          submitting={submitting}
          onContinueToVerify={() => goToStage('2fa-verify')}
          onBackFromVerify={handleBack}
          onSkip={() => finishOnboarding(false)}
          onEnableConfirm={() => finishOnboarding(true)}
        />
      )}

      {stage === '2fa-verify' && (
        <TwoFactorStep
          mode="verify"
          method={twoFactorMethod}
          onMethodChange={setTwoFactorMethod}
          phoneDisplay={`${profile.phoneDialCode} ${profile.phoneNumber}`}
          submitting={submitting}
          onContinueToVerify={() => goToStage('2fa-verify')}
          onBackFromVerify={handleBack}
          onSkip={() => finishOnboarding(false)}
          onEnableConfirm={() => finishOnboarding(true)}
        />
      )}
      </div>
    </AuthCard>
  );
}
