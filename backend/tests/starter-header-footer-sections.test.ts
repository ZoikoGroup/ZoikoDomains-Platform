import {
  defaultStarterChrome,
  StarterChromeSchema,
  StarterPageContentSchema,
  starterChromeModel,
  type AuthUser,
} from '@zoiko/shared';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { ForwardingService } from '../src/services/forwarding-service.js';
import { renderStarterPageHtml } from '../src/services/starter-page-renderer.js';
import { StarterPageService } from '../src/services/starter-page-service.js';
import { MemoryStore } from '../src/store/memory.js';

const basePage = (over: Record<string, unknown> = {}) =>
  StarterPageContentSchema.parse({
    category: 'business',
    siteTitle: 'Paws Consulting',
    headline: 'Strategic consulting for founders',
    tagline: 'Measurable results, not fluff.',
    description: 'We help startups scale cleanly.',
    ctaLabel: 'Book a Strategy Call',
    ctaUrl: '#contact',
    contactEmail: 'hello@zoikoapp.com',
    sections: [
      { kind: 'card', title: 'Growth & Marketing', body: 'Clear positioning.', icon: 'spark' },
      { kind: 'social_links', title: 'Follow Us', body: 'linkedin|https://linkedin.com/in/paws\ninstagram|https://instagram.com/paws', icon: 'spark', placement: 'after_contact' },
    ],
    chrome: defaultStarterChrome('business'),
    ...over,
  });

describe('header and footer custom inner content', () => {
  it('supports custom header menuLinks, buttonLabel, and buttonUrl', () => {
    const c = basePage({
      chrome: {
        ...defaultStarterChrome('business'),
        header: {
          layout: 'left',
          sticky: true,
          menu: true,
          menuLinks: [
            { label: 'Work', href: '#work' },
            { label: 'Pricing', href: '#pricing' },
          ],
          button: true,
          buttonLabel: 'Start Now',
          buttonUrl: 'https://example.com/start',
        },
      },
    });
    const model = starterChromeModel(c)!;
    expect(model.header.menu).toEqual([
      { label: 'Work', href: '#work' },
      { label: 'Pricing', href: '#pricing' },
    ]);
    expect(model.header.button).toEqual({ label: 'Start Now', url: 'https://example.com/start' });

    const html = renderStarterPageHtml(c, 'zoikoapp.com', { year: 2026 });
    expect(html).toContain('<a href="#work">Work</a><a href="#pricing">Pricing</a>');
    expect(html).toContain('href="https://example.com/start"');
    expect(html).toContain('>Start Now</a>');
  });

  it('supports custom footer headings, links, contact details, and copyright', () => {
    const c = basePage({
      intake: {
        version: 1,
        answers: [],
        contact: { phone: '+1 555 222 3333', address: '10 Downing St', hours: 'Mon-Fri 9-5' },
      },
      chrome: {
        ...defaultStarterChrome('business'),
        footer: {
          layout: 'dark',
          about: 'Bespoke advisory',
          links: true,
          exploreTitle: 'Navigate',
          customLinks: [{ label: 'FAQ', href: '#faq' }],
          contact: true,
          contactTitle: 'Reach Us',
          social: true,
          followTitle: 'Connect',
          copyright: '© 2026 Paws Consulting Ltd.',
        },
      },
    });
    const model = starterChromeModel(c)!;
    expect(model.footer.exploreTitle).toBe('Navigate');
    expect(model.footer.contactTitle).toBe('Reach Us');
    expect(model.footer.followTitle).toBe('Connect');
    expect(model.footer.links).toEqual([{ label: 'FAQ', href: '#faq' }]);
    expect(model.footer.copyright).toBe('© 2026 Paws Consulting Ltd.');

    const html = renderStarterPageHtml(c, 'zoikoapp.com', { year: 2026 });
    expect(html).toContain('<h4>Navigate</h4>');
    expect(html).toContain('<a href="#faq">FAQ</a>');
    expect(html).toContain('<h4>Reach Us</h4>');
    expect(html).toContain('+1 555 222 3333');
    expect(html).toContain('<h4>Connect</h4>');
    expect(html).toContain('© 2026 Paws Consulting Ltd.');
  });

  it('rejects angle brackets in custom chrome links and headings', () => {
    const bad = StarterChromeSchema.safeParse({
      version: 1,
      header: {
        layout: 'left',
        sticky: false,
        menu: true,
        menuLinks: [{ label: '<script>', href: '#home' }],
        button: true,
      },
      footer: { layout: 'columns', about: '', links: true, contact: true, social: true, followTitle: '<b>Hi</b>' },
    });
    expect(bad.success).toBe(false);
  });
});

