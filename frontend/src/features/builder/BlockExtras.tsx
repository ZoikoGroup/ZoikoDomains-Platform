'use client';

import React from 'react';
import { isStarterConfirmableKind, type StarterPageSection } from '@zoiko/shared';
import { isLineBlockKind, LineBlockEditor } from './LineBlockEditor';

const HINTS: Record<string, string> = {
  stats: 'One figure per line, like "15+|Years in business". Up to 4.',
  price_pills: 'One option per line, like "Haircut|$25". Start a line with * to mark it Recommended. Up to 8.',
  reviews: 'One review per line, like "Great service!|Jane D.|5" (the rating is optional). Up to 3.',
};
/** Top-level blocks of the home page grouped the way the page shows them: dividers start a new outer section. */
function gridGroups(sections: StarterPageSection[]): number[][] {
  const groups: number[][] = [[]];
  sections.forEach((s, idx) => {
    if (s.placement && s.placement !== 'grid') return;
    if ((s.kind ?? 'card') === 'divider') {
      if (groups[groups.length - 1]!.length > 0) groups.push([]);
      return;
    }
    groups[groups.length - 1]!.push(idx);
  });
  return groups.filter((g) => g.length > 0);
}

/** "Show in the header menu" for a whole outer content section: the menu jumps to the section's first block. */
export function OuterMenuOption({
  sections,
  part,
  onPatch,
}: {
  sections: StarterPageSection[];
  part?: number;
  onPatch: (index: number, navLabel: string | undefined) => void;
}) {
  const group = gridGroups(sections)[part ?? 0];
  const first = group?.[0];
  if (first === undefined) return null;
  const sec = sections[first]!;
  const fallback = (sec.title.trim() || 'Section').slice(0, 24);
  return (
    <div className="space-y-1.5 rounded-lg border border-neutral-200 bg-white p-2.5 dark:border-neutral-800 dark:bg-neutral-950">
      <label className="flex items-center gap-2 text-xs font-medium text-neutral-700 dark:text-neutral-300">
        <input type="checkbox" checked={sec.navLabel !== undefined} onChange={(e) => onPatch(first, e.target.checked ? fallback : undefined)} />
        Show in the header menu
      </label>
      {sec.navLabel !== undefined && (
        <label className="block">
          <span className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">Menu name</span>
          <input
            type="text"
            maxLength={24}
            value={sec.navLabel}
            onChange={(e) => onPatch(first, e.target.value.replace(/[<>]/g, ''))}
            onBlur={() => !sec.navLabel?.trim() && onPatch(first, fallback)}
            className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
          />
        </label>
      )}
    </div>
  );
}

const FIXED_MENU_DEFAULT = { home: 'Home', about: 'About', contact: 'Contact' } as const;

/** "Show in the header menu" for the top banner, the About text and the contact form, which have their own fixed menu items. */
export function FixedMenuOption({
  part,
  names,
  hidden,
  onChange,
}: {
  part: 'home' | 'about' | 'contact';
  names?: { home?: string; about?: string; contact?: string };
  hidden?: Array<'home' | 'about' | 'contact'>;
  onChange: (next: { names: { home?: string; about?: string; contact?: string }; hidden: Array<'home' | 'about' | 'contact'> }) => void;
}) {
  const shown = !(hidden ?? []).includes(part);
  const name = names?.[part] ?? '';
  const setName = (v: string | undefined) => {
    const next = { ...(names ?? {}) };
    if (v) next[part] = v;
    else delete next[part];
    onChange({ names: next, hidden: hidden ?? [] });
  };
  return (
    <div className="space-y-1.5 rounded-lg border border-neutral-200 bg-white p-2.5 dark:border-neutral-800 dark:bg-neutral-950">
      <label className="flex items-center gap-2 text-xs font-medium text-neutral-700 dark:text-neutral-300">
        <input
          type="checkbox"
          checked={shown}
          onChange={(e) =>
            onChange({ names: names ?? {}, hidden: e.target.checked ? (hidden ?? []).filter((h) => h !== part) : [...(hidden ?? []).filter((h) => h !== part), part] })
          }
        />
        Show in the header menu
      </label>
      {shown && (
        <label className="block">
          <span className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">Menu name</span>
          <input
            type="text"
            maxLength={24}
            value={name}
            placeholder={FIXED_MENU_DEFAULT[part]}
            onChange={(e) => setName(e.target.value.replace(/[<>]/g, '') || undefined)}
            className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
          />
        </label>
      )}
    </div>
  );
}

