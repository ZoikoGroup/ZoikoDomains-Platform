'use client';

import React, { useCallback, useRef, useState } from 'react';
import type { StepUpMethod } from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { authAdapter } from '@/lib/auth-adapter';

/**
 * "Verify it's you" before sensitive changes (delete mailbox, cancel plan).
 * `ensure()` resolves true once the session has a fresh step-up (asking for a code if needed),
 * false if the user cancels. Render `dialog` somewhere on the page.
 */
export function useStepUp(totpConfigured: boolean) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [method, setMethod] = useState<StepUpMethod>(totpConfigured ? 'totp' : 'email_otp');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  const ensure = useCallback(async (): Promise<boolean> => {
    const status = await authAdapter.getStepUpStatus().catch(() => null);
    if (status?.verified) return true;
    const m: StepUpMethod = totpConfigured ? 'totp' : 'email_otp';
    setMethod(m);
    setCode('');
    setError(null);
    if (m === 'email_otp') await authAdapter.requestStepUpOtp().catch(() => undefined);
    setOpen(true);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, [totpConfigured]);

  const close = (ok: boolean) => {
    setOpen(false);
    resolver.current?.(ok);
    resolver.current = null;
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await authAdapter.verifyStepUp(method, code.replace(/\D/g, ''));
      close(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid verification code');
    } finally {
      setBusy(false);
    }
  }

  const dialog = open ? (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" role="dialog" aria-modal="true">
      <form onSubmit={(e) => void submit(e)} className="w-full max-w-[380px] rounded-[12px] bg-white p-6 shadow-xl">
        <h2 className="text-[16px] font-semibold text-[#171717]">Verify it&apos;s you</h2>
        <p className="mt-1 text-[13px] text-[#525252]">
          {method === 'totp'
            ? 'Enter the 6-digit code from your authenticator app.'
            : 'We emailed you a 6-digit code. Enter it to continue.'}
        </p>
        <input
          autoFocus
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          className="mt-4 h-11 w-full rounded-[8px] border border-[#d4d4d4] px-3 text-center font-mono text-[18px] tracking-[0.3em] focus:border-[#65a30d] focus:outline-none"
        />
        {error && <p className="mt-2 text-[12.5px] text-[#dc2626]">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={busy} loadingText="Checking" disabled={code.replace(/\D/g, '').length !== 6}>
            Verify
          </Button>
        </div>
      </form>
    </div>
  ) : null;

  return { ensure, dialog };
}
