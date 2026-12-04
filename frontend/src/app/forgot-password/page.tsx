import type { Metadata } from 'next';
import React from 'react';
import { AuthPageShell } from '@/features/auth/AuthPageShell';
import { ForgotPasswordFlow } from '@/features/auth/ForgotPasswordFlow';

export const metadata: Metadata = {
  title: 'Zoiko Domains — Reset password',
};

export default function ForgotPasswordPage() {
  return (
    <AuthPageShell>
      <ForgotPasswordFlow />
    </AuthPageShell>
  );
}
