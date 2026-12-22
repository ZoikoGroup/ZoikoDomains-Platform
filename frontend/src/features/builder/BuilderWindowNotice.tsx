'use client';

import React, { useEffect, useRef } from 'react';
import Link from 'next/link';
import { builderWindowHref, openBuilderWindow } from '@/lib/builder-window';

/**
 * The Website Builder never shows inside the main platform window. Anyone arriving at the old
 * editor address is sent to the builder's own window; if the browser blocks that pop-up, a button does it.
 */
export function BuilderWindowNotice({ href }: { href: string }) {
  const opened = useRef(false);

  useEffect(() => {
    if (opened.current) return; // development re-runs effects; open only one window
    opened.current = true;
    // Browsers return null for "noopener" windows even when they open, so a block can't be detected: the button stays.
    window.open(builderWindowHref(href), '_blank', 'noopener,noreferrer');
  }, [href]);

  return (
    <div className="mx-auto mt-16 max-w-xl rounded-xl border border-neutral-200 bg-white p-8 text-center dark:border-neutral-800 dark:bg-[#141414]">
      <h1 className="text-xl font-semibold text-neutral-900 dark:text-neutral-100">Website Builder opens in its own window</h1>
      <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">
        It should have opened already. If your browser blocked it, use the button below.
      </p>
      <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          onClick={() => openBuilderWindow(href)}
          className="inline-flex h-10 items-center rounded-lg bg-[#D8EC36] px-5 text-sm font-semibold text-[#181a15] hover:bg-[#cbe028]"
        >
          Open Website Builder
        </button>
        <Link
          href="/dashboard"
          className="inline-flex h-10 items-center rounded-lg border border-neutral-300 px-5 text-sm font-semibold text-neutral-800 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800"
        >
          Back to dashboard
        </Link>
      </div>
    </div>
  );
}
