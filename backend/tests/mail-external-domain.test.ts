import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { RequestExternalMailDomainSchema, SetMailVerificationCodeSchema } from '@zoiko/shared';
import { buildApp } from '../src/app.js';
import { ExternalMailDomains } from '../src/mail/external-domains.js';
import { FakeMailHost } from '../src/mail/fake-host.js';
import type { MailDnsResolver } from '../src/mail/mail-dns.js';
import { MailService } from '../src/mail/mail-service.js';
import { MemoryMailStore } from '../src/mail/store.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { MemoryStore } from '../src/store/memory.js';

const A = { tenantId: 't-own-a', userId: randomUUID() };
const B = { tenantId: 't-own-b', userId: randomUUID() };
const ADMIN = { tenantId: 't-admin', userId: randomUUID(), email: 'ops@zoiko.test' };
const PASSWORD = 'Str0ng!pass';
const YEAR = new Date(Date.now() + 365 * 864e5).toISOString();
const OP_CODE = 'op-verify-3f9a1c';
const DOMAIN = 'godaddy-shop.com';

function setup() {
  const store = new MemoryStore();
  const mailStore = new MemoryMailStore();
  const host = new FakeMailHost();
  const txt = new Map<string, string[][]>();
  const resolver: MailDnsResolver = {
    resolveMx: async () => [],
    resolveCname: async () => [],
    resolveTxt: async (h) => {
      const hit = txt.get(h);
      if (!hit) throw Object.assign(new Error('no data'), { code: 'ENODATA' });
      return hit;
    },
  };
  let clock = Date.now();
  const mail = new MailService(mailStore, store, host, undefined, resolver);
  const own = new ExternalMailDomains(mailStore, store, mail, resolver, () => new Date(clock));
  const publish = (fqdn: string, value: string) => txt.set(fqdn, [...(txt.get(fqdn) ?? []), [value]]);
  const advance = (ms: number) => {
    clock += ms;
  };
  return { store, mailStore, host, mail, own, txt, publish, advance, resolver };
}

describe('own domains: proving ownership', () => {
  it('gives each request its own Zoiko record and creates nothing at the provider', async () => {
    const { own, host } = setup();
    const d = await own.request(A, DOMAIN);
    expect(d.stage).toBe('OWNERSHIP');
    expect(d.ownershipRecord).toMatchObject({ type: 'TXT', name: '_zoiko-verify', fqdn: `_zoiko-verify.${DOMAIN}` });
    expect(d.ownershipRecord.value).toMatch(/^zoiko-verify=[0-9a-f]{32}$/);
    expect(d.mailDomainId).toBeNull();
    expect(host.domains.size).toBe(0);
    // Asking again returns the same request (same token).
    expect((await own.request(A, DOMAIN)).ownershipRecord.value).toBe(d.ownershipRecord.value);
  });

  it('does not let an unverified request block the real owner: first to prove wins', async () => {
    const { own, publish } = setup();
    const squatter = await own.request(B, DOMAIN);
    const owner = await own.request(A, DOMAIN);
    expect(owner.ownershipRecord.value).not.toBe(squatter.ownershipRecord.value);

    // Only the owner can publish its token.
    publish(owner.ownershipRecord.fqdn, owner.ownershipRecord.value!);
    expect((await own.check(B, squatter.claimId)).stage).toBe('OWNERSHIP');
    const verified = await own.check(A, owner.claimId);
    expect(verified.stage).toBe('ACTIVATION');
    expect(verified.mailStatus).toBe('PENDING_VERIFICATION');

    // The other request is closed.
    const closed = (await own.list(B.tenantId))[0]!;
    expect(closed.stage).toBe('CLOSED');
    expect(closed.closedReason).toMatch(/proved ownership first/);
  });

  it('never moves a domain away from the account using it (conflict for support)', async () => {
    const { own, publish } = setup();
    const first = await own.request(A, DOMAIN);
    publish(first.ownershipRecord.fqdn, first.ownershipRecord.value!);
    await own.check(A, first.claimId);

    const second = await own.request(B, DOMAIN);
    publish(second.ownershipRecord.fqdn, second.ownershipRecord.value!);
    const res = await own.check(B, second.claimId);
    expect(res.stage).toBe('CONFLICT');
    expect((await own.get(A.tenantId, first.claimId)).stage).toBe('ACTIVATION');
  });

  it("hides one account's domains from another", async () => {
    const { own } = setup();
    const d = await own.request(A, DOMAIN);
    await expect(own.get(B.tenantId, d.claimId)).rejects.toMatchObject({ code: 'OWN_DOMAIN_NOT_FOUND' });
    await expect(own.check(B, d.claimId)).rejects.toMatchObject({ code: 'OWN_DOMAIN_NOT_FOUND' });
    await expect(own.remove(B, d.claimId)).rejects.toMatchObject({ code: 'OWN_DOMAIN_NOT_FOUND' });
    expect(await own.list(B.tenantId)).toEqual([]);
  });

  it('keeps domains registered with us out of this flow', async () => {
    const { own, store } = setup();
    for (const [tenantId, name] of [
      [A.tenantId, 'ours.com'],
      [B.tenantId, 'theirs.com'],
    ] as const) {
      const domainId = randomUUID();
      store.domains.set(domainId, {
        domainId,
        tenantId,
        nameALabel: name,
        nameULabel: name,
        lifecycleState: 'ACTIVE',
        expiresAt: YEAR,
        sponsorId: null,
        accountId: null,
        epoch: null,
        autoRenew: true,
        registrarLock: true,
        dnssecEnabled: false,
        privacyEnabled: false,
      });
    }
    await expect(own.request(A, 'ours.com')).rejects.toMatchObject({ code: 'DOMAIN_REGISTERED_HERE' });
    await expect(own.request(A, 'theirs.com')).rejects.toMatchObject({ code: 'MAIL_DOMAIN_TAKEN' });
  });
});

