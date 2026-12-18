'use client';

import { Select } from '@/components/ui/ListSelect';
import React, { forwardRef, useEffect, useState } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { WM_ALL_FOLDERS, type WmFilter, type WmFolder } from '@/lib/webmail-api';

export interface ActiveSearch {
  q: string;
  filter: WmFilter;
  /** Folder path, or WM_ALL_FOLDERS. */
  folder: string;
}

const WITHIN: Array<[number, string]> = [
  [0, 'any time'],
  [1, '1 day'],
  [3, '3 days'],
  [7, '1 week'],
  [14, '2 weeks'],
  [30, '1 month'],
  [60, '2 months'],
  [180, '6 months'],
  [365, '1 year'],
];

interface Form {
  from: string;
  to: string;
  contact: string;
  folder: string;
  subject: string;
  words: string;
  sizeOp: 'larger' | 'smaller';
  size: string;
  sizeUnit: 'MB' | 'KB';
  withinDays: number;
  starred: boolean;
  unread: boolean;
  attachment: boolean;
}

const EMPTY: Form = {
  from: '',
  to: '',
  contact: '',
  folder: WM_ALL_FOLDERS,
  subject: '',
  words: '',
  sizeOp: 'larger',
  size: '',
  sizeUnit: 'MB',
  withinDays: 0,
  starred: false,
  unread: false,
  attachment: false,
};

export const SearchBar = forwardRef<
  HTMLInputElement,
  {
    address: string;
    folders: WmFolder[];
    active: ActiveSearch | null;
    onSearch: (s: ActiveSearch | null) => void;
    currentFolder: string;
  }