describe('outer & inner container styles, width/height, and delete/hide', () => {
  it('merges dark footer variables and footerSection styles into one style attribute', () => {
    const c = basePage({
      styles: {
        headerSection: { bgColor: 'linear-gradient(135deg, #ffffff, #f0fdf4)', paddingTopPx: 12, paddingBottomPx: 12 },
        footerSection: { color: '#f8fafc', paddingTopPx: 48, marginTopPx: 24 },
      },
    });
    const html = renderStarterPageHtml(c, 'zoikoapp.com', { year: 2026 });
    expect(html).toContain('data-sb="headerSection"');
    expect(html).toContain('background-image:linear-gradient(135deg, #ffffff, #f0fdf4)');
    expect(html).toContain('data-sb="footerSection"');
    expect(html).toMatch(/<footer class="zf-cols zf-dark" data-sb="footerSection" style="[^"]*--zf-bg:[^"]*padding-top:48px;margin-top:24px;color:#f8fafc"/);
  });

  it('applies independent styles, alignment, width, and height to footer inner containers', () => {
    const c = basePage({
      styles: {
        'footer-follow': { align: 'center', boxWidthPx: 340, boxHeightPx: 140, paddingLeftPx: 16 },
        'footer-explore': { boxWidthPx: 520, color: '#a3e635' },
      },
    });
    const html = renderStarterPageHtml(c, 'zoikoapp.com', { year: 2026 });
    expect(html).toContain('data-sb="footer-follow"');
    expect(html).toContain('text-align:center');
    expect(html).toContain('width:340px;max-width:100%;flex:0 0 auto');
    expect(html).toContain('height:140px;overflow:auto');
    expect(html).toContain('width:520px;max-width:100%;flex:0 0 auto;grid-column:1 / -1');
    expect(html).toContain('.zf-grid{display:flex;flex-wrap:wrap;gap:28px}');
    expect(html).toContain('@media (max-width:640px){.zf-grid{flex-direction:column}');
  });

  it('omits hidden outer sections when deleted', () => {
    const c = basePage({
      styles: {
        headerSection: { hidden: true },
        heroSection: { hidden: true },
        contactSection: { hidden: true },
        footerSection: { hidden: true },
      },
    });
    const html = renderStarterPageHtml(c, 'zoikoapp.com', { year: 2026 });
    expect(html).not.toContain('<header');
    expect(html).not.toContain('class="hero');
    expect(html).not.toContain('id="contact"');
    expect(html).not.toContain('<footer');
  });

  it('saves and publishes custom header, footer, and inner container styles cleanly', async () => {
    const store = new MemoryStore();
    await store.ensureAccount({ accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST' });
    const registrar = new FakeRegistrarAdapter();
    const dns = new DomainDnsService(store, registrar, undefined, { forwardingIpv4: '203.0.113.10' });
    const domains = new DomainService(store, registrar);
    const forwarding = new ForwardingService(store, dns, { forwardingIpv4: '203.0.113.10', appUrl: 'https://app.zoiko.test' });
    const pages = new StarterPageService(store, forwarding);
    const app = buildApp(domains, new AuthService(store, { exposeDevPreviewOtp: true }), { domainDnsService: dns, store, registrar, forwardingService: forwarding });

    const email = 'builder-qa@example.com';
    const signup = await app.inject({
      method: 'POST',
      url: '/v1/auth/signup',
      payload: {
        account: { firstName: 'B', lastName: 'QA', email, password: 'StrongPassword1!' },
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

    const u = (await store.findUserByEmail(email))!;
    const actor = { userId: u.userId, tenantId: u.tenantId, email, displayName: 'Owner' } as AuthUser;
    const { operation } = await domains.register({
      tenantId: u.tenantId, idempotencyKey: 'seed:builder-qa.com', domainName: 'builder-qa.com', years: 1, expectedPriceMinor: 1299, currency: 'USD',
    });

    const draft = basePage({
      styles: {
        'footer-follow': { align: 'center', boxWidthPx: 320, boxHeightPx: 120 },
      },
    });
    await pages.saveDraft(actor, operation.domainId!, draft);
    const pub = await pages.publish(actor, operation.domainId!, { acceptRules: true });
    const publishedHtml = renderStarterPageHtml(pub.page.published!, 'builder-qa.com', { year: 2026 });
    expect(publishedHtml).toContain('data-sb="footer-follow"');
    expect(publishedHtml).toContain('width:320px;max-width:100%;flex:0 0 auto');
  });
});
