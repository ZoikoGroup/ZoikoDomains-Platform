'use client';

import { BackButton } from '@/components/ui/PageBackButton';
import React from 'react';
import Link from 'next/link';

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
            <BackButton onClick={onBack} label="Back" text="Back" />
          ) : backLinkHref ? (
            <BackButton href={backLinkHref} label={backLinkLabel} text={backLinkLabel} />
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
