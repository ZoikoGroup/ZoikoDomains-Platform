// The brand step's choices (intake.branding) reaching the first build: design, logo and what is stored.
import { resolveStarterDesign, StarterPageContentSchema, STARTER_DESIGN_PRESETS, starterDesignPreset, type AuthUser, type StarterIntake, type StarterIntakeBranding } from '@zoiko/shared';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { ForwardingService } from '../src/services/forwarding-service.js';
import {
  applyBranding,
  chromeForNewPage,
  designForNewPage,
  intakeWithoutImages,
  StarterPageGenerator,
  type WebsiteAiLimits,
} from '../src/services/starter-page-generator.js';
import { renderStarterPageHtml } from '../src/services/starter-page-renderer.js';
import { StarterPageService } from '../src/services/starter-page-service.js';
import type { AiTextProvider, AiTextResult } from '../src/services/website-ai-provider.js';
import { MemoryStore } from '../src/store/memory.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const EMPTY: StarterIntakeBranding = { primary: '', secondary: '', highlight: '', scheme: '', radius: '', headingFont: '', bodyFont: '', presetId: '', logoDataUrl: '', faviconDataUrl: '' };
const intake = (branding: Partial<StarterIntakeBranding> | null): StarterIntake =>
  ({ version: 1, answers: [], ...(branding ? { branding: { ...EMPTY, ...branding } } : {}) }) as StarterIntake;
const input = (i?: StarterIntake) => ({ category: 'business', siteTitle: 'Paws and Polish', description: 'A dog grooming salon', ...(i ? { intake: i } : {}) });

