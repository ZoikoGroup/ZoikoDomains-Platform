import type { AuthUser } from '@zoiko/shared';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { buildForwardingApp } from '../src/forwarding-app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { EmailService, type EmailSendPayload } from '../src/services/email-service.js';
import { ForwardingService } from '../src/services/forwarding-service.js';
import { SiteContactService } from '../src/services/site-contact-form.js';
import { renderStarterPageHtml } from '../src/services/starter-page-renderer.js';
import { makePublishedSiteProvider, StarterPageService } from '../src/services/starter-page-service.js';
import { MemoryStore } from '../src/store/memory.js';

const IP = '203.0.113.10';
const HOST = 'contact-me.com';
const OWNER_EMAIL = 'owner@example.com';
const page = (extra: Record<string, unknown> = {}) => ({
  category: 'business', siteTitle: 'Fresh Bakes', headline: 'Welcome', ctaLabel: 'Book now', contactForm: true, ...extra,
});

async function harness(opts: { withContact?: boolean } = {}) {
  const store = new MemoryStore();
  await store.ensureAccount({ accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST' });
  const registrar = new FakeRegistrarAdapter();
  const dns = new DomainDnsService(store, registrar, undefined, { forwardingIpv4: IP });
  const domains = new DomainService(store, registrar);
  const forwarding = new ForwardingService(store, dns, {
    forwardingIpv4: IP, appUrl: 'https://app.zoiko.test',
    publishedSite: makePublishedSiteProvider(store, (c, n) => renderStarterPageHtml(c, n, { reportUrl: 'https://app.zoiko.test/abuse' })),
  });
  const pages = new StarterPageService(store, forwarding);
  const auth = new AuthService(store, { exposeDevPreviewOtp: true });
  const app = buildApp(domains, auth, { domainDnsService: dns, store, registrar, forwardingService: forwarding, starterPageService: pages });

  const sent: EmailSendPayload[] = [];
  const email = new EmailService(store, {
    from: 'Zoiko <no-reply@zoiko.test>', replyTo: 'support@zoiko.test', appUrl: 'https://app.zoiko.test',
    transport: { send: async (p) => { sent.push(p); return { id: 'm1' }; } },
  });
  let clock = Date.now();
  const contact = new SiteContactService(store, forwarding, email, { secret: 'x'.repeat(40), reportUrl: 'https://app.zoiko.test/abuse', now: () => clock });
  const web = buildForwardingApp(forwarding, opts.withContact === false ? {} : { contact });

  const signup = await app.inject({
    method: 'POST', url: '/v1/auth/signup',
    payload: {
      account: { firstName: 'O', lastName: 'W', email: OWNER_EMAIL, password: 'StrongPassword1!' },
      profile: {
        accountType: 'personal', country: 'US', phoneCountryCode: 'US', phoneDialCode: '+1', phoneNumber: '4155551234',
        addressLine1: '100 Market St', city: 'San Francisco', stateRegion: 'CA', postalCode: '94105', acceptedTerms: true,
      },
    },
  });
  const { devPreviewCode } = signup.json() as { devPreviewCode: string };
  const verify = await app.inject({ method: 'POST', url: '/v1/auth/signup/verify-otp', payload: { email: OWNER_EMAIL, code: devPreviewCode } });
  const raw = verify.headers['set-cookie'];
  const cookie = (Array.isArray(raw) ? raw[0]! : String(raw)).split(';')[0]!;
  await app.inject({ method: 'POST', url: '/v1/auth/signup/complete', headers: { cookie }, payload: { twoFactorEnabled: false } });
  const user = (await store.findUserByEmail(OWNER_EMAIL))!;
  const actor = { userId: user.userId, tenantId: user.tenantId, email: OWNER_EMAIL, displayName: 'O W' } as AuthUser;
  const { operation } = await domains.register({
    tenantId: user.tenantId, idempotencyKey: `seed:${HOST}`, domainName: HOST, years: 1, expectedPriceMinor: 1299, currency: 'USD',
  });
  const domainId = operation.domainId!;

  const visit = (host = HOST) => web.inject({ method: 'GET', url: '/', headers: { host } });
  const tokenFrom = (html: string) => /name="t" value="([^"]+)"/.exec(html)?.[1] ?? '';
  const post = (fields: Record<string, string>, h: { host?: string; ip?: string; origin?: string } = {}) =>
    web.inject({
      method: 'POST', url: '/_zoiko/contact',
      headers: {
        host: h.host ?? HOST, 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': h.ip ?? '198.51.100.1',
        ...(h.origin ? { origin: h.origin } : {}),
      },
      payload: new URLSearchParams(fields).toString(),
    });
  /** Serve the page, let a few seconds pass (a person filling in a form), and send it. */
  const fillAndSend = async (fields: Record<string, string> = {}, h: { host?: string; ip?: string; origin?: string; wait?: number } = {}) => {
    const t = tokenFrom((await visit(h.host)).body);
    clock += (h.wait ?? 10) * 1000;
    return post({ name: 'Sam Visitor', email: 'sam@visitor.test', message: 'Hello, do you deliver on Sundays?', t, ...fields }, h);
  };
  const publish = async (content = page()) => {
    await pages.saveDraft(actor, domainId, content);
    await pages.publish(actor, domainId, { acceptRules: true });
  };
  return { store, pages, actor, domainId, visit, post, fillAndSend, publish, sent, forwardingClear: () => forwarding.clearCache(), tick: (s: number) => { clock += s * 1000; }, tokenFrom };
}

