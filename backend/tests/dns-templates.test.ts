import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { mergeSpf, planTemplate } from '../src/domain/dns-templates.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { MemoryStore } from '../src/store/memory.js';
import type { DnsRecordDto } from '@zoiko/shared';

async function harness() {
  const store = new MemoryStore();
  await store.ensureAccount({
    accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST',
  });
  const registrar = new FakeRegistrarAdapter();
  const dns = new DomainDnsService(store, registrar);
  const app = buildApp(new DomainService(store, registrar), new AuthService(store, { exposeDevPreviewOtp: true }), {
    domainDnsService: dns, store, registrar,
  });
  return { app, store };
}
type H = Awaited<ReturnType<typeof harness>>;

async function owner(h: H, email: string, domainName: string) {
  const signup = await h.app.inject({
    method: 'POST', url: '/v1/auth/signup',
    payload: {
      account: { firstName: 'Test', lastName: 'User', email, password: 'StrongPassword1!' },
      profile: {
        accountType: 'business', companyName: 'Zoiko', country: 'US', phoneCountryCode: 'US', phoneDialCode: '+1',
        phoneNumber: '4155551234', addressLine1: '100 Market St', city: 'San Francisco', stateRegion: 'CA',
        postalCode: '94105', acceptedTerms: true,
      },
    },
  });
  const { devPreviewCode } = signup.json() as { devPreviewCode: string };
  const verify = await h.app.inject({ method: 'POST', url: '/v1/auth/signup/verify-otp', payload: { email, code: devPreviewCode } });
  const raw = verify.headers['set-cookie'];
  const cookie = (Array.isArray(raw) ? raw[0]! : String(raw)).split(';')[0]!;
  const userId = (verify.json() as { user: { userId: string } }).user.userId;
  await h.app.inject({ method: 'POST', url: '/v1/auth/signup/complete', headers: { cookie }, payload: { twoFactorEnabled: false } });
  const q = (await h.app.inject({ method: 'POST', url: '/v1/quotes', headers: { cookie }, payload: { domainName } })).json().quote;
  const order = await h.app.inject({
    method: 'POST', url: '/v1/orders', headers: { cookie, 'idempotency-key': `reg-${domainName}` },
    payload: { quoteId: q.quoteId, acceptedTerms: true, autoRenew: false },
  });
  const tenantId = (await h.store.findUserById(userId))!.tenantId;
  return { cookie, tenantId, domainId: order.json().order.domainId as string };
}

const addRecord = (h: H, o: { cookie: string; domainId: string }, payload: Record<string, unknown>) =>
  h.app.inject({ method: 'POST', url: `/v1/domains/${o.domainId}/dns/records`, headers: { cookie: o.cookie }, payload: { ttl: 3600, ...payload } });

const apply = (h: H, o: { cookie: string; domainId: string }, id: string, body: Record<string, unknown> = {}) =>
  h.app.inject({ method: 'POST', url: `/v1/domains/${o.domainId}/dns/templates/${id}/apply`, headers: { cookie: o.cookie }, payload: body });

const records = async (h: H, o: { tenantId: string; domainId: string }) =>
  (await h.store.listDnsRecords(o.tenantId, o.domainId)).map((r) => `${r.type} ${r.name} ${r.priority ?? ''} ${r.value}`.replace(/\s+/g, ' ').trim()).sort();

