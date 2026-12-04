'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, Eye, EyeOff } from 'lucide-react';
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

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrors({});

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
      const user = await authAdapter.signInWithPassword(parsed.data);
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
    <AuthCard maxWidthClass="max-w-[404px]">
      <div>
        <h1 className="text-[22px] font-medium leading-[1.2] tracking-[-0.015em] text-[#171717]">
          Sign in
        </h1>
        <p className="mt-1 text-[13.5px] leading-[20px] text-[#525252]">
          Manage domains, DNS records, and renewals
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

      <form onSubmit={handleSubmit} noValidate className="mt-4">
        <div className="space-y-3.5">
          <Input
            label="Email"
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
          />

          <Input
            label="Password"
            labelRight={
              <Link
                href="/forgot-password"
                className="text-[12.5px] font-medium leading-[16px] text-[#0a6662] transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:text-[#085350]"
              >
                Forgot password?
              </Link>
            }
            type={showPassword ? 'text' : 'password'}
            name="password"
            autoComplete="current-password"
            placeholder="Password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (errors.password || errors.form) {
                setErrors((prev) => ({ ...prev, password: undefined, form: undefined }));
              }
            }}
            error={errors.password}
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
        </div>

        <div className="mt-3.5 flex items-center">
          <label className="inline-flex cursor-pointer items-center gap-2 select-none">
            <span className="relative flex h-4 w-4 items-center justify-center">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="peer sr-only"
              />
              <span className="flex h-4 w-4 items-center justify-center rounded-[4px] border border-[#d4d4d4] bg-white transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] peer-checked:border-[#0a7c78] peer-checked:bg-[#0a7c78] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#0a7c78]">
                {rememberMe && <Check className="h-3 w-3 text-white" strokeWidth={2} />}
              </span>
            </span>
            <span className="text-[13px] leading-[20px] text-[#525252]">
              Remember me
            </span>
          </label>
        </div>

        <div className="mt-4">
          <Button type="submit" variant="primary" fullWidth loading={submitting}>
            Sign in
          </Button>
        </div>
      </form>

      <p className="mt-5 text-center text-[13px] leading-[20px] text-[#525252]">
        Don&apos;t have an account?{' '}
        <Link
          href="/signup"
          className="font-semibold text-[#0a6662] underline-offset-4 hover:underline"
        >
          Sign up
        </Link>
      </p>
    </AuthCard>
  );
}
