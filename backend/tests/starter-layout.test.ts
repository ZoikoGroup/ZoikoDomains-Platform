import { defaultStarterLayout, StarterLayoutSchema, StarterPageContentSchema, STARTER_HERO_VARIANTS, STARTER_PAGE_LAUNCH_CATEGORIES, type AuthUser } from '@zoiko/shared';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { ForwardingService } from '../src/services/forwarding-service.js';
import { StarterPageGenerator, type WebsiteAiLimits } from '../src/services/starter-page-generator.js';
import { renderStarterPageHtml } from '../src/services/starter-page-renderer.js';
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


const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const page = (over: Record<string, unknown> = {}) =>
  StarterPageContentSchema.parse({
    category: 'business', siteTitle: 'Fresh Bakes', headline: 'Welcome', tagline: 'Baked every morning', description: 'We bake bread.',
    ctaLabel: 'Book now', ctaUrl: '#contact', sections: [{ title: 'Sourdough', body: 'Slow and tasty.', icon: 'star' }], ...over,
  });
const withHero = (hero: string, over: Record<string, unknown> = {}) => page({ layout: { version: 1, hero }, ...over });
const html = (c: ReturnType<typeof page>) => renderStarterPageHtml(c, 'fresh-bakes.com', { year: 2030 });

describe('layout settings', () => {
  it('defaults to centred and refuses unknown styles', () => {
    expect(StarterLayoutSchema.parse({}).hero).toBe('centered');
    expect(StarterLayoutSchema.safeParse({ hero: 'spiral' }).success).toBe(false);
  });
  it('gives every launch type a valid starting layout', () => {
    for (const cat of STARTER_PAGE_LAUNCH_CATEGORIES) expect(StarterLayoutSchema.safeParse(defaultStarterLayout(cat)).success, cat).toBe(true);
    expect(defaultStarterLayout('business').hero).toBe('split');
  });
});

describe('hero styles on the published page', () => {
  it('every style renders the headline, tagline and button once', () => {
    for (const v of STARTER_HERO_VARIANTS) {
      const h = html(withHero(v));
      expect(h.match(/<h1/g), v).toHaveLength(1);
      expect(h, v).toContain('Baked every morning');
      expect(h.match(/class="btn"/g), v).toHaveLength(1);
      expect(h, v).toContain(`hero-${v}`);
    }
  });

  it('shows a colour panel with the first letter when the split style has no picture', () => {
    const h = html(withHero('split'));
    expect(h).toContain('class="hero-art-panel"');
    expect(h).toContain('>F</span>');
  });

  it('shows the picture beside the text when there is one', () => {
    const h = html(withHero('split', { mediaDataUrl: PNG }));
    expect(h).not.toContain('class="hero-art-panel"');
    expect(h).toContain('<div class="hero-art"><div class="hero-media"');
  });

  it('uses the picture as a darkened background for the full-width style, and a colour without one', () => {
    const photo = html(withHero('image', { mediaDataUrl: PNG }));
    expect(photo).toContain('class="hero hero-image hero-image-photo"');
    expect(photo).toContain("rgba(0,0,0,.55)");
    expect(photo).toContain(PNG);
    expect(photo).not.toContain('class="hero-media"');
    const plain = html(withHero('image'));
    expect(plain).not.toContain('class="hero hero-image hero-image-photo"');
    expect(plain).not.toContain('class="hero-bg" style=');
  });

  it('leaves the picture out of the text-only style', () => {
    expect(html(withHero('minimal', { mediaDataUrl: PNG }))).not.toContain(PNG);
  });

  it('keeps the hero exactly as before when the page has no layout', () => {
    const h = html(page());
    expect(h).toMatch(/<section class="hero"[^>]*><div class="wrap">\n<h1/);
    expect(h).not.toContain('hero-art');
    expect(h).not.toContain('.hero-split');
  });

  it('uses the design colours, so text on the coloured hero stays readable', () => {
    const h = html(withHero('image', { design: { mood: 'modern', fonts: { heading: 'inter', body: 'inter' }, palette: { primary: '#0a7c78', secondary: '#14b8a6', highlight: '#f59e0b', background: '#ffffff', surface: '#f1f7f6' } } }));
    expect(h).toContain('--on-a:');
    expect(h).toContain('.hero-image{position:relative;overflow:hidden;padding:96px 0 84px;color:var(--on-a,#fff)}');
  });
});

const band = (over: Record<string, unknown> = {}) => ({ kind: 'booking_band', title: 'Ready to visit?', body: 'Tell us when and we will be in touch.', ctaLabel: 'Book a visit', icon: 'send', ...over });

