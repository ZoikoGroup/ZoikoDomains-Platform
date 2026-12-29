import { describe, expect, it } from 'vitest';
import { autoBands, templateContent, tintBands } from '../src/services/starter-page-templates.js';
import { STARTER_DESIGN_PRESETS, pickStarterPreset } from '@zoiko/shared';

describe('new pages are built as separate bands', () => {
  it('a template page has headings, dividers and several outer sections', () => {
    const c = templateContent('portfolio', { siteTitle: 'Asha Dev', description: 'A web developer portfolio with projects, skills and a contact form' });
    expect(c.sections.filter((s) => s.kind === 'divider').length).toBeGreaterThanOrEqual(2);
    expect(c.sections.some((s) => s.kind === 'heading')).toBe(true);
    expect(c.sections.length).toBeGreaterThanOrEqual(10);
  });

  it('tints every other outer section', () => {
    const c = templateContent('restaurant', { siteTitle: 'Casa', description: '' });
    const out = tintBands(c, { primary: '#c2360b', background: '#fff7ed', surface: '#ffffff' });
    expect(out.styles?.['gridSection-1']?.bgColor).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('splits one long run of blocks into bands', () => {
    const cards = Array.from({ length: 7 }, (_, i) => ({ title: `Card ${i}`, body: 'Text here', icon: 'star' as const }));
    const c = autoBands({ ...templateContent('business', { siteTitle: 'Acme', description: '' }), sections: cards });
    expect(c.sections.filter((s) => s.kind === 'divider').length).toBe(2);
  });

  it('sites of the same type do not all get the same look', () => {
    const looks = new Set(['Alpha Studio', 'Bright Bakes', 'Cobalt Co', 'Delta Works', 'Echo Labs', 'Fern Cafe'].map((n) => pickStarterPreset({ category: 'business', text: n }).id));
    expect(looks.size).toBeGreaterThan(1);
    expect(STARTER_DESIGN_PRESETS.length).toBe(16);
  });
});

describe('layout variety', () => {
  it('gives different sites of one type different card, heading and spacing looks', async () => {
    const { defaultStarterLayout } = await import('@zoiko/shared');
    const names = ['Casa Verde', 'Luna Bistro', 'Harbour Grill', 'Spice Route', 'Olive & Fig', 'Ember Kitchen', 'The Noodle Bar', 'Maple Table'];
    const looks = new Set(names.map((n) => { const l = defaultStarterLayout('restaurant', `${n} a restaurant`); return `${l.cards}|${l.headings}|${l.density}`; }));
    expect(looks.size).toBeGreaterThanOrEqual(4);
  });

  it('writes the chosen look into the published page', async () => {
    const { renderStarterPageHtml: renderStarterPage } = await import('../src/services/starter-page-renderer.js');
    const base = templateContent('store', { siteTitle: 'Shop', description: '' });
    const html = renderStarterPage({ ...base, layout: { version: 1, hero: 'split', cards: 'accent', headings: 'center-rule', density: 'airy' } } as never, 'shop.example');
    expect(html).toContain('border-left:5px solid');
    expect(html).toContain('.blk-head h2::after');
    expect(html).toContain('padding:32px');
  });
});

describe('contact heading and text are styled separately', () => {
  it('writes each part\'s own style into the published page', async () => {
    const { renderStarterPageHtml } = await import('../src/services/starter-page-renderer.js');
    const base = templateContent('business', { siteTitle: 'Acme', description: '' });
    const html = renderStarterPageHtml(
      { ...base, contactEmail: 'hi@acme.example', styles: { 'contact-title': { fontSizePx: 40 }, 'contact-body': { color: '#ff0000' } } } as never,
      'acme.example',
    );
    expect(html).toMatch(/<h2[^>]*font-size:40px[^>]*>Get in touch<\/h2>/);
    expect(html).toMatch(/<p[^>]*color:#ff0000[^>]*>Email us at/);
  });
});
