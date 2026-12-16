'use client';

import React, { useState } from 'react';
import { Mail, Shield } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';

const TOTP_PREVIEW_CODE = '123456';
const TOTP_SETUP_SECRET = 'JBSW Y3DP EHPK 3PXP';

interface TwoFactorStepProps {
  mode: 'choice' | 'verify';
  method: 'authenticator' | 'email';
  onMethodChange: (method: 'authenticator' | 'email') => void;
  phoneDisplay: string;
  submitting: boolean;
  onContinueToVerify: () => void;
  onBackFromVerify: () => void;
  onSkip: () => Promise<void> | void;
  onEnableConfirm: () => Promise<void> | void;
}

export function TwoFactorStep({
  mode,
  method,
  onMethodChange,
  phoneDisplay,
  submitting,
  onContinueToVerify,
  onBackFromVerify,
  onSkip,
  onEnableConfirm,
}: TwoFactorStepProps) {
  const [totpCode, setTotpCode] = useState('');
  const [error, setError] = useState<string | undefined>();

  async function verifyTotp(code: string) {
    if (submitting) return;
    setError(undefined);
    const clean = code.trim();
    if (!/^\d{6}$/.test(clean)) {
      setError('Enter the 6-digit code');
      return;
    }
    if (clean !== TOTP_PREVIEW_CODE) {
      setError(`Code does not match. Preview code is ${TOTP_PREVIEW_CODE}`);
      return;
    }
    await onEnableConfirm();
  }

  async function handleVerifySubmit(e: React.FormEvent) {
    e.preventDefault();
    await verifyTotp(totpCode);
  }

  if (mode === 'choice') {
    return (
      <div>
        <h1 className="text-[20px] font-medium leading-[1.2] tracking-[-0.015em] text-[#171717]">
          Enable two-factor authentication
        </h1>
        <p className="mt-1 text-[13px] leading-[18px] text-[#525252]">
          Require a verification code before domain transfers, DNS updates, or contact changes
        </p>

        <div className="mt-5 space-y-2.5" role="radiogroup" aria-label="Two-factor method">
          <button
            type="button"
            role="radio"
            aria-checked={method === 'authenticator'}
            onClick={() => onMethodChange('authenticator')}
            className={`flex w-full items-start gap-3 rounded-[6px] border p-3.5 text-left transition-[border-color,background-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer ${
              method === 'authenticator'
                ? 'border-[#65a30d] bg-[#65a30d]/[0.03]'
                : 'border-[#e5e5e5] bg-white hover:border-[#d4d4d4]'
            }`}
          >
            <Shield className="mt-0.5 h-4 w-4 shrink-0 text-[#525252]" strokeWidth={1.5} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[14px] font-medium text-[#171717]">
                  Authenticator app
                </span>
                <span className="font-[family-name:var(--font-mono)] text-[11px] text-[#737373]">
                  Recommended
                </span>
              </div>
              <p className="mt-0.5 text-[12px] leading-[18px] text-[#525252]">
                Use 1Password, Google Authenticator, or Authy
              </p>
            </div>
          </button>

          <button
            type="button"
            role="radio"
            aria-checked={method === 'email'}
            onClick={() => onMethodChange('email')}
            className={`flex w-full items-start gap-3 rounded-[6px] border p-3.5 text-left transition-[border-color,background-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer ${
              method === 'email'
                ? 'border-[#65a30d] bg-[#65a30d]/[0.03]'
                : 'border-[#e5e5e5] bg-white hover:border-[#d4d4d4]'
            }`}
          >
            <Mail className="mt-0.5 h-4 w-4 shrink-0 text-[#525252]" strokeWidth={1.5} />
            <div className="min-w-0 flex-1">
              <span className="block text-[14px] font-medium text-[#171717]">
                Email OTP
              </span>
              <p className="mt-0.5 text-[12px] leading-[18px] text-[#525252]">
                Send 6-digit verification codes to your verified email
              </p>
            </div>
          </button>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3">
          <Button
            type="button"
            variant="secondary"
            disabled={submitting}
            onClick={onSkip}
          >
            Skip for now
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={submitting}
            onClick={() => {
              setTotpCode('');
              setError(undefined);
              onContinueToVerify();
            }}
          >
            Continue
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleVerifySubmit} noValidate>
      <h1 className="text-[20px] font-medium leading-[1.2] tracking-[-0.015em] text-[#171717]">
        {method === 'authenticator' ? 'Connect authenticator app' : 'Verify phone code'}
      </h1>
      <p className="mt-1 text-[13px] leading-[18px] text-[#525252]">
        {method === 'authenticator'
          ? 'Add this setup key to your authenticator app and enter the 6-digit code'
          : `Enter the 6-digit code sent to ${phoneDisplay}`}
      </p>

      {method === 'authenticator' && (
        <div className="mt-4 rounded-[6px] border border-[#e5e5e5] bg-[#fafafa] p-3">
          <span className="block text-[12px] leading-[16px] text-[#737373]">
            Manual setup key
          </span>
          <code className="mt-1 block font-[family-name:var(--font-mono)] text-[13px] font-medium tracking-[0.04em] text-[#171717]">
            {TOTP_SETUP_SECRET}
          </code>
        </div>
      )}

      <div className="mt-4">
        <Input
          label="Verification code"
          type="text"
          inputMode="numeric"
          maxLength={6}
          placeholder="123456"
          value={totpCode}
          onChange={(e) => {
            const clean = e.target.value.replace(/\D/g, '');
            setTotpCode(clean);
            if (error) setError(undefined);
            if (clean.length === 6) {
              void verifyTotp(clean);
            }
          }}
          error={error}
          className="font-[family-name:var(--font-mono)] tabular-nums"
        />
        <p className="mt-2 text-[12px] leading-[16px] text-[#737373]">
          Preview code:{' '}
          <span className="font-[family-name:var(--font-mono)] text-[#171717]">
            {TOTP_PREVIEW_CODE}
          </span>
        </p>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-3">
        <Button
          type="button"
          variant="secondary"
          disabled={submitting}
          onClick={onBackFromVerify}
        >
          Back
        </Button>
        <Button
          type="submit"
          variant="primary"
          loading={submitting}
          loadingText="Completing"
        >
          Enable and continue
        </Button>
      </div>

      <div className="mt-4 text-center">
        <button
          type="button"
          disabled={submitting}
          onClick={onSkip}
          className="text-[13px] font-medium text-[#525252] transition-colors duration-150 hover:text-[#171717] cursor-pointer"
        >
          Skip for now
        </button>
      </div>
    </form>
  );
}
