import {
  contrastRatio,
  defaultStarterChrome,
  StarterPageContentSchema,
  STARTER_DESIGN_PRESETS,
  starterDarkFooterColours,
} from '@zoiko/shared';
import { describe, expect, it } from 'vitest';
import { renderStarterPageHtml } from '../src/services/starter-page-renderer.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const page = (over: Record<string, unknown> = {}) =>
  StarterPageContentSchema.parse({
    category: 'business', siteTitle: 'Fresh Bakes', headline: 'Welcome', tagline: 'Baked every morning', ctaLabel: 'Book now',
    contactEmail: 'hello@fresh-bakes.com', ...over,
  });
const gallery = (n: number, over: Record<string, unknown> = {}) => ({
  kind: 'gallery', title: 'Our bakes', body: 'A few favourites', icon: 'camera',
  galleryImages: Array.from({ length: n }, (_, i) => ({ imageDataUrl: PNG, caption: `Loaf ${i + 1}` })), ...over,
});
const html = (c: ReturnType<typeof page>) => renderStarterPageHtml(c, 'fresh-bakes.com', { year: 2030 });
const withFooter = (layout: string, over: Record<string, unknown> = {}) => {
  const base = defaultStarterChrome('business');
  return page({ chrome: { ...base, footer: { ...base.footer, layout } }, ...over });
};

describe('gallery layouts', () => {
  it('keeps the plain grid, with no new markup, when no option is chosen', () => {
    const h = html(page({ sections: [gallery(3)] }));
    expect(h).toContain('class="gal-grid" style="grid-template-columns:repeat(3,minmax(0,1fr))"');
    expect(h).not.toContain('gal-zoom');
    expect(h).not.toContain('.gal-feature{');
  });

  it('draws one large photo with the others beside it', () => {
    const h = html(page({ sections: [gallery(4, { galleryLayout: 'feature' })] }));
    expect(h).toContain('class="gal-grid gal-feature"');
    expect(h).toContain('.gal-feature{display:grid');
    expect(h.match(/class="gal-item"/g)).toHaveLength(4);
  });

  it('falls back to the grid when there is only one photo', () => {
    expect(html(page({ sections: [gallery(1, { galleryLayout: 'feature' })] }))).not.toContain('class="gal-grid gal-feature"');
  });

  it('lets visitors enlarge a photo with no script', () => {
    const h = html(page({ sections: [gallery(2, { galleryZoom: true })] }));
    expect(h).toMatch(/<figure class="gal-item" id="gal-card-0-0">/);
    expect(h).toContain('href="#gal-card-0-0"');
    expect(h).toContain('aria-label="Close photo"');
    expect(h).toContain('.gal-item:target{');
    expect(h).not.toMatch(/<script/i);
    expect(h).not.toMatch(/\son[a-z]+=/i);
  });

  it('escapes captions and refuses an unknown layout', () => {
    const h = html(page({ sections: [gallery(2, { galleryZoom: true, galleryImages: [{ imageDataUrl: PNG, caption: 'Tom & <b>Jerry</b>' }] })] }));
    expect(h).toContain('Tom &amp; &lt;b&gt;Jerry&lt;/b&gt;');
    expect(() => page({ sections: [gallery(2, { galleryLayout: 'spiral' })] })).toThrow();
  });
});

describe('the dark footer', () => {
  it('is drawn in columns with the page colours as variables, keeping every line of the usual footer', () => {
    const h = html(withFooter('dark', { intake: { version: 1, answers: [], contact: { phone: '0113 496 0000', address: '', hours: '' } } }));
    expect(h).toMatch(/<footer class="zf-cols zf-dark" style="--zf-bg:#[0-9a-f]{6};--zf-fg:#[0-9a-f]{6};--zf-mut:#[0-9a-f]{6};--zf-line:#[0-9a-f]{6}">/);
    expect(h).toContain('Explore');
    expect(h).toContain('tel:01134960000');
    expect(h).toContain('Built with Zoiko Domains');
    expect(h).not.toContain('hello@fresh-bakes.com');
  });

  it('is not used by the other footers', () => {
    expect(html(withFooter('columns'))).toContain('<footer class="zf-cols">');
    expect(html(withFooter('simple'))).toContain('<footer><div class="wrap">');
  });

  it('uses a neutral dark footer for a page with no design', () => {
    expect(starterDarkFooterColours(undefined).bg).toBe('#14181c');
  });

  it('reads clearly for every curated look', () => {
    for (const p of STARTER_DESIGN_PRESETS) {
      const c = starterDarkFooterColours(p.design);
      expect(contrastRatio(c.fg, c.bg), p.id).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(c.mut, c.bg), p.id).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('reads clearly for odd palettes too, by falling back when it must', () => {
    const rnd = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const r = rnd(7);
    const colour = () => `#${[0, 0, 0].map(() => Math.floor(r() * 256).toString(16).padStart(2, '0')).join('')}`;
    for (let i = 0; i < 300; i++) {
      const base = STARTER_DESIGN_PRESETS[i % STARTER_DESIGN_PRESETS.length]!.design;
      const design = { ...base, scheme: r() > 0.5 ? ('dark' as const) : ('light' as const), palette: { primary: colour(), secondary: colour(), highlight: colour(), background: colour(), surface: colour() } };
      const c = starterDarkFooterColours(design);
      expect(contrastRatio(c.fg, c.bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(c.mut, c.bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('takes its colours from the design in the page', () => {
    const design = STARTER_DESIGN_PRESETS.find((p) => p.design.scheme === 'dark')!.design;
    const h = html(withFooter('dark', { design }));
    expect(h).toContain(`--zf-bg:${starterDarkFooterColours(design).bg}`);
  });
});
