'use client';

import React from 'react';
import { Clock, Sparkles } from 'lucide-react';

/**
 * Centered ambient loading / generation screen shown while preparing a Website Builder project.
 */
export function PreparingProjectScreen({
  title = 'Preparing your project',
  subtitle = 'just a few seconds',
  minHeightClass = 'min-h-[460px]',
}: {
  title?: string;
  subtitle?: string;
  minHeightClass?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={`relative flex w-full ${minHeightClass} flex-col items-center justify-center overflow-hidden rounded-3xl bg-white px-6 py-16 text-center shadow-[0_1px_2px_rgba(20,26,16,0.04),0_8px_30px_rgba(20,26,16,0.06)] dark:bg-[#141414]`}
      style={{
        backgroundImage:
          'radial-gradient(120% 85% at 30% 100%, rgba(167, 139, 250, 0.22) 0%, rgba(255,255,255,0) 60%), radial-gradient(120% 85% at 75% 100%, rgba(216, 236, 54, 0.26) 0%, rgba(10, 124, 120, 0.14) 38%, rgba(255,255,255,0) 70%)',
      }}
    >
      <div className="flex flex-col items-center gap-3">
        <span className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-[#D8EC36]/25 text-[#0a7c78] dark:bg-[#D8EC36]/15 dark:text-[#D8EC36]">
          <Sparkles className="h-6 w-6 animate-pulse" />
        </span>
        <h2 className="text-xl font-bold tracking-tight text-neutral-900 dark:text-neutral-100 sm:text-2xl">
          {title}
        </h2>
        <p className="inline-flex items-center gap-1.5 text-sm text-neutral-500 dark:text-neutral-400">
          <Clock className="h-4 w-4 shrink-0" />
          <span>{subtitle}</span>
        </p>
      </div>
    </div>
  );
}