describe('the booking band block', () => {
  it('is a valid block and renders a strip with a button to the contact section', () => {
    const c = page({ sections: [band()] });
    expect(StarterPageContentSchema.safeParse(c).success).toBe(true);
    const h = html(c);
    expect(h).toContain('class="blk-full blk-band"');
    expect(h).toContain('Ready to visit?');
    expect(h).toContain('href="#contact"');
    expect(h).toContain('Book a visit');
  });

  it('follows a safe link and refuses an unsafe one', () => {
    expect(html(page({ sections: [band({ linkUrl: 'https://example.com/book' })] }))).toContain('href="https://example.com/book"');
    expect(() => page({ sections: [band({ linkUrl: 'javascript:alert(1)' })] })).toThrow();
  });

  it('escapes what the customer typed and falls back to a plain button label', () => {
    const h = html(page({ sections: [band({ title: 'Cakes & <b>pies</b>', ctaLabel: undefined })] }));
    expect(h).toContain('Cakes &amp; &lt;b&gt;pies&lt;/b&gt;');
    expect(h).toContain('>Get in touch</a>');
  });

  it('is coloured from the page colours and readable', () => {
    expect(html(page({ sections: [band()] }))).toContain('.blk-band{display:flex');
  });
});

describe('new pages get a layout', () => {
  it('starts a built page with the usual layout for its type', async () => {
    const h = await harness(recorder().provider);
    const { actor, domainId } = await h.owner();
    const res = await h.generator.generate(actor, domainId, base);
    expect(res.page.draft.layout).toEqual(defaultStarterLayout('business'));
  });
  it('gives the standard text page one too, and keeps the page\'s own choice on an edit', async () => {
    const h0 = await harness(null);
    const o0 = await h0.owner();
    expect((await h0.generator.generate(o0.actor, o0.domainId, base)).page.draft.layout).toBeTruthy();

    const h = await harness(recorder().provider);
    const { actor, domainId } = await h.owner();
    const first = await h.generator.generate(actor, domainId, base);
    await h.pages.saveDraft(actor, domainId, { ...first.page.draft, layout: { version: 1, hero: 'minimal' } });
    const edit = await h.generator.generate(actor, domainId, { ...base, instruction: 'make the tagline friendlier' });
    expect(edit.page.draft.layout?.hero).toBe('minimal');
  });
  it('changes the hero when the customer asks to remove the big letter tile, and adds a picture block when asked for an image', async () => {
    const seen: AiTextRequest[] = [];
    let revising = false;
    const provider: AiTextProvider = async (req) => {
      seen.push(req);
      return revising ? { text: JSON.stringify({ heroLayout: 'centered', reply: 'Removed the letter tile.' }), inputTokens: 10, outputTokens: 10 } : reply();
    };
    const h = await harness(provider);
    const { actor, domainId } = await h.owner();
    const first = await h.generator.generate(actor, domainId, base);
    await h.pages.saveDraft(actor, domainId, { ...first.page.draft, layout: { version: 1, hero: 'split' } });
    revising = true;
    const before = first.page.draft.sections.length;
    const edit = await h.generator.generate(actor, domainId, { ...base, instruction: 'in first section remove p block and add image' });
    expect(edit.page.draft.layout?.hero).toBe('centered');
    // "add image" must add a picture block, put first because the customer said first section.
    expect(edit.page.draft.sections.length).toBe(before + 1);
    expect(edit.page.draft.sections[0]?.kind).toBe('image');
    const sent = JSON.parse(seen[seen.length - 1]!.user);
    expect(sent.current?.heroLayout).toBe('split');
  });
  it('does not add one to an older page when it is edited', async () => {
    const h = await harness(recorder().provider);
    const { actor, domainId } = await h.owner();
    await h.pages.saveDraft(actor, domainId, page());
    const edit = await h.generator.generate(actor, domainId, { ...base, instruction: 'make the tagline friendlier' });
    expect(edit.page.draft.layout).toBeUndefined();
  });
});

describe('the booking strip colour', () => {
  const design = { mood: 'modern', fonts: { heading: 'inter', body: 'inter' }, palette: { primary: '#0a7c78', secondary: '#7c3aed', highlight: '#f59e0b', background: '#ffffff', surface: '#f1f7f6' } };
  const stripPage = (tone?: string, withDesign = true) =>
    page({ ...(withDesign ? { design } : {}), sections: [band(tone ? { tone } : {})] });

  it('uses the main colour by default and the second or highlight colour when chosen', () => {
    expect(html(stripPage())).toContain('class="blk-full blk-band"');
    expect(html(stripPage('secondary'))).toContain('class="blk-full blk-band band-secondary"');
    expect(html(stripPage('highlight'))).toContain('class="blk-full blk-band band-highlight"');
  });
  it('writes a readable text colour for each', () => {
    const h = html(stripPage('secondary'));
    expect(h).toMatch(/--on-a2:#[0-9a-f]{6}/);
    expect(h).toMatch(/--on-hl:#[0-9a-f]{6}/);
    expect(h).toContain('.blk-band.band-secondary{background:var(--a2);color:var(--on-a2)}');
  });
  it('ignores the choice on a page with no design, and refuses an unknown colour', () => {
    expect(html(stripPage('secondary', false))).toContain('class="blk-full blk-band"');
    expect(() => stripPage('neon')).toThrow();
  });
});
