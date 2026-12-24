import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  contrastRatio,
  isStarterDesignFontId,
  pickStarterPreset,
  repairStarterDesign,
  resolveStarterDesign,
  StarterDesignSchema,
  StarterPageContentSchema,
  STARTER_DESIGN_FONT_IDS,
  STARTER_DESIGN_FONTS,
  STARTER_DESIGN_MOODS,
  STARTER_DESIGN_PRESET_IDS,
  STARTER_DESIGN_PRESETS,
  STARTER_FONT_FILE_NAMES,
  STARTER_FONT_FILES,
  STARTER_FONT_LATIN_RANGE,
  starterDesignPreset,
  starterFontFaceCss,
  starterFontStack,
  type StarterDesign,
} from '@zoiko/shared';
import { describe, expect, it } from 'vitest';

const FONT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'shared', 'fonts');

describe('font files', () => {
  it('has files for exactly the fonts in the catalog', () => {
    expect(Object.keys(STARTER_FONT_FILES).sort()).toEqual([...STARTER_DESIGN_FONT_IDS].sort());
    expect(STARTER_DESIGN_FONTS.map((f) => f.id).sort()).toEqual([...STARTER_DESIGN_FONT_IDS].sort());
  });

  it('every listed file exists, is a woff2, matches its recorded size and carries its own content hash in the name', () => {
    for (const [id, faces] of Object.entries(STARTER_FONT_FILES)) {
      for (const face of faces) {
        const path = join(FONT_DIR, face.file);
        expect(existsSync(path), face.file).toBe(true);
        const data = readFileSync(path);
        expect(data.subarray(0, 4).toString('latin1'), face.file).toBe('wOF2');
        expect(data.length, face.file).toBe(face.bytes);
        const hash = createHash('sha256').update(data).digest('hex').slice(0, 10);
        expect(face.file, id).toContain(`.${hash}.woff2`);
      }
    }
  });

  it('has no stray files in the fonts folder', () => {
    const onDisk = readdirSync(FONT_DIR).filter((f) => f.endsWith('.woff2')).sort();
    expect(onDisk).toEqual([...STARTER_FONT_FILE_NAMES].sort());
  });

  it('ships a licence for every family (all are SIL Open Font Licence 1.1, which allows self-hosting)', () => {
    for (const id of STARTER_DESIGN_FONT_IDS) {
      const text = readFileSync(join(FONT_DIR, 'licenses', `${id}.OFL.txt`), 'utf8');
      expect(text, id).toContain('SIL OPEN FONT LICENSE Version 1.1');
    }
  });

  it('keeps each file small and every family usable at normal and bold weight', () => {
    for (const [id, faces] of Object.entries(STARTER_FONT_FILES)) {
      for (const f of faces) expect(f.bytes, f.file).toBeLessThan(120_000);
      const covers = (w: number) =>
        faces.some((f) => {
          const [lo, hi] = f.weight.split(' ').map(Number) as [number, number | undefined];
          return w >= lo && w <= (hi ?? lo) && (hi !== undefined || w === lo);
        });
      expect(covers(400), `${id} 400`).toBe(true);
      expect(covers(700), `${id} 700`).toBe(true);
    }
  });

  it('only allows exact, known file names to be served', () => {
    expect(STARTER_FONT_FILE_NAMES.has(STARTER_FONT_FILES.inter![0]!.file)).toBe(true);
    for (const bad of ['../../etc/passwd', 'inter-100-900.woff2', '', 'licenses/inter.OFL.txt', '/inter.woff2']) {
      expect(STARTER_FONT_FILE_NAMES.has(bad), bad).toBe(false);
    }
  });
});

