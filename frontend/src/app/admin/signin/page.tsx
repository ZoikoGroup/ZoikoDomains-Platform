'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { BrandMark } from '@/components/ui/BrandMark';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { adminSignIn, verifyAdminTwoFactor } from '@/lib/admin-api';
import { authAdapter } from '@/lib/auth-adapter';

export default function AdminSignInPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState('');

  useEffect(() => {
    let active = true;
    void authAdapter.getSession().then((session) => {
      if (!active) return;
      if (session?.emailVerified && session.role === 'admin') {
        router.replace('/admin');
      }
    });
    return () => {
      active = false;
    };
  }, [router]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (challengeToken) {
      const clean = totpCode.replace(/\D/g, '');
      if (clean.length !== 6) {
        setError('Enter the 6-digit code from your authenticator app');
        return;
      }
      setLoading(true);
      try {
        await verifyAdminTwoFactor(challengeToken, clean);
        router.replace('/admin');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Invalid authenticator code');
      } finally {
        setLoading(false);
      }
      return;
    }

    setLoading(true);
    try {
      const result = await adminSignIn(email.trim(), password, rememberMe);
      if ('requiresTwoFactor' in result && result.requiresTwoFactor) {
        setChallengeToken(result.challengeToken);
        setTotpCode('');
        return;
      }
      router.replace('/admin');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main data-no-ui-zoom className="flex min-h-screen items-center justify-center bg-[#f1f2f4] px-4 py-12">
      <div className="w-full max-w-[420px] rounded-[12px] border border-[#e5e5e5] bg-white p-8 shadow-[0_1px_3px_rgba(0,0,0,0.04)]">
        <div className="flex flex-col items-start">
          <BrandMark size="md" />
          <div className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[#e6f5f4] px-2.5 py-1 text-[11.5px] font-semibold text-[#0a7c78]">
            <ShieldCheck className="h-3.5 w-3.5" />
            Administrator Sign In
          </div>
          <h1 className="mt-3 text-[22px] font-semibold tracking-[-0.02em] text-[#171717]">
            Zoiko Domains Admin Console
          </h1>
          <p className="mt-1 text-[13.5px] text-[#525252]">
            Authorized administrator accounts only.
          </p>
        </div>

        {error && (
          <div className="mt-5 rounded-[8px] border border-[#fecaca] bg-[#fef2f2] px-3.5 py-2.5 text-[13px] text-[#b91c1c]">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {challengeToken ? (
            <>
              <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] px-3.5 py-2.5 text-[12.5px] text-[#525252]">
                Enter the 6-digit code from your authenticator app for{' '}
                <span className="font-medium text-[#171717]">{email}</span>.
              </div>
              <Input
                label="Authenticator Code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                required
                placeholder="123456"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              />
              <Button type="submit" fullWidth loading={loading} loadingText="Verifying code">
                Verify &amp; Enter Admin Console
              </Button>
              <button
                type="button"
                onClick={() => {
                  setChallengeToken(null);
                  setTotpCode('');
                  setError(null);
                }}
                className="block w-full text-center text-[12.5px] font-medium text-[#525252] hover:text-[#171717] cursor-pointer"
              >
                Back to administrator sign in
              </button>
            </>
          ) : (
            <>
              <Input
                label="Administrator Email"
                type="email"
                autoComplete="username"
                required
                placeholder="admin@zoikodomains.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />

              <Input
                label="Password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                required
                placeholder="Enter administrator password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                rightElement={
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="text-[#737373] hover:text-[#171717] cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                }
              />

              <label className="flex cursor-pointer items-center gap-2 text-[13px] text-[#525252]">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="h-4 w-4 rounded border-[#d4d4d4] accent-[#0a7c78]"
                />
                Keep administrator session for 30 days
              </label>

              <Button type="submit" fullWidth loading={loading} loadingText="Verifying credentials">
                Sign in to Admin Console
              </Button>

              {/* Temporary: lets the first administrators create their accounts. */}
              <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] px-3.5 py-3 text-[12.5px] text-[#525252]">
                <p className="font-semibold text-[#171717]">New administrator?</p>
                <p className="mt-1">
                  Create an account with your <span className="font-medium text-[#171717]">@zoikodomains.com</span> email and verify it.
                  Then sign in here: the account becomes an administrator.
                </p>
                <Link href="/signup" className="mt-2 inline-block font-semibold text-[#0a7c78] hover:underline">
                  Create administrator account →
                </Link>
              </div>
            </>
          )}
        </form>
      </div>
    </main>
  );
}
