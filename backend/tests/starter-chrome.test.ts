import { defaultStarterChrome, StarterChromeSchema, StarterPageContentSchema, starterChromeModel, STARTER_PAGE_LAUNCH_CATEGORIES, type AuthUser } from '@zoiko/shared';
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


const page = (over: Record<string, unknown> = {}) =>
  StarterPageContentSchema.parse({
    category: 'business', siteTitle: 'Fresh Bakes', headline: 'Welcome', tagline: 'Baked every morning', description: 'We bake bread.',
    ctaLabel: 'Book now', ctaUrl: '#contact', contactEmail: 'hello@fresh-bakes.com',
    sections: [{ title: 'Sourdough', body: 'Slow and tasty.', icon: 'star' }],
    ...over,
  });
const withChrome = (over: Record<string, unknown> = {}, chrome: unknown = defaultStarterChrome('business')) => page({ chrome, ...over });

describe('header and footer settings', () => {
  it('fills in sensible defaults and refuses markup', () => {
    const c = StarterChromeSchema.parse({});
    expect(c.header).toEqual({ layout: 'left', sticky: false, menu: true, button: true });
    expect(c.footer.layout).toBe('columns');
    expect(StarterChromeSchema.safeParse({ footer: { about: '<b>x</b>' } }).success).toBe(false);
    expect(StarterChromeSchema.safeParse({ header: { layout: 'diagonal' } }).success).toBe(false);
  });

  it('starts every launch type with a valid header and footer, and a plainer one for coming soon', () => {
    for (const cat of STARTER_PAGE_LAUNCH_CATEGORIES) expect(StarterChromeSchema.safeParse(defaultStarterChrome(cat)).success, cat).toBe(true);
    expect(defaultStarterChrome('coming_soon').footer.layout).toBe('simple');
    expect(defaultStarterChrome('coming_soon').header.menu).toBe(false);
    expect(defaultStarterChrome('business').footer.layout).toBe('dark');
    expect(defaultStarterChrome('blog').footer.layout).toBe('columns');
  });
});

describe('what the header and footer show', () => {
  it('is nothing for a page without settings', () => {
    expect(starterChromeModel(page())).toBeNull();
  });

  it('builds a menu from the parts the page really has', () => {
    const full = starterChromeModel(withChrome())!;
    expect(full.header.menu.map((l) => l.label)).toEqual(['Home', 'About', 'Services', 'Contact']);
    const bare = starterChromeModel(withChrome({ description: '', sections: [] }))!;
    expect(bare.header.menu.map((l) => l.label)).toEqual(['Home', 'Contact']);
    expect(starterChromeModel(withChrome({ category: 'store' }))!.header.menu[2]!.label).toBe('Products');
  });

  it('shows the main button only when it is on and the link is safe', () => {
    expect(starterChromeModel(withChrome())!.header.button).toEqual({ label: 'Book now', url: '#contact' });
    expect(starterChromeModel(withChrome({}, { ...defaultStarterChrome('business'), header: { ...defaultStarterChrome('business').header, button: false } }))!.header.button).toBeNull();
    expect(starterChromeModel({ ...withChrome(), ctaUrl: 'javascript:alert(1)' })!.header.button).toBeNull();
  });

  it('collects contact details from the page and the intake answers', () => {
    const m = starterChromeModel(
      withChrome({ intake: { version: 1, answers: [], contact: { phone: '+44 113 496 0000', address: '1 High St, Leeds', hours: 'Mon-Fri 9-5' } } }),
    )!;
    expect(m.footer.contact.map((r) => r.kind)).toEqual(['email', 'phone', 'address', 'hours']);
    expect(m.footer.contact[1]!.href).toBe('tel:+441134960000');
    const noContact = starterChromeModel(withChrome({}, { ...defaultStarterChrome('business'), footer: { ...defaultStarterChrome('business').footer, contact: false } }))!;
    expect(noContact.footer.contact).toEqual([]);
  });

  it('takes social links from the page\'s social block, up to six', () => {
    const m = starterChromeModel(
      withChrome({ sections: [{ title: 'Follow', body: 'instagram.com/freshbakes\nfacebook.com/freshbakes', icon: 'star', kind: 'social_links' }] }),
    )!;
    expect(m.footer.social.map((s) => s.platform)).toEqual(['instagram', 'facebook']);
  });

  it('uses the about line, else the tagline', () => {
    expect(starterChromeModel(withChrome())!.footer.about).toBe('Baked every morning');
    const c = defaultStarterChrome('business');
    expect(starterChromeModel(withChrome({}, { ...c, footer: { ...c.footer, about: 'Family bakery' } }))!.footer.about).toBe('Family bakery');
  });
});

