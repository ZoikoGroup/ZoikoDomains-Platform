import { z } from 'zod';

// How a page is laid out beyond its colours and fonts: the hero style now, more block choices in later steps.
// A page without `layout` keeps the original hero.

export const STARTER_HERO_VARIANTS = ['centered', 'split', 'split-left', 'image', 'minimal'] as const;
export type StarterHeroVariant = (typeof STARTER_HERO_VARIANTS)[number];

export const STARTER_HERO_LABELS: Record<StarterHeroVariant, string> = {
  centered: 'Centred',
  split: 'Text and picture',
  'split-left': 'Picture and text',
  image: 'Full-width picture',
  minimal: 'Text only',
};

/** How the cards look: the default soft box, or one of the other treatments. */
export const STARTER_CARD_STYLES = ['soft', 'outline', 'flat', 'accent', 'lift', 'tinted', 'round', 'topline', 'glass'] as const;
export type StarterCardStyle = (typeof STARTER_CARD_STYLES)[number];
export const STARTER_CARD_LABELS: Record<StarterCardStyle, string> = {
  soft: 'Soft box', outline: 'Outline', flat: 'Flat', accent: 'Side accent', lift: 'Raised', tinted: 'Tinted', round: 'Rounded', topline: 'Top accent', glass: 'Glass',
};
/** How section headings are set. */
export const STARTER_HEADING_STYLES = ['left', 'center', 'rule', 'center-rule', 'caps', 'boxed'] as const;
export type StarterHeadingStyle = (typeof STARTER_HEADING_STYLES)[number];
export const STARTER_HEADING_LABELS: Record<StarterHeadingStyle, string> = {
  left: 'Left', center: 'Centred', rule: 'Left with line', 'center-rule': 'Centred with line', caps: 'Small capitals', boxed: 'Side bar',
};
/** How much room there is between and inside blocks. */
export const STARTER_DENSITIES = ['compact', 'comfortable', 'airy'] as const;
export type StarterDensity = (typeof STARTER_DENSITIES)[number];
export const STARTER_DENSITY_LABELS: Record<StarterDensity, string> = { compact: 'Compact', comfortable: 'Comfortable', airy: 'Airy' };

export const StarterLayoutSchema = z.object({
  version: z.literal(1).default(1),
  hero: z.enum(STARTER_HERO_VARIANTS).default('centered'),
  cards: z.enum(STARTER_CARD_STYLES).optional(),
  headings: z.enum(STARTER_HEADING_STYLES).optional(),
  density: z.enum(STARTER_DENSITIES).optional(),
});
export type StarterLayout = z.output<typeof StarterLayoutSchema>;

const HERO_BY_CATEGORY: Record<string, StarterHeroVariant> = {
  business: 'split',
  store: 'split',
  portfolio: 'minimal',
  blog: 'centered',
  coming_soon: 'image',
};

/** Hero styles that suit each kind of site. A new site picks one by its own name and description, so they differ. */
const HERO_CHOICES: Record<string, readonly StarterHeroVariant[]> = {
  business: ['split', 'split-left', 'centered', 'image'],
  store: ['split', 'split-left', 'image', 'centered'],
  portfolio: ['minimal', 'split-left', 'split', 'centered'],
  blog: ['centered', 'minimal', 'split-left', 'split'],
  coming_soon: ['image', 'centered'],
  agency: ['image', 'split', 'centered'],
  restaurant: ['image', 'split', 'centered'],
  healthcare: ['split', 'centered'],
  education: ['split', 'centered', 'image'],
};

const hashSeed = (text: string): number => {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 33) + text.charCodeAt(i)) >>> 0;
  return h;
};

