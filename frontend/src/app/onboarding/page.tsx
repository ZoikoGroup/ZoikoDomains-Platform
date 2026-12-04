import type { Metadata } from 'next';
import React from 'react';
import { AuthPageShell } from '@/features/auth/AuthPageShell';
import { OnboardingFlow } from '@/features/auth/OnboardingFlow';

export const metadata: Metadata = {
  title: 'Zoiko Domains — Complete setup',
};

export default function OnboardingPage() {
  return (
    <AuthPageShell>
      <OnboardingFlow />
    </AuthPageShell>
  );
}
