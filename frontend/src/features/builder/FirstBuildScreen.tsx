'use client';

import React from 'react';
import { Send } from 'lucide-react';
import { PreparingProjectScreen } from './PreparingProjectScreen';

/**
 * Shown while the very first version of a website is being made: the same two panels as the editor
 * (chat on the left, preview on the right). The message box is locked until the page is ready,
 * and then the real editor takes over.
 */
export function FirstBuildScreen({ request }: { request: string }) {
  return (
    <div className="grid grid-cols-1 gap-2 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:grid-rows-[minmax(0,1fr)]" data-testid="first-build">
      <div className="flex min-h-[420px] flex-col rounded-2xl bg-white p-4 shadow-[0_1px_2px_rgba(20,26,16,0.04),0_8px_30px_rgba(20,26,16,0.06)] dark:bg-[#141414] lg:h-full">
        <div className="mb-3 shrink-0 rounded-full bg-neutral-100 p-1 text-center text-xs font-semibold text-neutral-900 dark:bg-neutral-900 dark:text-white">
          <span className="block rounded-full bg-white px-3 py-1.5 shadow-sm dark:bg-neutral-800">Guided Builder</span>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-1 py-1">
          <div className="ml-8 flex flex-col items-end">
            <div className="max-w-full rounded-2xl rounded-br-md bg-[#D8EC36] px-3.5 py-2 text-[13px] font-medium leading-relaxed text-[#171717]">{request}</div>
          </div>
          <div role="status" className="flex items-center gap-2 px-0.5 text-[13px] text-neutral-500 dark:text-neutral-400">
            <span className="flex gap-1" aria-hidden="true">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-neutral-400" />
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-neutral-400 [animation-delay:150ms]" />
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-neutral-400 [animation-delay:300ms]" />
            </span>
            Designing your website. You can chat with me as soon as it is ready.
          </div>
        </div>
        <form onSubmit={(e) => e.preventDefault()} className="mt-2 shrink-0 rounded-2xl bg-white p-3 ring-1 ring-neutral-200/70 dark:bg-neutral-900 dark:ring-neutral-800">
          <input
            disabled
            aria-label="Message locked while your website is being made"
            placeholder="Ready in a moment…"
            className="w-full min-w-0 bg-transparent px-0.5 py-1.5 text-[13.5px] text-neutral-900 placeholder:text-neutral-400 focus:outline-none disabled:cursor-not-allowed dark:text-neutral-100"
          />
          <div className="mt-1.5 flex justify-end">
            <button type="submit" disabled aria-label="Send" className="flex h-9 w-9 items-center justify-center rounded-full bg-neutral-200 text-neutral-400 disabled:cursor-not-allowed dark:bg-neutral-800 dark:text-neutral-500">
              <Send className="h-4 w-4" />
            </button>
          </div>
        </form>
      </div>
      <div className="flex min-h-[360px] flex-col rounded-2xl bg-[#eceee7] p-3 shadow-[0_1px_2px_rgba(20,26,16,0.04),0_8px_30px_rgba(20,26,16,0.06)] dark:bg-[#141414] lg:h-full">
        <PreparingProjectScreen title="Designing your website…" subtitle="writing your pages and choosing the look, usually under a minute" minHeightClass="min-h-[300px]" />
      </div>
    </div>
  );
}
