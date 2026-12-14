'use client';

import { Check, LogOut, UserPlus } from 'lucide-react';
import { Loader } from '@/components/ui/Loader';
import type { WmAccount } from '@/lib/webmail-api';
import { Avatar } from './SettingsPanel';

/** List of signed-in mailboxes with add / sign-out-all actions. Used in the menu and settings. */
export function AccountList({
  accounts,
  onSwitch,
  onAdd,
  onSignOutAll,
}: {
  accounts: WmAccount[];
  onSwitch: (address: string) => void;
  onAdd: () => void;
  onSignOutAll?: () => void;
}) {
  const row = 'flex w-full items-center gap-3 rounded-[8px] px-3 py-2 text-left hover:bg-[var(--wm-hover)]';
  return (
    <div className="flex flex-col gap-0.5">
      {accounts.map((a) => (
        <button key={a.address} type="button" disabled={a.active} onClick={() => onSwitch(a.address)} className={`${row} disabled:cursor-default`}>
          <Avatar label={a.displayName || a.address} size={30} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-semibold text-[var(--wm-text)]">{a.displayName || a.address.split('@')[0]}</span>
            <span className="block truncate text-[12px] text-[var(--wm-muted)]">{a.address}</span>
          </span>
          {a.active && <Check className="h-4 w-4 shrink-0 text-[var(--wm-dot)]" aria-label="Current account" />}
        </button>
      ))}
      <button type="button" onClick={onAdd} className={`${row} text-[13px] font-medium text-[var(--wm-text2)]`}>
        <span className="flex h-[30px] w-[30px] items-center justify-center rounded-full border border-dashed border-[var(--wm-line)]">
          <UserPlus className="h-4 w-4" />
        </span>
        Add another account
      </button>
      {onSignOutAll && accounts.length > 1 && (
        <button type="button" onClick={onSignOutAll} className={`${row} text-[13px] font-medium text-[#dc2626]`}>
          <span className="flex h-[30px] w-[30px] items-center justify-center">
            <LogOut className="h-4 w-4" />
          </span>
          Sign out of all accounts
        </button>
      )}
    </div>
  );
}

/** Full-screen Zoiko loader shown while moving from one mailbox to another. */
export function SwitchingOverlay({ address, label = 'Switching to' }: { address: string; label?: string }) {
  return (
    <div className="fixed inset-0 z-[90] flex flex-col items-center justify-center bg-[#f4f5f4]/95 backdrop-blur-sm animate-[wmFade_.18s_ease-out]">
      <style>{'@keyframes wmFade{from{opacity:0}to{opacity:1}}'}</style>
      <Loader size="lg" />
      <p className="-mt-6 text-[13px] text-[#737373]">{label}</p>
      <p className="mt-0.5 text-[15px] font-semibold text-[#171717]">{address}</p>
    </div>
  );
}
