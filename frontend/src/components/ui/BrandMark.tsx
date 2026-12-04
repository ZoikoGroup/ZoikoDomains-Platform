import React from 'react';

interface BrandMarkProps {
  className?: string;
  tone?: 'light' | 'dark';
  size?: 'sm' | 'md';
}

/**
 * Official Zoiko Domains wordmark (#062038 navy + #f2b544 arc under ZOIKO).
 */
export function BrandMark({
  className = '',
  tone = 'light',
  size = 'md',
}: BrandMarkProps) {
  const textColor = tone === 'dark' ? 'text-white' : 'text-[#062038]';
  const textSize = size === 'sm' ? 'text-[20px]' : 'text-[25px]';
  const arcHeight = size === 'sm' ? 'h-[5px]' : 'h-[6px]';

  return (
    <div
      className={`inline-flex items-start gap-[0.20em] leading-none select-none ${textColor} ${textSize} ${className}`}
      aria-label="Zoiko Domains"
    >
      <span className="relative inline-flex flex-col items-stretch">
        <span className="font-bold tracking-[0.02em]">ZOIKO</span>
        <svg
          viewBox="0 0 132 10"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
          preserveAspectRatio="none"
          className={`mt-[2px] w-[112%] ${arcHeight}`}
        >
          <path
            d="M 2 7.5 Q 64 1 130 6.5"
            stroke="#f2b544"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
        </svg>
      </span>
      <span className="font-light tracking-[0.03em]">DOMAINS</span>
    </div>
  );
}
