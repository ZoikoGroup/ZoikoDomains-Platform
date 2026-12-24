'use client';

import React from 'react';
import { isStarterConfirmableKind, type StarterPageSection } from '@zoiko/shared';
import { isLineBlockKind, LineBlockEditor } from './LineBlockEditor';

const HINTS: Record<string, string> = {
  stats: 'One figure per line, like "15+|Years in business". Up to 4.',
  price_pills: 'One option per line, like "Haircut|$25". Start a line with * to mark it Recommended. Up to 8.',
  reviews: 'One review per line, like "Great service!|Jane D.|5" (the rating is optional). Up to 3.',
};
const CARD_KINDS = ['card', 'bullets', 'points', 'pricing_card', 'image_card'];

/**
 * Extra controls for a selected block: the sample-content notice and its confirm button, how to write the
 * block's lines, and the small tag on a card.
 */
export function BlockExtras({
  sec,
  onPatch,
  hasDesign = false,
}: {
  sec: StarterPageSection;
  onPatch: (patch: Partial<StarterPageSection>) => void;
  hasDesign?: boolean;
}) {
  const kind = sec.kind ?? 'card';
  const hint = HINTS[kind];
  const showBadge = CARD_KINDS.includes(kind);
  const isGallery = kind === 'gallery';
  const isBand = kind === 'booking_band' && hasDesign;
  if (!sec.sample && !hint && !showBadge && !isGallery && !isBand) return null;
  return (
    <div className="space-y-2" data-testid="block-extras">
      {sec.sample && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
          <p className="m-0 font-medium">Sample text. It must be replaced before you can publish.</p>
          {isStarterConfirmableKind(kind) ? (
            <>
              <p className="m-0 mt-1">Change it to your real details, or confirm it is accurate.</p>
              <button
                type="button"
                onClick={() => onPatch({ sample: false })}
                className="mt-2 rounded-md border border-amber-400 bg-white px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 dark:bg-transparent dark:text-amber-200"
              >
                These details are accurate
              </button>
            </>
          ) : (
            <p className="m-0 mt-1">Replace every review with a real one from a customer, or delete this block. Reviews cannot be confirmed as they are.</p>
          )}
        </div>
      )}
      {isLineBlockKind(kind) ? (
        <LineBlockEditor kind={kind} body={sec.body} onBody={(body) => onPatch({ body })} />
      ) : (
        hint && <p className="m-0 text-[11px] text-neutral-500 dark:text-neutral-400">{hint}</p>
      )}
      {isBand && (
        <div className="space-y-1.5">
          <span className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">Strip colour</span>
          <div className="flex gap-1.5">
            {(['primary', 'secondary', 'highlight'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => onPatch({ tone: t === 'primary' ? undefined : t })}
                className={`rounded-full border px-2.5 py-1 text-xs capitalize transition ${
                  (sec.tone ?? 'primary') === t
                    ? 'border-neutral-900 bg-neutral-900 text-white dark:border-[#D8EC36] dark:bg-[#D8EC36] dark:text-[#171717]'
                    : 'border-neutral-200 text-neutral-700 hover:border-neutral-400 dark:border-neutral-700 dark:text-neutral-300'
                }`}
              >
                {t === 'primary' ? 'Main' : t === 'secondary' ? 'Second' : 'Highlight'}
              </button>
            ))}
          </div>
        </div>
      )}
      {isGallery && (
        <div className="space-y-1.5">
          <span className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">Photo layout</span>
          <div className="flex gap-1.5">
            {([['grid', 'Even grid'], ['feature', 'One large photo']] as const).map(([v, label]) => (
              <button
                key={v}
                type="button"
                onClick={() => onPatch({ galleryLayout: v })}
                className={`rounded-full border px-2.5 py-1 text-xs transition ${
                  (sec.galleryLayout ?? 'grid') === v
                    ? 'border-neutral-900 bg-neutral-900 text-white dark:border-[#D8EC36] dark:bg-[#D8EC36] dark:text-[#171717]'
                    : 'border-neutral-200 text-neutral-700 hover:border-neutral-400 dark:border-neutral-700 dark:text-neutral-300'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300">
            <input type="checkbox" checked={sec.galleryZoom === true} onChange={(e) => onPatch({ galleryZoom: e.target.checked || undefined })} className="h-3.5 w-3.5 accent-neutral-900" />
            Visitors can click a photo to enlarge it
          </label>
        </div>
      )}
      {showBadge && (
        <label className="block">
          <span className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">Small tag on the card (optional, e.g. Popular)</span>
          <input
            value={sec.badge ?? ''}
            maxLength={20}
            onChange={(e) => onPatch({ badge: e.target.value.replace(/[<>]/g, '') || undefined })}
            className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
          />
        </label>
      )}
    </div>
  );
}
