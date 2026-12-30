import { z } from 'zod';
import { STARTER_FONT_FILES, STARTER_FONT_LATIN_RANGE } from './design-font-files.js';

/**
 * The look of a website made with the builder: a mood, a font pair and five colours.
 *
 * Everything here is plain data and pure functions, shared by the server (which writes the published page)
 * and the editor preview, so both always show the same colours and fonts. Fonts can only be chosen from the
 * catalog below: there is no way to name a font file or address, which keeps published pages safe.
 */

// ------------------------------------------------------------------------------------------------ fonts

export const STARTER_DESIGN_FONT_IDS = [
  'inter', 'poppins', 'montserrat', 'lato', 'opensans', 'raleway', 'nunito', 'dmsans', 'worksans',
  'playfair', 'merriweather', 'lora', 'cormorant', 'fredoka', 'firacode',
  'sourcesans', 'rubik', 'karla', 'manrope', 'outfit', 'spacegrotesk', 'jost', 'quicksand', 'josefin',
  'crimson', 'ebgaramond', 'librebaskerville', 'spectral', 'dmserif',
  'oswald', 'bebas', 'anton', 'abril', 'pacifico', 'dancing', 'lobster', 'caveat',
  'jetbrains', 'spacemono',
] as const;
export type StarterDesignFontId = (typeof STARTER_DESIGN_FONT_IDS)[number];

export type StarterDesignFontKind = 'sans' | 'serif' | 'rounded' | 'mono';

export interface StarterDesignFont {
  id: StarterDesignFontId;
  /** The CSS family name. */
  family: string;
  kind: StarterDesignFontKind;
  /** Where this font reads well. Thin display faces are headings only. */
  suits: readonly ('heading' | 'body')[];
  /** Larger download than the rest; presets avoid it as a default. */
  heavy?: boolean;
}

export const STARTER_DESIGN_FONTS: readonly StarterDesignFont[] = [
  { id: 'inter', family: 'Inter', kind: 'sans', suits: ['heading', 'body'] },
  { id: 'poppins', family: 'Poppins', kind: 'sans', suits: ['heading', 'body'] },
  { id: 'montserrat', family: 'Montserrat', kind: 'sans', suits: ['heading', 'body'] },
  { id: 'lato', family: 'Lato', kind: 'sans', suits: ['heading', 'body'] },
  { id: 'opensans', family: 'Open Sans', kind: 'sans', suits: ['heading', 'body'] },
  { id: 'raleway', family: 'Raleway', kind: 'sans', suits: ['heading', 'body'] },
  { id: 'nunito', family: 'Nunito', kind: 'rounded', suits: ['heading', 'body'] },
  { id: 'dmsans', family: 'DM Sans', kind: 'sans', suits: ['heading', 'body'] },
  { id: 'worksans', family: 'Work Sans', kind: 'sans', suits: ['heading', 'body'] },
  { id: 'playfair', family: 'Playfair Display', kind: 'serif', suits: ['heading'] },
  { id: 'merriweather', family: 'Merriweather', kind: 'serif', suits: ['heading', 'body'], heavy: true },
  { id: 'lora', family: 'Lora', kind: 'serif', suits: ['heading', 'body'] },
  { id: 'cormorant', family: 'Cormorant Garamond', kind: 'serif', suits: ['heading'] },
  { id: 'fredoka', family: 'Fredoka', kind: 'rounded', suits: ['heading'] },
  { id: 'firacode', family: 'Fira Code', kind: 'mono', suits: ['heading', 'body'] },
  { id: 'sourcesans', family: 'Source Sans 3', kind: 'sans', suits: ['heading', 'body'] },
  { id: 'rubik', family: 'Rubik', kind: 'sans', suits: ['heading', 'body'] },
  { id: 'karla', family: 'Karla', kind: 'sans', suits: ['heading', 'body'] },
  { id: 'manrope', family: 'Manrope', kind: 'sans', suits: ['heading', 'body'] },
  { id: 'outfit', family: 'Outfit', kind: 'sans', suits: ['heading', 'body'] },
  { id: 'spacegrotesk', family: 'Space Grotesk', kind: 'sans', suits: ['heading', 'body'] },
  { id: 'jost', family: 'Jost', kind: 'sans', suits: ['heading', 'body'] },
  { id: 'quicksand', family: 'Quicksand', kind: 'rounded', suits: ['heading', 'body'] },
  { id: 'josefin', family: 'Josefin Sans', kind: 'sans', suits: ['heading'] },
  { id: 'crimson', family: 'Crimson Pro', kind: 'serif', suits: ['heading', 'body'] },
  { id: 'ebgaramond', family: 'EB Garamond', kind: 'serif', suits: ['heading', 'body'] },
  { id: 'librebaskerville', family: 'Libre Baskerville', kind: 'serif', suits: ['heading', 'body'] },
  { id: 'spectral', family: 'Spectral', kind: 'serif', suits: ['heading', 'body'] },
  { id: 'dmserif', family: 'DM Serif Display', kind: 'serif', suits: ['heading'] },
  { id: 'oswald', family: 'Oswald', kind: 'sans', suits: ['heading'] },
  { id: 'bebas', family: 'Bebas Neue', kind: 'sans', suits: ['heading'] },
  { id: 'anton', family: 'Anton', kind: 'sans', suits: ['heading'] },
  { id: 'abril', family: 'Abril Fatface', kind: 'serif', suits: ['heading'] },
  { id: 'pacifico', family: 'Pacifico', kind: 'rounded', suits: ['heading'] },
  { id: 'dancing', family: 'Dancing Script', kind: 'serif', suits: ['heading'] },
  { id: 'lobster', family: 'Lobster', kind: 'serif', suits: ['heading'] },
  { id: 'caveat', family: 'Caveat', kind: 'rounded', suits: ['heading'] },
  { id: 'jetbrains', family: 'JetBrains Mono', kind: 'mono', suits: ['heading', 'body'] },
  { id: 'spacemono', family: 'Space Mono', kind: 'mono', suits: ['heading', 'body'] },
];