describe('own domains: activation and mailboxes', () => {
  async function proved() {
    const ctx = setup();
    const d = await ctx.own.request(A, DOMAIN);
    ctx.publish(d.ownershipRecord.fqdn, d.ownershipRecord.value!);
    return { ...ctx, d: await ctx.own.check(A, d.claimId) };
  }

  it('blocks mailboxes until our team has activated the domain', async () => {
    const { mail, own, d, host, publish } = await proved();
    await mail.grantSeats(A, { planCode: 'business', seats: 1, interval: 'MONTH', periodEnd: YEAR });
    const box = { mailDomainId: d.mailDomainId!, localPart: 'ada', displayName: 'Ada', password: PASSWORD };
    await expect(mail.createMailbox(A, box)).rejects.toMatchObject({ code: 'MAIL_DOMAIN_NOT_VERIFIED' });
    await expect(mail.createForward(A, { mailDomainId: d.mailDomainId!, localPart: 'x', targets: ['a@b.com'] })).rejects.toMatchObject({
      code: 'MAIL_DOMAIN_NOT_VERIFIED',
    });

    await expect(own.adminActivate(ADMIN, d.claimId)).rejects.toMatchObject({ code: 'MAIL_VERIFICATION_CODE_MISSING' });
    const withCode = await own.adminSetActivationCode(ADMIN, d.claimId, OP_CODE);
    expect(withCode.activationRecord).toMatchObject({ name: '_openprovider-domain-verification', value: OP_CODE });
    expect(withCode.activationFound).toBe(false);
    await expect(own.adminActivate(ADMIN, d.claimId)).rejects.toMatchObject({ code: 'MAIL_VERIFICATION_TXT_MISSING' });
    expect(host.domains.size).toBe(0);

    publish(withCode.activationRecord!.fqdn, OP_CODE);
    const active = await own.adminActivate(ADMIN, d.claimId);
    expect(active.stage).toBe('DNS');
    expect([...host.domains.values()]).toEqual([DOMAIN]);
    expect((await mail.createMailbox(A, box)).address).toBe(`ada@${DOMAIN}`);
    expect((await own.get(A.tenantId, d.claimId)).mailboxCount).toBe(1);

    // Mailboxes exist: the domain cannot be removed until they are deleted.
    await expect(own.remove(A, d.claimId)).rejects.toMatchObject({ code: 'MAIL_DOMAIN_IN_USE' });
  });

  it('emails the customer when an admin activates the domain', async () => {
    const ctx = setup();
    const user = await ctx.store.createUser({
      tenantId: A.tenantId,
      customerId: 'C-1',
      email: 'owner@customer.test',
      passwordHash: 'x',
      displayName: 'Owner One',
    } as Parameters<typeof ctx.store.createUser>[0]);
    const actor = { tenantId: A.tenantId, userId: user.userId };
    const notices: Array<{ to: string; heading: string }> = [];
    const own = new ExternalMailDomains(ctx.mailStore, ctx.store, ctx.mail, ctx.resolver, () => new Date(), {
      sendMailPlanNoticeEmail: async (m) => {
        notices.push({ to: m.to, heading: m.heading });
      },
    });

    const req = await own.request(actor, DOMAIN);
    ctx.publish(req.ownershipRecord.fqdn, req.ownershipRecord.value!);
    const d = await own.check(actor, req.claimId);
    await own.adminSetActivationCode(ADMIN, d.claimId, OP_CODE);
    ctx.publish(`_openprovider-domain-verification.${DOMAIN}`, OP_CODE);
    await own.adminActivate(ADMIN, d.claimId);

    expect(notices).toEqual([{ to: 'owner@customer.test', heading: `Email is now active for ${DOMAIN}` }]);
  });

  it('removing an unused domain removes its email too', async () => {
    const { own, mail, d } = await proved();
    await own.remove(A, d.claimId);
    expect(await own.list(A.tenantId)).toEqual([]);
    expect(await mail.findMailDomain(d.mailDomainId!)).toBeNull();
  });
});

