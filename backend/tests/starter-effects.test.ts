import { describe, expect, it } from 'vitest';
import { StarterPageContentSchema } from '@zoiko/shared';
import { renderStarterPageHtml } from '../src/services/starter-page-renderer.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const base = {
  category: 'business',
  siteTitle: 'Acme',
  headline: 'Hello',
  tagline: '',
  description: '',
  ctaLabel: 'Contact',
  ctaUrl: '#contact',
  sections: [{ title: 'One', body: 'Body', icon: 'star' }],
};

describe('page animations and backgrounds', () => {
  const parse = (extra: Record<string, unknown>) => StarterPageContentSchema.parse({ ...base, ...extra });

  it('renders animation rules that respect reduced motion, and no script', () => {
    const html = renderStarterPageHtml(parse({ animation: 'fade', styles: { 'card-0': { animation: 'zoom' } } }), 'acme.com');
    expect(html).toContain('<body data-pa="fade">');
    expect(html).toContain('@keyframes sb-zoom');
    expect(html).toContain('data-anim="zoom"');
    expect(html).toContain('prefers-reduced-motion:reduce');
    expect(html).not.toContain('<script');
  });

  it('adds nothing when no animation is chosen', () => {
    const html = renderStarterPageHtml(parse({}), 'acme.com');
    expect(html).not.toContain('sb-fade');
    expect(html).not.toContain('data-anim=');
  });

  it('renders a page background picture with a readable fade', () => {
    const html = renderStarterPageHtml(parse({ backgroundImageDataUrl: PNG, backgroundOverlayPct: 55 }), 'acme.com');
    expect(html).toContain(`url('${PNG}')`);
    expect(html).toContain('var(--bg) 55%');
  });

  it('renders a block background picture', () => {
    const html = renderStarterPageHtml(parse({ styles: { 'card-0': { bgImageDataUrl: PNG } } }), 'acme.com');
    expect(html).toContain(`background-image:url('${PNG}')`);
  });

  it('refuses unsafe background pictures and unknown animations', () => {
    expect(() => parse({ backgroundImageDataUrl: 'https://evil.example/x.png' })).toThrow();
    expect(() => parse({ backgroundImageDataUrl: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" })).toThrow();
    expect(() => parse({ styles: { 'card-0': { bgImageDataUrl: "x');}</style><script>" } } })).toThrow();
    expect(() => parse({ animation: 'spin' })).toThrow();
    expect(() => parse({ backgroundOverlayPct: 95 })).toThrow();
  });
});
