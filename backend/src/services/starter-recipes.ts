import type { StarterPageSection } from '@zoiko/shared';

// Page recipes: the blocks a brand-new page gets around the model's own cards, by website type.
// The model may suggest the wording of the extras; anything missing or unusable is replaced by safe generic text,
// so a page never has a gap. Stats, prices and reviews are always placeholders ("sample") until the customer
// replaces or confirms them (reviews can only be replaced), see starter-page-service.ts.

export interface RecipeExtras {
  stats: Array<{ value: string; label: string }>;
  prices: Array<{ label: string; price: string }>;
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
export const RECIPES: Record<string, ReadonlyArray<'stats' | 'cards' | 'prices' | 'reviews' | 'band'>> = {
  business: ['stats', 'cards', 'prices', 'reviews', 'band'],
  store: ['cards', 'prices', 'reviews', 'band'],
  portfolio: ['cards', 'band'],
  blog: ['cards'],
  coming_soon: ['cards'],
};

/** Plain, short text that fits a "|"-separated line. Returns null when it is not usable. */
const text = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim();
  if (!t || t.length > max) return null;
  if (/[<>|]/.test(t) || /https?:\/\/|www\./i.test(t) || /[\u0000-\u001f\u007f]/.test(t)) return null;
  return t;
};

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
    // A stats row with fewer than three figures looks thin, so it is replaced as a whole.
    stats: stats.length >= 3 ? stats : DEFAULT_RECIPE_EXTRAS.stats,
    prices: prices.length >= 2 ? prices : DEFAULT_RECIPE_EXTRAS.prices,
    reviews: reviews.length >= 2 ? reviews : DEFAULT_RECIPE_EXTRAS.reviews,
    band: band.title && band.body && band.button ? { title: band.title, body: band.body, button: band.button } : DEFAULT_RECIPE_EXTRAS.band,
  };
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
): StarterPageSection[] {
  const steps = RECIPES[category] ?? RECIPES.blog!;
  const out: StarterPageSection[] = [];
  for (const step of steps) {
    if (step === 'cards') {
      const tagFirst = (category === 'business' || category === 'store') && cards.length >= 2;
      cards.forEach((c, i) => out.push(tagFirst && i === 0 && !c.badge && (!c.kind || c.kind === 'card') ? { ...c, badge: 'Featured' } : c));
    } else if (step === 'stats' && !has(cards, 'stats')) {
      out.push({ kind: 'stats', title: 'Our numbers', body: extras.stats.map((x) => `${x.value}|${x.label}`).join('\n'), icon: 'trending', sample: true });
    } else if (step === 'prices' && !has(cards, 'price_pills')) {
      out.push({
        kind: 'price_pills',
        title: 'Prices',
        body: extras.prices.map((x, i) => `${i === 0 ? '*' : ''}${x.label}|${x.price}`).join('\n'),
        icon: 'tag',
        sample: true,
      });
    } else if (step === 'reviews' && !has(cards, 'reviews')) {
      out.push({ kind: 'reviews', title: 'What customers say', body: extras.reviews.map((x) => `${x.quote}|${x.name}|${x.rating}`).join('\n'), icon: 'message', sample: true });
    } else if (step === 'band' && !has(cards, 'booking_band')) {
      out.push({ kind: 'booking_band', title: extras.band.title, body: extras.band.body, ctaLabel: extras.band.button, icon: 'send' });
    }
  }
  // Never past the page limit: the extras are the first to go.
  return out.length > limit ? out.slice(0, limit) : out;
}