describe('font CSS', () => {
  it('writes @font-face rules only for the fonts asked for, once each, with a safe fallback', () => {
    const css = starterFontFaceCss(['inter', 'lora', 'inter', 'not-a-font'], (f) => `/_zf/f/${f}`);
    expect(css.match(/@font-face/g)).toHaveLength(2);
    expect(css).toContain('font-family:"Inter"');
    expect(css).toContain('font-family:"Lora"');
    expect(css).not.toContain('Poppins');
    expect(css).toContain('font-display:swap');
    expect(css).toContain(`unicode-range:${STARTER_FONT_LATIN_RANGE}`);
    expect(css).toContain(`url("/_zf/f/${STARTER_FONT_FILES.inter![0]!.file}") format("woff2")`);
    expect(starterFontFaceCss([], (f) => f)).toBe('');
  });

  it('writes one rule per weight file for fonts that have static weights', () => {
    expect(starterFontFaceCss(['poppins'], (f) => f).match(/@font-face/g)).toHaveLength(STARTER_FONT_FILES.poppins!.length);
  });

  it('gives each font a stack that falls back to system fonts of the same kind', () => {
    expect(starterFontStack('inter')).toMatch(/^"Inter",system-ui/);
    expect(starterFontStack('playfair')).toMatch(/^"Playfair Display",Georgia/);
    expect(starterFontStack('firacode')).toMatch(/^"Fira Code",ui-monospace/);
  });

  it('recognises only catalog ids', () => {
    expect(isStarterDesignFontId('inter')).toBe(true);
    expect(isStarterDesignFontId('Comic Sans')).toBe(false);
    expect(isStarterDesignFontId(undefined)).toBe(false);
  });
});

