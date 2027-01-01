import type { StarterPageSection } from '@zoiko/shared';

// Page recipes: the blocks a brand-new page gets around the model's own cards, by website type.
// The model may suggest the wording of the extras; anything missing or unusable is replaced by safe generic text,
// so a page never has a gap. Stats, prices and reviews are always placeholders ("sample") until the customer
// replaces or confirms them (reviews can only be replaced), see starter-page-service.ts.

export interface RecipeExtras {
  statsTitle?: string;
  stats: Array<{ value: string; label: string }>;
  pricesTitle?: string;
  prices: Array<{ label: string; price: string }>;
  reviewsTitle?: string;
  reviews: Array<{ quote: string; name: string; rating: number }>;
  band: { title: string; body: string; button: string };
}

export const DEFAULT_RECIPE_EXTRAS: RecipeExtras = {
  stats: [
    { value: '10+', label: 'Years of experience' },
    { value: '100+', label: 'Happy customers' },
    { value: '5.0', label: 'Average rating' },
  ],
  prices: [
    { label: 'Standard', price: '$40' },
    { label: 'Extended', price: '$65' },
    { label: 'Consultation', price: '$20' },
  ],
  reviews: [
    { quote: 'Friendly, quick and great value.', name: 'Customer name', rating: 5 },
    { quote: 'Exactly what we needed.', name: 'Customer name', rating: 5 },
  ],
  band: { title: 'Ready to get started?', body: 'Tell us what you need and we will get back to you.', button: 'Get in touch' },
};

/** What each website type gets. `cards` are the model's own cards; the rest are added around them. */
type RecipeStep = 'stats' | 'cards' | 'prices' | 'reviews' | 'band';
/** The first line of each list is the standard order; a site with a name picks one of the others by that name, so sites of one type do not all read alike. */
export const RECIPE_VARIANTS: Record<string, ReadonlyArray<ReadonlyArray<RecipeStep>>> = {
  business: [
    ['stats', 'cards', 'prices', 'reviews', 'band'],
    ['cards', 'stats', 'reviews', 'band'],
    ['cards', 'reviews', 'prices', 'band'],
    ['stats', 'cards', 'reviews', 'band'],
  ],
  store: [
    ['cards', 'prices', 'reviews', 'band'],
    ['cards', 'reviews', 'band'],
    ['cards', 'reviews', 'prices', 'band'],
    ['stats', 'cards', 'prices', 'band'],
  ],
  portfolio: [['cards', 'band'], ['cards', 'reviews', 'band'], ['stats', 'cards', 'band']],
  blog: [['cards']],
  coming_soon: [['cards']],
};
export const RECIPES: Record<string, ReadonlyArray<RecipeStep>> = Object.fromEntries(
  Object.entries(RECIPE_VARIANTS).map(([k, v]) => [k, v[0]!]),
);

const hashText = (t: string): number => {
  let h = 5381;
  for (let i = 0; i < t.length; i++) h = (Math.imul(h, 33) + t.charCodeAt(i)) >>> 0;
  return h;
};

/** Plain, short text that fits a "|"-separated line. Returns null when it is not usable. */
const text = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim();
  if (!t || t.length > max) return null;
  if (/[<>|]/.test(t) || /https?:\/\/|www\./i.test(t) || /[\u0000-\u001f\u007f]/.test(t)) return null;
  return t;
};

/** Headings that suit who the site is for: a person's page does not say "Our numbers" or "What customers say". */
export function defaultRecipeTitles(category: string): { stats: string; prices: string; reviews: string } {
  if (category === 'portfolio') return { stats: 'Highlights', prices: 'Ways to work together', reviews: 'Kind words' };
  if (category === 'blog') return { stats: 'At a glance', prices: 'Support the blog', reviews: 'What readers say' };
  if (category === 'store') return { stats: 'Why shop with us', prices: 'Prices', reviews: 'What shoppers say' };
  return { stats: 'Our numbers', prices: 'Prices', reviews: 'What customers say' };
}

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The model's suggested wording, with every item checked. Unusable parts come from the defaults. */
export function parseRecipeExtras(raw: unknown): RecipeExtras {
  const r = obj(raw);
  const stats = list(r.stats)
    .map((x) => ({ value: text(obj(x).value, 12), label: text(obj(x).label, 40) }))
    .filter((x): x is { value: string; label: string } => Boolean(x.value && x.label))
    .slice(0, 4);
  const prices = list(r.prices)
    .map((x) => ({ label: text(obj(x).label, 40), price: text(obj(x).price, 16) }))
    .filter((x): x is { label: string; price: string } => Boolean(x.label && x.price))
    .slice(0, 6);
  const reviews = list(r.reviews)
    .map((x) => {
      const rating = Number(obj(x).rating);
      return { quote: text(obj(x).quote, 120), name: text(obj(x).name, 30), rating: Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : 5 };
    })
    .filter((x): x is { quote: string; name: string; rating: number } => Boolean(x.quote && x.name))
    .slice(0, 3);
  const b = obj(r.band);
  const band = { title: text(b.title, 60), body: text(b.body, 140), button: text(b.button, 30) };
  return {
    ...(text(r.statsTitle, 50) ? { statsTitle: text(r.statsTitle, 50)! } : {}),
    // A stats row with fewer than three figures looks thin, so it is replaced as a whole.
    stats: stats.length >= 3 ? stats : DEFAULT_RECIPE_EXTRAS.stats,
    ...(text(r.pricesTitle, 50) ? { pricesTitle: text(r.pricesTitle, 50)! } : {}),
    prices: prices.length >= 2 ? prices : DEFAULT_RECIPE_EXTRAS.prices,
    ...(text(r.reviewsTitle, 50) ? { reviewsTitle: text(r.reviewsTitle, 50)! } : {}),
    reviews: reviews.length >= 2 ? reviews : DEFAULT_RECIPE_EXTRAS.reviews,
    band: band.title && band.body && band.button ? { title: band.title, body: band.body, button: band.button } : DEFAULT_RECIPE_EXTRAS.band,
  };
}

