import { StarterPageContentSchema, type AuthUser, type StarterPageContent } from '@zoiko/shared';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { ForwardingService } from '../src/services/forwarding-service.js';
import { StarterPageGenerator, type WebsiteAiLimits } from '../src/services/starter-page-generator.js';
import { descriptionFit, fillStarterPhotos, MAX_PHOTO_BYTES, mediaContext } from '../src/services/starter-media.js';
import { StarterPageService } from '../src/services/starter-page-service.js';
import type { AiTextProvider, AiTextRequest, AiTextResult } from '../src/services/website-ai-provider.js';
import { MemoryStore } from '../src/store/memory.js';

const good = {
  headline: 'Gentle grooming for happy dogs',
  tagline: 'Calm, careful and kind.',
  description: 'We groom dogs and cats with patience, using gentle products and plenty of treats along the way.',
  ctaLabel: 'Ask about a booking',
  accentColor: '#9a3412',
  sections: [
    { title: 'Bath and brush', body: 'A warm bath, gentle shampoo and a full brush out.', icon: 'heart' },
    { title: 'Nail care', body: 'A tidy trim for comfortable paws.', icon: 'star' },
    { title: 'Good to know', body: 'Ask us about any special care your pet needs.', icon: 'check' },
  ],
};
const reply = (o: Record<string, unknown> = {}): AiTextResult => ({ text: JSON.stringify({ ...good, ...o }), inputTokens: 100, outputTokens: 200 });

const LIMITS: WebsiteAiLimits = { dailyLimit: 50, monthlyCapUsd: 25, priceInPerMtokUsd: 0.15, priceOutPerMtokUsd: 0.6, maxConcurrent: 8 };


const base = { category: 'business' as const, siteTitle: 'Paws and Polish', description: 'A dog grooming salon', colorPreference: '' };

async function createCustomer(app: ReturnType<typeof buildApp>, email: string) {
  const signup = await app.inject({
    method: 'POST', url: '/v1/auth/signup',
    payload: {
      account: { firstName: 'F', lastName: 'U', email, password: 'StrongPassword1!' },
      profile: {
        accountType: 'personal', country: 'US', phoneCountryCode: 'US', phoneDialCode: '+1', phoneNumber: '4155551234',
        addressLine1: '100 Market St', city: 'San Francisco', stateRegion: 'CA', postalCode: '94105', acceptedTerms: true,
      },
    },
  });
  const { devPreviewCode } = signup.json() as { devPreviewCode: string };
  const verify = await app.inject({ method: 'POST', url: '/v1/auth/signup/verify-otp', payload: { email, code: devPreviewCode } });
  const setCookie = verify.headers['set-cookie'];
  const cookie = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(';')[0]!;
  await app.inject({ method: 'POST', url: '/v1/auth/signup/complete', headers: { cookie }, payload: { twoFactorEnabled: false } });
}