describe('brand choices become the design', () => {
  it('changes nothing when no brand was chosen', () => {
    const plain = designForNewPage(input(), undefined, null);
    expect(designForNewPage(input(intake(null)), undefined, null)).toEqual(plain);
    expect(designForNewPage(input(intake({})), undefined, null)).toEqual(plain);
  });

  it('uses a picked look as it is, even when the model suggested another design', () => {
    const picked = starterDesignPreset('dark-tech');
    const d = designForNewPage(input(intake({ presetId: 'dark-tech' })), { mood: 'playful', palette: { primary: '#ff0000' } }, null);
    expect(d).toEqual(picked.design);
  });

  it('lays explicit colours, corners and fonts over the look', () => {
    const d = designForNewPage(
      input(intake({ presetId: 'modern-teal', primary: '#7e22ce', secondary: '#f59e0b', highlight: '#ec4899', radius: 'round', headingFont: 'playfair', bodyFont: 'lora' })),
      undefined, null,
    );
    expect(d.palette).toMatchObject({ primary: '#7e22ce', secondary: '#f59e0b', highlight: '#ec4899' });
    expect(d.radius).toBe('round');
    expect(d.fonts).toEqual({ heading: 'playfair', body: 'lora' });
    expect(d.presetId).toBe('modern-teal');
  });

  it('works out a matching second colour when only the main colour was given', () => {
    const d = designForNewPage(input(intake({ primary: '#7e22ce' })), undefined, null);
    expect(d.palette.primary).toBe('#7e22ce');
    expect(d.palette.secondary).not.toBe(starterDesignPreset('modern-teal').design.palette.secondary);
    expect(d.palette.secondary).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('follows light or dark with the page and card colours, and stays readable', () => {
    const light = starterDesignPreset('modern-teal').design;
    const dark = applyBranding(light, { ...EMPTY, scheme: 'dark' });
    expect(dark.scheme).toBe('dark');
    expect(dark.palette.background).toBe('#0f1117');
    expect(dark.palette.surface).not.toBe(light.palette.surface);
    const back = applyBranding(starterDesignPreset('dark-tech').design, { ...EMPTY, scheme: 'light' });
    expect(back.palette.background).toBe('#ffffff');
    for (const d of [dark, back]) expect(resolveStarterDesign(d).fg).toBeTruthy();
  });

  it('ignores a font in the wrong role, and keeps the look\'s own', () => {
    const base = starterDesignPreset('modern-teal').design;
    const d = applyBranding(base, { ...EMPTY, bodyFont: 'playfair', headingFont: 'nope' as never }); // playfair suits headings only
    expect(d.fonts).toEqual(base.fonts);
  });

  it('a main colour from the brand step beats the accent from the prompt box', () => {
    const d = designForNewPage(input(intake({ primary: '#7e22ce' })), undefined, '#1d4ed8');
    expect(d.palette.primary).toBe('#7e22ce');
    expect(designForNewPage(input(intake(null)), undefined, '#1d4ed8').palette.primary).toBe('#1d4ed8');
  });

  it('every ready-made look can be picked', () => {
    for (const p of STARTER_DESIGN_PRESETS) expect(designForNewPage(input(intake({ presetId: p.id })), undefined, null)).toEqual(p.design);
  });
});

describe('the logo', () => {
  it('goes in the header, and in a light footer', () => {
    const c = chromeForNewPage('blog', intake({ logoDataUrl: PNG }), 'Paws and Polish'); // blog has a columns footer
    expect(c.header).toMatchObject({ brand: 'logo', logo: PNG, logoHeight: 40, logoAlt: 'Paws and Polish logo' });
    expect(c.footer).toMatchObject({ brand: 'logo', logo: PNG });
  });

  it('keeps the name as text in a dark footer, where a dark logo would vanish', () => {
    const c = chromeForNewPage('business', intake({ logoDataUrl: PNG }), 'Paws and Polish');
    expect(c.header.brand).toBe('logo');
    expect(c.footer.brand).toBeUndefined();
  });

  it('changes nothing without a logo, or with one that is not an allowed image', () => {
    const plain = chromeForNewPage('business', undefined, 'X');
    expect(chromeForNewPage('business', intake({ primary: '#112233' }), 'X')).toEqual(plain);
    expect(chromeForNewPage('business', intake({ logoDataUrl: 'https://x.test/a.png' }), 'X')).toEqual(plain);
  });

  it('is not stored a second time inside the saved intake', () => {
    const kept = intakeWithoutImages(intake({ primary: '#112233', logoDataUrl: PNG, faviconDataUrl: PNG }));
    expect(kept?.branding).toMatchObject({ primary: '#112233', logoDataUrl: '', faviconDataUrl: '' });
    expect(intakeWithoutImages(intake(null))).toEqual(intake(null));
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
const chosen = intake({ presetId: 'violet-pop', primary: '#7e22ce', scheme: 'light', radius: 'round', headingFont: 'poppins', logoDataUrl: PNG });

describe('the first build uses the brand', () => {
  for (const [label, provider] of [['written by the model', async () => reply()], ['standard text', null]] as const) {
    it(`applies the look and logo (${label})`, async () => {
      const h = await harness(provider);
      const { actor, domainId } = await h.owner();
      const res = await h.generator.generate(actor, domainId, { ...base, intake: chosen });
      const c = res.page.draft;
      expect(c.design?.palette.primary).toBe('#7e22ce');
      expect(c.design?.radius).toBe('round');
      expect(c.design?.fonts.heading).toBe('poppins');
      expect(c.design?.presetId).toBe('violet-pop');
      expect(c.chrome?.header).toMatchObject({ brand: 'logo', logo: PNG });
      expect(c.intake?.branding?.logoDataUrl).toBe('');
      expect(c.intake?.branding?.primary).toBe('#7e22ce');
      expect(StarterPageContentSchema.safeParse(c).success).toBe(true);
      const html = renderStarterPageHtml(c, 'paws.example', { year: 2030 });
      expect(html).toContain(PNG);
    });
  }

  it('skipping the brand step builds exactly as before', async () => {
    const h = await harness(null);
    const { actor, domainId } = await h.owner();
    const a = (await h.generator.generate(actor, domainId, { ...base, intake: intake(null) })).page.draft;
    const b2 = await harness(null);
    const o2 = await b2.owner();
    const b = (await b2.generator.generate(o2.actor, o2.domainId, { ...base })).page.draft;
    expect(a.design).toEqual(b.design);
    expect(a.chrome).toEqual(b.chrome);
    expect(a.chrome?.header.logo).toBeUndefined();
  });
});
