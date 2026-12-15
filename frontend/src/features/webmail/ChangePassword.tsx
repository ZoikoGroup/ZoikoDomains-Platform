'use client';
// "Change password" in webmail settings: needs the current password; other devices are signed out.
import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { webmail } from '@/lib/webmail-api';

export function ChangePassword({ onDone }: { onDone: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const field =
    'h-9 w-full rounded-[8px] border border-[var(--wm-line)] bg-transparent px-3 text-[13px] text-[var(--wm-text)] outline-none focus:border-[var(--wm-muted)]';

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="w-full rounded-[8px] px-2 py-2 text-left text-[13.5px] text-[var(--wm-text)] hover:bg-[var(--wm-hover)]">
        Change password
      </button>
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (next !== confirm) return setError('The new passwords do not match.');
    setBusy(true);
    try {
      await webmail.changePassword(current, next);
      setOpen(false);
      setCurrent('');
      setNext('');
      setConfirm('');
      onDone('Password changed. Other devices have been signed out.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change the password.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-2 px-2">
      <input type={show ? 'text' : 'password'} autoComplete="current-password" required placeholder="Current password" value={current} onChange={(e) => setCurrent(e.target.value)} className={field} />
      <input type={show ? 'text' : 'password'} autoComplete="new-password" required placeholder="New password" value={next} onChange={(e) => setNext(e.target.value)} className={field} />
      <input type={show ? 'text' : 'password'} autoComplete="new-password" required placeholder="Confirm new password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={field} />
      <label className="flex items-center gap-2 text-[12.5px] text-[var(--wm-muted)]">
        <button type="button" onClick={() => setShow(!show)} className="inline-flex items-center gap-1">
          {show ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />} {show ? 'Hide' : 'Show'} passwords
        </button>
      </label>
      <p className="text-[11.5px] text-[var(--wm-faint)]">8+ characters with upper and lower case, a number and one of ! @ # $ % ^ &amp;</p>
      {error && <p className="text-[12.5px] text-red-600">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setOpen(false)} className="rounded-[8px] px-3 py-1.5 text-[13px] hover:bg-[var(--wm-hover)]">
          Cancel
        </button>
        <button type="submit" disabled={busy} className="rounded-[8px] bg-[var(--wm-accent)] px-3 py-1.5 text-[13px] font-semibold text-[#171717] disabled:opacity-50">
          {busy ? 'Changing…' : 'Change password'}
        </button>
      </div>
    </form>
  );
}