describe('the form on the page', () => {
  it('appears only when the owner switched it on, and only then may the page submit to itself', async () => {
    const h = await harness();
    await h.publish(page());
    const withForm = await h.visit();
    expect(withForm.body).toContain('action="/_zoiko/contact"');
    expect(withForm.body).toContain('name="website"'); // the trap field
    expect(withForm.body).not.toContain('__ZD_CONTACT_TOKEN__');
    expect(h.tokenFrom(withForm.body).length).toBeGreaterThan(10);
    expect(String(withForm.headers['content-security-policy'])).toContain("form-action 'self'");

    await h.publish(page({ contactForm: false, headline: 'No form' }));
    const without = await h.visit(); // publishing clears the host cache
    expect(without.body).not.toContain('/_zoiko/contact');
    expect(String(without.headers['content-security-policy'])).toContain("form-action 'none'");
  });

  it('gives every request its own signed token', async () => {
    const h = await harness();
    await h.publish();
    const a = h.tokenFrom((await h.visit()).body);
    h.tick(5);
    const b = h.tokenFrom((await h.visit()).body);
    expect(a).not.toBe(b);
  });
});

describe('sending a message', () => {
  it('emails the account owner, with the visitor as reply-to, and thanks the visitor', async () => {
    const h = await harness();
    await h.publish(page({ contactEmail: 'someone-else@example.com' }));
    const res = await h.fillAndSend();
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Message sent');
    expect(res.headers['x-robots-tag']).toBe('noindex');
    expect(h.sent).toHaveLength(1);
    const mail = h.sent[0]!;
    expect(mail.to).toBe(OWNER_EMAIL); // the verified account email, not the address written on the page
    expect(mail.replyTo).toBe('sam@visitor.test');
    expect(mail.from).toContain('no-reply@zoiko.test'); // the visitor is never the sender
    expect(mail.subject).toBe('New message from your website contact-me.com');
    expect(mail.text).toContain('do you deliver on Sundays?');
    expect(mail.html).toContain('do you deliver on Sundays?');
  });

  it('escapes what the visitor typed', async () => {
    const h = await harness();
    await h.publish();
    await h.fillAndSend({ message: '<script>alert(1)</script> hello there friend', name: '<b>Bob</b>' });
    expect(h.sent[0]!.html).not.toContain('<script>alert(1)</script>');
    expect(h.sent[0]!.html).toContain('&lt;script&gt;');
    expect(h.sent[0]!.html).not.toContain('<b>Bob</b>');
  });

  it('cannot be used to add email headers or to write to someone else', async () => {
    const h = await harness();
    await h.publish();
    const named = await h.fillAndSend({ name: 'Bob\r\nBcc: victim@example.com' });
    expect(named.statusCode).toBe(200);
    expect(h.sent[0]!.replyTo).toBe('sam@visitor.test');
    expect(h.sent[0]!.text.split('\n').some((l) => l.startsWith('Bcc:'))).toBe(false);
    expect(h.sent[0]!.to).toBe(OWNER_EMAIL);

    const mailbox = await h.fillAndSend({ email: 'sam@visitor.test\r\nBcc: victim@example.com' }, { ip: '198.51.100.2' });
    expect(mailbox.statusCode).toBe(422);
    const many = await h.fillAndSend({ email: 'a@b.test, c@d.test' }, { ip: '198.51.100.3' });
    expect(many.statusCode).toBe(422);
    expect(h.sent).toHaveLength(1);
  });

  it('refuses a missing or invalid name, email or message, and too many links', async () => {
    const h = await harness();
    await h.publish();
    const bad: Array<Record<string, string>> = [
      { name: '' }, { email: 'not-an-email' }, { message: 'too short' }, { message: 'x'.repeat(2001) },
      { message: 'see http://a.test and http://b.test and http://c.test for more info' },
    ];
    let n = 0;
    for (const fields of bad) {
      const res = await h.fillAndSend(fields, { ip: `198.51.100.${10 + n++}` });
      expect(res.statusCode).toBe(422);
    }
    expect(h.sent).toHaveLength(0);
  });
});

