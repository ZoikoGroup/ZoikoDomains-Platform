import type { Metadata } from 'next';
import React from 'react';
import { AuthPageShell } from '@/features/auth/AuthPageShell';
import { SignupFlow } from '@/features/auth/SignupFlow';

export const metadata: Metadata = {
  title: 'Zoiko Domains — Create account',
};

export default function SignupPage() {
  return (
    <AuthPageShell>
      <SignupFlow />
    </AuthPageShell>
  );
}