describe('presets', () => {
  it('lists each preset once and in step with the id list', () => {
    expect(STARTER_DESIGN_PRESETS.map((p) => p.id)).toEqual([...STARTER_DESIGN_PRESET_IDS]);
    expect(new Set(STARTER_DESIGN_PRESETS.map((p) => p.id)).size).toBe(STARTER_DESIGN_PRESETS.length);
  });

  it('are all valid designs', () => {
    for (const p of STARTER_DESIGN_PRESETS) {
      expect(StarterDesignSchema.safeParse(p.design).success, p.id).toBe(true);
      expect(p.design.presetId).toBe(p.id);
    }
  });

  it('are all readable as written (WCAG AA), so nothing needs adjusting', () => {
    for (const p of STARTER_DESIGN_PRESETS) {
      const t = resolveStarterDesign(p.design);
      expect(t.adjusted, p.id).toEqual([]);
      for (const [a, b] of [[t.fg, t.bg], [t.fg, t.card], [t.mut, t.bg], [t.mut, t.card], [t.onA, t.a], [t.link, t.bg], [t.link, t.card]] as const) {
        expect(contrastRatio(a, b), `${p.id} ${a} on ${b}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('use fonts that suit their job, and avoid the heavy download', () => {
    for (const p of STARTER_DESIGN_PRESETS) {
      const heading = STARTER_DESIGN_FONTS.find((f) => f.id === p.design.fonts.heading)!;
      const body = STARTER_DESIGN_FONTS.find((f) => f.id === p.design.fonts.body)!;
      expect(heading.suits, p.id).toContain('heading');
      expect(body.suits, p.id).toContain('body');
      expect(heading.heavy ?? false, p.id).toBe(false);
      expect(body.heavy ?? false, p.id).toBe(false);
    }
  });

  it('keep a page that uses a preset light on downloads (two fonts, under 100 KB)', () => {
    for (const p of STARTER_DESIGN_PRESETS) {
      const ids = new Set([p.design.fonts.heading, p.design.fonts.body]);
      const bytes = [...ids].reduce((n, id) => n + STARTER_FONT_FILES[id]!.reduce((m, f) => m + f.bytes, 0), 0);
      expect(bytes, p.id).toBeLessThan(100_000);
    }
  });

  it('cover every mood', () => {
    for (const mood of STARTER_DESIGN_MOODS) {
      expect(STARTER_DESIGN_PRESETS.some((p) => p.design.mood === mood), mood).toBe(true);
    }
  });

  it('use a dark scheme only with a dark background', () => {
    for (const p of STARTER_DESIGN_PRESETS) {
      const t = resolveStarterDesign(p.design);
      expect(contrastRatio(t.bg, '#000000') < contrastRatio(t.bg, '#ffffff'), p.id).toBe(p.design.scheme === 'dark');
    }
  });
});

describe('choosing a starting preset', () => {
  it('uses the model\'s mood when it is one of ours', () => {
    expect(pickStarterPreset({ category: 'business', mood: 'playful' }).id).toBe('warm-playful');
    expect(pickStarterPreset({ category: 'business', mood: 'dark' }).design.scheme).toBe('dark');
  });

  it('ignores a mood that is not one of ours and uses the description instead', () => {
    expect(pickStarterPreset({ category: 'business', mood: 'vaporwave', text: 'A dog grooming salon' }).id).toBe('warm-playful');
    expect(pickStarterPreset({ category: 'business', text: 'Family coffee shop and bakery' }).id).toBe('cafe-warm');
    expect(pickStarterPreset({ category: 'business', text: 'Tax and accounting advice' }).id).toBe('ocean-trust');
    expect(pickStarterPreset({ category: 'business', text: 'Wedding jewellery boutique' }).id).toBe('midnight-luxe');
  });

  it('falls back to the usual look for the website type, and never fails', () => {
    expect(pickStarterPreset({ category: 'portfolio' }).id).toBe('minimal-mono');
    expect(pickStarterPreset({ category: 'blog' }).id).toBe('elegant-serif');
    expect(pickStarterPreset({ category: 'coming_soon' }).id).toBe('dark-tech');
    expect(pickStarterPreset({ category: 'store' }).id).toBe('modern-teal');
    expect(pickStarterPreset({}).id).toBe('modern-teal');
  });
});

describe('repairing a design from the model', () => {
  const base = starterDesignPreset('warm-playful');

  it('keeps good values and lowercases colours', () => {
    const d = repairStarterDesign(
      { mood: 'bold', scheme: 'dark', radius: 'sharp', fonts: { heading: 'poppins', body: 'lato' }, palette: { primary: '#AABBCC', secondary: '#112233', highlight: '#445566', background: '#000000', surface: '#111111' } },
      base,
    );
    expect(d).toMatchObject({ mood: 'bold', scheme: 'dark', radius: 'sharp', fonts: { heading: 'poppins', body: 'lato' } });
    expect(d.palette.primary).toBe('#aabbcc');
    expect(StarterDesignSchema.safeParse(d).success).toBe(true);
  });

  it('takes anything unusable from the preset instead of failing', () => {
    const d = repairStarterDesign(
      { mood: 'vaporwave', scheme: 'neon', radius: 'blobby', fonts: { heading: 'Comic Sans', body: 12 }, palette: { primary: 'red', secondary: '#12', highlight: null, background: 'url(x)', surface: '#fffffg' } },
      base,
    );
    expect(d).toEqual({ ...base.design });
  });

  it('refuses a heading-only font as body text, and is safe for any input', () => {
    expect(repairStarterDesign({ fonts: { body: 'cormorant' } }, base).fonts.body).toBe(base.design.fonts.body);
    for (const junk of [null, undefined, 'text', 42, [], [1, 2], true]) {
      expect(StarterDesignSchema.safeParse(repairStarterDesign(junk, base)).success).toBe(true);
    }
  });
});

describe('making a palette readable', () => {
  const design = (palette: Partial<StarterDesign['palette']>, scheme: 'light' | 'dark' = 'light'): StarterDesign => ({
    ...starterDesignPreset('modern-teal').design,
    scheme,
    palette: { ...starterDesignPreset('modern-teal').design.palette, ...palette },
  });

  it('darkens a pale primary colour so links and buttons can be read, and says so', () => {
    const t = resolveStarterDesign(design({ primary: '#ffe066' }));
    expect(contrastRatio(t.onA, t.a)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(t.link, t.bg)).toBeGreaterThanOrEqual(4.5);
    expect(t.adjusted).toContain('link colour');
  });

  it('chooses dark button text on a light primary and white on a dark one', () => {
    expect(resolveStarterDesign(design({ primary: '#facc15' })).onA).toBe('#171717');
    expect(resolveStarterDesign(design({ primary: '#1e3a8a' })).onA).toBe('#ffffff');
  });

  it('fixes text on a background that is not light enough for the usual dark text', () => {
    const t = resolveStarterDesign(design({ background: '#2a2a2a', surface: '#333333' }));
    expect(contrastRatio(t.fg, t.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(t.fg, t.card)).toBeGreaterThanOrEqual(4.5);
    expect(t.adjusted).toContain('text colour');
  });

  it('keeps text readable on any palette (500 random ones)', () => {
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
    const hex = () => `#${Math.floor(rnd() * 0xffffff).toString(16).padStart(6, '0')}`;
    for (let i = 0; i < 500; i++) {
      const bg = hex();
      const palette = { primary: hex(), secondary: hex(), highlight: hex(), background: bg, surface: hex() };
      const t = resolveStarterDesign(design(palette, rnd() < 0.5 ? 'light' : 'dark'));
      for (const [a, b] of [[t.fg, t.bg], [t.fg, t.card], [t.mut, t.bg], [t.mut, t.card], [t.onA, t.a], [t.link, t.bg], [t.link, t.card]] as const) {
        expect(contrastRatio(a, b), `${JSON.stringify(palette)} ${a} on ${b}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('pulls a card colour toward the page when no single text colour could read on both', () => {
    const t = resolveStarterDesign(design({ background: '#750257', surface: '#937834' }));
    expect(t.adjusted).toContain('card colour');
    expect(contrastRatio(t.fg, t.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(t.fg, t.card)).toBeGreaterThanOrEqual(4.5);
    // A palette that already works is left alone.
    expect(resolveStarterDesign(design({})).card).toBe('#f1f7f6');
  });

  it('turns the radius word into pixels and names the fonts', () => {
    const t = resolveStarterDesign({ ...starterDesignPreset('warm-playful').design });
    expect(t.radiusPx).toBe(24);
    expect(t.headingFont).toBe('fredoka');
    expect(t.headingStack).toContain('"Fredoka"');
    expect(t.bodyStack).toContain('"Nunito"');
  });
});

describe('design on a page', () => {
  const page = {
    category: 'business', siteTitle: 'Paws', headline: 'Happy dogs', ctaLabel: 'Book', sections: [],
  };

  it('is optional, and a page without it is unchanged', () => {
    const parsed = StarterPageContentSchema.parse(page);
    expect(parsed.design).toBeUndefined();
  });

  it('is kept, not stripped, when present', () => {
    const parsed = StarterPageContentSchema.parse({ ...page, design: starterDesignPreset('cafe-warm').design });
    expect(parsed.design?.presetId).toBe('cafe-warm');
    expect(parsed.design?.fonts).toEqual({ heading: 'playfair', body: 'nunito' });
  });

  it('rejects a font that is not in the catalog, a bad colour or a missing palette', () => {
    const d = starterDesignPreset('cafe-warm').design;
    expect(StarterPageContentSchema.safeParse({ ...page, design: { ...d, fonts: { heading: 'https://evil/x.woff2', body: 'nunito' } } }).success).toBe(false);
    expect(StarterPageContentSchema.safeParse({ ...page, design: { ...d, palette: { ...d.palette, primary: 'red' } } }).success).toBe(false);
    expect(StarterPageContentSchema.safeParse({ ...page, design: { ...d, palette: undefined } }).success).toBe(false);
    expect(StarterPageContentSchema.safeParse({ ...page, design: { ...d, mood: 'vaporwave' } }).success).toBe(false);
  });
});
