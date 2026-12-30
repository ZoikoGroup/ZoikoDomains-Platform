import React from 'react';

/**
 * Lightweight skeleton placeholders shown while list/table/card data loads, so a page keeps its
 * shape instead of collapsing to a centered spinner. Purely presentational: a shimmering grey block
 * with `animate-pulse`. Use the composed variants (SkeletonTable, SkeletonList, SkeletonCards) for
 * the common cases, or the base `Skeleton` for a one-off block.
 */

export function Skeleton({ className = '' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-[6px] bg-[#e7e7e7] dark:bg-neutral-800 ${className}`}
    />
  );
}

/** A few lines of fake text, the last one shorter. */
export function SkeletonText({ lines = 3, className = '' }: { lines?: number; className?: string }) {
  return (
    <div className={`space-y-2 ${className}`}>
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton key={i} className={`h-3.5 ${i === lines - 1 ? 'w-2/3' : 'w-full'}`} />
      ))}
    </div>
  );
}

/** Placeholder for a data table: a header strip plus `rows` × `cols` cells. */
export function SkeletonTable({
  rows = 6,
  cols = 4,
  className = '',
}: {
  rows?: number;
  cols?: number;
  className?: string;
}) {
  return (
    <div role="status" aria-label="Loading" className={`w-full ${className}`}>
      <span className="sr-only">Loading…</span>
      <div className="mb-3 flex gap-4 border-b border-[#ececec] pb-3 dark:border-neutral-800">
        {Array.from({ length: cols }).map((_, c) => (
          <Skeleton key={c} className="h-3.5 flex-1" />
        ))}
      </div>
      <div className="space-y-3">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="flex items-center gap-4 py-1">
            {Array.from({ length: cols }).map((_, c) => (
              <Skeleton key={c} className={`h-4 flex-1 ${c === 0 ? 'max-w-[40%]' : ''}`} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Placeholder for a stack of list rows (name + meta + trailing control). */
export function SkeletonList({ rows = 5, className = '' }: { rows?: number; className?: string }) {
  return (
    <div role="status" aria-label="Loading" className={`space-y-3 ${className}`}>
      <span className="sr-only">Loading…</span>
      {Array.from({ length: rows }).map((_, r) => (
        <div
          key={r}
          className="flex items-center justify-between gap-4 rounded-[10px] border border-[#ececec] p-4 dark:border-neutral-800"
        >
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-3 w-1/2" />
          </div>
          <Skeleton className="h-8 w-20 rounded-full" />
        </div>
      ))}
    </div>
  );
}

/** Placeholder grid of cards. */
export function SkeletonCards({
  count = 3,
  className = '',
}: {
  count?: number;
  className?: string;
}) {
  return (
    <div
      role="status"
      aria-label="Loading"
      className={`grid gap-4 sm:grid-cols-2 lg:grid-cols-3 ${className}`}
    >
      <span className="sr-only">Loading…</span>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="rounded-[12px] border border-[#ececec] p-5 dark:border-neutral-800">
          <Skeleton className="mb-3 h-5 w-2/3" />
          <SkeletonText lines={3} />
          <Skeleton className="mt-4 h-8 w-24 rounded-full" />
        </div>
      ))}
    </div>
  );
}
