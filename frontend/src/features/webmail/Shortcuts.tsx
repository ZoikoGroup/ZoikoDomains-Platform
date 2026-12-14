'use client';

import { X } from 'lucide-react';

export const SHORTCUTS: Array<{ keys: string[]; label: string }> = [
  { keys: ['c'], label: 'Compose a new message' },
  { keys: ['/'], label: 'Search mail' },
  { keys: ['j'], label: 'Open the next (older) message' },
  { keys: ['k'], label: 'Open the previous (newer) message' },
  { keys: ['u'], label: 'Back to the message list' },
  { keys: ['r'], label: 'Reply' },
  { keys: ['a'], label: 'Reply all' },
  { keys: ['f'], label: 'Forward' },
  { keys: ['s'], label: 'Star or unstar' },
  { keys: ['e'], label: 'Archive' },
  { keys: ['#'], label: 'Delete' },
  { keys: ['Shift', 'I'], label: 'Mark as read' },
  { keys: ['Shift', 'U'], label: 'Mark as unread' },
  { keys: ['?'], label: 'Show keyboard shortcuts' },
  { keys: ['Esc'], label: 'Close a window or menu' },
];

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[var(--wm-overlay)] p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[85vh] w-full max-w-[460px] overflow-y-auto rounded-[14px] border border-[var(--wm-line)] bg-[var(--wm-panel)] p-5 shadow-xl"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[16px] font-semibold text-[var(--wm-text)]">Keyboard shortcuts</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-[6px] p-1 text-[var(--wm-muted)] hover:bg-[var(--wm-hover2)]">
            <X className="h-4 w-4" />
          </button>
        </div>
        <ul className="divide-y divide-[var(--wm-line2)]">
          {SHORTCUTS.map((s) => (
            <li key={s.label} className="flex items-center justify-between py-2 text-[13px] text-[var(--wm-text2)]">
              <span>{s.label}</span>
              <span className="flex gap-1">
                {s.keys.map((k) => (
                  <kbd
                    key={k}
                    className="min-w-[24px] rounded-[6px] border border-[var(--wm-line)] bg-[var(--wm-hover)] px-1.5 py-0.5 text-center font-mono text-[11.5px] text-[var(--wm-text)]"
                  >
                    {k}
                  </kbd>
                ))}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
