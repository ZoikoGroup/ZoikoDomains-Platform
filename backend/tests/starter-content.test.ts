// The content step (intake.content and intake.links) reaching the first build.
import { StarterIntakeSchema, StarterPageContentSchema, type AuthUser, type StarterIntake } from '@zoiko/shared';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { ForwardingService } from '../src/services/forwarding-service.js';
import {
  chromeForNewPage,
  intakeForModel,
  intakeStrings,
  intakeWithoutImages,
  sectionsWithIntakeContent,
  socialLinesFromIntake,
  StarterPageGenerator,
  type WebsiteAiLimits,
} from '../src/services/starter-page-generator.js';
import { renderStarterPageHtml } from '../src/services/starter-page-renderer.js';
import { StarterPageService } from '../src/services/starter-page-service.js';
import type { AiTextProvider, AiTextResult } from '../src/services/website-ai-provider.js';
import { MemoryStore } from '../src/store/memory.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const content = (c: Partial<NonNullable<StarterIntake['content']>>): StarterIntake['content'] =>
  ({ tagline: '', ctaLabel: '', services: [], testimonials: [], gallery: [], ...c });
const intake = (c?: StarterIntake['content'], links?: Partial<NonNullable<StarterIntake['links']>>): StarterIntake =>
  ({ version: 1, answers: [], ...(c ? { content: c } : {}), ...(links ? { links: { instagram: '', facebook: '', linkedin: '', x: '', youtube: '', whatsapp: '', github: '', email: '', ...links } } : {}) }) as StarterIntake;

const cards = [{ title: 'Generic one', body: 'x', icon: 'star' }, { title: 'Generic two', body: 'y', icon: 'star' }];
const sample = [
  { kind: 'heading' as const, title: 'What we do', body: '', icon: 'spark' },
  ...cards,
  { kind: 'reviews' as const, title: 'What customers say', body: 'Great.|Someone|5', icon: 'message', sample: true },
  { kind: 'booking_band' as const, title: 'Book', body: 'Now', ctaLabel: 'Book', icon: 'send' },
];

describe('the content step: data contract', () => {
  it('accepts a full content step and links', () => {
    const r = StarterIntakeSchema.safeParse(intake(content({ tagline: 'Hello', services: [{ title: 'Bath', body: 'Warm' }], testimonials: [{ quote: 'Lovely', name: 'Sam' }], gallery: [PNG] }), { instagram: '@paws' }));
    expect(r.success).toBe(true);
  });
  it('refuses markup, too many rows and unsafe images', () => {
    expect(StarterIntakeSchema.safeParse(intake(content({ tagline: '<b>x</b>' }))).success).toBe(false);
    expect(StarterIntakeSchema.safeParse(intake(content({ services: Array.from({ length: 9 }, () => ({ title: 'a', body: '' })) }))).success).toBe(false);
    expect(StarterIntakeSchema.safeParse(intake(content({ gallery: ['data:image/svg+xml;base64,AAAA'] }))).success).toBe(false);
  });
  it('works without either group', () => {
    expect(StarterIntakeSchema.safeParse({ version: 1, answers: [] }).success).toBe(true);
  });
});

describe('services, testimonials and photos become blocks', () => {
  it('changes nothing without content', () => {
    expect(sectionsWithIntakeContent('business', sample, undefined)).toEqual(sample);
    expect(sectionsWithIntakeContent('business', sample, intake(content({})))).toEqual(sample);
  });
  it('replaces the generic cards with the customer services and keeps the heading', () => {
    const out = sectionsWithIntakeContent('business', sample, intake(content({ services: [{ title: 'Bath', body: 'Warm bath' }, { title: 'Trim', body: '' }] })));
    expect(out.map((s) => s.title)).toEqual(['What we do', 'Bath', 'Trim', 'What customers say', 'Book']);
  });
  it('adds a heading when there was none, and says products for a store', () => {
    const out = sectionsWithIntakeContent('store', [sample[3]!, sample[4]!], intake(content({ services: [{ title: 'Mug', body: '' }] })));
    expect(out[0]).toMatchObject({ kind: 'heading', title: 'Our products' });
  });
  it('real testimonials replace sample reviews and are not samples', () => {
    const out = sectionsWithIntakeContent('business', sample, intake(content({ testimonials: [{ quote: 'Lovely', name: 'Sam' }, { quote: 'Great', name: '' }] })));
    const r = out.find((s) => s.kind === 'reviews')!;
    expect(r.sample).toBeUndefined();
    expect(r.body).toBe('Lovely|Sam|5\nGreat|A customer|5');
    expect(out.filter((s) => s.kind === 'reviews')).toHaveLength(1);
  });
  it('photos become a gallery before the closing blocks', () => {
    const out = sectionsWithIntakeContent('business', sample, intake(content({ gallery: [PNG, PNG] })));
    const i = out.findIndex((s) => s.kind === 'gallery');
    expect(out[i]!.galleryImages).toHaveLength(2);
    expect(out[i + 1]!.kind).toBe('booking_band');
  });
  it('never goes past 24 blocks', () => {
    const many = Array.from({ length: 24 }, (_, n) => ({ title: `c${n}`, body: '', icon: 'star' }));
    const out = sectionsWithIntakeContent('business', many, intake(content({ services: Array.from({ length: 8 }, (_, n) => ({ title: `s${n}`, body: '' })) })));
    expect(out.length).toBeLessThanOrEqual(24);
  });
});