describe('the published header and footer', () => {
  const html = (c = withChrome()) => renderStarterPageHtml(c, 'fresh-bakes.com', { year: 2030, reportUrl: 'https://app.test/abuse' });

  it('renders a menu, a button and anchors the links point at', () => {
    const h = html();
    expect(h).toContain('class="zh zh-left zh-sticky"');
    expect(h).toContain('<nav class="zh-nav"');
    for (const id of ['home', 'about', 'services', 'contact']) {
      expect(h).toContain(`id="${id}"`);
      expect(h).toContain(`href="#${id}"`);
    }
    expect(h).toContain('class="btn zh-cta"');
  });

  it('works on a phone without any script', () => {
    const h = html();
    expect(h).toContain('class="nav-t"');
    expect(h).toContain('.nav-t:checked~.zh-nav{display:flex}');
    expect(h).not.toMatch(/<script/i);
    expect(h).not.toMatch(/\son[a-z]+=/i);
  });

  it('renders the columns footer with contact details, keeping the credit and report link', () => {
    const c0 = defaultStarterChrome('business');
    const h = html(withChrome({ intake: { version: 1, answers: [], contact: { phone: '0113 496 0000', address: '1 High St', hours: '' } } }, { ...c0, footer: { ...c0.footer, layout: 'columns' } }));
    expect(h).toContain('class="zf-cols"');
    expect(h).toContain('Explore');
    expect(h).toContain('href="tel:01134960000"');
    expect(h).toContain('1 High St');
    expect(h).toContain('Built with Zoiko Domains');
    expect(h).toContain('Report this website');
    expect(h).toContain('&copy; 2030');
    expect(h).not.toContain('hello@fresh-bakes.com'); // the email is never written as plain text
  });

  it('keeps the one-line footer when the footer layout is simple', () => {
    const c = defaultStarterChrome('business');
    const h = html(withChrome({}, { ...c, footer: { ...c.footer, layout: 'simple' } }));
    expect(h).toContain('<footer><div class="wrap">&copy; 2030');
    expect(h).not.toContain('<footer class="zf-cols"');
  });

  it('escapes what the customer typed', () => {
    const c = defaultStarterChrome('business');
    const h = html(withChrome({ siteTitle: 'A & B "Bakes"', intake: { version: 1, answers: [], contact: { address: "1 O'Neil St & Co", phone: '', hours: '' } } }, { ...c, footer: { ...c.footer, about: 'Fresh & warm' } }));
    expect(h).toContain('A &amp; B &quot;Bakes&quot;');
    expect(h).toContain('1 O&#39;Neil St &amp; Co');
    expect(h).toContain('Fresh &amp; warm');
  });

  it('draws the centred and stacked headers, and drops the menu when it is off', () => {
    const c = defaultStarterChrome('business');
    expect(html(withChrome({}, { ...c, header: { ...c.header, layout: 'center', sticky: false } }))).toContain('class="zh zh-center"');
    expect(html(withChrome({}, { ...c, header: { ...c.header, layout: 'stacked' } }))).toContain('zh-stacked');
    const noMenu = html(withChrome({}, { ...c, header: { ...c.header, menu: false } }));
    expect(noMenu).not.toContain('<nav class="zh-nav"');
  });

  it('leaves a page without settings exactly as it was', () => {
    const h = html(page());
    expect(h).toContain('<header><div class="wrap" style="justify-content:flex-start"><span data-sb="siteTitle">Fresh Bakes</span></div></header>');
    expect(h).toContain('<footer><div class="wrap">&copy; 2030 Fresh Bakes');
    expect(h).not.toContain('zh-nav');
    expect(h).not.toContain(' id="home"');
    expect(h).not.toContain('nav-t');
  });
});

describe('new pages get a header and footer; older ones stay as they were', () => {
  it('gives a built page a header and footer, and a plain one for coming soon', async () => {
    const h = await harness(recorder().provider);
    const { actor, domainId } = await h.owner();
    const res = await h.generator.generate(actor, domainId, base);
    expect(res.page.draft.chrome).toEqual(defaultStarterChrome('business'));
    expect(StarterPageContentSchema.safeParse(res.page.draft).success).toBe(true);

    const h2 = await harness(recorder().provider);
    const o2 = await h2.owner();
    const cs = await h2.generator.generate(o2.actor, o2.domainId, { ...base, category: 'coming_soon' });
    expect(cs.page.draft.chrome?.footer.layout).toBe('simple');
  });

  it('gives the standard text page one too', async () => {
    const h = await harness(null);
    const { actor, domainId } = await h.owner();
    const res = await h.generator.generate(actor, domainId, base);
    expect(res.source).toBe('template');
    expect(res.page.draft.chrome).toBeTruthy();
  });

  it('keeps the page\'s own settings on an edit', async () => {
    const h = await harness(recorder().provider);
    const { actor, domainId } = await h.owner();
    const first = await h.generator.generate(actor, domainId, base);
    const mine = { ...first.page.draft, chrome: { ...first.page.draft.chrome!, header: { ...first.page.draft.chrome!.header, layout: 'center' as const } } };
    await h.pages.saveDraft(actor, domainId, mine);
    const edit = await h.generator.generate(actor, domainId, { ...base, instruction: 'make the tagline friendlier' });
    expect(edit.page.draft.chrome?.header.layout).toBe('center');
  });

  it('does not add one to an older page when it is edited', async () => {
    const h = await harness(recorder().provider);
    const { actor, domainId } = await h.owner();
    await h.pages.saveDraft(actor, domainId, page({ chrome: undefined }));
    const edit = await h.generator.generate(actor, domainId, { ...base, instruction: 'make the tagline friendlier' });
    expect(edit.page.draft.chrome).toBeUndefined();
  });
});