describe('spam protection', () => {
  it('quietly drops a form whose hidden trap field is filled in', async () => {
    const h = await harness();
    await h.publish();
    const res = await h.fillAndSend({ website: 'http://spam.test' });
    expect(res.statusCode).toBe(200); // the program believes it worked
    expect(h.sent).toHaveLength(0);
  });

  it('refuses a form sent too fast, one that is forged, from another website, or out of date', async () => {
    const h = await harness();
    await h.publish();
    const t = h.tokenFrom((await h.visit()).body);
    const fields = { name: 'Sam', email: 'sam@visitor.test', message: 'Hello there, quick question' };

    expect((await h.post({ ...fields, t })).statusCode).toBe(400); // no time passed: a program
    h.tick(10);
    expect((await h.post({ ...fields, t: t + 'x' }, { ip: '198.51.100.20' })).statusCode).toBe(400); // tampered
    expect((await h.post({ ...fields }, { ip: '198.51.100.21' })).statusCode).toBe(400); // no token
    expect((await h.post({ ...fields, t: 'abc.def' }, { ip: '198.51.100.22' })).statusCode).toBe(400);
    h.tick(25 * 3600);
    expect((await h.post({ ...fields, t }, { ip: '198.51.100.23' })).statusCode).toBe(400); // over a day old
    expect(h.sent).toHaveLength(0);
  });

  it('a token for one website does not work on another', async () => {
    const h = await harness();
    await h.publish();
    const t = h.tokenFrom((await h.visit()).body);
    h.tick(10);
    const res = await h.post({ name: 'Sam', email: 'sam@visitor.test', message: 'Hello there, quick question', t }, { host: 'other-site.com' });
    expect(res.statusCode).toBe(404);
    expect(h.sent).toHaveLength(0);
  });

  it('limits one visitor to 3 messages in 10 minutes, and each website to 30 a day', async () => {
    const h = await harness();
    await h.publish();
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) codes.push((await h.fillAndSend({}, { wait: 1 + 3 })).statusCode);
    expect(codes).toEqual([200, 200, 200, 429]);
    expect(h.sent).toHaveLength(3);

    // Other visitors are not affected, until the website's own daily limit.
    let ok = 0;
    let last = 0;
    for (let i = 0; i < 40; i++) {
      const res = await h.fillAndSend({}, { ip: `192.0.2.${i + 1}`, wait: 4 });
      last = res.statusCode;
      if (res.statusCode === 200) ok++;
    }
    expect(ok).toBe(27); // 3 already sent + 27 = 30 for the day
    expect(last).toBe(429);
    expect(h.sent).toHaveLength(30);
  });

  it('refuses a form posted from another website', async () => {
    const h = await harness();
    await h.publish();
    const bad = await h.fillAndSend({}, { origin: 'https://evil.example' });
    expect(bad.statusCode).toBe(403);
    const same = await h.fillAndSend({}, { origin: `https://${HOST}`, ip: '198.51.100.40' });
    expect(same.statusCode).toBe(200);
    const www = await h.fillAndSend({}, { origin: `https://www.${HOST}`, ip: '198.51.100.41' });
    expect(www.statusCode).toBe(200);
    expect(h.sent).toHaveLength(2);
  });
});

describe('when a website cannot take messages', () => {
  it('refuses when the form was switched off, the site is unpublished, suspended or on hold', async () => {
    const h = await harness();
    await h.publish();
    const t = h.tokenFrom((await h.visit()).body);
    h.tick(10);
    const send = (ip: string) => h.post({ name: 'Sam', email: 'sam@visitor.test', message: 'Hello there, quick question', t }, { ip });

    await h.pages.suspend('admin@example.com', h.domainId, 'Report 1');
    expect((await send('198.51.100.50')).statusCode).toBe(404);
    await h.pages.restore('admin@example.com', h.domainId);

    await h.store.updateDomainSettings(h.actor.tenantId, h.domainId, { holdType: 'CLIENT_HOLD' } as never);
    h.forwardingClear();
    expect((await send('198.51.100.51')).statusCode).toBe(404);
    await h.store.updateDomainSettings(h.actor.tenantId, h.domainId, { holdType: null } as never);
    h.forwardingClear();

    await h.pages.unpublish(h.actor, h.domainId);
    expect((await send('198.51.100.52')).statusCode).toBe(404);

    await h.publish(page({ contactForm: false }));
    expect((await send('198.51.100.53')).statusCode).toBe(404);
    expect(h.sent).toHaveLength(0);
  });

  it('answers 404 when the public server has no contact service', async () => {
    const h = await harness({ withContact: false });
    await h.publish();
    const res = await h.post({ name: 'Sam', email: 'sam@visitor.test', message: 'Hello there, quick question', t: 'a.b' });
    expect(res.statusCode).toBe(404);
  });
});
