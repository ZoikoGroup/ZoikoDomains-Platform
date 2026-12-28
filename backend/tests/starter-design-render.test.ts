import { StarterPageContentSchema, resolveStarterDesign, STARTER_FONT_FILE_NAMES, type AuthUser } from '@zoiko/shared';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { buildForwardingApp } from '../src/forwarding-app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { ForwardingService } from '../src/services/forwarding-service.js';
import { designForNewPage, StarterPageGenerator, type WebsiteAiLimits } from '../src/services/starter-page-generator.js';
import { starterFontDataUrl } from '../src/services/starter-fonts.js';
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

const goodDesign = {
  mood: 'elegant',
  scheme: 'light',
  radius: 'soft',
  fonts: { heading: 'playfair', body: 'lato' },
  palette: { primary: '#7a1f3d', secondary: '#3f2a56', highlight: '#c58b2a', background: '#fffaf5', surface: '#ffffff' },
};
const bare = { category: 'business' as const, siteTitle: 'Fresh Bakes', description: 'A neighbourhood bakery', intake: undefined };

describe('the design of a new page', () => {
  it('keeps a usable design from the model', async () => {
    const h = await harness(recorder(reply({ design: goodDesign })).provider);
    const { actor, domainId } = await h.owner();
    const res = await h.generator.generate(actor, domainId, base);
    const d = res.page.draft.design!;
    expect(d.fonts).toEqual({ heading: 'playfair', body: 'lato' });
    expect(d.palette.primary).toBe('#7a1f3d');
    expect(StarterPageContentSchema.safeParse(res.page.draft).success).toBe(true);
    expect(res.page.draft.accentColor).toBe(resolveStarterDesign(d).a);
  });

  it('replaces unusable fonts and colours with the preset and still builds the page', async () => {
    const bad = { ...goodDesign, fonts: { heading: 'Comic Sans', body: 'x' }, palette: { ...goodDesign.palette, primary: 'red' } };
    const h = await harness(recorder(reply({ design: bad })).provider);
    const { actor, domainId } = await h.owner();
    const res = await h.generator.generate(actor, domainId, base);
    expect(res.source).toBe('ai');
    const d = res.page.draft.design!;
    expect(d.fonts.heading).not.toBe('Comic Sans');
    expect(d.palette.primary).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('gives a page a preset look when the model sends no design', async () => {
    const h = await harness(recorder().provider);
    const { actor, domainId } = await h.owner();
    const res = await h.generator.generate(actor, domainId, base);
    expect(res.page.draft.design?.fonts.heading).toBeTruthy();
  });

  it('gives the standard text page a look too, with the accent colour matching it', async () => {
    const h = await harness(null);
    const { actor, domainId } = await h.owner();
    const res = await h.generator.generate(actor, domainId, base);
    expect(res.source).toBe('template');
    const d = res.page.draft.design!;
    expect(d).toBeTruthy();
    expect(res.page.draft.accentColor).toBe(resolveStarterDesign(d).a);
  });

  it('uses a colour the customer chose, but not the default teal the screen always sends', () => {
    expect(designForNewPage(bare, goodDesign, '#112233').palette.primary).toBe('#112233');
    expect(designForNewPage(bare, goodDesign, '#0a7c78').palette.primary).toBe('#7a1f3d');
    expect(designForNewPage(bare, goodDesign, null).palette.primary).toBe('#7a1f3d');
  });

  it('keeps the design on edits and tells the model not to change it', async () => {
    const { provider, seen } = recorder(reply({ design: goodDesign }));
    const h = await harness(provider);
    const { actor, domainId } = await h.owner();
    const first = await h.generator.generate(actor, domainId, base);
    const edit = await h.generator.generate(actor, domainId, { ...base, instruction: 'make the tagline friendlier' });
    expect(edit.page.draft.design).toEqual(first.page.draft.design);
    expect(seen[0]!.system).toContain('"design"');
    expect(seen.at(-1)!.system).toContain('Never return "design" or "extras" when revising');
  });

  it('ignores a design the model sends back while revising', async () => {
    const h = await harness(recorder(reply({ design: goodDesign })).provider);
    const { actor, domainId } = await h.owner();
    const first = await h.generator.generate(actor, domainId, base);
    const edit = await h.generator.generate(actor, domainId, { ...base, instruction: 'shorter headline' });
    expect(edit.page.draft.design).toEqual(first.page.draft.design);
  });
});

const page = (design?: unknown) =>
  StarterPageContentSchema.parse({ category: 'business', siteTitle: 'Fresh Bakes', headline: 'Welcome', ctaLabel: 'Book', ...(design ? { design } : {}) });

describe('rendering the design', () => {
  const design = StarterPageContentSchema.parse({ ...page(), design: goodDesign }).design!;

  it('writes the fonts, colours and radius into the page', () => {
    const html = renderStarterPageHtml({ ...page(), design }, 'fresh-bakes.com', { fontUrl: (f) => `/_zf/f/${f}` });
    expect(html).toContain('@font-face');
    expect(html).toContain('font-display:swap');
    expect(html).toContain('/_zf/f/playfair-');
    expect(html).toContain('--a:');
    expect(html).toContain('--r:12px');
  });

  it('loads fonts from this host by default', () => {
    expect(renderStarterPageHtml({ ...page(), design }, 'fresh-bakes.com')).toContain('url("/_zf/f/');
  });

  it('drops the font rules when a font address is not safe, keeping the colours', () => {
    const html = renderStarterPageHtml({ ...page(), design }, 'fresh-bakes.com', { fontUrl: () => 'https://evil.test/x.woff2");}body{display:none' });
    expect(html).not.toContain('@font-face');
    expect(html).not.toContain('evil.test');
    expect(html).toContain('--a:');
  });

  it('renders a page with no design as before', () => {
    const html = renderStarterPageHtml(page(), 'fresh-bakes.com');
    expect(html).not.toContain('@font-face');
    expect(html).not.toContain('--hf');
    expect(html).toContain('footer a{color:inherit}\n');
  });

  it('can embed fonts so an exported page is a single file', () => {
    const html = renderStarterPageHtml({ ...page(), design }, 'fresh-bakes.com', { fontUrl: starterFontDataUrl });
    expect(html).toContain('data:font/woff2;base64,');
  });
});

describe('the font route', () => {
  const web = buildForwardingApp({} as ForwardingService);
  const file = [...STARTER_FONT_FILE_NAMES][0]!;

  it('serves a known font with long caching and the right type', async () => {
    const res = await web.inject({ method: 'GET', url: `/_zf/f/${file}`, headers: { host: 'fresh-bakes.com' } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('font/woff2');
    expect(res.headers['cache-control']).toContain('immutable');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.rawPayload.subarray(0, 4).toString()).toBe('wOF2');
  });

  it('answers 404 for names that are not on the list, including path tricks', async () => {
    for (const bad of ['nope.woff2', '..%2F..%2Fpackage.json', '%2e%2e%2fREADME.md', 'README.md', `${file}.map`]) {
      const res = await web.inject({ method: 'GET', url: `/_zf/f/${bad}`, headers: { host: 'fresh-bakes.com' } });
      expect(res.statusCode, bad).toBe(404);
    }
  });

  it('is allowed by the published site policy', () => {
    const src = readFileSync(new URL('../src/forwarding-app.ts', import.meta.url), 'utf8');
    expect(src).toContain("img-src data:; font-src 'self';");
  });
});
