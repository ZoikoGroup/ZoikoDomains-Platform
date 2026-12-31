import { checkStarterContent } from '../src/services/starter-page-policy.js';
import { pageScopeOf, wantedPageKinds } from '../src/services/starter-page-generator.js';
import { addStarterPageToSite } from '@zoiko/shared';
import { renderStarterPageHtml } from '../src/services/starter-page-renderer.js';
import { starterPageWarnings, STARTER_PAGE_TEMPLATES, StarterSubPageSchema, starterPageTemplate, uniqueStarterPagePath, classifyStarterLink, normalizeStarterPath, renamePageLinks, safeStarterChromeHref, StarterPageContentSchema, starterBrokenLinks, starterChromeModel, starterSubPageContent, type AuthUser, type StarterPageContent } from '@zoiko/shared';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { buildForwardingApp } from '../src/forwarding-app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { ForwardingService } from '../src/services/forwarding-service.js';
import { makePublishedSiteProvider, StarterPageService } from '../src/services/starter-page-service.js';
import { MemoryStore } from '../src/store/memory.js';

const IP = '203.0.113.10';
const render = (c: StarterPageContent, name: string) => `<!doctype html><title>${name}</title><h1>${c.headline}</h1><p>${(c.sections ?? []).map((s) => s.title).join(',')}</p>`;
const content = (headline: string) => ({ category: 'business', siteTitle: 'Fresh Bakes', headline, ctaLabel: 'Book now' });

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
  return cookie;
}

