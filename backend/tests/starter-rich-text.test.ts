import { clipColoredText, joinColoredParts, parseColoredText, stripColorMarks, StarterPageContentSchema } from '@zoiko/shared';
import { describe, expect, it } from 'vitest';
import { renderStarterPageHtml } from '../src/services/starter-page-renderer.js';

const base = StarterPageContentSchema.parse({
  siteTitle: 'Fresh Bakes',
  category: 'business',
  headline: 'Fresh {#dc2626|bakes} daily',
  tagline: 'Warm',
  description: 'Made with {#2563eb|love} <b>x</b>',
  ctaLabel: 'Order',
  ctaUrl: '#contact',
  accentColor: '#9a3412',
  sections: [{ title: 'Why {#16a34a|us}', body: 'Because {#7c3aed|reasons}', icon: 'star' }],
});

describe('coloured words', () => {
  it('parses, strips and joins markers', () => {
    expect(parseColoredText('a {#ff0000|b} c')).toEqual([{ text: 'a ' }, { text: 'b', color: '#ff0000' }, { text: ' c' }]);
    expect(stripColorMarks('a {#ff0000|b} c')).toBe('a b c');
    expect(joinColoredParts([{ text: 'a' }, { text: 'b', color: '#ff0000' }, { text: 'c', color: '#ff0000' }])).toBe('a{#ff0000|bc}');
  });
  it('splits a long coloured run so it still parses', () => {
    const joined = joinColoredParts([{ text: 'x'.repeat(200), color: '#ff0000' }]);
    expect(stripColorMarks(joined)).toBe('x'.repeat(200));
  });
  it('never cuts through a marker', () => {
    expect(clipColoredText('ab{#ff0000|cdef}', 8)).toBe('ab');
  });
  it('renders coloured spans, escapes html and keeps titles plain', () => {
    const html = renderStarterPageHtml(base, 'fresh-bakes.com', { year: 2030 });
    expect(html).toContain('<span style="color:#dc2626">bakes</span>');
    expect(html).toContain('<span style="color:#16a34a">us</span>');
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(html).not.toContain('{#dc2626|');
    expect(html).toContain('<title>Fresh Bakes | Fresh bakes daily');
  });
});

describe('hero button', () => {
  it('can be hidden without losing its text', () => {
    const shown = renderStarterPageHtml(base, 'fresh-bakes.com', { year: 2030 });
    expect(shown).toContain('>Order</a>');
    const hidden = renderStarterPageHtml({ ...base, styles: { cta: { hidden: true } } }, 'fresh-bakes.com', { year: 2030 });
    expect(hidden).not.toContain('>Order</a>');
  });
});

describe('hidden hero text', () => {
  it('drops a hidden headline and tagline from the page', () => {
    const html = renderStarterPageHtml({ ...base, styles: { headline: { hidden: true }, tagline: { hidden: true } } }, 'fresh-bakes.com', { year: 2030 });
    expect(html).not.toContain('data-sb="headline"');
    expect(html).not.toContain('data-sb="tagline"');
  });
});
