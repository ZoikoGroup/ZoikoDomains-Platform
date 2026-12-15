'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { SignupProfileSchema, type AuthUser, type SignupProfileInput } from '@zoiko/shared';
import { AuthCard } from './AuthCard';
import { Button } from '@/components/ui/Button';
import { authAdapter } from '@/lib/auth-adapter';
import {
  ContactProfileFields,
  INITIAL_CONTACT_PROFILE,
  type ContactProfileDraft,
} from './ContactProfileFields';
import { StepProgressHeader } from './StepProgressHeader';
import { TwoFactorStep } from './TwoFactorStep';

type OnboardingStage = 'details' | '2fa-choice' | '2fa-verify';

const STAGE_TO_STEP: Record<OnboardingStage, 1 | 2> = {
  details: 1,
  '2fa-choice': 2,
  '2fa-verify': 2,
};

const STEP_LABELS: Record<1 | 2, string> = {
  1: 'Contact details',
  2: 'Security',
};

const PREV_STAGE: Record<OnboardingStage, OnboardingStage | null> = {
  details: null,
  '2fa-choice': 'details',
  '2fa-verify': '2fa-choice',
};

function providerLabel(provider: AuthUser['authProvider']): string {
  if (provider === 'google') return 'Google';
  if (provider === 'github') return 'GitHub';
  return 'Zoiko iD';
}

export function OnboardingFlow() {
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [checked, setChecked] = useState(false);

  const [stage, setStage] = useState<OnboardingStage>('details');
  const [navDirection, setNavDirection] = useState<'none' | 'forward' | 'back'>('none');
  const historyDepthRef = useRef(0);
  const [submitting, setSubmitting] = useState(false);

  const [profile, setProfile] = useState<ContactProfileDraft>(INITIAL_CONTACT_PROFILE);
  const [profileErrors, setProfileErrors] = useState<Record<string, string>>({});
  const [twoFactorMethod, setTwoFactorMethod] = useState<'authenticator' | 'email'>('authenticator');

  useEffect(() => {
    let active = true;
    void authAdapter.getSession().then((session) => {
      if (!active) return;
      if (!session) {
        router.replace('/login');
        return;
      }
      if (session.onboardingCompleted) {
        router.replace('/overview');
        return;
      }
      setUser(session);
      setChecked(true);
    });
    return () => {
      active = false;
    };
  }, [router]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.history.replaceState({ onboardingStage: 'details' }, '');

    const onPopState = (event: PopStateEvent) => {
      const next = event.state?.onboardingStage as OnboardingStage | undefined;
      if (next && next in STAGE_TO_STEP) {
        historyDepthRef.current = Math.max(0, historyDepthRef.current - 1);
        setNavDirection('back');
        setStage(next);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  function goToStage(next: OnboardingStage) {
    setNavDirection('forward');
    setStage(next);
    if (typeof window !== 'undefined') {
      historyDepthRef.current += 1;
      window.history.pushState({ onboardingStage: next }, '');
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

  function clearProfileError(field: string) {
    setProfileErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  function buildProfilePayload(): SignupProfileInput {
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

  function handleDetailsSubmit(e: React.FormEvent) {
    e.preventDefault();
    setProfileErrors({});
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
      setProfileErrors(next);
      return;
    }
    goToStage('2fa-choice');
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

  async function handleSwitchAccount() {
    await authAdapter.signOut();
    router.push('/login');
  }

  if (!checked || !user) {
    return (
      <div className="w-full max-w-[420px] text-center">
        <p className="text-[14px] text-[#525252]">Loading onboarding</p>
      </div>
    );
  }

  const step = STAGE_TO_STEP[stage];
  const stepMotionClass =
    navDirection === 'forward'
      ? 'animate-step-forward'
      : navDirection === 'back'
        ? 'animate-step-back'
        : '';

  return (
    <AuthCard maxWidthClass={step === 1 ? 'max-w-[500px]' : 'max-w-[404px]'}>
      <StepProgressHeader
        label={STEP_LABELS[step]}
        step={step}
        totalSteps={2}
        onBack={PREV_STAGE[stage] ? handleBack : undefined}
      />

        {/* Verified OAuth identity summary */}
        <div className="mb-4 flex items-center justify-between gap-3 rounded-[6px] border border-[#e5e5e5] bg-[#fafafa] px-3 py-2 text-[12px] leading-[18px]">
          <div className="min-w-0 truncate text-[#525252]">
            Signed in with <span className="font-medium text-[#171717]">{providerLabel(user.authProvider)}</span>{' '}
            as <span className="font-medium text-[#171717]">{user.email}</span>
          </div>
          <button
            type="button"
            onClick={handleSwitchAccount}
            className="shrink-0 font-medium text-[#525252] transition-colors duration-150 hover:text-[#171717] cursor-pointer"
          >
            Switch
          </button>
        </div>

      <div key={stage} className={stepMotionClass}>
        {/* STEP 1: Missing Contact & Billing Details */}
        {stage === 'details' && (
          <form onSubmit={handleDetailsSubmit} noValidate>
            <h1 className="text-[20px] font-medium leading-[1.2] tracking-[-0.015em] text-[#171717]">
              Complete your profile
            </h1>
            <p className="mt-1 text-[13px] leading-[18px] text-[#525252]">
              Add your billing and domain registrant contact details to finish setup
            </p>

            <div className="mt-4">
              <ContactProfileFields
                value={profile}
                onChange={setProfile}
                errors={profileErrors}
                onClearError={clearProfileError}
              />
            </div>

            <div className="mt-5">
              <Button type="submit" variant="primary" fullWidth>
                Continue
              </Button>
            </div>
          </form>
        )}

        {/* STEP 2: Optional 2FA Setup */}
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
