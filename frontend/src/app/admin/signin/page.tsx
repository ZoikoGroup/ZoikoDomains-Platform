'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { BrandMark } from '@/components/ui/BrandMark';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { adminSignIn } from '@/lib/admin-api';
import { authAdapter } from '@/lib/auth-adapter';

export default function AdminSignInPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void authAdapter.getSession().then((session) => {
      if (!active) return;
      if (session?.emailVerified && session.role === 'admin' && session.twoFactorEnabled) {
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
    setLoading(true);
    try {
      await adminSignIn(email.trim(), password, rememberMe);
      router.replace('/admin');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f1f2f4] px-4 py-12">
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
            Authorized administrator accounts only. Standard customer accounts cannot sign in here.
          </p>
        </div>

        {error && (
          <div className="mt-5 rounded-[8px] border border-[#fecaca] bg-[#fef2f2] px-3.5 py-2.5 text-[13px] text-[#b91c1c]">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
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
        </form>
      </div>
    </main>
  );
}
