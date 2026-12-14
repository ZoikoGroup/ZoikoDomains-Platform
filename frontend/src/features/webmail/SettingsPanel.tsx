'use client';

import React from 'react';
import { Keyboard, LogOut, X } from 'lucide-react';
import type { WebmailPrefs } from './prefs';

export function Avatar({ label, size = 32 }: { label: string; size?: number }) {
  const ch = (label.trim()[0] ?? '?').toUpperCase();
  return (
    <span
      aria-hidden
      style={{ width: size, height: size, fontSize: Math.round(size * 0.44) }}
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-[var(--wm-accent)] font-semibold text-[#171717]"
    >
      {ch}
    </span>
  );
}

/** Tiny drawing of a layout, shown beside each option. */
function Preview({ dark, pane, grouped }: { dark?: boolean; pane?: boolean; grouped?: boolean }) {
  const bg = dark ? '#27272a' : '#ffffff';
  const line = dark ? '#52525b' : '#e4e4e7';
  const bar = dark ? '#71717a' : '#d4d4d8';
  return (
    <span className="flex h-[46px] w-[84px] shrink-0 overflow-hidden rounded-[6px] border" style={{ background: bg, borderColor: line }}>
      <span className="flex w-[18px] flex-col items-center gap-1 border-r pt-1.5" style={{ borderColor: line }}>
        <span className="h-1.5 w-1.5 rounded-full bg-[#ef4444]" />
        <span className="h-1.5 w-1.5 rounded-full bg-[#3b82f6]" />
        <span className="h-1.5 w-1.5 rounded-full bg-[#a3e635]" />
      </span>
      <span className="flex flex-1 flex-col gap-1 p-1.5">
        {[0, 1, 2].map((i) => (
          <span key={i} className="flex items-center gap-1">
            {grouped && i === 0 && <span className="h-1.5 w-1.5 rounded-sm" style={{ background: bar }} />}
            <span className="h-1 rounded-full" style={{ background: bar, width: pane ? 18 : 40 }} />
          </span>
        ))}
      </span>
      {pane && (
        <span className="flex w-[34px] flex-col gap-1 border-l p-1.5" style={{ borderColor: line }}>
          <span className="h-1 w-4/5 rounded-full" style={{ background: bar }} />
          <span className="h-1 w-full rounded-full" style={{ background: bar }} />
          <span className="h-1 w-3/5 rounded-full" style={{ background: bar }} />
        </span>
      )}
    </span>
  );
}

function Option({
  checked,
  label,
  onSelect,
  preview,
}: {
  checked: boolean;
  label: string;
  onSelect: () => void;
  preview: React.ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 rounded-[8px] px-2 py-2 hover:bg-[var(--wm-hover)]">
      <span className="flex items-center gap-2.5 text-[13.5px] text-[var(--wm-text)]">
        <input type="radio" checked={checked} onChange={onSelect} className="h-4 w-4 accent-[#65a30d]" />
        {label}
      </span>
      {preview}
    </label>
  );
}

export function SettingsPanel({
  address,
  displayName,
  prefs,
  onChange,
  onShortcuts,
  onSignOut,
  onClose,
  accounts,
  signature,
  security,
}: {
  /** Change password. */
  security?: React.ReactNode;
  /** Signed-in accounts list (switch / add). */
  accounts?: React.ReactNode;
  /** Signature editor for the current mailbox. */
  signature?: React.ReactNode;
  address: string;
  displayName: string;
  prefs: WebmailPrefs;
  onChange: (c: Partial<WebmailPrefs>) => void;
  onShortcuts: () => void;
  onSignOut: () => void;
  onClose: () => void;
}) {
  const section = 'border-b border-[var(--wm-line)] px-4 py-3';
  const heading = 'mb-1 px-2 text-[12px] font-semibold uppercase tracking-[0.04em] text-[var(--wm-faint)]';
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[var(--wm-overlay)]" onClick={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-[380px] flex-col border-l border-[var(--wm-line)] bg-[var(--wm-panel)] shadow-2xl"
      >
        <div className="flex items-start gap-3 border-b border-[var(--wm-line)] px-5 py-5">
          <Avatar label={displayName || address} size={48} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[15px] font-semibold text-[var(--wm-text)]">{displayName || address.split('@')[0]}</div>
            <div className="truncate text-[12.5px] text-[var(--wm-muted)]">{address}</div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close settings" className="rounded-[6px] p-1 text-[var(--wm-muted)] hover:bg-[var(--wm-hover2)]">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {accounts && (
            <div className={section}>
              <div className={heading}>Accounts</div>
              {accounts}
            </div>
          )}
          {signature && (
            <div className={section}>
              <div className={heading}>Signature</div>
              {signature}
            </div>
          )}
          {security && (
            <div className={section}>
              <div className={heading}>Security</div>
              {security}
            </div>
          )}
          <div className={section}>
            <div className={heading}>Theme</div>
            <Option checked={prefs.theme === 'light'} label="Light" onSelect={() => onChange({ theme: 'light' })} preview={<Preview pane />} />
            <Option checked={prefs.theme === 'dark'} label="Dark" onSelect={() => onChange({ theme: 'dark' })} preview={<Preview dark pane />} />
          </div>
          <div className={section}>
            <div className={heading}>Reading pane</div>
            <Option checked={prefs.readingPane} label="Show reading pane" onSelect={() => onChange({ readingPane: true })} preview={<Preview pane />} />
            <Option checked={!prefs.readingPane} label="Hide reading pane" onSelect={() => onChange({ readingPane: false })} preview={<Preview />} />
          </div>
          <div className={section}>
            <div className={heading}>Email organisation</div>
            <Option
              checked={prefs.grouped}
              label="Group emails with replies"
              onSelect={() => onChange({ grouped: true })}
              preview={<Preview pane grouped />}
            />
            <Option checked={!prefs.grouped} label="Show emails separately" onSelect={() => onChange({ grouped: false })} preview={<Preview pane />} />
          </div>
          <div className="px-4 py-2">
            <button
              type="button"
              onClick={onShortcuts}
              className="flex w-full items-center gap-2.5 rounded-[8px] px-2 py-2.5 text-left text-[13.5px] font-medium text-[var(--wm-text)] hover:bg-[var(--wm-hover)]"
            >
              <Keyboard className="h-4 w-4 text-[var(--wm-muted)]" /> Keyboard shortcuts
            </button>
          </div>
        </div>

        <div className="border-t border-[var(--wm-line)] px-4 py-3">
          <button
            type="button"
            onClick={onSignOut}
            className="flex w-full items-center gap-2.5 rounded-[8px] px-2 py-2.5 text-left text-[13.5px] font-medium text-[#dc2626] hover:bg-[var(--wm-hover)]"
          >
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </div>
      </aside>
    </div>
  );
}
