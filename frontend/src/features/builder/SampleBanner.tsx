'use client';

import React from 'react';
import { removeStarterSampleBlocks, starterSampleBlocks, type StarterPageContent } from '@zoiko/shared';

/**
 * Tells the customer how many blocks still hold sample text (which blocks publishing), and removes them all in
 * one click for anyone who does not want them.
 */
export function SampleBanner({
  draft,
  onChange,
  onSelect,
}: {
  draft: StarterPageContent;
  onChange: (next: StarterPageContent) => void;
  /** Select a sample block so it can be edited. */
  onSelect?: (path: number[]) => void;
}) {
  const samples = starterSampleBlocks(draft.sections);
  if (samples.length === 0) return null;
  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200" data-testid="sample-banner">
      <p className="m-0 font-medium">
        {samples.length === 1 ? '1 block holds' : `${samples.length} blocks hold`} sample text:
      </p>
      <ul className="m-0 mt-1 list-none space-y-0.5 p-0">
        {samples.slice(0, 6).map((b) => (
          <li key={b.path.join('-')}>
            {onSelect ? (
              <button type="button" onClick={() => onSelect(b.path)} className="text-left font-medium underline hover:no-underline">
                {b.title}
              </button>
            ) : (
              b.title
            )}
          </li>
        ))}
        {samples.length > 6 && <li>and {samples.length - 6} more</li>}
      </ul>
      <p className="m-0 mt-1">Replace it with your real details before you publish. Reviews must be your own, or removed.</p>
      <button
        type="button"
        onClick={() => onChange({ ...draft, sections: removeStarterSampleBlocks(draft.sections) })}
        className="mt-2 rounded-md border border-amber-400 bg-white px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 dark:bg-transparent dark:text-amber-200"
      >
        Remove all sample blocks
      </button>
    </div>
  );
}
