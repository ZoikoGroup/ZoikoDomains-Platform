'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

interface StepProgressHeaderProps {
  label: string;
  step: number;
  totalSteps: number;
  onBack?: () => void;
  backLinkHref?: string;
  backLinkLabel?: string;
}

export function StepProgressHeader({
  label,
  step,
  totalSteps,
  onBack,
  backLinkHref,
  backLinkLabel = 'Back',
}: StepProgressHeaderProps) {
  return (
    <div className="mb-4">
      <div className="mb-1.5 flex items-center justify-between text-[12px] leading-[16px]">
        <div className="flex items-center gap-2">
          {onBack ? (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1 font-medium text-[#525252] transition-colors duration-150 hover:text-[#171717] cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>Back</span>
            </button>
          ) : backLinkHref ? (
            <Link
              href={backLinkHref}
              className="inline-flex items-center gap-1 font-medium text-[#525252] transition-colors duration-150 hover:text-[#171717]"
            >
              <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>{backLinkLabel}</span>
            </Link>
          ) : (
            <span className="font-medium text-[#171717]">{label}</span>
          )}
          {(onBack || backLinkHref) && (
            <>
              <span aria-hidden="true" className="text-[#d4d4d4]">·</span>
              <span className="font-medium text-[#171717]">{label}</span>
            </>
          )}
        </div>
        <span className="font-[family-name:var(--font-mono)] tabular-nums text-[#737373]">
          Step {step} of {totalSteps}
        </span>
      </div>

      <div
        className="grid gap-1.5"
        style={{ gridTemplateColumns: `repeat(${totalSteps}, minmax(0, 1fr))` }}
        aria-hidden="true"
      >
        {Array.from({ length: totalSteps }, (_, i) => i + 1).map((n) => (
          <div
            key={n}
            className="relative h-1 overflow-hidden rounded-[2px] bg-[#e5e5e5]"
          >
            <div
              className={`h-full w-full origin-left rounded-[2px] bg-[#65a30d] transition-transform duration-[380ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                n <= step ? 'scale-x-100' : 'scale-x-0'
              }`}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