describe('social links', () => {
  it('go to the footer as platform lines, safe ones only', () => {
    const i = intake(undefined, { instagram: '@paws', email: 'hi@paws.example', facebook: 'javascript:alert(1)' });
    expect(socialLinesFromIntake(i)).toBe('instagram|@paws\nemail|hi@paws.example');
    const ch = chromeForNewPage('business', i, 'Paws');
    expect(ch.footer.social).toBe(true);
    expect(ch.footer.socialLinksBody).toContain('instagram|@paws');
  });
  it('leave the footer alone when none are given', () => {
    expect(chromeForNewPage('business', intake(undefined, {}), 'Paws')).toEqual(chromeForNewPage('business', undefined, 'Paws'));
  });
});

describe('screening and the model', () => {
  it('the typed words are screened, and photos are not stored twice', () => {
    const i = intake(content({ tagline: 'T', ctaLabel: 'C', services: [{ title: 'S', body: 'B' }], testimonials: [{ quote: 'Q', name: 'N' }], gallery: [PNG] }), { x: '@me' });
    expect(intakeStrings(i)).toEqual(expect.arrayContaining(['T', 'C', 'S', 'B', 'Q', 'N', '@me']));
    expect(intakeWithoutImages(i)!.content!.gallery).toEqual([]);
  });
  it('the model sees the tagline, button words and service names only', () => {
    const m = intakeForModel('business', intake(content({ tagline: 'T', services: [{ title: 'S', body: 'B' }], testimonials: [{ quote: 'Q', name: 'N' }], gallery: [PNG] }), { x: '@me' }));
    expect(m).toEqual({ answers: [], content: { tagline: 'T', services: ['S'] } });
    expect(JSON.stringify(m)).not.toContain('data:image');
  });
});

// ---- the whole build

const LIMITS: WebsiteAiLimits = { dailyLimit: 50, monthlyCapUsd: 25, priceInPerMtokUsd: 0.15, priceOutPerMtokUsd: 0.6, maxConcurrent: 8 };
const good = {
  headline: 'Gentle grooming for happy dogs', tagline: 'Calm, careful and kind.',
  description: 'We groom dogs and cats with patience, using gentle products and plenty of treats along the way.',
  ctaLabel: 'Ask about a booking', accentColor: '#9a3412',
  sections: [
    { title: 'Bath and brush', body: 'A warm bath, gentle shampoo and a full brush out.', icon: 'heart' },
    { title: 'Nail care', body: 'A tidy trim for comfortable paws.', icon: 'star' },
    { title: 'Good to know', body: 'Ask us about any special care your pet needs.', icon: 'check' },
  ],
};
const reply = (): AiTextResult => ({ text: JSON.stringify(good), inputTokens: 100, outputTokens: 200 });