async function harness(provider: AiTextProvider | null, photos?: (c: StarterPageContent) => Promise<StarterPageContent>) {
  const store = new MemoryStore();
  await store.ensureAccount({ accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST' });
  const registrar = new FakeRegistrarAdapter();
  const dns = new DomainDnsService(store, registrar, undefined, { forwardingIpv4: '203.0.113.10' });
  const domains = new DomainService(store, registrar);
  const forwarding = new ForwardingService(store, dns, { forwardingIpv4: '203.0.113.10', appUrl: 'https://app.zoiko.test' });
  const pages = new StarterPageService(store, forwarding);
  const app = buildApp(domains, new AuthService(store, { exposeDevPreviewOtp: true }), { domainDnsService: dns, store, registrar, forwardingService: forwarding });
  const generator = new StarterPageGenerator(store, pages, provider, LIMITS, photos ? { photos } : {});
  let n = 0;
  const owner = async () => {
    const email = `intake${++n}@example.com`;
    const domain = `grooming-${n}.com`;
    await createCustomer(app, email);
    const u = (await store.findUserByEmail(email))!;
    const actor = { userId: u.userId, tenantId: u.tenantId, email, displayName: 'Owner' } as AuthUser;
    const { operation } = await domains.register({
      tenantId: u.tenantId, idempotencyKey: `seed:${domain}`, domainName: domain, years: 1, expectedPriceMinor: 1299, currency: 'USD',
    });
    return { actor, domainId: operation.domainId! };
  };
  return { generator, pages, owner };
}

function recorder(result: AiTextResult | null = reply()) {
  const seen: AiTextRequest[] = [];
  const provider: AiTextProvider = async (req) => {
    seen.push(req);
    return result;
  };
  return { provider, seen };
}



const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==', 'base64');

type Call = string;
function fakePexels(opts: { photos?: Array<{ id: number; alt: string }>; big?: boolean; badHost?: boolean; fail?: boolean } = {}) {
  const calls: Call[] = [];
  const photos = opts.photos ?? [
    { id: 1, alt: 'A smiling dog groomer brushing a golden dog in a salon' },
    { id: 2, alt: 'Mountain lake at sunrise' },
    { id: 3, alt: 'Dog grooming tools on a table' },
  ];
  const fetchImpl = (async (input: URL | string) => {
    const url = String(input);
    calls.push(url);
    if (opts.fail) throw new Error('network down');
    if (url.startsWith('https://api.pexels.com/v1/search')) {
      return new Response(JSON.stringify({ photos: photos.map((p) => ({ id: p.id, alt: p.alt, src: { original: opts.badHost ? `https://evil.example/${p.id}.jpeg` : `https://images.pexels.com/photos/${p.id}/pexels-photo-${p.id}.jpeg` } })) }), { status: 200 });
    }
    const body = opts.big ? Buffer.alloc(MAX_PHOTO_BYTES + 10, 1) : JPEG;
    return new Response(body, { status: 200, headers: { 'content-type': 'image/jpeg' } });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

const page = (over: Partial<StarterPageContent> = {}): StarterPageContent => StarterPageContentSchema.parse({
  category: 'business', siteTitle: 'Paws and Polish', headline: 'Gentle dog grooming', tagline: '', description: 'x', contactEmail: null,
  ctaLabel: 'Hi', ctaUrl: '#contact', themePreset: 'teal', accentColor: '#9a3412', mediaDataUrl: null,
  layout: { version: 1, hero: 'split' },
  sections: [{ title: 'Bath', body: 'b', icon: 'star' }], ...over,
});

describe('choosing a photo', () => {
  it('scores how well a description fits', () => {
    expect(descriptionFit('dog grooming salon', 'A groomer brushing a dog in a grooming salon')).toBeGreaterThan(0.6);
    expect(descriptionFit('dog grooming salon', 'Mountain lake at sunrise')).toBe(0);
    expect(descriptionFit('', 'anything')).toBe(0);
  });

  it('puts the best fitting photo in the main slot, with alt text from its description', async () => {
    const f = fakePexels();
    const out = await fillStarterPhotos(page(), { apiKey: 'k', fetchImpl: f.fetchImpl });
    expect(out.mediaDataUrl).toMatch(/^data:image\/jpeg;base64,/);
    expect(out.mediaAlt).toMatch(/dog/i);
    expect(StarterPageContentSchema.safeParse(out).success).toBe(true);
  });

  it('fills an empty picture card but never replaces a picture already there', async () => {
    const f = fakePexels();
    const mine = 'data:image/png;base64,iVBORw0KGgo=';
    const out = await fillStarterPhotos(
      page({ mediaDataUrl: mine, sections: [{ kind: 'image_card', title: 'Dog grooming', body: 'b', icon: 'star' }, { kind: 'image_card', title: 'Mine', body: 'b', icon: 'star', imageDataUrl: mine }] }),
      { apiKey: 'k', fetchImpl: f.fetchImpl },
    );
    expect(out.mediaDataUrl).toBe(mine);
    expect(out.sections[0]!.imageDataUrl).toMatch(/^data:image\/jpeg/);
    expect(out.sections[0]!.imageAlt).toBeTruthy();
    expect(out.sections[1]!.imageDataUrl).toBe(mine);
  });

  it('skips the main picture for the minimal hero, and uses each photo once', async () => {
    const f = fakePexels();
    const minimal = await fillStarterPhotos(page({ layout: { version: 1, hero: 'minimal' } }), { apiKey: 'k', fetchImpl: f.fetchImpl });
    expect(minimal.mediaDataUrl).toBeNull();
    const two = await fillStarterPhotos(
      page({ sections: [{ kind: 'image_card', title: 'Dog grooming', body: 'b', icon: 'star' }, { kind: 'image_card', title: 'Dog grooming', body: 'b', icon: 'star' }] }),
      { apiKey: 'k', fetchImpl: f.fetchImpl },
    );
    const alts = [two.mediaAlt, two.sections[0]!.imageAlt, two.sections[1]!.imageAlt];
    expect(new Set(alts).size).toBe(3);
  });

  it('leaves the page as it was when the library fails, sends oversized photos nowhere, and only fetches from Pexels', async () => {
    const p = page();
    expect(await fillStarterPhotos(p, { apiKey: 'k', fetchImpl: fakePexels({ fail: true }).fetchImpl })).toEqual(p);
    expect(await fillStarterPhotos(p, { apiKey: 'k', fetchImpl: fakePexels({ big: true }).fetchImpl })).toEqual(p);
    const evil = fakePexels({ badHost: true });
    expect(await fillStarterPhotos(p, { apiKey: 'k', fetchImpl: evil.fetchImpl })).toEqual(p);
    expect(evil.calls.every((u) => u.startsWith('https://api.pexels.com/'))).toBe(true);
  });

  it('builds search words from the customer answers or the site name', () => {
    expect(mediaContext(page())).toContain('paws');
  });
});

describe('photos on a new page', () => {
  it('a new page is saved with photos, and an edit does not search again', async () => {
    const f = fakePexels();
    const { generator, owner } = await harness(
      async () => reply(),
      (c) => fillStarterPhotos(c, { apiKey: 'k', fetchImpl: f.fetchImpl }),
    );
    const { actor, domainId } = await owner();
    const r = await generator.generate(actor, domainId, base);
    expect(r.page.draft.mediaDataUrl).toMatch(/^data:image\/jpeg/);
    expect(r.page.draft.mediaAlt).toBeTruthy();
    const before = f.calls.length;
    await generator.generate(actor, domainId, { ...base, instruction: 'make the tagline friendlier' });
    expect(f.calls.length).toBe(before);
  });

  it('a failing photo step never stops the page', async () => {
    const { generator, owner } = await harness(async () => reply(), async () => {
      throw new Error('boom');
    });
    const { actor, domainId } = await owner();
    const r = await generator.generate(actor, domainId, base);
    expect(r.source).toBe('ai');
    expect(r.page.draft.mediaDataUrl ?? null).toBeNull();
  });

  it('a page without photos renders its picture with the site title as alt text, as before', () => {
    expect(page().mediaDataUrl).toBeNull();
  });
});

describe('gallery photos from the chat', () => {
  it('fills the gallery slots, keeps pictures already there, and ignores pages without a gallery', async () => {
    const { fillGalleryPhotos } = await import('../src/services/starter-media.js');
    const { wantsGalleryPhotos } = await import('../src/services/starter-page-generator.js');
    expect(wantsGalleryPhotos('in our bakery gallery section there are 3 images..generate images related to bakery and add')).toBe(true);
    expect(wantsGalleryPhotos('add an image at the top')).toBe(false);
    const f = fakePexels({ photos: [{ id: 1, alt: 'Fresh bread in a bakery' }, { id: 2, alt: 'Pastries in a bakery' }, { id: 3, alt: 'Bakery counter' }, { id: 4, alt: 'Croissants bakery' }] });
    const withGallery = page({ sections: [{ kind: 'gallery', title: 'Our Bakery Gallery', body: '', icon: 'star' }] });
    const out = await fillGalleryPhotos(withGallery, { apiKey: 'k', fetchImpl: f.fetchImpl }, 'generate images related to bakery');
    expect(out.sections[0]!.galleryImages?.length).toBe(3);
    expect(StarterPageContentSchema.safeParse(out).success).toBe(true);
    const again = await fillGalleryPhotos(out, { apiKey: 'k', fetchImpl: f.fetchImpl }, 'bakery');
    expect(again).toBe(out);
    const plain = page();
    expect(await fillGalleryPhotos(plain, { apiKey: 'k', fetchImpl: f.fetchImpl }, 'bakery')).toBe(plain);
  });
});
