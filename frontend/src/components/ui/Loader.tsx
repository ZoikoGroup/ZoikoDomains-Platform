import React from 'react';

interface LoaderProps {
  /** Full-viewport workspace loader. */
  fullScreen?: boolean;
  /** Visual size of the loader. */
  size?: 'sm' | 'md' | 'lg';
  /** Optional subtle label. */
  label?: string;
  className?: string;
}

function ZoikoOrbitalLoader({
  size = 'md',
  label,
}: {
  size?: 'sm' | 'md' | 'lg';
  label?: string;
}) {
  if (size === 'sm') {
    return (
      <>
        <div className="relative flex h-5 w-5 items-center justify-center">
          <span
            aria-hidden="true"
            className="animate-zoiko-orbit absolute inset-0 rounded-full border-2 border-[#e5e7eb] border-t-[#181a15] border-r-[#65a30d]"
          />
          <span
            aria-hidden="true"
            className="animate-zoiko-orbit-reverse absolute inset-[3px] rounded-full border-[1.5px] border-transparent border-b-[#D8EC36] border-l-[#65a30d]/60"
          />
        </div>
        {label && <span className="text-[12.5px] font-medium text-[#737373]">{label}</span>}
      </>
    );
  }

  const outerSize = size === 'lg' ? 'h-20 w-20' : 'h-16 w-16';
  const iconBox = size === 'lg' ? 'h-10 w-10 rounded-[10px]' : 'h-8 w-8 rounded-[8px]';
  const iconImg = size === 'lg' ? 'h-6 w-6' : 'h-5 w-5';

  return (
    <>
      <div className={`relative flex items-center justify-center ${outerSize}`}>
        <span
          aria-hidden="true"
          className="animate-zoiko-orbit absolute inset-0 rounded-full border-[3px] border-[#e5e7eb] border-t-[#181a15] border-r-[#65a30d]"
        />
        <span
          aria-hidden="true"
          className="animate-zoiko-orbit-reverse absolute inset-2 rounded-full border-[2.5px] border-transparent border-b-[#D8EC36] border-l-[#65a30d]/60"
        />
        <div className={`flex items-center justify-center bg-[#181a15] shadow-sm ${iconBox}`}>
          <img
            src="/brand/PNG/zoikodomains-icon-png.png"
            alt="Zoiko Domains"
            className={`object-contain ${iconImg}`}
          />
        </div>
      </div>

      <div aria-hidden="true" className="mt-3.5 flex items-center gap-1.5">
        <span className="animate-zoiko-dot-1 h-1.5 w-1.5 rounded-full bg-[#181a15]" />
        <span className="animate-zoiko-dot-2 h-1.5 w-1.5 rounded-full bg-[#65a30d]" />
        <span className="animate-zoiko-dot-3 h-1.5 w-1.5 rounded-full bg-[#D8EC36]" />
      </div>

      {label && <p className="mt-2.5 text-[13px] font-medium text-[#525252]">{label}</p>}
    </>
  );
}

export function Loader({
  fullScreen = false,
  size = 'md',
  label,
  className = '',
}: LoaderProps) {
  if (fullScreen) {
    return (
      <main
        role="status"
        aria-label={label ?? 'Loading'}
        className={`flex min-h-screen flex-col items-center justify-center bg-[#f4f5f4] p-6 ${className}`}
      >
        <ZoikoOrbitalLoader size="lg" label={label} />
      </main>
    );
  }

  return (
    <div
      role="status"
      aria-label={label ?? 'Loading'}
      className={`flex flex-col items-center justify-center ${
        size === 'sm' ? 'flex-row gap-2 py-1' : 'py-10'
      } ${className}`}
    >
      <ZoikoOrbitalLoader size={size} label={label} />
    </div>
  );
}
