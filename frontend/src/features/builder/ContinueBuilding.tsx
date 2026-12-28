'use client';

import React, { useState } from 'react';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
import { continueProgress, type ContinueItem } from './continue';

/** A soft, collapsible checklist above the chat box. Picking an undone item adds that block (or starts publishing). */
export function ContinueBuilding({
  items,
  onPick,
  disabled,
}: {
  items: ContinueItem[];
  onPick: (item: ContinueItem) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(true);
  const { done, total } = continueProgress(items);
  return (
    <section aria-label="Continue building" className="rounded-2xl bg-neutral-50 p-1.5 dark:bg-neutral-900">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left"
      >
        <span className="text-[13px] font-semibold text-neutral-900 dark:text-neutral-100">Continue building</span>
        <span className="flex items-center gap-2 text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
          <span aria-label={`${done} of ${total} done`}>
            {done}/{total}
          </span>
          {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </span>
      </button>
      {open && (
        <ul className="max-h-[188px] space-y-0.5 overflow-y-auto px-0.5 pb-1">
          {items.map((item, idx) => (
            <li key={item.id}>
              <button
                type="button"
                disabled={disabled || item.done}
                onClick={() => onPick(item)}
                title={item.done ? 'Done' : item.hint}
                className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-[12.5px] transition ${
                  item.done
                    ? 'cursor-default text-neutral-400 dark:text-neutral-500'
                    : 'text-neutral-800 hover:bg-white hover:shadow-sm disabled:opacity-50 dark:text-neutral-200 dark:hover:bg-neutral-800'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${
                    item.done ? 'bg-[#D8EC36] text-[#171717]' : 'bg-neutral-200 text-neutral-600 dark:bg-neutral-700 dark:text-neutral-300'
                  }`}
                >
                  {item.done ? <Check className="h-3 w-3" strokeWidth={3} /> : idx + 1}
                </span>
                <span className={item.done ? 'font-normal' : 'font-medium'}>{item.label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
