'use client';

import React, { useCallback, useRef, useState } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import type { AuthUser, StepUpMethod } from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { authAdapter } from '@/lib/auth-adapter';

interface EnsureOptions {
  /**
   * Require the step-up to be at most this many seconds old. Domain transfers use 300
   * (5 minutes) — a stricter, fresher check than the default step-up window.
   */
  maxAgeSec?: number;
}

interface UseStepUpResult {
  /**
   * Run `action` only after the user has a valid (optionally fresh) step-up verification.
   * If already verified, `action` runs immediately; otherwise the modal opens and `action`
   * runs once verification succeeds.
   */
  ensureStepUp: (reason: string, action: () => void, options?: EnsureOptions) => void;
  /** Render this somewhere in your page tree so the verification modal can appear. */
  stepUpModal: React.ReactNode;
}

/**
 * Reusable "Verify it's you" (step-up) gate. Wrap any sensitive action — domain transfers,
 * auth-code reveal, etc. — so the user is prompted for a 6-digit email OTP or authenticator
 * code before it runs. Mirrors the flow on the account page.
 */
export function useStepUp(user: AuthUser): UseStepUpResult {
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<StepUpMethod>(user.totpConfigured ? 'totp' : 'email_otp');
  const [code, setCode] = useState('');
  const [reason, setReason] = useState('performing a sensitive action');
  const [previewCode, setPreviewCode] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pendingActionRef = useRef<(() => void) | null>(null);

  const sendEmailCode = useCallback(async () => {
    setSending(true);
    setError(null);
    try {
      const res = await authAdapter.requestStepUpOtp();
      setPreviewCode(res.devPreviewCode ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send verification code.');
    } finally {
      setSending(false);
    }
  }, []);

  const openPrompt = useCallback(
    (nextReason: string, onVerified: () => void) => {
      pendingActionRef.current = onVerified;
      setReason(nextReason);
      setCode('');
      setError(null);
      setPreviewCode(null);
      const defaultMethod: StepUpMethod = user.totpConfigured ? 'totp' : 'email_otp';
      setMethod(defaultMethod);
      setOpen(true);
      if (defaultMethod === 'email_otp') void sendEmailCode();
    },
    [user.totpConfigured, sendEmailCode],
  );

  const ensureStepUp = useCallback(
    (nextReason: string, action: () => void, options?: EnsureOptions) => {
      // Ask the server: it alone knows whether the verification cookie is still valid and
      // fresh enough (it expires, and is lost on backend restart), so local state can be stale.
      void authAdapter
        .getStepUpStatus(options?.maxAgeSec)
        .then((status) => {
          if (status.verified) action();
          else openPrompt(nextReason, action);
        })
        .catch(() => openPrompt(nextReason, action));
    },
    [openPrompt],
  );

  const close = useCallback(() => {
    setOpen(false);
    pendingActionRef.current = null;
  }, []);

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    const clean = code.replace(/\D/g, '');
    if (clean.length !== 6) {
      setError('Enter the 6-digit verification code.');
      return;
    }
    setVerifying(true);
    setError(null);
    try {
      await authAdapter.verifyStepUp(method, clean);
      setOpen(false);
      setCode('');
      const next = pendingActionRef.current;
      pendingActionRef.current = null;
      if (next) next();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid verification code.');
    } finally {
      setVerifying(false);
    }
  }

  const stepUpModal = open ? (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="stepup-verify-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
    >
      <div className="max-h-[90vh] w-full max-w-[440px] overflow-y-auto rounded-[14px] border border-[#e5e5e5] bg-white p-5 shadow-xl sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-[9px] bg-[#ecfccb] text-[#4d7c0f]">
              <ShieldCheck className="h-5 w-5" strokeWidth={2} />
            </div>
            <div>
              <h3 id="stepup-verify-title" className="text-[16px] font-semibold text-[#171717]">
                Verify it&apos;s you
              </h3>
              <p className="text-[12.5px] text-[#737373]">Required before {reason}.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label="Close verification dialog"
            className="rounded-[6px] p-1 text-[#737373] hover:bg-[#f4f4f5] hover:text-[#171717] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4">
          <div className="text-[12px] font-medium text-[#525252]">Choose a verification method</div>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => {
                setMethod('email_otp');
                setCode('');
                setError(null);
                void sendEmailCode();
              }}
              className={`rounded-[10px] border p-3 text-left transition-colors cursor-pointer ${
                method === 'email_otp'
                  ? 'border-[#65a30d] bg-[#f4f9ec]'
                  : 'border-[#e5e5e5] bg-white hover:border-[#d4d4d8]'
              }`}
            >
              <div className="text-[13px] font-semibold text-[#171717]">Email OTP</div>
              <div className="mt-0.5 truncate text-[11.5px] text-[#737373]">{user.email}</div>
            </button>

            {user.totpConfigured && (
              <button
                type="button"
                onClick={() => {
                  setMethod('totp');
                  setCode('');
                  setError(null);
                }}
                className={`rounded-[10px] border p-3 text-left transition-colors cursor-pointer ${
                  method === 'totp'
                    ? 'border-[#65a30d] bg-[#f4f9ec]'
                    : 'border-[#e5e5e5] bg-white hover:border-[#d4d4d8]'
                }`}
              >
                <div className="text-[13px] font-semibold text-[#171717]">Authenticator App</div>
                <div className="mt-0.5 text-[11.5px] text-[#737373]">6-digit TOTP code</div>
              </button>
            )}
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-3 rounded-[8px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-3 py-2 text-[12.5px] text-[#dc2626]"
          >
            {error}
          </div>
        )}

        {previewCode && method === 'email_otp' && (
          <div className="mt-3 rounded-[8px] border border-[#d9f99d] bg-[#f7fee7] px-3 py-2 text-[12px] text-[#3f6212]">
            Dev preview OTP:{' '}
            <span className="font-[family-name:var(--font-mono)] font-semibold">{previewCode}</span>
          </div>
        )}

        <form onSubmit={(e) => void handleVerify(e)} className="mt-4 space-y-3.5">
          <Input
            label={method === 'totp' ? '6-digit authenticator code' : '6-digit email verification code'}
            type="text"
            inputMode="numeric"
            maxLength={6}
            placeholder="123456"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {method === 'email_otp' ? (
              <button
                type="button"
                disabled={sending}
                onClick={() => void sendEmailCode()}
                className="text-[12.5px] font-medium text-[#4d7c0f] hover:underline disabled:opacity-50 cursor-pointer"
              >
                {sending ? 'Sending code...' : 'Resend email code'}
              </button>
            ) : (
              <span className="text-[12px] text-[#737373]">Enter code from your authenticator app</span>
            )}

            <div className="flex items-center gap-2">
              <Button type="button" variant="secondary" onClick={close}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={verifying} loadingText="Verifying">
                Verify &amp; continue
              </Button>
            </div>
          </div>
        </form>
      </div>
    </div>
  ) : null;

  return { ensureStepUp, stepUpModal };
}
