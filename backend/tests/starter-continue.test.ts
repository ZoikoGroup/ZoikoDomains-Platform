// The "Continue building" checklist (frontend/src/features/builder/continue.ts), tested without a browser.
import { StarterPageContentSchema } from '@zoiko/shared';
import { describe, expect, it } from 'vitest';
import { continueItems, continueProgress } from '../../frontend/src/features/builder/continue';

const page = (sections: Array<Record<string, unknown>> = []) =>
  StarterPageContentSchema.parse({ category: 'business', siteTitle: 'Fresh Bakes', headline: 'Welcome', ctaLabel: 'Book', sections });
const byId = (items: ReturnType<typeof continueItems>) => Object.fromEntries(items.map((i) => [i.id, i]));

describe('the Continue building checklist', () => {
  it('starts with nothing done on a bare page, and each item adds its own block', () => {
    const items = continueItems(page(), null);
    expect(items.map((i) => i.id)).toEqual(['prices', 'gallery', 'booking', 'reviews', 'numbers', 'publish']);
    expect(continueProgress(items)).toEqual({ done: 0, total: 6 });
    expect(items.map((i) => i.addKind)).toEqual(['price_pills', 'gallery', 'booking_band', 'reviews', 'stats', null]);
  });

  it('ticks items off as blocks are added and filled in', () => {
    const items = byId(
      continueItems(
        page([
          { kind: 'booking_band', title: 'Ready?', body: 'Tell us.', icon: 'send' },
          { kind: 'price_pills', title: 'Prices', body: 'Cut|$20', icon: 'tag' },
          { kind: 'gallery', title: 'Photos', body: 'x', icon: 'camera', galleryImages: [{ imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=' }] },
        ]),
        null,
      ),
    );
    expect(items.booking!.done).toBe(true);
    expect(items.prices!.done).toBe(true);
    expect(items.gallery!.done).toBe(true);
    expect(items.reviews!.done).toBe(false);
  });

  it('counts placeholder blocks as still to do until they are replaced or confirmed', () => {
    const sample = byId(
      continueItems(
        page([
          { kind: 'price_pills', title: 'Prices', body: 'Cut|$20', icon: 'tag', sample: true },
          { kind: 'reviews', title: 'Reviews', body: 'Nice.|Name|5', icon: 'message', sample: true },
          { kind: 'stats', title: 'Numbers', body: '5+|Years', icon: 'trending', sample: true },
        ]),
        null,
      ),
    );
    expect(sample.prices!.done).toBe(false);
    expect(sample.reviews!.done).toBe(false);
    expect(sample.numbers!.done).toBe(false);
    const filled = byId(continueItems(page([{ kind: 'stats', title: 'Numbers', body: '5+|Years', icon: 'trending' }]), null));
    expect(filled.numbers!.done).toBe(true);
  });

  it('an empty gallery is not done, and publishing is done only when nothing is waiting to go live', () => {
    expect(byId(continueItems(page([{ kind: 'gallery', title: 'Photos', body: 'x', icon: 'camera' }]), null)).gallery!.done).toBe(false);
    expect(byId(continueItems(page(), { status: 'DRAFT' })).publish!.done).toBe(false);
    expect(byId(continueItems(page(), { status: 'PUBLISHED', hasUnpublishedChanges: true })).publish!.done).toBe(false);
    expect(byId(continueItems(page(), { status: 'PUBLISHED', hasUnpublishedChanges: false })).publish!.done).toBe(true);
  });
});