describe('DNS templates', () => {
  it('lists the four templates with their parameters', async () => {
    const h = await harness();
    const o = await owner(h, 't-list@zoiko.test', 'tpl-list.com');
    const res = await h.app.inject({ method: 'GET', url: '/v1/dns/templates', headers: { cookie: o.cookie } });
    expect(res.json().templates.map((t: { id: string }) => t.id)).toEqual(['google-workspace', 'microsoft-365', 'shopify', 'vercel']);
  });

  it('sets up Google Workspace once, and applying again changes nothing', async () => {
    const h = await harness();
    const o = await owner(h, 't-google@zoiko.test', 'tpl-google.com');
    const res = await apply(h, o, 'google-workspace', { params: { verification: 'google-site-verification=abcDEF123_xyz-987' } });
    expect(res.statusCode).toBe(200);
    expect(await records(h, o)).toEqual([
      'MX @ 1 smtp.google.com',
      'TXT @ google-site-verification=abcDEF123_xyz-987',
      'TXT @ v=spf1 include:_spf.google.com ~all',
    ]);
    const again = (await apply(h, o, 'google-workspace', { params: { verification: 'google-site-verification=abcDEF123_xyz-987' } })).json().result;
    expect(again.changes.every((c: { action: string }) => c.action === 'KEEP')).toBe(true);
    expect(await records(h, o)).toHaveLength(3);
    const logs = await h.store.listDomainActivityLogs(o.tenantId, o.domainId);
    expect(logs.filter((l) => l.action === 'DNS_TEMPLATE_APPLIED')).toHaveLength(2);
  });

  it('merges into an existing SPF record instead of adding a second one', async () => {
    const h = await harness();
    const o = await owner(h, 't-spf@zoiko.test', 'tpl-spf.com');
    await addRecord(h, o, { type: 'TXT', name: '@', value: 'v=spf1 include:_spf.zoikodomains.com ~all' });
    const preview = (await h.app.inject({
      method: 'POST', url: `/v1/domains/${o.domainId}/dns/templates/google-workspace/preview`, headers: { cookie: o.cookie }, payload: {},
    })).json().preview;
    expect(preview.needsConfirmation).toBe(false);
    expect((await apply(h, o, 'google-workspace')).statusCode).toBe(200);
    const spf = (await records(h, o)).filter((r) => r.includes('v=spf1'));
    expect(spf).toEqual(['TXT @ v=spf1 include:_spf.zoikodomains.com include:_spf.google.com ~all']);
  });

  it('switching email providers needs confirmation, then replaces the old MX and keeps both SPF includes', async () => {
    const h = await harness();
    const o = await owner(h, 't-ms@zoiko.test', 'tpl-ms.com');
    await apply(h, o, 'google-workspace');
    const params = { mxHost: 'tpl-ms-com.mail.protection.outlook.com', verification: 'MS=ms12345678' };

    const blocked = await apply(h, o, 'microsoft-365', { params });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().title).toBe('DNS_CONFLICT');
    expect(blocked.json().detail).toContain('smtp.google.com');
    expect((await records(h, o)).some((r) => r.includes('smtp.google.com'))).toBe(true);

    expect((await apply(h, o, 'microsoft-365', { params, replaceExisting: true })).statusCode).toBe(200);
    expect(await records(h, o)).toEqual([
      'CNAME autodiscover autodiscover.outlook.com',
      'MX @ 0 tpl-ms-com.mail.protection.outlook.com',
      'TXT @ MS=ms12345678',
      'TXT @ v=spf1 include:_spf.google.com include:spf.protection.outlook.com ~all',
    ]);
  });

  it('rejects parameters that would produce broken records', async () => {
    const h = await harness();
    const o = await owner(h, 't-bad@zoiko.test', 'tpl-bad.com');
    const cases: Array<[string, Record<string, string>, string]> = [
      ['microsoft-365', {}, 'TEMPLATE_PARAM_REQUIRED'],
      ['microsoft-365', { mxHost: 'mail.example.com' }, 'TEMPLATE_PARAM_INVALID'],
      ['microsoft-365', { mxHost: 'x-com.mail.protection.outlook.com', verification: 'ms=123' }, 'TEMPLATE_PARAM_INVALID'],
      ['google-workspace', { verification: 'my-code' }, 'TEMPLATE_PARAM_INVALID'],
      ['vercel', { apexIp: '300.1.1.1' }, 'TEMPLATE_PARAM_INVALID'],
      ['vercel', { wwwTarget: 'evil.example.com' }, 'TEMPLATE_PARAM_INVALID'],
    ];
    for (const [id, params, code] of cases) {
      const res = await apply(h, o, id, { params });
      expect(res.statusCode, `${id} ${JSON.stringify(params)}`).toBe(422);
      expect(res.json().title).toBe(code);
    }
    expect(await records(h, o)).toEqual([]);
    expect((await apply(h, o, 'nope')).statusCode).toBe(404);
  });

  it('Shopify replaces the old website, removes a www redirect and turns off parking, after confirmation', async () => {
    const h = await harness();
    const o = await owner(h, 't-shop@zoiko.test', 'tpl-shop.com');
    await addRecord(h, o, { type: 'A', name: '@', value: '198.51.100.4' });
    await addRecord(h, o, { type: 'MX', name: '@', value: 'mx.mailhost.example', priority: 10 });
    await h.app.inject({
      method: 'POST', url: `/v1/domains/${o.domainId}/redirects`, headers: { cookie: o.cookie },
      payload: { sourceHost: 'www', targetUrl: 'https://old.example', redirectType: 301, forwardPath: false },
    });
    await h.store.setParking(o.tenantId, o.domainId, true);

    const preview = (await h.app.inject({
      method: 'POST', url: `/v1/domains/${o.domainId}/dns/templates/shopify/preview`, headers: { cookie: o.cookie }, payload: {},
    })).json().preview;
    expect(preview).toMatchObject({ needsConfirmation: true, parkingTurnedOff: true, redirectsRemoved: [{ sourceHost: 'www' }] });

    expect((await apply(h, o, 'shopify', { replaceExisting: true })).statusCode).toBe(200);
    expect(await records(h, o)).toEqual([
      'A @ 23.227.38.65',
      'AAAA @ 2620:127:f00f:5::',
      'CNAME www shops.myshopify.com',
      'MX @ 10 mx.mailhost.example', // a website template never touches email
    ]);
    expect(await h.store.listRedirects(o.tenantId, o.domainId)).toEqual([]);
    expect(await h.store.getParking(o.tenantId, o.domainId)).toBe(false);
  });

  it('Vercel uses the project-specific values when given', async () => {
    const h = await harness();
    const o = await owner(h, 't-vercel@zoiko.test', 'tpl-vercel.com');
    expect((await apply(h, o, 'vercel', { params: { apexIp: '216.198.79.1', wwwTarget: 'd1d4fc829fe7bc7c.vercel-dns-017.com.' } })).statusCode).toBe(200);
    expect(await records(h, o)).toEqual(['A @ 216.198.79.1', 'CNAME www d1d4fc829fe7bc7c.vercel-dns-017.com']);
    const other = await owner(h, 't-vercel2@zoiko.test', 'tpl-vercel2.com');
    expect((await apply(h, other, 'vercel')).statusCode).toBe(200);
    expect(await records(h, other)).toEqual(['A @ 76.76.21.21', 'CNAME www cname.vercel-dns.com']);
  });

  it('cannot touch another customer\'s domain', async () => {
    const h = await harness();
    const a = await owner(h, 't-a@zoiko.test', 'tpl-a.com');
    const b = await owner(h, 't-b@zoiko.test', 'tpl-b.com');
    const res = await apply(h, { cookie: b.cookie, domainId: a.domainId }, 'shopify', { replaceExisting: true });
    expect(res.statusCode).toBe(404);
    expect(await records(h, a)).toEqual([]);
  });
});

