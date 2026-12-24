import { z } from 'zod';
import { contrastRatio, resolveStarterDesign, type StarterDesign } from './design.js';

// The header and footer of a starter website. A page without `chrome` keeps the original one-line header and footer.

export const STARTER_HEADER_LAYOUTS = ['left', 'center', 'stacked'] as const;
export type StarterHeaderLayout = (typeof STARTER_HEADER_LAYOUTS)[number];

export const STARTER_FOOTER_LAYOUTS = ['simple', 'columns', 'dark'] as const;
export type StarterFooterLayout = (typeof STARTER_FOOTER_LAYOUTS)[number];

const plainText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((v) => !/[<>]/.test(v), 'Use plain text without < or >');

export const StarterChromeLinkSchema = z.object({
  label: plainText(40),
  href: z
    .string()
    .trim()
    .max(240)
    .refine((v) => !/[<>]/.test(v), 'Use plain text without < or >'),
});

export const StarterChromeSchema = z.object({
  version: z.literal(1).default(1),
  header: z
    .object({
      layout: z.enum(STARTER_HEADER_LAYOUTS).default('left'),
      /** Stays at the top while the visitor scrolls. */
      sticky: z.boolean().default(false),
      /** A menu of links to parts of the page. */
      menu: z.boolean().default(true),
      /** Optional custom menu links overriding the auto-generated anchor links. */
      menuLinks: z.array(StarterChromeLinkSchema).max(8).optional(),
      /** The page's main button, shown in the header. */
      button: z.boolean().default(true),
      /** Optional custom label/url for the header button. */
      buttonLabel: plainText(40).optional(),
      buttonUrl: z
        .string()
        .trim()
        .max(240)
        .refine((v) => !/[<>]/.test(v), 'Use plain text without < or >')
        .optional(),
    })
    .default({ layout: 'left', sticky: false, menu: true, button: true }),
  footer: z
    .object({
      layout: z.enum(STARTER_FOOTER_LAYOUTS).default('columns'),
      /** A short line about the business. Empty uses the page's tagline. */
      about: plainText(200).default(''),
      links: z.boolean().default(true),
      /** Optional custom heading and links for the Explore column. */
      exploreTitle: plainText(40).optional(),
      customLinks: z.array(StarterChromeLinkSchema).max(8).optional(),
      contact: z.boolean().default(true),
      contactTitle: plainText(40).optional(),
      social: z.boolean().default(true),
      followTitle: plainText(40).optional(),
      /** Optional custom copyright / bottom line. */
      copyright: plainText(160).optional(),
    })
    .default({ layout: 'columns', about: '', links: true, contact: true, social: true }),
});
export type StarterChrome = z.output<typeof StarterChromeSchema>;

/** The header and footer a brand-new page starts with. */
export function defaultStarterChrome(category: string): StarterChrome {
  const comingSoon = category === 'coming_soon';
  return {
    version: 1,
    header: { layout: 'left', sticky: !comingSoon, menu: !comingSoon, button: !comingSoon },
    footer: { layout: comingSoon ? 'simple' : category === 'blog' ? 'columns' : 'dark', about: '', links: true, contact: true, social: true },
  };
}

export interface StarterDarkFooterColours {
  bg: string;
  fg: string;
  mut: string;
  line: string;
}

const hex = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0');
function mix(a: string, b: string, weightOfA: number): string {
  const ch = (h: string, i: number) => Number.parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2].map((i) => hex(ch(a, i) * weightOfA + ch(b, i) * (1 - weightOfA))).join('')}`;
}
const NEUTRAL_DARK: StarterDarkFooterColours = { bg: '#14181c', fg: '#f1f3f4', mut: '#aab0b6', line: '#2a3036' };

/**
 * Colours for the dark footer, taken from the page's palette: a light page gets its own text colour as the
 * footer background, a dark page gets a deeper shade of its background. Text always reads at 4.5:1 or better;
 * if the palette cannot give that, a neutral dark footer is used instead.
 */
export function starterDarkFooterColours(design: StarterDesign | undefined): StarterDarkFooterColours {
  if (!design) return NEUTRAL_DARK;
  const t = resolveStarterDesign(design);
  const c: StarterDarkFooterColours =
    t.scheme === 'dark'
      ? { bg: mix(t.bg, '#000000', 0.55), fg: t.fg, mut: t.mut, line: mix(t.fg, t.bg, 0.2) }
      : { bg: t.fg, fg: t.bg, mut: mix(t.bg, t.fg, 0.72), line: mix(t.bg, t.fg, 0.2) };
  return contrastRatio(c.fg, c.bg) >= 4.5 && contrastRatio(c.mut, c.bg) >= 4.5 ? c : NEUTRAL_DARK;
}
