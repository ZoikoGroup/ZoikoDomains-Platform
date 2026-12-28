import { z } from 'zod';

// How a page is laid out beyond its colours and fonts: the hero style now, more block choices in later steps.
// A page without `layout` keeps the original hero.

export const STARTER_HERO_VARIANTS = ['centered', 'split', 'image', 'minimal'] as const;
export type StarterHeroVariant = (typeof STARTER_HERO_VARIANTS)[number];

export const STARTER_HERO_LABELS: Record<StarterHeroVariant, string> = {
  centered: 'Centred',
  split: 'Text and picture',
  image: 'Full-width picture',
  minimal: 'Text only',
};

export const StarterLayoutSchema = z.object({
  version: z.literal(1).default(1),
  hero: z.enum(STARTER_HERO_VARIANTS).default('centered'),
});
export type StarterLayout = z.output<typeof StarterLayoutSchema>;

const HERO_BY_CATEGORY: Record<string, StarterHeroVariant> = {
  business: 'split',
  store: 'split',
  portfolio: 'minimal',
  blog: 'centered',
  coming_soon: 'image',
};

/** The layout a brand-new page starts with. */
export function defaultStarterLayout(category: string): StarterLayout {
  return { version: 1, hero: HERO_BY_CATEGORY[category] ?? 'centered' };
}