/** Card and heading looks that suit each kind of site (the first ones are the most usual). */
const CARD_CHOICES: Record<string, readonly StarterCardStyle[]> = {
  store: ['lift', 'outline', 'soft', 'round'],
  restaurant: ['accent', 'tinted', 'round', 'soft'],
  healthcare: ['soft', 'round', 'tinted', 'outline'],
  education: ['accent', 'soft', 'tinted', 'lift'],
  agency: ['outline', 'flat', 'lift', 'accent'],
  portfolio: ['flat', 'outline', 'accent', 'lift'],
  blog: ['flat', 'soft', 'accent', 'outline'],
};
const ALL_CARDS: readonly StarterCardStyle[] = ['soft', 'outline', 'flat', 'accent', 'lift', 'tinted', 'round', 'topline', 'glass'];

/** The feel a site is going for (the tone picked in the wizard, else the design's mood) decides which looks are even considered. */
interface Personality {
  hero: readonly StarterHeroVariant[];
  cards: readonly StarterCardStyle[];
  headings: readonly StarterHeadingStyle[];
  density: readonly StarterDensity[];
}
const PERSONALITIES: Record<string, Personality> = {
  elegant: { hero: ['image', 'split-left', 'centered'], cards: ['outline', 'topline', 'tinted', 'flat'], headings: ['center-rule', 'center', 'caps'], density: ['airy', 'comfortable'] },
  bold: { hero: ['image', 'split', 'minimal'], cards: ['accent', 'flat', 'lift', 'topline'], headings: ['caps', 'boxed', 'left'], density: ['compact', 'comfortable'] },
  playful: { hero: ['centered', 'split-left', 'split'], cards: ['round', 'tinted', 'lift', 'glass'], headings: ['center', 'center-rule', 'rule'], density: ['comfortable', 'airy'] },
  warm: { hero: ['split', 'split-left', 'centered', 'image'], cards: ['soft', 'round', 'accent', 'tinted'], headings: ['left', 'rule', 'center'], density: ['comfortable', 'airy'] },
  minimal: { hero: ['minimal', 'centered', 'split-left'], cards: ['flat', 'outline', 'topline'], headings: ['left', 'rule', 'caps'], density: ['airy', 'comfortable'] },
  dark: { hero: ['image', 'split', 'centered'], cards: ['glass', 'outline', 'lift', 'topline'], headings: ['left', 'boxed', 'caps'], density: ['comfortable', 'compact'] },
  modern: { hero: ['split', 'split-left', 'centered', 'image'], cards: ['lift', 'topline', 'soft', 'glass'], headings: ['left', 'boxed', 'rule', 'center-rule'], density: ['comfortable', 'airy'] },
};
const PERSONALITY_ALIASES: Record<string, string> = { luxury: 'elegant', professional: 'modern', friendly: 'warm', calm: 'minimal' };

/** The layout a brand-new page starts with. With a seed (the site's name and description), sites of one type vary. */
export function defaultStarterLayout(category: string, seed?: string, feel?: string): StarterLayout {
  const choices = HERO_CHOICES[category];
  const key = feel ? (PERSONALITY_ALIASES[feel] ?? feel) : '';
  const p = PERSONALITIES[key];
  if (seed && seed.trim() && p) {
    const h = hashSeed(`${seed.trim().toLowerCase()}|${key}`);
    const pick = <T,>(list: readonly T[], shift: number): T => list[(h >>> shift) % list.length]!;
    // The feel narrows the choices; the site's own name and description then pick one of them.
    const heroes = p.hero.filter((x) => !choices || choices.includes(x) || x === 'split-left');
    return { version: 1, hero: pick(heroes.length ? heroes : p.hero, 0), cards: pick(p.cards, 4), headings: pick(p.headings, 8), density: pick(p.density, 12) };
  }
  if (seed && seed.trim() && choices) {
    const h = hashSeed(seed.trim().toLowerCase());
    const cards = CARD_CHOICES[category] ?? ALL_CARDS;
    return {
      version: 1,
      hero: choices[h % choices.length]!,
      cards: cards[(h >>> 4) % cards.length]!,
      headings: STARTER_HEADING_STYLES[(h >>> 8) % STARTER_HEADING_STYLES.length]!,
      density: STARTER_DENSITIES[(h >>> 12) % STARTER_DENSITIES.length]!,
    };
  }
  return { version: 1, hero: HERO_BY_CATEGORY[category] ?? 'centered' };
}