async function harness() {
  const store = new MemoryStore();
  await store.ensureAccount({ accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST' });
  const registrar = new FakeRegistrarAdapter();
  const dns = new DomainDnsService(store, registrar, undefined, { forwardingIpv4: IP });
  const domains = new DomainService(store, registrar);
  const forwarding = new ForwardingService(store, dns, {
    forwardingIpv4: IP, appUrl: 'https://app.zoiko.test', publishedSite: makePublishedSiteProvider(store, render),
  });
  const pages = new StarterPageService(store, forwarding);
  const auth = new AuthService(store, { exposeDevPreviewOtp: true });
  const app = buildApp(domains, auth, { domainDnsService: dns, store, registrar, forwardingService: forwarding, starterPageService: pages });
  const web = buildForwardingApp(forwarding);
  await createCustomer(app, 'owner@example.com');
  const owner = (await store.findUserByEmail('owner@example.com'))!;
  const actor = { userId: owner.userId, tenantId: owner.tenantId, email: owner.email, displayName: 'Owner' } as AuthUser;
  const adminCookie = await createCustomer(app, 'admin@example.com');
  const admin = (await store.findUserByEmail('admin@example.com'))!;
  await store.updateUser(admin.userId, { role: 'admin', twoFactorEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXPJBSWY3DP' } as never);
  const { operation } = await domains.register({
    tenantId: owner.tenantId, idempotencyKey: 'seed:cache-me.com', domainName: 'cache-me.com', years: 1, expectedPriceMinor: 1299, currency: 'USD',
  });
  const domainId = operation.domainId!;
  const visit = (host = 'cache-me.com', url = '/') => web.inject({ method: 'GET', url, headers: { host } });
  const adminPost = (url: string, payload: unknown) => app.inject({ method: 'POST', url, headers: { cookie: adminCookie }, payload: payload as never });
  return { store, pages, forwarding, actor, owner, domainId, visit, adminPost };
}


const base = { category: 'business', siteTitle: 'Fresh Bakes', headline: 'Fresh bread daily', ctaLabel: 'Book now' };
const about = { path: '/about', title: 'About us', headline: 'About Fresh Bakes', description: 'Our story.', sections: [{ title: 'Our team', body: 'Bakers.', icon: 'star' }] };
const contact = { path: '/contact', title: 'Contact', headline: 'Contact us', sections: [] };

describe('extra pages of a site', () => {
  it('accepts a good page list and rejects bad or repeated addresses', () => {
    expect(StarterPageContentSchema.safeParse({ ...base, pages: [about, contact] }).success).toBe(true);
    expect(StarterPageContentSchema.safeParse({ ...base, pages: [about, { ...contact, path: '/about' }] }).success).toBe(false);
    for (const path of ['about', '/About us', '/a/b', '/', '/_zoiko', '/x'.padEnd(60, 'x')]) {
      expect(StarterPageContentSchema.safeParse({ ...base, pages: [{ ...about, path }] }).success, path).toBe(false);
    }
    expect(StarterPageContentSchema.parse({ ...base, pages: [{ ...about, path: '/ABOUT' }] }).pages?.[0]?.path).toBe('/about');
    expect(StarterPageContentSchema.safeParse({ ...base, pages: Array.from({ length: 13 }, (_, i) => ({ ...about, path: `/p${i}` })) }).success).toBe(false);
  });

  it('turns a page into a full page that keeps the look, header and footer of the site', () => {
    const site = StarterPageContentSchema.parse({ ...base, pages: [about], mediaDataUrl: null, chrome: { version: 1 } });
    const full = starterSubPageContent(site, site.pages![0]!);
    expect(full.headline).toBe('About Fresh Bakes');
    expect(full.siteTitle).toBe('Fresh Bakes');
    expect(full.chrome).toBeTruthy();
    expect(full.pages).toBeUndefined();
    expect(normalizeStarterPath('/About/?x=1')).toBe('/about');
    expect(normalizeStarterPath('')).toBe('/');
  });

  it('serves each address, the home page at / and a plain not-found page for an unknown address', async () => {
    const h = await harness();
    await h.pages.saveDraft(h.actor, h.domainId, { ...base, pages: [about, contact] });
    await h.pages.publish(h.actor, h.domainId, { acceptRules: true });
    const home = await h.visit('cache-me.com', '/');
    expect(home.statusCode).toBe(200);
    expect(home.body).toContain('Fresh bread daily');
    const a = await h.visit('cache-me.com', '/about');
    expect(a.statusCode).toBe(200);
    expect(a.body).toContain('About Fresh Bakes');
    expect(a.body).toContain('Our team');
    expect((await h.visit('cache-me.com', '/about/')).body).toContain('About Fresh Bakes');
    expect((await h.visit('cache-me.com', '/About?utm=1')).body).toContain('About Fresh Bakes');
    expect((await h.visit('cache-me.com', '/contact')).body).toContain('Contact us');
    const missing = await h.visit('cache-me.com', '/pricing');
    expect(missing.statusCode).toBe(404);
    expect(missing.body).toContain('Page not found');
    expect((await h.visit('cache-me.com', '/__proto__')).statusCode).toBe(404);
    expect((await h.visit('cache-me.com', '/constructor')).statusCode).toBe(404);
  });

  it('keeps a one-page site working exactly as before: any address shows the page', async () => {
    const h = await harness();
    await h.pages.saveDraft(h.actor, h.domainId, base);
    await h.pages.publish(h.actor, h.domainId, { acceptRules: true });
    const r = await h.visit('cache-me.com', '/anything');
    expect(r.statusCode).toBe(200);
    expect(r.body).toContain('Fresh bread daily');
  });

  it('screens the text of the extra pages and holds back publishing while one has sample blocks', async () => {
    const h = await harness();
    await expect(
      h.pages.saveDraft(h.actor, h.domainId, { ...base, pages: [{ ...about, headline: 'Enter your card number and password here' }] }),
    ).rejects.toThrow(/cannot ask visitors/);
    await h.pages.saveDraft(h.actor, h.domainId, {
      ...base,
      pages: [{ ...about, sections: [{ title: '10+ years', body: 'Sample', icon: 'star', kind: 'stats', sample: true }] }],
    });
    await expect(h.pages.publish(h.actor, h.domainId, { acceptRules: true })).rejects.toMatchObject({ code: 'SAMPLE_CONTENT' });
  });
});

const chromeSite = (over: Record<string, unknown> = {}, chrome: Record<string, unknown> = {}) =>
  StarterPageContentSchema.parse({
    ...base,
    description: 'We bake.',
    chrome: {
      version: 1,
      header: { layout: 'left', menu: true, button: true, menuLinks: [{ label: 'Home', href: '/' }, { label: 'About', href: '/about' }, { label: 'Menu', href: '#services' }] },
      footer: { layout: 'columns', links: true, customLinks: [{ label: 'About', href: '/about' }, { label: 'Privacy', href: '/privacy' }] },
      ...chrome,
    },
    ...over,
  });

describe('header and footer links', () => {
  it('tells a spot on the page, a page of the site and a web address apart', () => {
    expect(classifyStarterLink('#about')).toBe('section');
    expect(classifyStarterLink('/')).toBe('page');
    expect(classifyStarterLink('/about')).toBe('page');
    expect(classifyStarterLink('/privacy-policy')).toBe('page');
    expect(classifyStarterLink('/#contact')).toBe('page');
    expect(classifyStarterLink('https://example.com/x')).toBe('external');
    expect(classifyStarterLink('mailto:hi@example.com')).toBe('external');
    expect(classifyStarterLink('tel:+14155551234')).toBe('external');
    for (const bad of ['', 'javascript:alert(1)', 'data:text/html,x', '//evil.com', '/About Us', '/a/b', 'about', '#a b']) {
      expect(classifyStarterLink(bad), bad).toBe('invalid');
    }
    expect(safeStarterChromeHref('javascript:alert(1)')).toBe('#');
    expect(safeStarterChromeHref(' /about ')).toBe('/about');
  });

  it('never prints an unsafe link in the header or footer', () => {
    const site = chromeSite({}, { header: { layout: 'left', menu: true, button: true, menuLinks: [{ label: 'Bad', href: 'javascript:alert(1)' }] } });
    const model = starterChromeModel(site)!;
    expect(model.header.menu[0]!.href).toBe('#');
  });

  it('finds links to pages the site does not have, and counts the pages it has', () => {
    const site = chromeSite();
    expect(starterBrokenLinks(site).map((l) => l.href).sort()).toEqual(['/about', '/about', '/privacy']);
    const withAbout = chromeSite({ pages: [about] });
    expect(starterBrokenLinks(withAbout).map((l) => l.href)).toEqual(['/privacy']);
    const both = chromeSite({ pages: [about, { ...contact, path: '/privacy' }] });
    expect(starterBrokenLinks(both)).toEqual([]);
  });

  it('follows a page to its new address', () => {
    const moved = renamePageLinks(chromeSite({ pages: [about] }), '/about', '/our-story');
    expect(moved.chrome?.header.menuLinks?.[1]?.href).toBe('/our-story');
    expect(moved.chrome?.footer.customLinks?.[0]?.href).toBe('/our-story');
    expect(moved.chrome?.footer.customLinks?.[1]?.href).toBe('/privacy');
    expect(moved.chrome?.header.menuLinks?.[2]?.href).toBe('#services');
  });

  it('leads a link to a spot on the home page back to the home page from another page', () => {
    const site = StarterPageContentSchema.parse({ ...base, description: 'We bake.', chrome: { version: 1 }, pages: [about] });
    const sub = starterSubPageContent(site, site.pages![0]!);
    const menu = starterChromeModel(sub)!.header.menu;
    expect(menu.map((l) => l.href)).toContain('/#contact');
    expect(menu.some((l) => l.href.startsWith('#'))).toBe(false);
    const footer = starterChromeModel(sub)!.footer.links;
    expect(footer.some((l) => l.href.startsWith('#'))).toBe(false);
  });

  it('holds back publishing while a link goes to a missing page', async () => {
    const h = await harness();
    await h.pages.saveDraft(h.actor, h.domainId, chromeSite());
    await expect(h.pages.publish(h.actor, h.domainId, { acceptRules: true })).rejects.toMatchObject({ code: 'BROKEN_LINK' });
    await h.pages.saveDraft(h.actor, h.domainId, chromeSite({ pages: [about, { ...contact, path: '/privacy' }] }));
    await h.pages.publish(h.actor, h.domainId, { acceptRules: true });
    const r = await h.visit('cache-me.com', '/about');
    expect(r.statusCode).toBe(200);
  });
});

describe('starting pages', () => {
  const site = StarterPageContentSchema.parse({
    ...base,
    description: 'We bake fresh bread every morning.',
    contactEmail: 'hello@freshbakes.test',
    intake: { contact: { phone: '+1 415 555 1234', address: '1 Baker St', hours: 'Mon-Sat 7-3' } },
    sections: [
      { title: 'Sourdough', body: 'Slow and tangy.', icon: 'star' },
      { title: 'Our shop', body: 'Come by.', icon: 'star', placement: 'after_contact' },
    ],
  });

  it('makes every standard page valid, within the limits, and acceptable to the content checks', () => {
    for (const kind of STARTER_PAGE_TEMPLATES) {
      const page = starterPageTemplate(kind, site);
      expect(StarterSubPageSchema.safeParse(page).success, kind).toBe(true);
      const withPage = StarterPageContentSchema.parse({ ...site, pages: [page] });
      expect(checkStarterContent(withPage, 'freshbakes.test').ok, kind).toBe(true);
    }
  });

  it('fills the pages from what the customer already gave', () => {
    expect(starterPageTemplate('about', site).sections[0]?.body).toBe('We bake fresh bread every morning.');
    const contact = starterPageTemplate('contact', site);
    expect(contact.sections.map((s) => s.title)).toEqual(['Phone', 'Address', 'Opening hours']);
    const services = starterPageTemplate('services', site);
    expect(services.sections.map((s) => s.title)).toEqual(['Sourdough']);
    expect(starterPageTemplate('privacy', site).sections.some((s) => s.body.includes('hello@freshbakes.test'))).toBe(true);
    expect(starterPageTemplate('terms', site).headline).toBe('Terms of Use');
  });

  it('never reuses an address', () => {
    const first = starterPageTemplate('about', site);
    const two = StarterPageContentSchema.parse({ ...site, pages: [first] });
    expect(starterPageTemplate('about', two).path).toBe('/about-2');
    expect(uniqueStarterPagePath(two, '/contact')).toBe('/contact');
  });

  it('understands a request for a standard page, and ignores other edits', () => {
    expect(wantedPageKinds('add an about page', site)).toEqual(['about']);
    expect(wantedPageKinds('create privacy policy and terms and conditions', site)).toEqual(['privacy', 'terms']);
    expect(wantedPageKinds('I need a contact us page', site)).toEqual(['contact']);
    expect(wantedPageKinds('make the about text shorter', site)).toEqual([]);
    expect(wantedPageKinds('change the privacy wording', site)).toEqual([]);
    const withAbout = StarterPageContentSchema.parse({ ...site, pages: [starterPageTemplate('about', site)] });
    expect(wantedPageKinds('add an about page', withAbout)).toEqual([]);
  });
});

describe('search details, sitemap and warnings for extra pages', () => {
  const site = StarterPageContentSchema.parse({ ...base, description: 'We bake.', tagline: 'Fresh daily', pages: [about, contact] });
  const htmlOf = (p: (typeof site.pages & object)[number]) => renderStarterPageHtml(starterSubPageContent(site, p), 'cache-me.com');

  it('gives each page its own browser title and description', () => {
    const a = htmlOf(site.pages![0]!);
    expect(a).toContain('<title>About us | Fresh Bakes</title>');
    expect(a).toContain('<meta name="description" content="Our story.">');
    const c = htmlOf(site.pages![1]!);
    expect(c).toContain('<title>Contact | Fresh Bakes</title>');
    // The home page keeps its own.
    expect(renderStarterPageHtml(site, 'cache-me.com')).toContain('<title>Fresh Bakes | Fresh bread daily</title>');
  });

  it('uses the title and description the customer wrote', () => {
    const custom = StarterPageContentSchema.parse({ ...site, pages: [{ ...about, metaTitle: 'Our bakery story', metaDescription: 'Who we are & why.' }] });
    const html = renderStarterPageHtml(starterSubPageContent(custom, custom.pages![0]!), 'cache-me.com');
    expect(html).toContain('<title>Our bakery story</title>');
    expect(html).toContain('content="Who we are &amp; why."');
    expect(StarterPageContentSchema.safeParse({ ...site, pages: [{ ...about, metaTitle: 'x'.repeat(71) }] }).success).toBe(false);
    expect(StarterPageContentSchema.safeParse({ ...site, pages: [{ ...about, metaDescription: 'x'.repeat(161) }] }).success).toBe(false);
  });

  it('answers /sitemap.xml and /robots.txt for a published site', async () => {
    const h = await harness();
    await h.pages.saveDraft(h.actor, h.domainId, { ...base, pages: [about, contact] });
    await h.pages.publish(h.actor, h.domainId, { acceptRules: true });
    const map = await h.visit('cache-me.com', '/sitemap.xml');
    expect(map.statusCode).toBe(200);
    expect(map.headers['content-type']).toContain('application/xml');
    expect(map.body).toContain('<loc>https://cache-me.com/</loc>');
    expect(map.body).toContain('<loc>https://cache-me.com/about</loc>');
    expect(map.body).toContain('<loc>https://cache-me.com/contact</loc>');
    const robots = await h.visit('cache-me.com', '/robots.txt');
    expect(robots.statusCode).toBe(200);
    expect(robots.headers['content-type']).toContain('text/plain');
    expect(robots.body).toContain('Sitemap: https://cache-me.com/sitemap.xml');
  });

  it('lists just the home page for a one-page site', async () => {
    const h = await harness();
    await h.pages.saveDraft(h.actor, h.domainId, base);
    await h.pages.publish(h.actor, h.domainId, { acceptRules: true });
    const map = await h.visit('cache-me.com', '/sitemap.xml');
    expect(map.body).toContain('<loc>https://cache-me.com/</loc>');
    expect(map.body.match(/<loc>/g)).toHaveLength(1);
  });

  it('warns about a page with no text and a page nobody can reach, without blocking', () => {
    const empty = StarterPageContentSchema.parse({
      ...base,
      chrome: { version: 1, header: { layout: 'left', menu: true, button: true, menuLinks: [{ label: 'About', href: '/about' }] }, footer: { layout: 'columns', about: '', links: false, contact: true, social: true } },
      pages: [{ ...about, sections: [], description: '' }, { ...contact, sections: [{ title: 'Phone', body: '123', icon: 'star', kind: 'text' }] }],
    });
    const messages = starterPageWarnings(empty).map((w) => `${w.path}: ${w.message}`);
    expect(messages.some((m) => m.startsWith('/about') && m.includes('no text'))).toBe(true);
    expect(messages.some((m) => m.startsWith('/contact') && m.includes('not linked'))).toBe(true);
    expect(messages.some((m) => m.startsWith('/about') && m.includes('not linked'))).toBe(false);
  });
});

describe('adding a page to a site', () => {
  it('reads where the customer wants a page', () => {
    expect(pageScopeOf('add a separate contact page')).toBe('separate');
    expect(pageScopeOf('a new page for privacy')).toBe('separate');
    expect(pageScopeOf('on the home page only')).toBe('home');
    expect(pageScopeOf('as a section')).toBe('home');
    expect(pageScopeOf('create a contact page')).toBeNull();
    // Short answers, and spelling slips.
    for (const a of ['seperate', 'separate', 'separete page', 'sepearate']) expect(pageScopeOf(a), a).toBe('separate');
    for (const a of ['home', 'home page only', 'Home Page']) expect(pageScopeOf(a), a).toBe('home');
    expect(pageScopeOf('yes')).toBeNull();
  });

  it('gives the site the standard header and footer and links the new page from them', () => {
    const plain = StarterPageContentSchema.parse({ ...base, description: 'We bake.' });
    expect(plain.chrome).toBeUndefined();
    const { site, page } = addStarterPageToSite(plain, 'contact');
    expect(page.path).toBe('/contact');
    expect(page.contactForm).toBe(true);
    expect(site.chrome).toBeTruthy();
    const menu = site.chrome!.header.menuLinks!;
    expect(menu.filter((l) => l.href === '/contact')).toHaveLength(1);
    expect(menu.some((l) => l.href === '#contact')).toBe(false);
    expect(menu.some((l) => l.href === '#home')).toBe(true);
    expect(starterBrokenLinks(site)).toEqual([]);
    expect(starterPageWarnings(site).some((w) => w.message.includes('not linked'))).toBe(false);
    // Privacy stays out of the main menu, but is in the footer.
    const withPrivacy = addStarterPageToSite(site, 'privacy').site;
    expect(withPrivacy.chrome!.header.menuLinks!.some((l) => l.href === '/privacy')).toBe(false);
    expect(withPrivacy.chrome!.footer.customLinks!.some((l) => l.href === '/privacy')).toBe(true);
  });

  it('shows the contact form only on pages that ask for it, and follows the site setting otherwise', () => {
    const site = StarterPageContentSchema.parse({ ...base, contactEmail: 'a@b.test', contactForm: false, pages: [{ ...contact, contactForm: true }, about] });
    expect(starterSubPageContent(site, site.pages![0]!).contactForm).toBe(true);
    expect(starterSubPageContent(site, site.pages![1]!).contactForm).toBe(false);
    const on = StarterPageContentSchema.parse({ ...site, contactForm: true });
    expect(starterSubPageContent(on, on.pages![1]!).contactForm).toBe(true);
  });
});

describe('header menu from home page headings', () => {
  it('lists the headings of the home page', () => {
    const c = StarterPageContentSchema.parse({
      ...base,
      chrome: { version: 1 },
      sections: [{ kind: 'heading', title: 'Our Story', body: 'x', icon: 'star', navLabel: 'Story' }, { kind: 'card', title: 'Cake', body: 'y', icon: 'star' }],
    });
    expect(starterChromeModel(c)!.header.menu.map((l) => l.label)).toContain('Story');
  });
});

describe('automatic menu with separate pages', () => {
  it('header jumps to home page sections, and the footer goes to the separate pages', () => {
    const c = StarterPageContentSchema.parse({
      ...base,
      chrome: { version: 1 },
      sections: [{ kind: 'heading', title: 'Our Story', body: 'x', icon: 'star', navLabel: 'Story' }, { kind: 'card', title: 'Cake', body: 'y', icon: 'star' }],
      pages: [{ path: '/contact', title: 'Contact', headline: 'Contact', tagline: '', description: '', sections: [] }],
    });
    const model = starterChromeModel(c)!;
    const menu = model.header.menu;
    expect(menu.find((l) => l.label === 'Contact')?.href).toBe('#contact'); // a spot on the home page
    expect(menu.map((l) => l.label)).toContain('Story');
    expect(menu.every((l) => l.href.startsWith('#'))).toBe(true);
    expect(model.footer.links.find((l) => l.label === 'Contact')?.href).toBe('/contact'); // the separate page
  });

  it('keeps About and Services pages out of the header and in the footer', () => {
    const c = StarterPageContentSchema.parse({
      ...base,
      chrome: { version: 1 },
      pages: [
        { path: '/about', title: 'About us', headline: 'About', tagline: '', description: '', sections: [] },
        { path: '/gallery', title: 'Gallery', headline: 'Gallery', tagline: '', description: '', sections: [] },
      ],
    });
    const model = starterChromeModel(c)!;
    expect(model.header.menu.every((l) => l.href.startsWith('#'))).toBe(true);
    expect(model.footer.links.map((l) => l.href)).toEqual(expect.arrayContaining(['/about', '/gallery']));
    // On a separate page the header still leads back to the home page's sections.
    const onAbout = starterChromeModel(starterSubPageContent(c, c.pages![0]!))!;
    expect(onAbout.header.menu.every((l) => l.href.startsWith('/#'))).toBe(true);
    expect(onAbout.footer.links.some((l) => l.href === '/about')).toBe(true);
  });
});

describe('logo and name link back to the home page', () => {
  it('stays on the page at home, and goes to / from a separate page', () => {
    const site = StarterPageContentSchema.parse({ ...base, chrome: { version: 1 }, pages: [{ path: '/about', title: 'About', headline: 'About', tagline: '', description: '', sections: [] }] });
    expect(starterChromeModel(site)!.header.home).toBe('#home');
    expect(starterChromeModel(starterSubPageContent(site, site.pages![0]!))!.header.home).toBe('/');
  });
});

describe('a saved header menu follows the menu options', () => {
  it('adds, renames and removes one link', async () => {
    const { syncStarterMenuLink } = await import('@zoiko/shared');
    const site = StarterPageContentSchema.parse({
      ...base,
      chrome: { version: 1, header: { menuLinks: [{ label: 'Home', href: '#home' }, { label: 'Contact', href: '/contact' }] } },
    });
    const added = syncStarterMenuLink(site, '#sec-1', 'Our Story', 'section');
    expect(added.chrome!.header.menuLinks!.map((l) => l.label)).toEqual(['Home', 'Our Story', 'Contact']);
    const renamed = syncStarterMenuLink(added, '#sec-1', 'Story', 'section');
    expect(renamed.chrome!.header.menuLinks![1]!.label).toBe('Story');
    expect(syncStarterMenuLink(renamed, '#sec-1', null, 'section').chrome!.header.menuLinks!.map((l) => l.label)).toEqual(['Home', 'Contact']);
  });
});

describe('home page contact section with a separate contact page', () => {
  it('shows a short text and a button to /contact instead of the form', async () => {
    const { renderStarterPageHtml } = await import('../src/services/starter-page-renderer.js');
    const page = { path: '/contact', title: 'Contact', headline: 'Contact', tagline: '', description: '', sections: [], contactForm: true };
    const site = StarterPageContentSchema.parse({ ...base, contactForm: true, chrome: { version: 1 }, pages: [page], contactSummary: 'Talk to us' });
    const html = renderStarterPageHtml(site, 'x.com', { year: 2030 });
    expect(html).toContain('Talk to us');
    expect(html).toContain('<a class="btn" href="/contact">Contact us</a>');
    expect(html).not.toContain('name="message"');
    const plain = renderStarterPageHtml(StarterPageContentSchema.parse({ ...base, contactForm: true }), 'x.com', { year: 2030 });
    expect(plain).toContain('name="message"');
  });
});
