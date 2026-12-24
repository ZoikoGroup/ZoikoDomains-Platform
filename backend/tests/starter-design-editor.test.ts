// The Design card's rules (frontend/src/features/builder/design.ts), tested without a browser.
import { StarterDesignSchema, StarterPageContentSchema, STARTER_DESIGN_PRESET_IDS, STARTER_DESIGN_PRESETS, STARTER_FONT_FILE_NAMES } from '@zoiko/shared';
import { describe, expect, it } from 'vitest';
import {
  canvasAccent,
  canvasDesignCss,
  nextLook,
  sameDesign,
  setColour,
  setFont,
  setMood,
  setRadius,
  setScheme,
  startingDesign,
  withDesign,
} from '../../frontend/src/features/builder/design';

const page = (over: Record<string, unknown> = {}) =>
  StarterPageContentSchema.parse({ category: 'business', siteTitle: 'Fresh Bakes', headline: 'Welcome', ctaLabel: 'Book', ...over });
const look = STARTER_DESIGN_PRESETS[0]!.design;

describe('editing the look', () => {
  it('every edit gives a design the server accepts, and drops the preset name once changed', () => {
    const edits = [
      setFont(look, 'heading', 'playfair'),
      setFont(look, 'body', 'lato'),
      setColour(look, 'primary', '#AA2200'),
      setScheme(look, 'dark'),
      setRadius(look, 'sharp'),
    ];
    for (const d of edits) {
      expect(StarterDesignSchema.safeParse(d).success).toBe(true);
      expect(d.presetId).toBeUndefined();
    }
    expect(setColour(look, 'primary', '#AA2200').palette.primary).toBe('#aa2200');
    expect(look.palette.primary).not.toBe('#aa2200'); // the original is not changed
  });

  it('choosing a mood starts from that mood\'s curated look', () => {
    const d = setMood(look, 'elegant');
    expect(d.mood).toBe('elegant');
    expect(d.presetId).toBeTruthy();
    expect(StarterDesignSchema.safeParse(d).success).toBe(true);
  });

  it('"Try another look" walks through every preset and wraps round', () => {
    let d = look;
    const seen = new Set<string>();
    for (let i = 0; i < STARTER_DESIGN_PRESET_IDS.length; i++) {
      d = nextLook(d);
      seen.add(d.presetId!);
    }
    expect(seen.size).toBe(STARTER_DESIGN_PRESET_IDS.length);
    expect(nextLook(setColour(look, 'primary', '#123456')).presetId).toBe(STARTER_DESIGN_PRESET_IDS[0]);
    expect(nextLook(look, -1).presetId).toBe(STARTER_DESIGN_PRESET_IDS.at(-1));
  });

  it('keeps the accent colour in step with the design', () => {
    const p = withDesign(page(), setColour(look, 'primary', '#7a1f3d'));
    expect(p.accentColor).toBe('#7a1f3d');
    expect(canvasAccent(p)).toBe('#7a1f3d');
    expect(StarterPageContentSchema.safeParse(p).success).toBe(true);
  });

  it('uses the page accent when there is no design, and falls back safely when it is bad', () => {
    expect(canvasAccent(page({ accentColor: '#112233' }))).toBe('#112233');
    expect(canvasAccent({ ...page(), accentColor: 'nope' })).toBe('#0a7c78');
  });

  it('gives a page with no look a starting one for its type', () => {
    expect(StarterDesignSchema.safeParse(startingDesign(page())).success).toBe(true);
    expect(startingDesign(page({ siteTitle: 'Gem House', description: 'Jewellery boutique' })).presetId).toBe('midnight-luxe');
  });

  it('compares designs by value', () => {
    expect(sameDesign(look, { ...look })).toBe(true);
    expect(sameDesign(look, setRadius(look, 'sharp'))).toBe(false);
    expect(sameDesign(undefined, undefined)).toBe(true);
  });
});

describe('the editor canvas styles', () => {
  it('load only fonts the server has, from the frontend, and scope everything to the canvas', () => {
    const css = canvasDesignCss(setFont(look, 'heading', 'playfair'));
    const urls = [...css.matchAll(/url\("\/zf-fonts\/([^"]+)"\)/g)].map((m) => m[1]!);
    expect(urls.length).toBeGreaterThan(0);
    for (const f of urls) expect(STARTER_FONT_FILE_NAMES.has(f), f).toBe(true);
    expect(css).toContain('Playfair Display');
    expect(css).toContain('--zf-bg:');
    for (const rule of css.split('\n').filter((l) => l && !l.startsWith('@font-face'))) expect(rule.startsWith('.zf-canvas'), rule).toBe(true);
  });
});