const FONT_BY_ID: ReadonlyMap<string, StarterDesignFont> = new Map(STARTER_DESIGN_FONTS.map((f) => [f.id, f]));

const FALLBACK_STACK: Record<StarterDesignFontKind, string> = {
  sans: 'system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif',
  rounded: '"Trebuchet MS","Segoe UI",system-ui,sans-serif',
  serif: 'Georgia,Cambria,"Times New Roman",Times,serif',
  mono: 'ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace',
};

export function isStarterDesignFontId(v: unknown): v is StarterDesignFontId {
  return typeof v === 'string' && FONT_BY_ID.has(v);
}

/** A complete CSS font-family value: the loaded font first, then safe system fonts for anything it does not cover. */
export function starterFontStack(id: StarterDesignFontId): string {
  const f = FONT_BY_ID.get(id)!;
  return `"${f.family}",${FALLBACK_STACK[f.kind]}`;
}

/** Every font file name that may be served. Anything else is refused. */
export const STARTER_FONT_FILE_NAMES: ReadonlySet<string> = new Set(
  Object.values(STARTER_FONT_FILES).flatMap((faces) => faces.map((f) => f.file)),
);

/**
 * `@font-face` rules for the fonts a page uses, and only those. `urlFor` turns a file name into the address the
 * page loads it from (the site's own address when published, the app's own address in the editor).
 */
export function starterFontFaceCss(ids: readonly string[], urlFor: (file: string) => string): string {
  const done = new Set<string>();
  let css = '';
  for (const id of ids) {
    if (done.has(id)) continue;
    done.add(id);
    const font = FONT_BY_ID.get(id);
    const faces = STARTER_FONT_FILES[id];
    if (!font || !faces) continue;
    for (const face of faces) {
      css += `@font-face{font-family:"${font.family}";font-style:normal;font-weight:${face.weight};font-display:swap;src:url("${urlFor(face.file)}") format("woff2");unicode-range:${STARTER_FONT_LATIN_RANGE}}`;
    }
  }
  return css;
}