describe('SPF merge and record matching', () => {
  it('inserts before all/redirect, adds an all when missing, and never duplicates', () => {
    const g = { include: '_spf.google.com', all: '~all' as const };
    expect(mergeSpf('v=spf1 ip4:1.2.3.4 -all', g)).toBe('v=spf1 ip4:1.2.3.4 include:_spf.google.com -all');
    expect(mergeSpf('"v=spf1 mx"', g)).toBe('v=spf1 mx include:_spf.google.com ~all');
    expect(mergeSpf('v=spf1 redirect=_spf.other.example', g)).toBe('v=spf1 include:_spf.google.com redirect=_spf.other.example');
    expect(mergeSpf('v=spf1 include:_spf.google.com ~all', g)).toBe('v=spf1 include:_spf.google.com ~all');
  });

  it('treats equivalent IPv6 / trailing-dot values as already set, and removes duplicate SPF records', () => {
    const rec = (type: DnsRecordDto['type'], name: string, value: string, priority: number | null = null): DnsRecordDto => ({
      recordId: `${type}-${name}-${value}`, domainId: 'd', type, name, value, ttl: 3600, priority, createdAt: '', updatedAt: '',
    });
    const shop = planTemplate('shopify', {}, [rec('AAAA', '@', '2620:0127:f00f:0005::'), rec('CNAME', 'www', 'shops.myshopify.com.')]);
    expect(shop.changes.filter((c) => c.action === 'KEEP').map((c) => c.type).sort()).toEqual(['AAAA', 'CNAME']);
    expect(shop.destructive).toBe(false);

    const dupSpf = planTemplate('google-workspace', {}, [rec('TXT', '@', 'v=spf1 mx ~all'), rec('TXT', '@', 'v=spf1 a ~all')]);
    expect(dupSpf.changes.filter((c) => c.action === 'REMOVE').map((c) => c.value)).toEqual(['v=spf1 a ~all']);
    expect(dupSpf.destructive).toBe(true);
  });

  it('parking store is tenant-scoped: another tenant cannot read or set it', async () => {
    const h = await harness();
    const a = await owner(h, 't-park-a@zoiko.test', 'tpl-park-a.com');
    const b = await owner(h, 't-park-b@zoiko.test', 'tpl-park-b.com');
    await h.store.setParking(a.tenantId, a.domainId, true);
    expect(await h.store.getParking(b.tenantId, a.domainId)).toBeNull();
    await h.store.setParking(b.tenantId, a.domainId, false);
    expect(await h.store.getParking(a.tenantId, a.domainId)).toBe(true);
  });

  it('malformed ids are rejected with 422, not a server error', async () => {
    const h = await harness();
    const o = await owner(h, 't-ids@zoiko.test', 'tpl-ids.com');
    for (const [method, url] of [
      ['GET', '/v1/quotes/not-a-uuid'],
      ['GET', '/v1/orders/1%27%20OR%201=1'],
      ['GET', '/v1/operations/xyz'],
      ['POST', '/v1/operations/xyz/reconcile'],
      ['POST', '/v1/notifications/xyz/read'],
    ] as const) {
      const res = await h.app.inject({ method, url, headers: { cookie: o.cookie } });
      expect(res.statusCode, url).toBe(422);
    }
  });
});