/** The short text and button the home page's contact section shows when the site has its own contact page. */
export function ContactLinkFields({
  heading,
  summary,
  button,
  withLink = true,
  onChange,
}: {
  heading?: string;
  summary?: string;
  button?: string;
  withLink?: boolean;
  onChange: (next: { contactHeading?: string; contactSummary?: string; contactButton?: string }) => void;
}) {
  const field =
    'w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100';
  const label = 'mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400';
  return (
    <div className="space-y-2 rounded-lg border border-neutral-200 bg-white p-2.5 dark:border-neutral-800 dark:bg-neutral-950">
      <label className="block">
        <span className={label}>Heading</span>
        <input
          type="text"
          maxLength={60}
          value={heading ?? ''}
          placeholder="Get in touch"
          onChange={(e) => onChange({ contactHeading: e.target.value.replace(/[<>]/g, '') || undefined, contactSummary: summary, contactButton: button })}
          className={field}
        />
      </label>
      {withLink && (
      <>
      <p className="m-0 text-xs font-medium text-neutral-700 dark:text-neutral-300">This site has a contact page. The button below opens it.</p>
      <label className="block">
        <span className={label}>Short text</span>
        <textarea
          rows={3}
          maxLength={200}
          value={summary ?? ''}
          placeholder="Questions, ideas or a special request? Send us a message and we will get back to you."
          onChange={(e) => onChange({ contactHeading: heading, contactSummary: e.target.value.replace(/[<>]/g, '') || undefined, contactButton: button })}
          className={field}
        />
      </label>
      <label className="block">
        <span className={label}>Button name</span>
        <input
          type="text"
          maxLength={24}
          value={button ?? ''}
          placeholder="Contact us"
          onChange={(e) => onChange({ contactHeading: heading, contactSummary: summary, contactButton: e.target.value.replace(/[<>]/g, '') || undefined })}
          className={field}
        />
      </label>
      </>
      )}
    </div>
  );
}

const CARD_KINDS = ['card', 'bullets', 'points', 'pricing_card', 'image_card'];

/**
 * Extra controls for a selected block: the sample-content notice and its confirm button, how to write the
 * block's lines, and the small tag on a card.
 */
export function BlockExtras({
  sec,
  onPatch,
  hasDesign = false,
  canMenu = false,
}: {
  canMenu?: boolean;
  sec: StarterPageSection;
  onPatch: (patch: Partial<StarterPageSection>) => void;
  hasDesign?: boolean;
}) {
  const kind = sec.kind ?? 'card';
  const hint = HINTS[kind];
  const showBadge = CARD_KINDS.includes(kind);
  const isGallery = kind === 'gallery';
  const isBand = kind === 'booking_band' && hasDesign;
  const menuOk = canMenu && kind !== 'divider' && (!sec.placement || sec.placement === 'grid');
  if (!sec.sample && !hint && !showBadge && !isGallery && !isBand && !menuOk) return null;
  return (
    <div className="space-y-2" data-testid="block-extras">
      {menuOk && (
        <div className="space-y-1.5 rounded-lg border border-neutral-200 bg-neutral-50/70 p-2.5 dark:border-neutral-800 dark:bg-neutral-900/40">
          <label className="flex items-center gap-2 text-xs font-medium text-neutral-700 dark:text-neutral-300">
            <input
              type="checkbox"
              checked={sec.navLabel !== undefined}
              onChange={(e) => onPatch({ navLabel: e.target.checked ? (sec.title.trim() || 'Section').slice(0, 24) : undefined })}
            />
            Show in the header menu
          </label>
          {sec.navLabel !== undefined && (
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">Menu name</span>
              <input
                type="text"
                maxLength={24}
                value={sec.navLabel}
                onChange={(e) => onPatch({ navLabel: e.target.value.replace(/[<>]/g, '') })}
                onBlur={() => !sec.navLabel?.trim() && onPatch({ navLabel: (sec.title.trim() || 'Section').slice(0, 24) })}
                className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
              />
            </label>
          )}
        </div>
      )}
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
