import type { StarterPageContent, StarterWidgetKind } from '@zoiko/shared';

// The "Continue building" checklist: what a page still needs to feel finished. Every item is worked out from the page
// itself, so it ticks off as the customer adds and fills in the blocks, and nothing here is stored.

export interface ContinueItem {
  id: string;
  label: string;
  hint: string;
  done: boolean;
  /** The block that is added when the customer picks the item. Publishing has none. */
  addKind: StarterWidgetKind | null;
}

type Sections = StarterPageContent['sections'];

const has = (sections: Sections, kind: StarterWidgetKind, ready: (s: Sections[number]) => boolean = () => true) =>
  sections.some((s) => s.kind === kind && ready(s));

/** A block with real content: placeholder blocks ("sample") count as still to do. */
const filledIn = (s: Sections[number]) => !s.sample;

export function continueItems(draft: StarterPageContent, published: { status?: string; hasUnpublishedChanges?: boolean } | null): ContinueItem[] {
  const sections = draft.sections;
  return [
    { id: 'prices', label: 'Services & pricing', hint: 'List what you offer and what it costs', done: has(sections, 'price_pills', filledIn) || has(sections, 'pricing_card'), addKind: 'price_pills' },
    { id: 'gallery', label: 'Photo gallery', hint: 'Show your work in pictures', done: has(sections, 'gallery', (s) => (s.galleryImages?.length ?? 0) > 0), addKind: 'gallery' },
    { id: 'booking', label: 'Online booking', hint: 'A clear way for visitors to get in touch', done: has(sections, 'booking_band'), addKind: 'booking_band' },
    { id: 'reviews', label: 'Customer reviews', hint: 'Add what real customers say', done: has(sections, 'reviews', filledIn), addKind: 'reviews' },
    { id: 'numbers', label: 'Business numbers', hint: 'Years, customers, ratings at a glance', done: has(sections, 'stats', filledIn), addKind: 'stats' },
    { id: 'publish', label: 'Publish your site', hint: 'Put it live on your domain', done: published?.status === 'PUBLISHED' && !published.hasUnpublishedChanges, addKind: null },
  ];
}

/** How many items are done, and how many there are. */
export function continueProgress(items: ContinueItem[]): { done: number; total: number } {
  return { done: items.filter((i) => i.done).length, total: items.length };
}
