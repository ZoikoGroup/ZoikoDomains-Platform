import type { Metadata } from 'next';
import React from 'react';
import { AuthPageShell } from '@/features/auth/AuthPageShell';
import { LoginForm } from '@/features/auth/LoginForm';

export const metadata: Metadata = {
  title: 'Zoiko Domains — Sign in',
};

export default function LoginPage() {
  return (
    <AuthPageShell>
      <LoginForm />
    </AuthPageShell>
  );
}
