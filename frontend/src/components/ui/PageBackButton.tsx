'use client';

import React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import Link from 'next/link';

/**
 * Back arrow shown beside a page title while one of its tabs is open (?tab=...).
 * Works like the browser's Back button; falls back to the overview when there is no history.
 * Tab clicks add history entries, so Back returns to the previously open tab.
 * Pass `show` and `onBack` for pages that keep the tab in state instead of the URL.
 */
export function PageBackButton({ show, onBack }: { show?: boolean; onBack?: () => void }) {
  const router = useRouter();
  const params = useSearchParams();
  const visible = show ?? Boolean(params.get('tab'));
  if (!visible) return null;

  return (
    <button
      type="button"
      aria-label="Go back"
      onClick={() => {
        if (onBack) return onBack();
        if (window.history.length > 1) router.back();
        else router.push('/overview');
      }}
      className="-ml-1.5 shrink-0 rounded-[8px] p-1.5 text-[#737373] transition-colors hover:bg-[#f4f4f5] hover:text-[#171717] cursor-pointer"
    >
      <ChevronLeft className="h-5 w-5" />
    </button>
  );
}

/**
 * The platform's back button (same look as PageBackButton): a chevron in a rounded hover area,
 * placed before a page or dialog title. `text` adds a short label where no title is beside it.
 */
export function BackButton({ href, onClick, label, text }: { href?: string; onClick?: () => void; label: string; text?: string }) {
  const cls = `-ml-1.5 inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded-[8px] p-1.5 text-[#737373] transition-colors hover:bg-[#f4f4f5] hover:text-[#171717] ${
    text ? 'pr-2.5 text-[13px] font-medium' : ''
  }`;
  const body = (
    <>
      <ChevronLeft className="h-5 w-5" />
      {text && <span>{text}</span>}
    </>
  );
  return href ? (
    <Link href={href} aria-label={label} className={cls}>
      {body}
    </Link>
  ) : (
    <button type="button" aria-label={label} onClick={onClick} className={cls}>
      {body}
    </button>
  );
}