describe('DNS record validation by type', () => {
  it('rejects values that would break the zone and accepts normal ones', async () => {
    const h = await harness();
    const o = await owner(h, 't-valid@zoiko.test', 'tpl-valid.com');
    const bad: Array<Record<string, unknown>> = [
      { type: 'A', name: '@', value: 'not-an-ip' },
      { type: 'AAAA', name: '@', value: '1.2.3.4' },
      { type: 'CNAME', name: '@', value: 'target.example.com' },
      { type: 'CNAME', name: 'shop', value: 'no spaces allowed' },
      { type: 'MX', name: '@', value: 'mail', priority: 10 },
      { type: 'TXT', name: '@', value: 'line1\nline2' },
    ];
    for (const r of bad) {
      const res = await addRecord(h, o, r);
      expect(res.statusCode, JSON.stringify(r)).toBe(422);
    }
    const good: Array<Record<string, unknown>> = [
      { type: 'A', name: 'app', value: '203.0.113.10' },
      { type: 'AAAA', name: 'app', value: '2001:db8::1' },
      { type: 'CNAME', name: 'shop', value: 'shops.myshopify.com.' },
      { type: 'CNAME', name: 'selector1._domainkey', value: 'selector1-x._domainkey.example.onmicrosoft.com' },
      { type: 'MX', name: '@', value: 'mx.mailhost.example', priority: 10 },
      { type: 'TXT', name: '@', value: '"v=spf1 include:_spf.google.com ~all"' },
    ];
    for (const r of good) {
      const res = await addRecord(h, o, r);
      expect(res.statusCode, JSON.stringify(r)).toBe(201);
    }
    const [a] = (await h.store.listDnsRecords(o.tenantId, o.domainId)).filter((r) => r.type === 'A' && r.name === 'app');
    const upd = await h.app.inject({
      method: 'PATCH', url: `/v1/domains/${o.domainId}/dns/records/${a!.recordId}`, headers: { cookie: o.cookie }, payload: { value: 'nope' },
    });
    expect(upd.statusCode).toBe(422);
  });
});