// ------------------------------------------------------------------------------------------------ colour maths

const HEX = /^#[0-9a-fA-F]{6}$/;
export const isHexColor = (v: unknown): v is string => typeof v === 'string' && HEX.test(v);

function toRgb(hex: string): [number, number, number] {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}
function toHex(r: number, g: number, b: number): string {
  const h = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}
function channel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}
export function relativeLuminance(hex: string): number {
  const [r, g, b] = toRgb(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
/** WCAG contrast ratio between two colours, 1 to 21. 4.5 is the AA minimum for normal text. */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
/** `t` is the share of `b` in the result (0 = all `a`, 1 = all `b`). */
function mix(a: string, b: string, t: number): string {
  const [ar, ag, ab] = toRgb(a);
  const [br, bg, bb] = toRgb(b);
  return toHex(ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t);
}
/** Moves `color` toward `target` in small steps until it reads against every colour in `against`. */
function nudge(color: string, against: readonly string[], min: number, target: string): string {
  const ok = (c: string) => against.every((x) => contrastRatio(c, x) >= min);
  if (ok(color)) return color;
  for (let i = 1; i <= 20; i++) {
    const c = mix(color, target, i * 0.05);
    if (ok(c)) return c;
  }
  return target;
}

const INK = '#171717';
const PAPER = '#ffffff';
const TEXT_MIN = 4.5;

// ------------------------------------------------------------------------------------------------ the design

export const STARTER_DESIGN_MOODS = ['modern', 'elegant', 'bold', 'playful', 'warm', 'minimal', 'dark'] as const;
export type StarterDesignMood = (typeof STARTER_DESIGN_MOODS)[number];

export const STARTER_DESIGN_RADII = ['sharp', 'soft', 'round'] as const;
export type StarterDesignRadius = (typeof STARTER_DESIGN_RADII)[number];
const RADIUS_PX: Record<StarterDesignRadius, number> = { sharp: 3, soft: 12, round: 24 };

export const STARTER_DESIGN_PRESET_IDS = [
  'modern-teal', 'warm-playful', 'elegant-serif', 'bold-contrast', 'minimal-mono',
  'dark-tech', 'fresh-green', 'ocean-trust', 'cafe-warm', 'midnight-luxe',
  'sunset-pop', 'violet-pop', 'aqua-fresh', 'rose-bloom', 'neon-night', 'emerald-gold',
] as const;
export type StarterDesignPresetId = (typeof STARTER_DESIGN_PRESET_IDS)[number];

const hexColor = z.string().trim().regex(HEX, 'Use a colour like #0a7c78');

export const StarterPaletteSchema = z.object({
  /** Buttons, links and the main accent. */
  primary: hexColor,
  /** A second brand colour for badges and decoration. */
  secondary: hexColor,
  /** A small bright accent. */
  highlight: hexColor,
  /** The page background. */
  background: hexColor,
  /** Cards and panels. */
  surface: hexColor,
});
export type StarterPalette = z.output<typeof StarterPaletteSchema>;

export const StarterDesignSchema = z.object({
  version: z.literal(1).default(1),
  /** The preset this design started from, if any. The customer may have changed it since. */
  presetId: z.enum(STARTER_DESIGN_PRESET_IDS).optional(),
  mood: z.enum(STARTER_DESIGN_MOODS),
  scheme: z.enum(['light', 'dark']).default('light'),
  radius: z.enum(STARTER_DESIGN_RADII).default('soft'),
  fonts: z.object({
    heading: z.enum(STARTER_DESIGN_FONT_IDS),
    body: z.enum(STARTER_DESIGN_FONT_IDS),
  }),
  palette: StarterPaletteSchema,
});
export type StarterDesign = z.output<typeof StarterDesignSchema>;

export interface StarterDesignPreset {
  id: StarterDesignPresetId;
  label: string;
  design: StarterDesign;
}

const preset = (
  id: StarterDesignPresetId,
  label: string,
  mood: StarterDesignMood,
  scheme: 'light' | 'dark',
  radius: StarterDesignRadius,
  heading: StarterDesignFontId,
  body: StarterDesignFontId,
  palette: StarterPalette,
): StarterDesignPreset => ({
  id,
  label,
  design: { version: 1, presetId: id, mood, scheme, radius, fonts: { heading, body }, palette },
});

export const STARTER_DESIGN_PRESETS: readonly StarterDesignPreset[] = [
  preset('modern-teal', 'Modern teal', 'modern', 'light', 'soft', 'dmsans', 'inter', {
    primary: '#0a7c78', secondary: '#14b8a6', highlight: '#f59e0b', background: '#ffffff', surface: '#f1f7f6',
  }),
  preset('warm-playful', 'Warm and playful', 'playful', 'light', 'round', 'fredoka', 'nunito', {
    primary: '#c2410c', secondary: '#f2b134', highlight: '#22b8e0', background: '#fff6ec', surface: '#ffffff',
  }),
  preset('elegant-serif', 'Elegant serif', 'elegant', 'light', 'sharp', 'playfair', 'lora', {
    primary: '#7a4a2e', secondary: '#c9a227', highlight: '#1f3a34', background: '#fbf8f3', surface: '#ffffff',
  }),
  preset('bold-contrast', 'Bold contrast', 'bold', 'light', 'sharp', 'montserrat', 'inter', {
    primary: '#be123c', secondary: '#111827', highlight: '#facc15', background: '#ffffff', surface: '#f4f4f5',
  }),
  preset('minimal-mono', 'Clean and minimal', 'minimal', 'light', 'soft', 'worksans', 'worksans', {
    primary: '#111827', secondary: '#6b7280', highlight: '#2563eb', background: '#ffffff', surface: '#f5f5f4',
  }),
  preset('dark-tech', 'Dark tech', 'dark', 'dark', 'soft', 'montserrat', 'inter', {
    primary: '#38bdf8', secondary: '#818cf8', highlight: '#f472b6', background: '#0f172a', surface: '#1e293b',
  }),
  preset('fresh-green', 'Fresh and natural', 'warm', 'light', 'round', 'cormorant', 'nunito', {
    primary: '#2f7d4f', secondary: '#a3b18a', highlight: '#e9c46a', background: '#f6f8f3', surface: '#ffffff',
  }),
  preset('ocean-trust', 'Trusted blue', 'modern', 'light', 'soft', 'poppins', 'opensans', {
    primary: '#1e40af', secondary: '#0ea5e9', highlight: '#f59e0b', background: '#ffffff', surface: '#eff6ff',
  }),
  preset('cafe-warm', 'Cosy and warm', 'warm', 'light', 'soft', 'playfair', 'nunito', {
    primary: '#8a4b1f', secondary: '#d97706', highlight: '#65a30d', background: '#fdf6ec', surface: '#ffffff',
  }),
  preset('midnight-luxe', 'Midnight luxe', 'elegant', 'dark', 'sharp', 'cormorant', 'dmsans', {
    primary: '#d4af37', secondary: '#a78bfa', highlight: '#f0abfc', background: '#14110f', surface: '#211c18',
  }),
  preset('sunset-pop', 'Sunset pop', 'bold', 'light', 'round', 'poppins', 'nunito', {
    primary: '#c2360b', secondary: '#f43f5e', highlight: '#fbbf24', background: '#fff7ed', surface: '#ffffff',
  }),
  preset('violet-pop', 'Violet pop', 'modern', 'light', 'round', 'poppins', 'inter', {
    primary: '#7c3aed', secondary: '#ec4899', highlight: '#f59e0b', background: '#faf5ff', surface: '#ffffff',
  }),
  preset('aqua-fresh', 'Aqua fresh', 'modern', 'light', 'soft', 'dmsans', 'nunito', {
    primary: '#0e7490', secondary: '#22d3ee', highlight: '#fb7185', background: '#ecfeff', surface: '#ffffff',
  }),
  preset('rose-bloom', 'Rose bloom', 'playful', 'light', 'round', 'fredoka', 'nunito', {
    primary: '#be185d', secondary: '#f472b6', highlight: '#fcd34d', background: '#fff1f2', surface: '#ffffff',
  }),
  preset('neon-night', 'Neon night', 'dark', 'dark', 'round', 'montserrat', 'inter', {
    primary: '#a3e635', secondary: '#22d3ee', highlight: '#f472b6', background: '#0b1020', surface: '#151b30',
  }),
  preset('emerald-gold', 'Emerald and gold', 'warm', 'light', 'soft', 'playfair', 'lora', {
    primary: '#047857', secondary: '#34d399', highlight: '#f59e0b', background: '#f0fdf4', surface: '#ffffff',
  }),
];

const PRESET_BY_ID: ReadonlyMap<string, StarterDesignPreset> = new Map(STARTER_DESIGN_PRESETS.map((p) => [p.id, p]));

export function starterDesignPreset(id: StarterDesignPresetId): StarterDesignPreset {
  return PRESET_BY_ID.get(id)!;
}

const CATEGORY_DEFAULT: Record<string, StarterDesignPresetId> = {
  business: 'modern-teal',
  portfolio: 'minimal-mono',
  blog: 'elegant-serif',
  coming_soon: 'dark-tech',
};

/**
 * Looks that suit each kind of site. When the description does not point to one, a site picks among these by
 * its own name and description, so two new sites of the same type do not come out the same.
 */
const CATEGORY_CHOICES: Record<string, readonly StarterDesignPresetId[]> = {
  business: ['modern-teal', 'ocean-trust', 'sunset-pop', 'violet-pop', 'aqua-fresh', 'bold-contrast'],
  blog: ['elegant-serif', 'rose-bloom', 'violet-pop', 'emerald-gold', 'sunset-pop'],
  portfolio: ['violet-pop', 'neon-night', 'bold-contrast', 'dark-tech', 'sunset-pop', 'minimal-mono'],
  store: ['sunset-pop', 'rose-bloom', 'violet-pop', 'aqua-fresh', 'emerald-gold'],
  agency: ['violet-pop', 'neon-night', 'bold-contrast', 'sunset-pop', 'dark-tech'],
  restaurant: ['cafe-warm', 'sunset-pop', 'emerald-gold', 'rose-bloom', 'warm-playful'],
  healthcare: ['aqua-fresh', 'ocean-trust', 'fresh-green', 'emerald-gold', 'modern-teal'],
  education: ['violet-pop', 'aqua-fresh', 'sunset-pop', 'ocean-trust', 'warm-playful'],
  coming_soon: ['neon-night', 'dark-tech', 'violet-pop', 'sunset-pop', 'midnight-luxe'],
};

const hashText = (text: string): number => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
};

/** Words in the business description that point to a look. First match wins. */
const KEYWORD_PRESETS: ReadonlyArray<readonly [RegExp, StarterDesignPresetId]> = [
  [/\b(dogs?|cats?|pets?|groom\w*|kids?|child\w*|toys?|nurser\w*|candy|sweets?|play\w*)\b/i, 'warm-playful'],
  [/\b(caf[eé]s?|coffee|restaurants?|bak\w+|kitchen|bistro|food|catering|pizza|tea)\b/i, 'cafe-warm'],
  [/\b(spa|yoga|wellness|garden\w*|organic|eco|nature|natural|herbal|plants?|florist)\b/i, 'fresh-green'],
  [/\b(law\w*|legal|account\w*|financ\w*|consult\w*|insurance|clinic|dental|medical|advis\w*)\b/i, 'ocean-trust'],
  [/\b(tech\w*|software|apps?|startup|cyber|gam(?:e|es|ing)|ai|crypto|developer)\b/i, 'dark-tech'],
  [/\b(jewel\w*|wedding|boutique|luxury|salon|fashion|perfume)\b/i, 'midnight-luxe'],
  [/\b(photo\w*|artist|illustrat\w*|architect\w*)\b/i, 'minimal-mono'],
];

/**
 * Which curated look to start from: the mood the model chose if it is one of ours, else a look that matches
 * words in the description, else the usual look for the website type. Always returns a valid preset.
 */
export function pickStarterPreset(input: { category?: string; mood?: unknown; text?: string }): StarterDesignPreset {
  if (typeof input.mood === 'string') {
    const byMood = STARTER_DESIGN_PRESETS.find((p) => p.design.mood === input.mood);
    if (byMood) return byMood;
  }
  if (input.text) {
    for (const [re, id] of KEYWORD_PRESETS) if (re.test(input.text)) return starterDesignPreset(id);
  }
  const choices = CATEGORY_CHOICES[input.category ?? ''];
  if (choices && input.text && input.text.trim()) return starterDesignPreset(choices[hashText(input.text.trim().toLowerCase()) % choices.length]!);
  return starterDesignPreset(CATEGORY_DEFAULT[input.category ?? ''] ?? 'modern-teal');
}

/**
 * Turns whatever the model (or a customer's edit) sent into a complete, valid design. Anything missing or
 * unusable (an unknown font, a colour that is not #RRGGBB) is taken from `base`, so a partly wrong reply
 * still gives a good-looking page instead of an error.
 */
export function repairStarterDesign(raw: unknown, base: StarterDesignPreset): StarterDesign {
  const b = base.design;
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const fonts = o.fonts && typeof o.fonts === 'object' ? (o.fonts as Record<string, unknown>) : {};
  const pal = o.palette && typeof o.palette === 'object' ? (o.palette as Record<string, unknown>) : {};
  const colour = (v: unknown, fallback: string) => (isHexColor(v) ? v.toLowerCase() : fallback);
  const heading = isStarterDesignFontId(fonts.heading) && FONT_BY_ID.get(fonts.heading)!.suits.includes('heading') ? fonts.heading : b.fonts.heading;
  const body = isStarterDesignFontId(fonts.body) && FONT_BY_ID.get(fonts.body)!.suits.includes('body') ? fonts.body : b.fonts.body;
  return {
    version: 1,
    presetId: b.presetId,
    mood: (STARTER_DESIGN_MOODS as readonly unknown[]).includes(o.mood) ? (o.mood as StarterDesignMood) : b.mood,
    scheme: o.scheme === 'light' || o.scheme === 'dark' ? o.scheme : b.scheme,
    radius: (STARTER_DESIGN_RADII as readonly unknown[]).includes(o.radius) ? (o.radius as StarterDesignRadius) : b.radius,
    fonts: { heading, body },
    palette: {
      primary: colour(pal.primary, b.palette.primary),
      secondary: colour(pal.secondary, b.palette.secondary),
      highlight: colour(pal.highlight, b.palette.highlight),
      background: colour(pal.background, b.palette.background),
      surface: colour(pal.surface, b.palette.surface),
    },
  };
}

// ------------------------------------------------------------------------------------------------ tokens

/** What a renderer needs: ready-to-use colours that are readable, plus the font stacks. */
export interface StarterDesignTokens {
  /** Primary: buttons and accents. */
  a: string;
  /** Text colour for use on top of `a`. */
  onA: string;
  /** Primary colour safe to use as text on the page and card backgrounds (links, prices). */
  link: string;
  a2: string;
  hl: string;
  bg: string;
  card: string;
  fg: string;
  mut: string;
  line: string;
  scheme: 'light' | 'dark';
  radiusPx: number;
  headingFont: StarterDesignFontId;
  bodyFont: StarterDesignFontId;
  headingStack: string;
  bodyStack: string;
  /** Plain-words notes on anything changed to keep text readable. Empty when the palette was fine as chosen. */
  adjusted: string[];
}

/**
 * Colours and fonts ready for CSS. Text, muted text, borders and button text are worked out from the palette, and
 * anything that would be hard to read (WCAG AA, 4.5:1) is adjusted slightly and noted in `adjusted`.
 */
export function resolveStarterDesign(design: StarterDesign): StarterDesignTokens {
  const adjusted: string[] = [];
  const bg = design.palette.background.toLowerCase();
  let card = design.palette.surface.toLowerCase();
  let a = design.palette.primary.toLowerCase();
  const dark = design.scheme === 'dark';
  // Which extreme (black or white) reads best on both the page and the cards: the direction to push text colours.
  const worstOn = (c: string, onCard: string) => Math.min(contrastRatio(c, bg), contrastRatio(c, onCard));
  const bestExtreme = (onCard: string) => (worstOn('#000000', onCard) >= worstOn(PAPER, onCard) ? '#000000' : PAPER);
  // A card colour far from the page colour (say, a dark page with mid-tone cards) can leave no single text colour
  // that reads on both. Pull the card toward the page colour until one does.
  if (worstOn(bestExtreme(card), card) < TEXT_MIN) {
    for (let i = 1; i <= 20; i++) {
      const c = mix(card, bg, i * 0.05);
      if (worstOn(bestExtreme(c), c) >= TEXT_MIN) {
        card = c;
        break;
      }
      if (i === 20) card = bg;
    }
    adjusted.push('card colour');
  }
  const extreme = bestExtreme(card);

  // Body text on the page and on cards.
  let fg = dark ? '#f5f5f5' : INK;
  if (contrastRatio(fg, bg) < TEXT_MIN || contrastRatio(fg, card) < TEXT_MIN) {
    fg = nudge(fg, [bg, card], TEXT_MIN, extreme);
    adjusted.push('text colour');
  }
  // Muted text: softer than the main text but still readable.
  let mut = mix(fg, bg, 0.32);
  if (contrastRatio(mut, bg) < TEXT_MIN || contrastRatio(mut, card) < TEXT_MIN) mut = nudge(mut, [bg, card], TEXT_MIN, fg);
  const line = mix(fg, bg, 0.88);

  // Text on top of the primary colour: white or near-black, whichever reads better.
  let onA = contrastRatio(PAPER, a) >= contrastRatio(INK, a) ? PAPER : INK;
  if (contrastRatio(onA, a) < TEXT_MIN) {
    a = nudge(a, [onA], TEXT_MIN, onA === PAPER ? '#000000' : PAPER);
    adjusted.push('button colour');
    onA = contrastRatio(PAPER, a) >= contrastRatio(INK, a) ? PAPER : INK;
  }

  // The primary colour used as text (links, prices) must read on the page and on cards.
  let link = a;
  if (contrastRatio(link, bg) < TEXT_MIN || contrastRatio(link, card) < TEXT_MIN) {
    link = nudge(link, [bg, card], TEXT_MIN, extreme);
    adjusted.push('link colour');
  }

  return {
    a,
    onA,
    link,
    a2: design.palette.secondary.toLowerCase(),
    hl: design.palette.highlight.toLowerCase(),
    bg,
    card,
    fg,
    mut,
    line,
    scheme: design.scheme,
    radiusPx: RADIUS_PX[design.radius],
    headingFont: design.fonts.heading,
    bodyFont: design.fonts.body,
    headingStack: starterFontStack(design.fonts.heading),
    bodyStack: starterFontStack(design.fonts.body),
    adjusted,
  };
}

/**
 * Dark or white text, whichever reads better on `hex`, always at least 4.5:1: the soft ink is used when it is enough,
 * otherwise pure black or white (the worst case for those, a mid grey, is about 4.58).
 */
export function readableOn(hex: string): string {
  const best = contrastRatio(PAPER, hex) >= contrastRatio(INK, hex) ? PAPER : INK;
  if (contrastRatio(best, hex) >= 4.5) return best;
  return contrastRatio('#ffffff', hex) >= contrastRatio('#000000', hex) ? '#ffffff' : '#000000';
}