describe('own domains: background checks', () => {
  it('verifies by itself, expires stale requests and flags a removed record', async () => {
    const { own, publish, txt, advance } = setup();
    const a = await own.request(A, DOMAIN);
    const stale = await own.request(B, 'forgotten.com');

    publish(a.ownershipRecord.fqdn, a.ownershipRecord.value!);
    expect((await own.runChecks()).verified).toBe(1);
    expect((await own.get(A.tenantId, a.claimId)).stage).toBe('ACTIVATION');

    advance(31 * 864e5);
    txt.delete(a.ownershipRecord.fqdn);
    const r = await own.runChecks();
    expect(r.expired).toBe(1);
    expect(r.lost).toBe(1);
    expect((await own.list(B.tenantId)).find((x) => x.claimId === stale.claimId)?.stage).toBe('CLOSED');
    expect((await own.get(A.tenantId, a.claimId)).ownershipOk).toBe(false);
    await expect(own.adminActivate(ADMIN, a.claimId)).rejects.toMatchObject({ code: 'OWNERSHIP_LOST' });
  });
});

describe('own domains: validation', () => {
  it('validates domain names and codes', () => {
    const name = (v: string) => RequestExternalMailDomainSchema.safeParse({ domainName: v });
    expect(name('https://www.Example.co.uk/').data?.domainName).toBe('example.co.uk');
    expect(name('xn--bcher-kva.de').success).toBe(true);
    expect(name('localhost').success).toBe(false);
    expect(name('bad_domain.com').success).toBe(false);
    expect(name('-bad.com').success).toBe(false);
    const code = (v: string) => SetMailVerificationCodeSchema.safeParse({ code: v }).success;
    expect(code('abc123-XYZ')).toBe(true);
    expect(code('"abc123"')).toBe(false);
    expect(code('abc 123')).toBe(false);
  });
});

