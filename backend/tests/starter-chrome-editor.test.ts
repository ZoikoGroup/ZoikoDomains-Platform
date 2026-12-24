// The Header & footer card's rules (frontend/src/features/builder/chrome.ts), tested without a browser.
import { StarterPageContentSchema } from '@zoiko/shared';
import { describe, expect, it } from 'vitest';
import { chromeOf, patchFooter, patchHeader, removeChrome, withChrome } from '../../frontend/src/features/builder/chrome';

const page = (over: Record<string, unknown> = {}) =>
  StarterPageContentSchema.parse({ category: 'business', siteTitle: 'Fresh Bakes', headline: 'Welcome', ctaLabel: 'Book', ...over });

describe('editing the header and footer', () => {
  it('starts an older page from the usual settings for its type, without changing the page until applied', () => {
    const p = page();
    expect(chromeOf(p).footer.layout).toBe('dark');
    expect(p.chrome).toBeUndefined();
    expect(chromeOf(page({ category: 'coming_soon' })).footer.layout).toBe('simple');
  });

  it('changes one setting at a time and keeps the rest', () => {
    const p = patchHeader(page(), { layout: 'center' });
    expect(p.chrome!.header.layout).toBe('center');
    expect(p.chrome!.header.menu).toBe(true);
    const q = patchFooter(p, { about: 'Family bakery', social: false });
    expect(q.chrome!.footer).toMatchObject({ about: 'Family bakery', social: false, layout: 'dark' });
    expect(q.chrome!.header.layout).toBe('center');
    expect(StarterPageContentSchema.safeParse(q).success).toBe(true);
    expect(p.chrome!.footer.about).toBe(''); // earlier versions are not changed
  });

  it('goes back to the original header and footer', () => {
    const p = removeChrome(withChrome(page(), chromeOf(page())));
    expect(p.chrome).toBeUndefined();
    expect('chrome' in p).toBe(false);
  });
});

import { HERO_VARIANT_CSS, layoutOf, removeLayout, setHero } from '../../frontend/src/features/builder/layout';

describe('choosing the top of the page', () => {
  it('starts an older page from the usual layout for its type and changes only the hero', () => {
    const p = page();
    expect(p.layout).toBeUndefined();
    expect(layoutOf(p).hero).toBe('split');
    const q = setHero(p, 'minimal');
    expect(q.layout).toEqual({ version: 1, hero: 'minimal' });
    expect(StarterPageContentSchema.safeParse(q).success).toBe(true);
    expect(p.layout).toBeUndefined();
  });
  it('goes back to the original hero', () => {
    expect('layout' in removeLayout(setHero(page(), 'image'))).toBe(false);
  });
  it('has canvas styles for every hero style', () => {
    for (const v of ['centered', 'minimal', 'split', 'image']) expect(HERO_VARIANT_CSS).toContain(`zf-hv-${v}`);
  });
});
