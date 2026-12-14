'use client';

import React, { useState } from 'react';
import { ArrowLeft, CheckCircle2, Eye, EyeOff, Loader2 } from 'lucide-react';
import { webmail } from '@/lib/webmail-api';

const input =
  'mt-1.5 h-10 w-full rounded-[8px] border border-[#d4d4d4] px-3 text-[14px] outline-none focus:border-[#171717]';
const primary =
  'mt-6 flex h-10 w-full items-center justify-center gap-2 rounded-[8px] bg-[#171717] text-[14px] font-semibold text-white hover:bg-[#262626] disabled:opacity-60';

/**
 * Forgot password on the webmail sign-in card: email → code (sent to the recovery email) + new password.
 * Rendered inside the sign-in card; `onDone` returns to sign-in with the address filled in.
 */
export function ForgotPassword({
  initialAddress,
  onBack,
  onDone,
}: {
  initialAddress: string;
  onBack: () => void;
  onDone: (address: string) => void;
}) {
  const [step, setStep] = useState<'address' | 'code' | 'done'>('address');
  const [address, setAddress] = useState(initialAddress);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function sendCode(e?: React.FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await webmail.forgotPassword(address.trim());
      setDevCode(r.devCode ?? null);
      setStep('code');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send the code');
    } finally {
      setBusy(false);
    }
  }

  async function reset(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password !== confirm) return setError('The two passwords do not match.');
    setBusy(true);
    try {
      await webmail.resetPassword(address.trim(), code.trim(), password);
      setStep('done');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset the password');
    } finally {
      setBusy(false);
    }
  }

  const back = (
    <button type="button" onClick={onBack} className="mt-5 inline-flex items-center gap-1.5 text-[13px] font-medium text-[#525252] hover:text-[#171717]">
      <ArrowLeft className="h-3.5 w-3.5" /> Back to sign in
    </button>
  );
  const err = error && <p className="mt-4 rounded-[8px] bg-[#fef2f2] px-3 py-2 text-[13px] text-[#b91c1c]">{error}</p>;

  if (step === 'done') {
    return (
      <div>
        <CheckCircle2 className="mt-6 h-9 w-9 text-[#65a30d]" />
        <h1 className="mt-3 text-[22px] font-semibold tracking-[-0.01em] text-[#171717]">Password changed</h1>
        <p className="mt-1 text-[13px] text-[#737373]">
          You can now sign in with your new password. Other devices were signed out of this mailbox.
        </p>
        <button type="button" onClick={() => onDone(address.trim())} className={primary}>
          Sign in
        </button>
      </div>
    );
  }

  if (step === 'address') {
    return (
      <form onSubmit={sendCode}>
        <h1 className="mt-6 text-[22px] font-semibold tracking-[-0.01em] text-[#171717]">Forgot your password?</h1>
        <p className="mt-1 text-[13px] text-[#737373]">
          Enter your mailbox address. We&apos;ll send a 6-digit code to its recovery email.
        </p>
        <label className="mt-6 block text-[13px] font-medium text-[#404040]">
          Email address
          <input type="email" required autoFocus value={address} onChange={(e) => setAddress(e.target.value)} placeholder="you@yourdomain.com" className={input} />
        </label>
        {err}
        <button type="submit" disabled={busy} className={primary}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} Send code
        </button>
        {back}
      </form>
    );
  }

  return (
    <form onSubmit={reset}>
      <h1 className="mt-6 text-[22px] font-semibold tracking-[-0.01em] text-[#171717]">Check your recovery email</h1>
      <p className="mt-1 text-[13px] text-[#737373]">
        If <span className="font-medium text-[#404040]">{address.trim()}</span> has a recovery email, a code is on its way. It
        expires in 10 minutes. No recovery email set? Ask your account owner to reset the password in Zoiko Domains → Email.
      </p>
      {devCode && (
        <p className="mt-3 rounded-[8px] bg-[#f7fee7] px-3 py-2 text-[12.5px] text-[#3f6212]">
          Local test: the code is <span className="font-mono font-semibold">{devCode}</span>
        </p>
      )}
      <label className="mt-5 block text-[13px] font-medium text-[#404040]">
        6-digit code
        <input
          inputMode="numeric"
          autoComplete="one-time-code"
          required
          autoFocus
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          className={`${input} font-mono tracking-[6px]`}
        />
      </label>
      <label className="mt-4 block text-[13px] font-medium text-[#404040]">
        New password
        <span className="relative mt-1.5 block">
          <input
            type={showPw ? 'text' : 'password'}
            autoComplete="new-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="h-10 w-full rounded-[8px] border border-[#d4d4d4] pl-3 pr-10 text-[14px] outline-none focus:border-[#171717]"
          />
          <button
            type="button"
            onClick={() => setShowPw((v) => !v)}
            aria-label={showPw ? 'Hide password' : 'Show password'}
            className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-[#737373] hover:text-[#171717]"
          >
            {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </span>
      </label>
      <label className="mt-4 block text-[13px] font-medium text-[#404040]">
        Confirm new password
        <input type={showPw ? 'text' : 'password'} autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} className={input} />
      </label>
      <p className="mt-2 text-[12px] text-[#a3a3a3]">
        At least 8 characters with an upper- and lower-case letter, a number and one of ! @ # $ % ^ &amp;
      </p>
      {err}
      <button type="submit" disabled={busy || code.length !== 6} className={primary}>
        {busy && <Loader2 className="h-4 w-4 animate-spin" />} Reset password
      </button>
      <div className="mt-4 flex items-center justify-between text-[13px]">
        <button type="button" onClick={() => void sendCode()} disabled={busy} className="font-medium text-[#525252] hover:text-[#171717] disabled:opacity-50">
          Send a new code
        </button>
      </div>
      {back}
    </form>
  );
}
