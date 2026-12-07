import React from 'react';

interface BrandMarkProps {
  className?: string;
  tone?: 'light' | 'dark';
  size?: 'sm' | 'md';
}

function DarkSurfaceMark({
  className = '',
  size = 'md',
}: {
  className?: string;
  size?: 'sm' | 'md';
}) {
  const iconSize = size === 'sm' ? 'h-6 w-6' : 'h-7 w-7';
  const textSize = size === 'sm' ? 'text-[17px]' : 'text-[20px]';

  return (
    <span
      className={`inline-flex items-center gap-2 select-none leading-none ${className}`}
      aria-label="Zoiko Domains"
    >
      <img
        src="/brand/PNG/zoikodomains-icon-png.png"
        alt=""
        aria-hidden="true"
        className={`${iconSize} shrink-0 rounded-[6px] object-contain ring-1 ring-[#D8EC36]/40`}
      />
      <span className={`inline-flex items-baseline tracking-[-0.02em] ${textSize}`}>
        <span className="font-bold text-[#D8EC36]">Z</span>
        <span className="font-bold text-white">OIKO</span>
        <span className="ml-1 font-normal text-[#e5e7eb]">Domains</span>
        <sup className="ml-0.5 text-[9px] font-medium text-[#9ca394]">™</sup>
      </span>
    </span>
  );
}

/**
 * Official Zoiko Domains logo mark.
 */
export function BrandMark({
  className = '',
  tone = 'light',
  size = 'md',
}: BrandMarkProps) {
  const heightClass = size === 'sm' ? 'h-[24px]' : 'h-[30px]';

  if (tone === 'dark') {
    return <DarkSurfaceMark className={className} size={size} />;
  }

  return (
    <>
      <span className={`zoiko-brand-light inline-flex items-center select-none ${className}`}>
        <picture>
          <source srcSet="/brand/WebP/zoikodomains-logo-webp.webp" type="image/webp" />
          <img
            src="/brand/PNG/zoikodomains-logo-png.png"
            alt="Zoiko Domains"
            className={`${heightClass} w-auto object-contain`}
          />
        </picture>
      </span>
      <span className={`zoiko-brand-dark hidden ${className}`}>
        <DarkSurfaceMark size={size} />
      </span>
    </>
  );
}
