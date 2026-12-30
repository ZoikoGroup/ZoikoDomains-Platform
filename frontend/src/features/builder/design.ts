import {
  pickStarterPreset,
  resolveStarterDesign,
  starterDesignPreset,
  starterFontFaceCss,
  STARTER_DESIGN_FONTS,
  STARTER_DESIGN_PRESETS,
  STARTER_DESIGN_PRESET_IDS,
  type StarterDesign,
  type StarterDesignFontId,
  type StarterDesignMood,
  type StarterDesignRadius,
  type StarterPageContent,
  type StarterPalette,
} from '@zoiko/shared';

/** Fonts are copied to /zf-fonts by `npm run fonts:sync` (see scripts/sync-fonts.mjs). */
export const CANVAS_FONT_PATH = '/zf-fonts/';

export type PaletteKey = keyof StarterPalette;
export const PALETTE_LABELS: Record<PaletteKey, string> = {
  primary: 'Main colour',
  secondary: 'Second colour',
  highlight: 'Highlight',
  background: 'Page background',
  surface: 'Cards',
};

/** The font files for every choosable font, so a list of fonts can show each name in its own typeface. */
export function allFontFacesCss(): string {
  return starterFontFaceCss(STARTER_DESIGN_FONTS.map((f) => f.id), (file) => `${CANVAS_FONT_PATH}${file}`);
}

/**
 * Makes the editor canvas look like the published page: the same colours, fonts and corner radius.
 * Everything is scoped to `.zf-canvas`, and only applies where the page has a design.
 */
export function canvasDesignCss(design: StarterDesign): string {
  const t = resolveStarterDesign(design);
  const faces = starterFontFaceCss([t.headingFont, t.bodyFont], (file) => `${CANVAS_FONT_PATH}${file}`);
  return `${faces}
.zf-canvas{--zf-a:${t.a};--zf-on-a:${t.onA};--zf-link:${t.link};--zf-a2:${t.a2};--zf-hl:${t.hl};--zf-bg:${t.bg};--zf-card:${t.card};--zf-fg:${t.fg};--zf-mut:${t.mut};--zf-line:${t.line};--zf-r:${t.radiusPx}px;color-scheme:${t.scheme}}
.zf-canvas.zf-root{background-color:var(--zf-bg);color:var(--zf-fg);font-family:${t.bodyStack}}
.zf-canvas h1,.zf-canvas h2,.zf-canvas h3,.zf-canvas header [data-sb="siteTitle"]{font-family:${t.headingStack}}
.zf-canvas .text-\\[\\#171717\\]{color:var(--zf-fg)}
.zf-canvas .text-\\[\\#525252\\],.zf-canvas .text-\\[\\#737373\\]{color:var(--zf-mut)}
.zf-canvas .border-\\[\\#e5e5e5\\],.zf-canvas .border-\\[\\#d4d4d4\\]{border-color:var(--zf-line)}
.zf-canvas .bg-white,.zf-canvas .bg-\\[\\#f6f7f6\\]{background-color:var(--zf-card)}
.zf-canvas .bg-\\[\\#f6f7f6\\],.zf-canvas .bg-white.border{border-radius:var(--zf-r)}
.zf-canvas img{border-radius:calc(var(--zf-r) * .7)}
`;
}

/** Colours the canvas should use for accents and buttons: the design's, else the page's accent colour. */
export function canvasAccent(draft: StarterPageContent): string {
  if (draft.design) return resolveStarterDesign(draft.design).a;
  return /^#[0-9a-fA-F]{6}$/.test(draft.accentColor) ? draft.accentColor : '#0a7c78';
}

/** Puts a changed design on the page. The accent colour follows the design so the two never disagree. */
export function withDesign(draft: StarterPageContent, design: StarterDesign): StarterPageContent {
  return { ...draft, design, accentColor: resolveStarterDesign(design).a };
}

/** A design for a page that has none yet: the usual look for its type, matched to its text where possible. */
export function startingDesign(draft: Pick<StarterPageContent, 'category' | 'siteTitle' | 'description'>): StarterDesign {
  return pickStarterPreset({ category: draft.category, text: `${draft.siteTitle} ${draft.description}` }).design;
}

const touched = (d: StarterDesign): StarterDesign => {
  // Once the customer changes anything it is no longer exactly the preset.
  const { presetId: _drop, ...rest } = d;
  void _drop;
  return rest;
};

export function setMood(d: StarterDesign, mood: StarterDesignMood): StarterDesign {
  // Choosing a mood starts from that mood's curated look, so fonts, colours and corners all agree.
  const p = STARTER_DESIGN_PRESETS.find((x) => x.design.mood === mood);
  return p ? { ...p.design } : { ...touched(d), mood };
}
export function setFont(d: StarterDesign, role: 'heading' | 'body', font: StarterDesignFontId): StarterDesign {
  return { ...touched(d), fonts: { ...d.fonts, [role]: font } };
}
export function setColour(d: StarterDesign, key: PaletteKey, hex: string): StarterDesign {
  return { ...touched(d), palette: { ...d.palette, [key]: hex.toLowerCase() } };
}
export function setScheme(d: StarterDesign, scheme: 'light' | 'dark'): StarterDesign {
  return { ...touched(d), scheme };
}
export function setRadius(d: StarterDesign, radius: StarterDesignRadius): StarterDesign {
  return { ...touched(d), radius };
}

/** The next curated look after the current one ("Try another look"). */
export function nextLook(d: StarterDesign, step = 1): StarterDesign {
  const ids = STARTER_DESIGN_PRESET_IDS;
  const at = d.presetId ? ids.indexOf(d.presetId) : -1;
  const next = ids[(((at + step) % ids.length) + ids.length) % ids.length]!;
  return { ...starterDesignPreset(next).design };
}

export function sameDesign(a: StarterDesign | undefined, b: StarterDesign | undefined): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}
