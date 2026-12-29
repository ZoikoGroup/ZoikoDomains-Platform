'use client';

import { useMemo, useState } from 'react';

/**
 * Client-side pagination for a list already loaded in memory. Keeps the page in range when the
 * list shrinks (e.g. after a filter or a delete) and exposes the current slice plus the counts
 * needed to render controls.
 */
export function usePagination<T>(items: T[], pageSize = 10) {
  const [page, setPage] = useState(1);
  const total = items.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  // Clamp without an effect: if the list shrank below the current page, fall back to the last page.
  const safePage = Math.min(page, pageCount);
  const pageItems = useMemo(
    () => items.slice((safePage - 1) * pageSize, safePage * pageSize),
    [items, safePage, pageSize],
  );
  const from = total === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const to = Math.min(safePage * pageSize, total);
  return { page: safePage, setPage, pageCount, pageItems, total, from, to, pageSize };
}

interface PaginationProps {
  page: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  total?: number;
  from?: number;
  to?: number;
  /** What the rows are, for the "x–y of n <label>" summary (e.g. "domains"). */
  label?: string;
  className?: string;
}

/** Prev / page / Next controls. Renders nothing when everything fits on one page. */
export function Pagination({ page, pageCount, onPageChange, total, from, to, label, className }: PaginationProps) {
  if (pageCount <= 1) return null;
  return (
    <div className={`flex items-center justify-between gap-3 pt-3 text-[12.5px] text-[#525252] ${className ?? ''}`}>
      <span>
        {total != null && from != null && to != null ? (
          <>
            {from}–{to} of {total}
            {label ? ` ${label}` : ''}
          </>
        ) : (
          <>
            Page {page} of {pageCount}
          </>
        )}
      </span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onPageChange(page - 1)}
          disabled={page <= 1}
          className="rounded-[6px] border border-[#e5e5e5] px-2.5 py-1 font-medium text-[#171717] enabled:hover:bg-[#fafafa] disabled:opacity-40"
        >
          Previous
        </button>
        <span className="px-1 tabular-nums">
          {page} / {pageCount}
        </span>
        <button
          type="button"
          onClick={() => onPageChange(page + 1)}
          disabled={page >= pageCount}
          className="rounded-[6px] border border-[#e5e5e5] px-2.5 py-1 font-medium text-[#171717] enabled:hover:bg-[#fafafa] disabled:opacity-40"
        >
          Next
        </button>
      </div>
    </div>
  );
}