/**
 * A divider that splits a short run of cards (2 + 1, or 1 + 2) leaves one card alone on a row with empty space beside it.
 * Such a divider is removed so the cards sit in one grid. Dividers between larger groups, or next to other blocks, stay.
 */
export function mergeSplitCardRows(sections: StarterPageSection[]): StarterPageSection[] {
  const isCard = (s: StarterPageSection | undefined) => Boolean(s) && ['card', 'image_card', 'points', 'bullets'].includes(s!.kind ?? 'card') && (!s!.placement || s!.placement === 'grid');
  const drop = new Set<number>();
  sections.forEach((s, i) => {
    if (s.kind !== 'divider') return;
    let before = 0;
    for (let j = i - 1; j >= 0 && isCard(sections[j]); j--) before++;
    let after = 0;
    for (let j = i + 1; j < sections.length && isCard(sections[j]); j++) after++;
    if (before >= 1 && after >= 1 && before + after <= 4 && (before === 1 || after === 1)) drop.add(i);
  });
  return drop.size ? sections.filter((_, i) => !drop.has(i)) : sections;
}

const has = (sections: ReadonlyArray<StarterPageSection>, kind: string) => sections.some((s) => s.kind === kind);

/**
 * The model's cards plus the blocks the website type calls for. A kind the model already wrote itself is not
 * added a second time. The first card of a business or store page gets a small "Featured" tag.
 */
export function applyRecipe(
  category: string,
  cards: StarterPageSection[],
  extras: RecipeExtras,
  limit = 24,
  seed?: string,
): StarterPageSection[] {
  const variants = RECIPE_VARIANTS[category] ?? RECIPE_VARIANTS.blog!;
  // Different from the hero/card picks (which use the low bits) so the choices do not move together.
  const titles = defaultRecipeTitles(category);
  const steps = seed && seed.trim() ? variants[(hashText(seed.trim().toLowerCase()) >>> 16) % variants.length]! : variants[0]!;
  const out: StarterPageSection[] = [];
  for (const step of steps) {
    if (step === 'cards') {
      const tagFirst = (category === 'business' || category === 'store') && cards.length >= 2;
      cards.forEach((c, i) => out.push(tagFirst && i === 0 && !c.badge && (!c.kind || c.kind === 'card') ? { ...c, badge: 'Featured' } : c));
    } else if (step === 'stats' && !has(cards, 'stats') && extras.stats !== DEFAULT_RECIPE_EXTRAS.stats) {
      // Stats, prices and reviews are added only when the model wrote them for this business; the stock samples are never forced in.
      out.push({ kind: 'stats', title: extras.statsTitle || titles.stats, body: extras.stats.map((x) => `${x.value}|${x.label}`).join('\n'), icon: 'trending', sample: true });
    } else if (step === 'prices' && !has(cards, 'price_pills') && extras.prices !== DEFAULT_RECIPE_EXTRAS.prices) {
      // Only when the model wrote prices for this business: made-up dollar amounts on a law firm or a studio are plainly wrong.
      out.push({
        kind: 'price_pills',
        title: extras.pricesTitle || titles.prices,
        body: extras.prices.map((x, i) => `${i === 0 ? '*' : ''}${x.label}|${x.price}`).join('\n'),
        icon: 'tag',
        sample: true,
      });
    } else if (step === 'reviews' && !has(cards, 'reviews') && extras.reviews !== DEFAULT_RECIPE_EXTRAS.reviews) {
      out.push({ kind: 'reviews', title: extras.reviewsTitle || titles.reviews, body: extras.reviews.map((x) => `${x.quote}|${x.name}|${x.rating}`).join('\n'), icon: 'message', sample: true });
    } else if (step === 'band' && !has(cards, 'booking_band')) {
      out.push({ kind: 'booking_band', title: extras.band.title, body: extras.band.body, ctaLabel: extras.band.button, icon: 'send' });
    }
  }
  // Never past the page limit: the extras are the first to go.
  const merged = mergeSplitCardRows(out);
  return merged.length > limit ? merged.slice(0, limit) : merged;
}
