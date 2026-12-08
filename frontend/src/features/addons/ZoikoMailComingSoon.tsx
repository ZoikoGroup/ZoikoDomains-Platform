'use client';

import React from 'react';
import { Mail } from 'lucide-react';

/**
 * Zoiko Mail teaser. Not purchasable yet: rendered disabled with a "Coming soon" badge in
 * checkout (`compact`) and on the domain add-ons panel.
 */
export function ZoikoMailComingSoon({ domainLabel, compact = false }: { domainLabel?: string; compact?: boolean }) {
  return (
    <div
      aria-disabled="true"
      className={`flex items-start gap-3 rounded-[10px] border border-dashed border-[#d4d4d4] bg-[#fafafa] ${compact ? 'p-3' : 'p-4'}`}
    >
      <span className="relative mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
        <span className="h-4 w-4 rounded-[4px] border border-[#e5e5e5] bg-[#f4f4f5]" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5 text-[13px] font-semibold text-[#737373]">
          <Mail className="h-3.5 w-3.5 shrink-0 text-[#a3a3a3]" strokeWidth={1.75} />
          Zoiko Mail
          <span className="rounded-full bg-[#fef3e2] px-2 py-0.5 text-[10.5px] font-medium text-[#9a5b13]">Coming soon</span>
        </span>
        <span className="mt-0.5 block text-[11.5px] leading-[16px] text-[#737373]">
          Professional email at your own domain{domainLabel ? ` (you@${domainLabel})` : ''}. Available soon.
        </span>
      </span>
    </div>
  );
}
