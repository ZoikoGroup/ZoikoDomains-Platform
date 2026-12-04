'use client';

import React, { useState } from 'react';
import { Info } from 'lucide-react';

interface RequirementsBadgeProps {
  summary: string;
  size?: 'sm' | 'md';
}

/**
 * Displays a "Requirements apply" pill with an info icon that reveals the exact
 * registry rule immediately on cursor hover, keyboard focus, or tap.
 */
export function RequirementsBadge({ summary, size = 'sm' }: RequirementsBadgeProps) {
  const [pinnedOpen, setPinnedOpen] = useState(false);

  const padding = size === 'md' ? 'px-3 py-1.5 text-[12px]' : 'px-2.5 py-0.5 text-[11px]';

  return (
    <span
      className="group/req relative inline-flex items-center"
      onMouseLeave={() => setPinnedOpen(false)}
    >
      <button
        type="button"
        onClick={() => setPinnedOpen((v) => !v)}
        aria-label={`Requirements apply: ${summary}`}
        className={`inline-flex items-center gap-1.5 rounded-full bg-[#fef3e2] font-medium text-[#9a5b13] transition-colors hover:bg-[#fde6c4] focus:outline-none focus:ring-2 focus:ring-[#9a5b13]/25 cursor-pointer ${padding}`}
      >
        <Info className={size === 'md' ? 'h-3.5 w-3.5 shrink-0' : 'h-3 w-3 shrink-0'} strokeWidth={2} />
        <span>Requirements apply</span>
      </button>

      <span
        role="tooltip"
        className={`pointer-events-none absolute left-0 bottom-full z-40 mb-2 w-64 rounded-[8px] border border-[#171717]/10 bg-[#171717] px-3 py-2 text-left text-[12px] font-normal leading-[17px] text-white shadow-[0_8px_24px_rgba(0,0,0,0.18)] transition-all duration-150 ${
          pinnedOpen
            ? 'visible translate-y-0 opacity-100'
            : 'invisible translate-y-1 opacity-0 group-hover/req:visible group-hover/req:translate-y-0 group-hover/req:opacity-100 group-focus-within/req:visible group-focus-within/req:translate-y-0 group-focus-within/req:opacity-100'
        }`}
      >
        <span className="block text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[#fbbf24]">
          Registry requirement
        </span>
        <span className="mt-0.5 block text-white/95">{summary}</span>
      </span>
    </span>
  );
}
