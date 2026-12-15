'use client';
// "Two-step verification" in webmail settings. Only direct sign-ins ask for the code;
// "Open webmail" from Zoiko Domains never does.
import React, { useEffect, useState } from 'react';
import { webmail } from '@/lib/webmail-api';

type Mode = 'idle' | 'setup' | 'codes' | 'disable' | 'regenerate';

export function TwoFactorSettings({ onDone }: { onDone: (message: string) => void }) {
  const [status, setStatus] = useState<{ enabled: boolean; backupCodesLeft: number } | null>(null);
  const [mode, setMode] = useState<Mode>('idle');
  const [setup, setSetup] = useState<{ secret: string; qrDataUrl: string } | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const field =
    'h-9 w-full rounded-[8px] border border-[var(--wm-line)] bg-transparent px-3 text-[13px] text-[var(--wm-text)] outline-none focus:border-[var(--wm-muted)]';
  const primary = 'rounded-[8px] bg-[var(--wm-accent)] px-3 py-1.5 text-[13px] font-semibold text-[#171717] disabled:opacity-50';
  const plain = 'rounded-[8px] px-3 py-1.5 text-[13px] text-[var(--wm-text)] hover:bg-[var(--wm-hover)]';

  const refresh = () =>
    webmail
      .twoFactorStatus()
      .then(setStatus)
      .catch(() => setStatus(null));
  useEffect(() => {
    void refresh();
  }, []);

  function reset(next: Mode = 'idle') {
    setMode(next);
    setCode('');
    setPassword('');
    setError(null);
  }

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  if (!status) return null;

  if (mode === 'codes') {
    return (
      <div className="space-y-2 px-2">
        <p className="text-[12.5px] text-[var(--wm-muted)]">
          Save these backup codes somewhere safe. Each one signs you in once if you lose your phone. They will not be shown again.
        </p>
        <div className="grid grid-cols-2 gap-1 rounded-[8px] border border-[var(--wm-line)] p-2 font-mono text-[12.5px] text-[var(--wm-text)]">
          {codes.map((c) => (
            <span key={c}>{c}</span>
          ))}
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className={plain} onClick={() => void navigator.clipboard?.writeText(codes.join('\n'))}>
            Copy
          </button>
          <button
            type="button"
            className={primary}
            onClick={() => {
              setCodes([]);
              reset();
              void refresh();
            }}
          >
            I saved them
          </button>
        </div>
      </div>
    );
  }

  if (mode === 'setup' && setup) {
    return (
      <form
        className="space-y-2 px-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            const res = await webmail.twoFactorEnable(setup.secret, code.trim());
            setSetup(null);
            setCodes(res.backupCodes);
            reset('codes');
            onDone('Two-step verification is on.');
          });
        }}
      >
        <p className="text-[12.5px] text-[var(--wm-muted)]">
          Scan this with Google Authenticator, Microsoft Authenticator or a similar app, then enter the 6-digit code it shows.
        </p>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={setup.qrDataUrl} alt="QR code for your authenticator app" className="mx-auto h-40 w-40 rounded-[8px] bg-white p-2" />
        <p className="break-all text-center font-mono text-[11.5px] text-[var(--wm-faint)]">Or enter this key: {setup.secret}</p>
        <input
          autoFocus
          required
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          placeholder="6-digit code"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          className={field}
        />
        {error && <p className="text-[12.5px] text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={plain} onClick={() => { setSetup(null); reset(); }}>
            Cancel
          </button>
          <button type="submit" disabled={busy || code.length !== 6} className={primary}>
            {busy ? 'Checking…' : 'Turn on'}
          </button>
        </div>
      </form>
    );
  }

  if (mode === 'disable' || mode === 'regenerate') {
    const disabling = mode === 'disable';
    return (
      <form
        className="space-y-2 px-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            if (disabling) {
              await webmail.twoFactorDisable(password, code.trim());
              reset();
              await refresh();
              onDone('Two-step verification is off.');
            } else {
              const res = await webmail.twoFactorBackupCodes(code.trim());
              setCodes(res.backupCodes);
              reset('codes');
            }
          });
        }}
      >
        {disabling && (
          <input type="password" autoComplete="current-password" required placeholder="Your password" value={password} onChange={(e) => setPassword(e.target.value)} className={field} />
        )}
        <input
          autoFocus={!disabling}
          required
          autoComplete="one-time-code"
          maxLength={20}
          placeholder="Code from your app (or a backup code)"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          className={field}
        />
        {!disabling && <p className="text-[11.5px] text-[var(--wm-faint)]">Your old backup codes will stop working.</p>}
        {error && <p className="text-[12.5px] text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={plain} onClick={() => reset()}>
            Cancel
          </button>
          <button type="submit" disabled={busy || code.trim().length < 6} className={primary}>
            {busy ? 'Checking…' : disabling ? 'Turn off' : 'New backup codes'}
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="px-2 py-1">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-[13.5px] text-[var(--wm-text)]">Two-step verification</div>
          <div className="text-[12px] text-[var(--wm-faint)]">
            {status.enabled
              ? `On · ${status.backupCodesLeft} backup code${status.backupCodesLeft === 1 ? '' : 's'} left`
              : 'Off · ask for a code from your phone when signing in here'}
          </div>
        </div>
        {status.enabled ? (
          <button type="button" className={plain} onClick={() => reset('disable')}>
            Turn off
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            className={primary}
            onClick={() =>
              void run(async () => {
                setSetup(await webmail.twoFactorSetup());
                reset('setup');
              })
            }
          >
            Turn on
          </button>
        )}
      </div>
      {status.enabled && (
        <button type="button" onClick={() => reset('regenerate')} className="mt-1 text-[12px] text-[var(--wm-muted)] underline-offset-2 hover:underline">
          Get new backup codes
        </button>
      )}
      {error && <p className="mt-1 text-[12.5px] text-red-600">{error}</p>}
    </div>
  );
}
