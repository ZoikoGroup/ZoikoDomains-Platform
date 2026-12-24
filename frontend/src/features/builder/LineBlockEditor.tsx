'use client';

import React from 'react';
import { Plus, X } from 'lucide-react';
import {
  serializeStarterPills,
  serializeStarterReviews,
  serializeStarterStats,
  STARTER_PILLS_MAX,
  STARTER_REVIEWS_MAX,
  STARTER_STATS_MAX,
} from '@zoiko/shared';

const inputClass =
  'w-full rounded-lg border border-neutral-200 bg-white px-2 py-1.5 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100';

export const LINE_BLOCK_KINDS = ['stats', 'price_pills', 'reviews'] as const;
export const isLineBlockKind = (kind: string | undefined): boolean => (LINE_BLOCK_KINDS as readonly string[]).includes(kind ?? '');

/**
 * What the editor shows for a block, kept loose on purpose: a row that is half typed must stay on screen, so rows
 * are read without the checks the page applies when it draws them.
 */
const loose = (body: string, parts: number): string[][] =>
  body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const p = l.split('|').map((x) => x.trim());
      return Array.from({ length: parts }, (_, i) => p[i] ?? '');
    });

function RowShell({ children, onRemove, label }: { children: React.ReactNode; onRemove: () => void; label: string }) {
  return (
    <div className="flex items-start gap-1.5 rounded-lg border border-neutral-200 p-2 dark:border-neutral-800">
      <div className="grid flex-1 gap-1.5">{children}</div>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${label}`}
        className="rounded p-1 text-neutral-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

function AddRow({ onClick, disabled, label }: { onClick: () => void; disabled: boolean; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex items-center gap-1 text-xs font-medium text-neutral-800 hover:underline disabled:cursor-not-allowed disabled:opacity-50 dark:text-[#D8EC36]"
    >
      <Plus className="h-3.5 w-3.5" /> {disabled ? 'No more rows' : label}
    </button>
  );
}

/** Rows for the three blocks that keep their items as lines of text: no "|" syntax for the customer to learn. */
export function LineBlockEditor({ kind, body, onBody }: { kind: string; body: string; onBody: (body: string) => void }) {
  if (kind === 'stats') {
    const rows = loose(body, 2).map(([value, label]) => ({ value: value!, label: label! }));
    const set = (next: typeof rows) => onBody(serializeStarterStats(next));
    return (
      <div className="space-y-2" data-testid="stats-editor">
        <span className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">Figures (up to {STARTER_STATS_MAX})</span>
        {rows.map((r, i) => (
          <RowShell key={i} label={`figure ${i + 1}`} onRemove={() => set(rows.filter((_, j) => j !== i))}>
            <div className="grid grid-cols-[88px_1fr] gap-1.5">
              <input aria-label="Figure" className={inputClass} maxLength={12} placeholder="15+" value={r.value} onChange={(e) => set(rows.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
              <input aria-label="Label" className={inputClass} maxLength={40} placeholder="Years in business" value={r.label} onChange={(e) => set(rows.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
            </div>
          </RowShell>
        ))}
        <AddRow label="Add a figure" disabled={rows.length >= STARTER_STATS_MAX} onClick={() => set([...rows, { value: '0', label: 'Label' }])} />
      </div>
    );
  }
  if (kind === 'price_pills') {
    const parsed = loose(body, 2);
    const starred = parsed.findIndex(([l]) => l!.startsWith('*'));
    const rows = parsed.map(([label, price], i) => ({ label: label!.replace(/^\*/, '').trim(), price: price!, recommended: i === starred }));
    const set = (next: typeof rows) => onBody(serializeStarterPills(next));
    return (
      <div className="space-y-2" data-testid="pills-editor">
        <span className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">Prices (up to {STARTER_PILLS_MAX})</span>
        {rows.map((r, i) => (
          <RowShell key={i} label={`price ${i + 1}`} onRemove={() => set(rows.filter((_, j) => j !== i))}>
            <div className="grid grid-cols-[1fr_88px] gap-1.5">
              <input aria-label="Service" className={inputClass} maxLength={40} placeholder="Haircut" value={r.label} onChange={(e) => set(rows.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
              <input aria-label="Price" className={inputClass} maxLength={16} placeholder="$25" value={r.price} onChange={(e) => set(rows.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)))} />
            </div>
            <label className="flex items-center gap-1.5 text-[11px] text-neutral-600 dark:text-neutral-400">
              <input
                type="radio"
                name="recommended-price"
                checked={r.recommended}
                onChange={() => set(rows.map((x, j) => ({ ...x, recommended: j === i })))}
                className="h-3 w-3 accent-neutral-900"
              />
              Mark as recommended
            </label>
          </RowShell>
        ))}
        <AddRow label="Add a price" disabled={rows.length >= STARTER_PILLS_MAX} onClick={() => set([...rows, { label: 'Service', price: '$0', recommended: false }])} />
      </div>
    );
  }
  if (kind === 'reviews') {
    const rows = loose(body, 3).map(([quote, name, rate]) => {
      const n = Number.parseInt(rate!, 10);
      return { quote: quote!, name: name!, rating: n >= 1 && n <= 5 ? n : null };
    });
    const set = (next: typeof rows) => onBody(serializeStarterReviews(next));
    return (
      <div className="space-y-2" data-testid="reviews-editor">
        <span className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">Reviews (up to {STARTER_REVIEWS_MAX})</span>
        {rows.map((r, i) => (
          <RowShell key={i} label={`review ${i + 1}`} onRemove={() => set(rows.filter((_, j) => j !== i))}>
            <textarea aria-label="Review" rows={2} className={inputClass} maxLength={160} placeholder="What the customer said" value={r.quote} onChange={(e) => set(rows.map((x, j) => (j === i ? { ...x, quote: e.target.value } : x)))} />
            <div className="grid grid-cols-[1fr_92px] gap-1.5">
              <input aria-label="Customer name" className={inputClass} maxLength={40} placeholder="Customer name" value={r.name} onChange={(e) => set(rows.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              <select
                aria-label="Stars"
                className={inputClass}
                value={r.rating ?? ''}
                onChange={(e) => set(rows.map((x, j) => (j === i ? { ...x, rating: e.target.value ? Number(e.target.value) : null } : x)))}
              >
                <option value="">No stars</option>
                {[5, 4, 3, 2, 1].map((n) => (
                  <option key={n} value={n}>
                    {n} star{n === 1 ? '' : 's'}
                  </option>
                ))}
              </select>
            </div>
          </RowShell>
        ))}
        <AddRow label="Add a review" disabled={rows.length >= STARTER_REVIEWS_MAX} onClick={() => set([...rows, { quote: 'What the customer said', name: 'Customer name', rating: 5 }])} />
      </div>
    );
  }
  return null;
}