describe('site logo in the header and footer', () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgo=';
  const page = (header: object, footer: object) => {
    const c = defaultStarterChrome('business');
    return renderStarterPageHtml(withChrome({}, { ...c, header: { ...c.header, ...header }, footer: { ...c.footer, ...footer } }), 'fresh-bakes.com', { year: 2030 });
  };
  it('shows the uploaded logo in place of the name, and the name when no logo is chosen', () => {
    const on = page({ brand: 'logo', logo: PNG, logoHeight: 48, logoAlt: 'Fresh Bakes' }, { brand: 'logo', logo: PNG });
    expect(on).toContain('<img class="zh-logo"');
    expect(on).toContain('height:48px');
    expect(on).toContain('alt="Fresh Bakes"');
    expect(on).toContain('<img class="zf-logo"');
    const off = page({ brand: 'text', logo: PNG }, { brand: 'text', logo: PNG });
    expect(off).not.toContain('zh-logo"');
    expect(off).not.toContain('zf-logo"');
  });
  it('refuses an SVG or script as a logo', () => {
    const c = defaultStarterChrome('business');
    expect(() => StarterChromeSchema.parse({ ...c, header: { ...c.header, logo: 'data:image/svg+xml;base64,PHN2Zz4=' } })).toThrow();
  });
});

describe('footer brand column can be discarded', () => {
  it('leaves the brand column out when hidden', () => {
    const c = defaultStarterChrome('business');
    const on = renderStarterPageHtml(withChrome({}, c), 'fresh-bakes.com', { year: 2030 });
    const off = renderStarterPageHtml(withChrome({}, { ...c, footer: { ...c.footer, hideBrand: true } }), 'fresh-bakes.com', { year: 2030 });
    expect(on).toContain('class="zf-name"');
    expect(off).not.toContain('class="zf-name"');
  });
});

describe('footer location column', () => {
  const build = (footer: object) => {
    const c = defaultStarterChrome('business');
    return renderStarterPageHtml(withChrome({}, { ...c, footer: { ...c.footer, ...footer } }), 'fresh-bakes.com', { year: 2030 });
  };
  it('links the address to a map, using the customer map link when there is one', () => {
    const search = build({ location: true, locationAddress: '12 High Street, London' });
    expect(search).toContain('https://www.google.com/maps/search/?api=1&amp;query=12%20High%20Street%2C%20London');
    expect(search).toContain('Get directions');
    const own = build({ location: true, locationAddress: '12 High Street', mapUrl: 'https://maps.app.goo.gl/abc123' });
    expect(own).toContain('href="https://maps.app.goo.gl/abc123"');
    expect(build({ location: true })).not.toContain('Get directions');
    expect(build({})).not.toContain('Get directions');
  });
  it('refuses a map link from anywhere else', () => {
    const c = defaultStarterChrome('business');
    expect(() => StarterChromeSchema.parse({ ...c, footer: { ...c.footer, mapUrl: 'https://evil.example/maps' } })).toThrow();
    expect(() => StarterChromeSchema.parse({ ...c, footer: { ...c.footer, mapUrl: 'javascript:alert(1)' } })).toThrow();
  });
});

describe('header and footer never animate', () => {
  it('leaves data-anim off them even when their style or the page asks for an animation', () => {
    const c = withChrome({ animation: 'slide-up', styles: { headerSection: { animation: 'slide-up' }, footerSection: { animation: 'fade' }, 'footer-brand': { animation: 'fade' } } } as never);
    const html = renderStarterPageHtml(c, 'fresh-bakes.com', { year: 2030 });
    expect(html).not.toMatch(/<header[^>]*data-anim/);
    expect(html).not.toMatch(/<footer[^>]*data-anim/);
    expect(html).not.toMatch(/footer-brand"[^>]*data-anim/);
  });
});
