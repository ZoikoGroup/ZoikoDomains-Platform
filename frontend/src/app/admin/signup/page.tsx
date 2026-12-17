'use client';

// Temporary admin sign-up: creates an administrator account with no email code and no 2FA.
// Remove this page once the admins are set up (and set ADMIN_SIGNUP_DOMAINS="" on the backend).
import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { BrandMark } from '@/components/ui/BrandMark';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { adminSelfSignup } from '@/lib/admin-api';

export default function AdminSignUpPage() {
  const router = useRouter();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError('Use a password of at least 8 characters.');
      return;
    }
    setLoading(true);
    try {
      await adminSelfSignup({ email: email.trim(), password, firstName, lastName });
      router.replace('/admin');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create administrator account');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main data-no-ui-zoom className="flex min-h-screen items-center justify-center bg-[#f1f2f4] px-4 py-12">
      <div className="w-full max-w-[440px] rounded-[12px] border border-[#e5e5e5] bg-white p-8 shadow-[0_1px_3px_rgba(0,0,0,0.04)]">
        <div className="flex flex-col items-start">
          <BrandMark size="md" />
          <div className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[#e6f5f4] px-2.5 py-1 text-[11.5px] font-semibold text-[#0a7c78]">
            <ShieldCheck className="h-3.5 w-3.5" />
            Create Administrator Account
          </div>
          <h1 className="mt-3 text-[22px] font-semibold tracking-[-0.02em] text-[#171717]">Set up an admin account</h1>
          <p className="mt-1 text-[13.5px] text-[#525252]">
            Use your <span className="font-medium text-[#171717]">@zoikodomains.com</span> email. The account becomes an
            administrator right away — no email code or two-factor needed.
          </p>
        </div>

        {error && (
          <div className="mt-5 rounded-[8px] border border-[#fecaca] bg-[#fef2f2] px-3.5 py-2.5 text-[13px] text-[#b91c1c]">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Input label="First name" type="text" autoComplete="given-name" value={firstName} onChange={(e) => setFirstName(e.target.value)} placeholder="Jane" />
            <Input label="Last name" type="text" autoComplete="family-name" value={lastName} onChange={(e) => setLastName(e.target.value)} placeholder="Doe" />
          </div>

          <Input
            label="Administrator Email"
            type="email"
            autoComplete="username"
            required
            placeholder="you@zoikodomains.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />

          <Input
            label="Password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            required
            placeholder="At least 8 characters"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            rightElement={
              <button
                type="button"
                onClick={() => setShowPassword((p) => !p)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="text-[#737373] hover:text-[#171717] cursor-pointer"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            }
          />

          <Button type="submit" fullWidth loading={loading} loadingText="Creating account">
            Create admin account &amp; enter console
          </Button>

          <Link href="/admin/signin" className="block text-center text-[12.5px] font-medium text-[#525252] hover:text-[#171717]">
            Already an administrator? Sign in
          </Link>
        </form>
      </div>
    </main>
  );
}
