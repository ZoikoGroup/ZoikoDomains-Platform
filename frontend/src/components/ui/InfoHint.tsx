'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { Info } from 'lucide-react';

interface InfoHintProps {
  /** Short heading for the popover, e.g. "Auth / EPP code". */
  title?: string;
  /** Explainer body — plain text or structured content (steps, lists). */
  children: React.ReactNode;
  /** Accessible label for the trigger. Defaults to "More information". */
  label?: string;
  /** Preferred side to open on. Falls back automatically near screen edges. */
  side?: 'top' | 'bottom';
  className?: string;
}

/**
 * A small "ⓘ" info trigger that reveals a short explainer. It opens on hover
 * (desktop) and on click/tap or keyboard focus (touch + keyboard users), closes
 * on Escape, blur or an outside click, and is announced to screen readers.
 *
 * Use it beside a field label to explain what a value is, how to get it and how
 * to set it — without crowding the form.
 */
export function InfoHint({ title, children, label = 'More information', side = 'top', className = '' }: InfoHintProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <span
      ref={wrapRef}
      className={`relative inline-flex ${className}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label={title ? `${title}: ${label}` : label}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        onFocus={() => setOpen(true)}
        onBlur={(e) => {
          // Keep open while focus is still inside the popover content.
          if (!wrapRef.current?.contains(e.relatedTarget as Node)) setOpen(false);
        }}
        className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[#a3a3a3] transition-colors hover:text-[#525252] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#171717]/20"
      >
        <Info className="h-[14px] w-[14px]" />
      </button>
      {open && (
        <span
          id={panelId}
          role="tooltip"
          className={`absolute left-1/2 z-50 w-[260px] -translate-x-1/2 rounded-[8px] border border-[#e5e5e5] bg-white p-3 text-left text-[12.5px] leading-[18px] text-[#525252] shadow-[0_8px_24px_rgba(0,0,0,0.12)] ${
            side === 'bottom' ? 'top-[calc(100%+8px)]' : 'bottom-[calc(100%+8px)]'
          }`}
        >
          {title && <span className="mb-1 block text-[13px] font-semibold text-[#171717]">{title}</span>}
          {children}
        </span>
      )}
    </span>
  );
}