>(function SearchBar({ address, folders, active, onSearch, currentFolder }, ref) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<Form>(EMPTY);

  useEffect(() => {
    if (!active) setText('');
  }, [active]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  function quick(e: React.FormEvent) {
    e.preventDefault();
    const q = text.trim();
    onSearch(q ? { q, filter: {}, folder: currentFolder } : null);
  }

  function advanced(e: React.FormEvent) {
    e.preventDefault();
    const n = Number(form.size);
    const bytes = n > 0 ? n * (form.sizeUnit === 'MB' ? 1024 * 1024 : 1024) : undefined;
    const filter: WmFilter = {
      from: form.from,
      to: form.to,
      contact: form.contact,
      subject: form.subject,
      words: form.words,
      larger: form.sizeOp === 'larger' ? bytes : undefined,
      smaller: form.sizeOp === 'smaller' ? bytes : undefined,
      withinDays: form.withinDays || undefined,
      starred: form.starred,
      unread: form.unread,
      attachment: form.attachment,
    };
    onSearch({ q: text.trim(), filter, folder: form.folder });
    setOpen(false);
  }

  const row = 'grid grid-cols-[96px_1fr] items-center gap-3';
  const label = 'text-[13px] text-[var(--wm-muted)]';
  const input =
    'h-9 w-full border-0 border-b border-[var(--wm-line)] bg-transparent px-0 text-[13.5px] text-[var(--wm-text)] outline-none placeholder:text-[var(--wm-faint)] focus:border-[var(--wm-dot)]';
  const select = `${input} cursor-pointer`;

  return (
    <div className="relative mx-auto w-full max-w-[620px]">
      <form onSubmit={quick} className="relative">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-[var(--wm-muted)]" />
        <input
          ref={ref}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={`Search in ${address}`}
          className="h-11 w-full rounded-full border border-transparent bg-[var(--wm-hover)] pl-11 pr-16 text-[13.5px] text-[var(--wm-text)] outline-none placeholder:text-[var(--wm-faint)] focus:border-[var(--wm-muted)] focus:bg-[var(--wm-panel)] focus:shadow-sm"
        />
        {active && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              setText('');
              setForm(EMPTY);
              onSearch(null);
            }}
            className="absolute right-9 top-1/2 -translate-y-1/2 rounded-[6px] p-1 text-[var(--wm-faint)] hover:text-[var(--wm-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          aria-label="Advanced search"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded-[6px] p-1 text-[var(--wm-muted)] hover:bg-[var(--wm-hover2)]"
        >
          <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      </form>

      {open && (
        <form
          onSubmit={advanced}
          className="absolute left-0 right-0 top-[46px] z-40 space-y-2 rounded-[12px] border border-[var(--wm-line)] bg-[var(--wm-panel)] p-5 shadow-xl"
        >
          <div className={row}>
            <span className={label}>From</span>
            <input className={input} value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} placeholder="Sender's email address or domain" />
          </div>
          <div className={row}>
            <span className={label}>To</span>
            <input className={input} value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} placeholder="Recipient's email address or domain" />
          </div>
          <div className={row}>
            <span className={label}>Contact</span>
            <input className={input} value={form.contact} onChange={(e) => setForm({ ...form, contact: e.target.value })} placeholder="Sender or recipient address or domain" />
          </div>
          <div className={row}>
            <span className={label}>In</span>
            <Select className={select} value={form.folder} onChange={(e) => setForm({ ...form, folder: e.target.value })}>
              <option value={WM_ALL_FOLDERS}>All folders</option>
              {folders.map((f) => (
                <option key={f.path} value={f.path}>
                  {f.name}
                </option>
              ))}
            </Select>
          </div>
          <div className={row}>
            <span className={label}>Subject</span>
            <input className={input} value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} placeholder="Subject of the email" />
          </div>
          <div className={row}>
            <span className={label}>Has words</span>
            <input className={input} value={form.words} onChange={(e) => setForm({ ...form, words: e.target.value })} placeholder="Words used in the email" />
          </div>
          <div className={row}>
            <span className={label}>Size</span>
            <div className="grid grid-cols-[1.2fr_1fr_0.8fr] gap-3">
              <Select className={select} value={form.sizeOp} onChange={(e) => setForm({ ...form, sizeOp: e.target.value as Form['sizeOp'] })}>
                <option value="larger">greater than</option>
                <option value="smaller">less than</option>
              </Select>
              <input
                className={input}
                inputMode="decimal"
                value={form.size}
                onChange={(e) => setForm({ ...form, size: e.target.value.replace(/[^\d.]/g, '') })}
                placeholder="Size"
              />
              <Select className={select} value={form.sizeUnit} onChange={(e) => setForm({ ...form, sizeUnit: e.target.value as Form['sizeUnit'] })}>
                <option value="MB">MB</option>
                <option value="KB">KB</option>
              </Select>
            </div>
          </div>
          <div className={row}>
            <span className={label}>Date within</span>
            <Select className={select} value={form.withinDays} onChange={(e) => setForm({ ...form, withinDays: Number(e.target.value) })}>
              {WITHIN.map(([d, l]) => (
                <option key={d} value={d}>
                  {l}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-wrap gap-5 pt-2 text-[13px] text-[var(--wm-text2)]">
            {(
              [
                ['starred', 'is Starred'],
                ['unread', 'is Unread'],
                ['attachment', 'has Attachment'],
              ] as const
            ).map(([k, l]) => (
              <label key={k} className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" checked={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.checked })} className="h-4 w-4 accent-[#65a30d]" />
                {l}
              </label>
            ))}
          </div>
          <div className="flex gap-2 pt-3">
            <button type="submit" className="inline-flex h-9 items-center rounded-[8px] bg-[var(--wm-accent)] px-5 text-[13.5px] font-semibold text-[#171717] hover:bg-[var(--wm-accent-hover)]">
              Search
            </button>
            <button
              type="button"
              onClick={() => {
                setForm(EMPTY);
                setOpen(false);
              }}
              className="inline-flex h-9 items-center rounded-[8px] border border-[var(--wm-line)] px-5 text-[13.5px] font-medium text-[var(--wm-text2)] hover:bg-[var(--wm-hover)]"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
});