async function signUp(app: ReturnType<typeof buildApp>, email: string, phoneNumber: string): Promise<{ cookie: string; userId: string }> {
  const signup = await app.inject({
    method: 'POST',
    url: '/v1/auth/signup',
    payload: {
      account: { firstName: 'Test', lastName: 'User', email, password: 'Password123!' },
      profile: {
        accountType: 'personal',
        country: 'US',
        phoneCountryCode: 'US',
        phoneDialCode: '+1',
        phoneNumber,
        addressLine1: '100 Main St',
        city: 'Austin',
        stateRegion: 'TX',
        postalCode: '78701',
        acceptedTerms: true,
      },
    },
  });
  const { devPreviewCode } = signup.json<{ devPreviewCode: string }>();
  const verify = await app.inject({ method: 'POST', url: '/v1/auth/signup/verify-otp', payload: { email, code: devPreviewCode } });
  const raw = verify.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
  const cookie = list.find((c) => c.startsWith('zoiko_session='))!.split(';')[0]!;
  await app.inject({ method: 'POST', url: '/v1/auth/signup/complete', headers: { cookie }, payload: { twoFactorEnabled: false } });
  return { cookie, userId: verify.json<{ user: { userId: string } }>().user.userId };
}

describe('own domain routes', () => {
  it('customer proves ownership, support activates with the customer ID shown, finance is refused', async () => {
    const { store, mail, own, publish } = setup();
    const app = buildApp(new DomainService(store, new FakeRegistrarAdapter()), new AuthService(store, { exposeDevPreviewOtp: true }), {
      store,
      mailService: mail,
      externalMailDomains: own,
      allowedOrigins: ['http://localhost:3001'],
    });
    const customer = await signUp(app, 'owner@shop.test', '5125550101');
    const support = await signUp(app, 'support@zoiko.test', '5125550102');
    const finance = await signUp(app, 'finance@zoiko.test', '5125550103');
    const other = await signUp(app, 'other@shop.test', '5125550104');
    for (const [u, role] of [
      [support, 'support'],
      [finance, 'finance'],
    ] as const) {
      await store.updateUser(u.userId, { role: 'admin' });
      await store.setAdminRole(u.userId, role);
    }

    const req = await app.inject({
      method: 'POST',
      url: '/v1/mail/own-domains',
      headers: { cookie: customer.cookie },
      payload: { domainName: 'https://www.Route-Shop.com/' },
    });
    expect(req.statusCode).toBe(201);
    const d = req.json<{ domain: { claimId: string; domainName: string; ownershipRecord: { fqdn: string; value: string } } }>().domain;
    expect(d.domainName).toBe('route-shop.com');

    expect((await app.inject({ method: 'GET', url: `/v1/mail/own-domains/${d.claimId}`, headers: { cookie: other.cookie } })).statusCode).toBe(404);

    publish(d.ownershipRecord.fqdn, d.ownershipRecord.value);
    const checked = await app.inject({ method: 'POST', url: `/v1/mail/own-domains/${d.claimId}/check`, headers: { cookie: customer.cookie } });
    expect(checked.json()).toMatchObject({ domain: { stage: 'ACTIVATION' } });

    expect((await app.inject({ method: 'GET', url: '/v1/admin/mail/own-domains', headers: { cookie: customer.cookie } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/v1/admin/mail/own-domains', headers: { cookie: finance.cookie } })).statusCode).toBe(403);
    const list = await app.inject({ method: 'GET', url: '/v1/admin/mail/own-domains', headers: { cookie: support.cookie } });
    expect(list.statusCode).toBe(200);
    const row = list.json<{ domains: Array<{ claimId: string; customer: { customerId: string; email: string } | null }> }>().domains[0]!;
    expect(row.customer?.email).toBe('owner@shop.test');
    expect(row.customer?.customerId).toBe((await store.findUserById(customer.userId))!.customerId);

    const bad = await app.inject({
      method: 'PUT',
      url: `/v1/admin/mail/own-domains/${d.claimId}/activation-code`,
      headers: { cookie: support.cookie },
      payload: { code: '"quoted value"' },
    });
    expect(bad.statusCode).toBe(422);
    const code = await app.inject({
      method: 'PUT',
      url: `/v1/admin/mail/own-domains/${d.claimId}/activation-code`,
      headers: { cookie: support.cookie },
      payload: { code: OP_CODE },
    });
    expect(code.statusCode).toBe(200);
    publish(`_openprovider-domain-verification.route-shop.com`, OP_CODE);
    const ok = await app.inject({ method: 'POST', url: `/v1/admin/mail/own-domains/${d.claimId}/activate`, headers: { cookie: support.cookie } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ domain: { stage: 'DNS', mailStatus: 'PENDING_DNS' } });
  });
});