/**
 * The CSS for the card, heading and spacing choices. The published page and the editor use the same rules;
 * they only differ in the selectors and the colour variable names, so both are passed in.
 * Anything a customer styled by hand (inline style) still wins over these.
 */
export function layoutVariantCss(
  layout: { cards?: StarterCardStyle; headings?: StarterHeadingStyle; density?: StarterDensity } | undefined,
  o: { card: string; head: string; icon: string; rich?: string; v: (name: string) => string },
): string {
  if (!layout) return '';
  const { card, head, icon, rich, v } = o;
  const a = `var(${v('a')})`;
  const line = `var(${v('line')})`;
  const bg = `var(${v('card')})`;
  // Every designed page gets the same finishing touches: bigger section headings, a tinted badge behind each card icon, a soft lift on hover.
  const out: string[] = [
    `${head} h2{font-size:clamp(28px,3.4vw,40px);font-weight:800;line-height:1.15;letter-spacing:-.02em}`,
    `${head} p{font-size:18px}`,
    `${icon}{width:26px;height:26px;padding:12px;box-sizing:content-box;border-radius:14px;background:color-mix(in srgb,${a} 14%,transparent)}`,
    `${card}{transition:transform .2s ease,box-shadow .2s ease}${card}:hover{transform:translateY(-3px)}`,
  ];
  switch (layout.cards) {
    case 'outline': out.push(`${card}{background:transparent;border:2px solid ${line}`+ '}'); break;
    case 'flat': out.push(`${card}{background:${bg};border:0;border-radius:6px}`); break;
    case 'accent': out.push(`${card}{background:${bg};border:0;border-left:5px solid ${a};border-radius:6px}`); break;
    case 'lift': out.push(`${card}{background:${bg};border:0;box-shadow:0 14px 34px -16px rgba(0,0,0,.32)}`); break;
    case 'tinted': out.push(`${card}{background:color-mix(in srgb,${a} 9%,${bg});border:1px solid color-mix(in srgb,${a} 28%,transparent)}`); break;
    case 'round': out.push(`${card}{border-radius:26px}`); break;
    case 'topline': out.push(`${card}{background:${bg};border:1px solid ${line};border-top:5px solid ${a};border-radius:8px}`); break;
    case 'glass': out.push(`${card}{background:color-mix(in srgb,${bg} 62%,transparent);border:1px solid color-mix(in srgb,${a} 30%,transparent);backdrop-filter:blur(8px);box-shadow:0 10px 30px -18px rgba(0,0,0,.35)}`); break;
    default: break;
  }
  const hs = layout.headings;
  if (hs === 'center' || hs === 'center-rule') {
    out.push(`${head}{text-align:center}`);
    // Figures, prices and reviews have their own titles: keep them in line with the headings.
    if (rich) out.push(`${rich}{text-align:center}`);
  }
  if (hs === 'caps') out.push(`${head} h2{font-size:clamp(20px,2.4vw,26px);text-transform:uppercase;letter-spacing:.14em;font-weight:700;color:${a}}${head} p{margin-top:6px}`);
  if (hs === 'boxed') out.push(`${head}{border-left:6px solid ${a};padding-left:16px}`);
  if (hs === 'rule' || hs === 'center-rule') {
    out.push(`${head} h2::after{content:"";display:block;width:56px;height:4px;border-radius:4px;background:${a};margin-top:10px${hs === 'center-rule' ? ';margin-left:auto;margin-right:auto' : ''}}`);
  }
  if (layout.density === 'compact') out.push(`${card}{padding:16px}${head}{padding-top:4px}`);
  if (layout.density === 'airy') out.push(`${card}{padding:32px}${head}{padding-top:28px;padding-bottom:12px}`);
  return out.join('\n');
}