async function harness(provider: AiTextProvider | null) {
  const store = new MemoryStore();
  await store.ensureAccount({ accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST' });
  const registrar = new FakeRegistrarAdapter();
  const dns = new DomainDnsService(store, registrar, undefined, { forwardingIpv4: '203.0.113.10' });
  const domains = new DomainService(store, registrar);
  const forwarding = new ForwardingService(store, dns, { forwardingIpv4: '203.0.113.10', appUrl: 'https://app.zoiko.test' });
  const pages = new StarterPageService(store, forwarding);
  const app = buildApp(domains, new AuthService(store, { exposeDevPreviewOtp: true }), { domainDnsService: dns, store, registrar, forwardingService: forwarding });
  const generator = new StarterPageGenerator(store, pages, provider, LIMITS, {});
  let n = 0;
  const owner = async () => {
    const email = `brand${++n}@example.com`;
    const domain = `brand-${n}.com`;
    const signup = await app.inject({
      method: 'POST', url: '/v1/auth/signup',
      payload: {
        account: { firstName: 'F', lastName: 'U', email, password: 'StrongPassword1!' },
        profile: { accountType: 'personal', country: 'US', phoneCountryCode: 'US', phoneDialCode: '+1', phoneNumber: '4155551234', addressLine1: '100 Market St', city: 'San Francisco', stateRegion: 'CA', postalCode: '94105', acceptedTerms: true },
      },
    });
    const { devPreviewCode } = signup.json() as { devPreviewCode: string };
    const verify = await app.inject({ method: 'POST', url: '/v1/auth/signup/verify-otp', payload: { email, code: devPreviewCode } });
    const setCookie = verify.headers['set-cookie'];
    const cookie = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(';')[0]!;
    await app.inject({ method: 'POST', url: '/v1/auth/signup/complete', headers: { cookie }, payload: { twoFactorEnabled: false } });
    const u = (await store.findUserByEmail(email))!;
    const actor = { userId: u.userId, tenantId: u.tenantId, email, displayName: 'Owner' } as AuthUser;
    const { operation } = await domains.register({ tenantId: u.tenantId, idempotencyKey: `seed:${domain}`, domainName: domain, years: 1, expectedPriceMinor: 1299, currency: 'USD' });
    return { actor, domainId: operation.domainId! };
  };
  return { generator, owner };
}

const base = { category: 'business' as const, siteTitle: 'Paws and Polish', description: 'A dog grooming salon', colorPreference: '' };
const full = intake(
  content({ tagline: 'Dogs, done right.', ctaLabel: 'Ring us', services: [{ title: 'Bath and brush', body: 'Warm bath' }, { title: 'Nail care', body: '' }], testimonials: [{ quote: 'Lovely work', name: 'Sam' }], gallery: [PNG] }),
  { instagram: '@paws' },
);

describe('the first build uses the content', () => {
  for (const [label, provider] of [['written by the model', async () => reply()], ['standard text', null]] as const) {
    it(`shows the customer's own words (${label})`, async () => {
      const h = await harness(provider);
      const { actor, domainId } = await h.owner();
      const c = (await h.generator.generate(actor, domainId, { ...base, intake: full })).page.draft;
      expect(c.tagline).toBe('Dogs, done right.');
      expect(c.ctaLabel).toBe('Ring us');
      const titles = c.sections.map((s) => s.title);
      expect(titles).toEqual(expect.arrayContaining(['Bath and brush', 'Nail care']));
      const reviews = c.sections.filter((s) => s.kind === 'reviews');
      expect(reviews).toHaveLength(1);
      expect(reviews[0]!.sample).toBeUndefined();
      expect(c.sections.find((s) => s.kind === 'gallery')!.galleryImages).toHaveLength(1);
      expect(c.chrome?.footer.socialLinksBody).toContain('instagram|@paws');
      expect(c.intake?.content?.gallery).toEqual([]);
      expect(c.sections.length).toBeLessThanOrEqual(24);
      expect(StarterPageContentSchema.safeParse(c).success).toBe(true);
      expect(renderStarterPageHtml(c, 'paws.example', { year: 2030 })).toContain('Bath and brush');
    });
  }

  it('skipping the content step builds exactly as before', async () => {
    const h = await harness(null);
    const a1 = await h.owner();
    const a = (await h.generator.generate(a1.actor, a1.domainId, { ...base, intake: intake(undefined) })).page.draft;
    const h2 = await harness(null);
    const a2 = await h2.owner();
    const b = (await h2.generator.generate(a2.actor, a2.domainId, { ...base })).page.draft;
    expect(a.sections).toEqual(b.sections);
    expect(a.chrome).toEqual(b.chrome);
    expect(a.tagline).toBe(b.tagline);
  });
});

// ---- pages and finish

describe('the last step: pages, contact form and tone', () => {
  const fin = (f: Partial<NonNullable<StarterIntake['finish']>>): StarterIntake =>
    ({ version: 1, answers: [], finish: { pages: [], contactForm: '', tone: '', ...f } }) as StarterIntake;

  it('accepts the choices and refuses unknown ones', () => {
    expect(StarterIntakeSchema.safeParse(fin({ pages: ['about', 'blog'], contactForm: 'on', tone: 'calm' })).success).toBe(true);
    expect(StarterIntakeSchema.safeParse({ ...fin({}), finish: { pages: ['admin'] } }).success).toBe(false);
    expect(StarterIntakeSchema.safeParse({ ...fin({}), finish: { tone: 'rude' } }).success).toBe(false);
  });

  it('tone goes to the model and nothing else from this step does', () => {
    expect(intakeForModel('business', fin({ tone: 'luxury', pages: ['about'] }))).toEqual({ answers: [], tone: 'luxury' });
    expect(intakeForModel('business', fin({ pages: ['about'] }))).toBeNull();
  });

  for (const [label, provider] of [['written by the model', async () => reply()], ['standard text', null]] as const) {
    it(`makes the chosen pages and links them (${label})`, async () => {
      const h = await harness(provider);
      const { actor, domainId } = await h.owner();
      const c = (await h.generator.generate(actor, domainId, { ...base, intake: fin({ pages: ['about', 'contact', 'gallery', 'blog'], contactForm: 'on' }) })).page.draft;
      expect((c.pages ?? []).map((p) => p.path)).toEqual(['/about', '/contact', '/gallery', '/blog']);
      expect(c.contactForm).toBe(true);
      const links = JSON.stringify(c.chrome);
      for (const p of ['/about', '/contact', '/gallery', '/blog']) expect(links).toContain(p);
      expect(StarterPageContentSchema.safeParse(c).success).toBe(true);
    });
  }

  it('a gallery page uses the customer photos', async () => {
    const h = await harness(null);
    const { actor, domainId } = await h.owner();
    const withPhotos = { ...fin({ pages: ['gallery'] }), content: content({ gallery: [PNG] }) } as StarterIntake;
    const c = (await h.generator.generate(actor, domainId, { ...base, intake: withPhotos })).page.draft;
    expect(c.pages![0]!.sections[0]!.galleryImages).toHaveLength(1);
  });

  it('"No form" leaves the form off, and choosing nothing adds no pages', async () => {
    const h = await harness(null);
    const { actor, domainId } = await h.owner();
    const c = (await h.generator.generate(actor, domainId, { ...base, intake: fin({ contactForm: 'off' }) })).page.draft;
    expect(c.contactForm).toBeFalsy();
    const h2 = await harness(null);
    const o2 = await h2.owner();
    const d = (await h2.generator.generate(o2.actor, o2.domainId, { ...base, intake: fin({}) })).page.draft;
    expect(d.pages ?? []).toEqual([]);
  });
});

// ---- more social platforms and the favicon

import { parseSocialLinks, STARTER_SOCIAL_PLATFORMS } from '@zoiko/shared';

describe('more social platforms', () => {
  const ONE = (p: string, v: string) => parseSocialLinks(`${p}|${v}`);
  it('knows the popular platforms, with the first eight unchanged', () => {
    expect(STARTER_SOCIAL_PLATFORMS.slice(0, 8)).toEqual(['instagram', 'facebook', 'linkedin', 'x', 'youtube', 'whatsapp', 'github', 'email']);
    for (const p of ['tiktok', 'pinterest', 'snapchat', 'telegram', 'threads', 'reddit', 'twitch', 'discord', 'medium', 'behance', 'dribbble', 'website']) {
      expect(STARTER_SOCIAL_PLATFORMS).toContain(p);
    }
  });
  it('turns a handle into the right address', () => {
    expect(ONE('tiktok', '@paws')[0]!.url).toBe('https://tiktok.com/@paws');
    expect(ONE('pinterest', 'paws')[0]!.url).toBe('https://pinterest.com/paws');
    expect(ONE('telegram', 'paws')[0]!.url).toBe('https://t.me/paws');
    expect(ONE('threads', '@paws')[0]!.url).toBe('https://threads.net/@paws');
    expect(ONE('twitch', 'paws')[0]!.url).toBe('https://twitch.tv/paws');
  });
  it('keeps a pasted address, and adds https when it is missing', () => {
    expect(ONE('tiktok', 'https://www.tiktok.com/@paws')[0]!.url).toBe('https://www.tiktok.com/@paws');
    expect(ONE('behance', 'behance.net/paws')[0]!.url).toBe('https://behance.net/paws');
    expect(ONE('website', 'paws.example')[0]!.url).toBe('https://paws.example');
    expect(ONE('website', 'https://paws.example/shop')[0]!.url).toBe('https://paws.example/shop');
  });
  it('recognises a pasted link without a platform name', () => {
    expect(parseSocialLinks('https://www.tiktok.com/@paws')[0]!.platform).toBe('tiktok');
    expect(parseSocialLinks('https://t.me/paws')[0]!.platform).toBe('telegram');
    expect(parseSocialLinks('https://example.com/page')[0]!.platform).toBe('website');
  });
  it('refuses anything that is not a safe link', () => {
    expect(ONE('website', 'javascript:alert(1)')).toEqual([]);
    expect(ONE('website', 'just words')).toEqual([]);
    expect(ONE('tiktok', 'javascript:alert(1)').every((x) => x.url.startsWith('https://'))).toBe(true);
  });
  it('the intake takes them, all optional, and they reach the footer', () => {
    const i = intake(undefined, { tiktok: '@paws', website: 'paws.example' });
    expect(StarterIntakeSchema.safeParse(i).success).toBe(true);
    expect(StarterIntakeSchema.safeParse({ version: 1, answers: [], links: {} }).success).toBe(true);
    const lines = socialLinesFromIntake(i);
    expect(lines).toContain('tiktok|@paws');
    expect(lines).toContain('website|paws.example');
    const html = renderStarterPageHtml(({ category: 'business', siteTitle: 'P', headline: 'H', tagline: '', description: 'd'.repeat(20), contactEmail: null, ctaLabel: 'Go', ctaUrl: '#contact', themePreset: 'teal', accentColor: '#0a7c78', mediaDataUrl: null, sections: [], chrome: chromeForNewPage('business', i, 'P') } as never), 'p.example', { year: 2030 });
    expect(html).toContain('https://tiktok.com/@paws');
    expect(html).toContain('aria-label="tiktok"');
  });
});

describe('the favicon', () => {
  const withIcon = (icon: string) => ({ version: 1, answers: [], branding: { primary: '', secondary: '', highlight: '', scheme: '', radius: '', headingFont: '', bodyFont: '', presetId: '', logoDataUrl: '', faviconDataUrl: icon } }) as StarterIntake;
  for (const [label, provider] of [['written by the model', async () => reply()], ['standard text', null]] as const) {
    it(`reaches the page and the published tab (${label})`, async () => {
      const h = await harness(provider);
      const { actor, domainId } = await h.owner();
      const c = (await h.generator.generate(actor, domainId, { ...base, intake: withIcon(PNG) })).page.draft;
      expect(c.faviconDataUrl).toBe(PNG);
      expect(c.intake?.branding?.faviconDataUrl).toBe('');
      expect(StarterPageContentSchema.safeParse(c).success).toBe(true);
      expect(renderStarterPageHtml(c, 'paws.example', { year: 2030 })).toContain(`<link rel="icon" href="${PNG}">`);
    });
  }
  it('is left out when none was given, and an unsafe one is refused', async () => {
    const h = await harness(null);
    const { actor, domainId } = await h.owner();
    const c = (await h.generator.generate(actor, domainId, { ...base })).page.draft;
    expect(c.faviconDataUrl).toBeUndefined();
    expect(renderStarterPageHtml(c, 'paws.example', { year: 2030 })).not.toContain('rel="icon"');
    expect(StarterIntakeSchema.safeParse(withIcon('data:image/svg+xml;base64,AAAA')).success).toBe(false);
    expect(StarterPageContentSchema.safeParse({ ...c, faviconDataUrl: 'javascript:alert(1)' }).success).toBe(false);
  });
});

describe('pages on a restaurant site', () => {
  for (const [label, provider] of [['written by the model', async () => reply()], ['standard text', null]] as const) {
    it(`adds the Contact page (${label})`, async () => {
      const h = await harness(provider);
      const { actor, domainId } = await h.owner();
      const i = { version: 1, answers: [{ key: 'name', value: 'Zoiko Foods', source: 'customer' }], finish: { pages: ['contact'], contactForm: '', tone: '' } } as StarterIntake;
      const c = (await h.generator.generate(actor, domainId, { ...base, category: 'restaurant', siteTitle: 'Zoiko Foods', intake: i })).page.draft;
      expect((c.pages ?? []).map((p) => p.path)).toEqual(['/contact']);
      expect(JSON.stringify(c.chrome)).toContain('"/contact"');
    });
  }
});

describe('phone layout', () => {
  it('keeps the space under each band: the phone rule only changes the sides of the content column', () => {
    const c = { category: 'business', siteTitle: 'P', headline: 'H', tagline: '', description: 'd'.repeat(20), contactEmail: null, ctaLabel: 'Go', ctaUrl: '#contact', themePreset: 'teal', accentColor: '#0a7c78', mediaDataUrl: null, sections: [{ title: 'A', body: 'b', icon: 'star' }] } as never;
    const html = renderStarterPageHtml(c, 'p.example', { year: 2030 });
    expect(html).toContain('@media (max-width:640px){.wrap{padding-left:16px;padding-right:16px}');
    expect(html).not.toContain('.wrap{padding:0 16px}');
  });
});

describe('a band with a dark background colour', () => {
  const page = (bg: string, color?: string) => ({
    category: 'business', siteTitle: 'A', headline: 'H', description: 'd',
    sections: [
      { kind: 'heading', title: 'Frequently asked questions', body: 'Quick answers.', icon: 'spark' },
      { kind: 'accordion', title: 'Q one?', body: 'A.', icon: 'message' },
    ],
    styles: { gridSection: { bgColor: bg, ...(color ? { color } : {}) } },
  }) as never;
  it('gives its headings readable text', () => {
    const html = renderStarterPageHtml(page('#067a56'), 'a.example', { year: 2030 });
    expect(html).toContain('--bandfg:#ffffff');
    expect(html).toContain('.sec-div[style*="--bandfg"] .blk-head h2');
  });
  it('uses dark text on a light colour and leaves an explicit text colour alone', () => {
    expect(renderStarterPageHtml(page('#f5f0e6'), 'a.example', { year: 2030 })).not.toContain('--bandfg:#ffffff');
    expect(renderStarterPageHtml(page('#067a56', '#ff0000'), 'a.example', { year: 2030 })).not.toMatch(/style="--bandfg:/);
  });
});

describe('menu and FAQ bands', () => {
  it('a separate About, Services or Contact page takes the place of the matching home link, never a second one', async () => {
    const { addStarterPageToSite, starterChromeModel, defaultStarterChrome } = await import('@zoiko/shared');
    let site = { category: 'business', siteTitle: 'A', headline: 'H', description: 'We do things well.', sections: [{ title: 'One', body: 'x', icon: 'star' }], chrome: defaultStarterChrome('business') } as never;
    for (const kind of ['about', 'services', 'contact'] as const) site = addStarterPageToSite(site, kind).site as never;
    const menu = starterChromeModel(site)!.header.menu;
    const labels = menu.map((l) => l.label);
    expect(new Set(labels).size).toBe(labels.length);
    expect(menu.find((l) => l.href === '/about')?.label).toBe('About');
    expect(menu.some((l) => l.href === '#about')).toBe(false);
    expect(menu.filter((l) => /about/i.test(l.label))).toHaveLength(1);
    expect(menu.filter((l) => /contact/i.test(l.label))).toHaveLength(1);
  });
  it('keeps the questions of a FAQ in one band, with their heading', async () => {
    const { autoBands } = await import('../src/services/starter-page-templates.js');
    const c = (kind: string, title: string) => ({ kind, title, body: 'b', icon: 'star' });
    const out = autoBands({
      category: 'business', siteTitle: 'A', headline: 'H', description: 'd',
      sections: [c('card', 'A1'), c('card', 'A2'), c('card', 'A3'), c('heading', 'FAQ'), c('accordion', 'Q1'), c('accordion', 'Q2'), c('accordion', 'Q3'), c('card', 'B1')],
    } as never);
    const seq = out.sections.map((s) => (s.kind === 'divider' ? '|' : s.title)).join(' ');
    expect(seq).toContain('FAQ Q1 Q2 Q3');
    expect(seq).toMatch(/\| FAQ Q1 Q2 Q3 \|/);
  });
});
