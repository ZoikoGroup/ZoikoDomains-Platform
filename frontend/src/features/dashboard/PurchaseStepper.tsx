'use client';

import React from 'react';
import Link from 'next/link';
import { Check } from 'lucide-react';

interface PurchaseStepperProps {
  currentStep: 1 | 2 | 3;
  cartCount?: number;
}

export function PurchaseStepper({ currentStep, cartCount }: PurchaseStepperProps) {
  const steps = [
    { id: 1 as const, label: 'Select Domains', href: '/domains/search' },
    {
      id: 2 as const,
      label: typeof cartCount === 'number' && cartCount > 0 ? `View Cart (${cartCount})` : 'View Cart',
      href: '/cart',
    },
    { id: 3 as const, label: 'Checkout', href: null },
  ];

  return (
    <nav aria-label="Domain purchase steps" className="py-1">
      <ol className="mx-auto flex max-w-[620px] items-center justify-between gap-2">
        {steps.map((step, idx) => {
          const isCurrent = step.id === currentStep;
          const isCompleted = step.id < currentStep;
          const circleClass = isCurrent
            ? 'bg-[#dbeafe] text-[#1d4ed8] ring-2 ring-[#bfdbfe]'
            : isCompleted
              ? 'bg-[#D8EC36] font-semibold text-[#181a15]'
              : 'bg-[#efefef] text-[#404040]';
          const labelClass = isCurrent
            ? 'font-medium text-[#171717]'
            : isCompleted
              ? 'font-medium text-[#4d7c0f]'
              : 'text-[#737373]';

          const content = (
            <div className="flex flex-col items-center gap-1.5 text-center">
              <span
                className={`flex h-8 w-8 items-center justify-center rounded-full text-[13px] font-semibold transition-colors sm:h-9 sm:w-9 sm:text-[14px] ${circleClass}`}
              >
                {isCompleted ? <Check className="h-4 w-4" strokeWidth={2.25} /> : step.id}
              </span>
              <span className={`text-[11.5px] whitespace-nowrap sm:text-[13px] ${labelClass}`}>{step.label}</span>
            </div>
          );

          return (
            <React.Fragment key={step.id}>
              <li className="shrink-0">
                {step.href && !isCurrent ? (
                  <Link href={step.href} className="hover:opacity-85 transition-opacity">
                    {content}
                  </Link>
                ) : (
                  content
                )}
              </li>
              {idx < steps.length - 1 && (
                <li
                  aria-hidden="true"
                  className={`mb-5 h-px flex-1 ${isCompleted ? 'bg-[#65a30d]/50' : 'bg-[#e5e5e5]'}`}
                />
              )}
            </React.Fragment>
          );
        })}
      </ol>
    </nav>
  );
}
