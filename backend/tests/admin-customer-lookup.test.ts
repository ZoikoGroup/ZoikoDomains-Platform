import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { EmailService, type EmailSendPayload } from '../src/services/email-service.js';
import { MemoryStore } from '../src/store/memory.js';

async function setupApp() {
  const store = new MemoryStore();
  await store.ensureAccount({
    accountId: 'fake-a',
    providerId: 'fake',
    sponsorId: 'fake-sponsor-a',
    mode: 'SYNTHETIC',
    environment: 'TEST',
  });
  const auth = new AuthService(store, { exposeDevPreviewOtp: true });
  const registrar = new FakeRegistrarAdapter();
  const domains = new DomainService(store, registrar);
  const domainDnsService = new DomainDnsService(store, registrar);
  const sent: Array<{ to: string | string[]; subject: string; text?: string }> = [];
  const emailService = new EmailService(store, {
    from: 'Zoiko Domains <no-reply@zoikodomains.com>',
    replyTo: 'support@zoikodomains.com',
    appUrl: 'http://localhost:3001',
    transport: {
      async send(payload: EmailSendPayload) {
        sent.push(payload);
        return { id: `m${sent.length}` };
      },
    },
  });
  const app = buildApp(domains, auth, { store, domainDnsService, emailService });
  return { app, store, registrar, sent };
}

function sessionCookie(headers: Record<string, unknown>): string {
  const raw = headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
  const session = list.find((c) => c.startsWith('zoiko_session='));
  if (!session) throw new Error('Expected zoiko_session cookie');
  return session.split(';')[0]!;
}

async function register(
  app: ReturnType<typeof buildApp>,
  email: string,
  names: { firstName: string; lastName: string },
  phoneNumber: string,
): Promise<{ cookie: string; userId: string }> {
  const signup = await app.inject({
    method: 'POST',
    url: '/v1/auth/signup',
    payload: {
      account: { ...names, email, password: 'Password123!' },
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
  const verify = await app.inject({
    method: 'POST',
    url: '/v1/auth/signup/verify-otp',
    payload: { email, code: devPreviewCode },
  });
  const cookie = sessionCookie(verify.headers);
  await app.inject({
    method: 'POST',
    url: '/v1/auth/signup/complete',
    headers: { cookie },
    payload: { twoFactorEnabled: false },
  });
  return { cookie, userId: verify.json<{ user: { userId: string } }>().user.userId };
}

describe('admin customer lookup', () => {
  it('finds a customer by name, email, mobile number or customer id and returns the full record', async () => {
    const { app, store } = await setupApp();
    const admin = await register(app, 'boss@zoiko.test', { firstName: 'Boss', lastName: 'Admin' }, '4155550000');
    await store.updateUser(admin.userId, { role: 'admin' });
    const buyer = await register(app, 'priya.nair@example.com', { firstName: 'Priya', lastName: 'Nair' }, '5125557788');
    const customerId = (await store.findUserById(buyer.userId))!.customerId;

    const search = async (q: string, cookie = admin.cookie) =>
      app.inject({ method: 'GET', url: `/v1/admin/customers/search?q=${encodeURIComponent(q)}`, headers: { cookie } });

    for (const q of ['Priya Nair', 'nair', 'priya.nair@example.com', '5125557788', '+1 (512) 555-7788', customerId as string]) {
      const res = await search(q);
      expect(res.statusCode).toBe(200);
      const ids = res.json<{ customers: Array<{ userId: string }> }>().customers.map((c) => c.userId);
      expect(ids, `query "${q}"`).toContain(buyer.userId);
    }

    const none = await search('nobody-matches-this');
    expect(none.json<{ customers: unknown[] }>().customers).toEqual([]);

    const detail = await app.inject({
      method: 'GET',
      url: `/v1/admin/customers/${buyer.userId}`,
      headers: { cookie: admin.cookie },
    });
    expect(detail.statusCode).toBe(200);
    const body = detail.json<{
      customer: { email: string; phone: string; customerId: string; passwordHash?: string; totpSecret?: string };
      domains: unknown[];
      orders: unknown[];
      tickets: unknown[];
      abuseReports: unknown[];
    }>();
    expect(body.customer.email).toBe('priya.nair@example.com');
    expect(body.customer.customerId).toBe(customerId);
    expect(body.customer.phone).toContain('5125557788');
    expect(body.customer.passwordHash).toBeUndefined();
    expect(body.customer.totpSecret).toBeUndefined();
    expect(Array.isArray(body.domains)).toBe(true);
    expect(Array.isArray(body.orders)).toBe(true);
    expect(Array.isArray(body.tickets)).toBe(true);
    expect(Array.isArray(body.abuseReports)).toBe(true);

    const pdf = await app.inject({
      method: 'GET',
      url: `/v1/admin/customers/${buyer.userId}/export.pdf`,
      headers: { cookie: admin.cookie },
    });
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    const denied = await app.inject({
      method: 'GET',
      url: `/v1/admin/customers/${buyer.userId}/export.pdf`,
      headers: { cookie: buyer.cookie },
    });
    expect(denied.statusCode).toBe(403);

    const logs = await store.listAuditLogs(50);
    expect(logs.some((l) => l.action === 'ADMIN_CUSTOMER_EXPORTED')).toBe(true);
    expect(logs.some((l) => l.action === 'ADMIN_CUSTOMER_VIEWED' && l.target === 'priya.nair@example.com')).toBe(true);
  });

  it('is closed to customers', async () => {
    const { app } = await setupApp();
    const customer = await register(app, 'plain@example.com', { firstName: 'Plain', lastName: 'User' }, '5125550000');
    const search = await app.inject({
      method: 'GET',
      url: '/v1/admin/customers/search?q=plain',
      headers: { cookie: customer.cookie },
    });
    expect(search.statusCode).toBe(403);
  });
});

describe('admin support ticket replies', () => {
  it('lets an admin reply, logs it on the ticket, notifies the customer, and refuses customers', async () => {
    const { app, store } = await setupApp();
    const admin = await register(app, 'desk@zoiko.test', { firstName: 'Desk', lastName: 'Admin' }, '4155551111');
    await store.updateUser(admin.userId, { role: 'admin' });
    const customer = await register(app, 'asker@example.com', { firstName: 'Asker', lastName: 'User' }, '5125552222');

    const created = await app.inject({
      method: 'POST',
      url: '/v1/support/tickets',
      headers: { cookie: customer.cookie },
      payload: { category: 'billing', subject: 'Invoice question', message: 'Where is my invoice for last month?' },
    });
    expect(created.statusCode).toBe(201);
    const ticketId = created.json<{ ticket: { ticketId: string } }>().ticket.ticketId;

    const denied = await app.inject({
      method: 'POST',
      url: `/v1/admin/support/tickets/${ticketId}/reply`,
      headers: { cookie: customer.cookie },
      payload: { message: 'hi' },
    });
    expect(denied.statusCode).toBe(403);

    const empty = await app.inject({
      method: 'POST',
      url: `/v1/admin/support/tickets/${ticketId}/reply`,
      headers: { cookie: admin.cookie },
      payload: { message: '   ' },
    });
    expect(empty.statusCode).toBe(422);

    const reply = await app.inject({
      method: 'POST',
      url: `/v1/admin/support/tickets/${ticketId}/reply`,
      headers: { cookie: admin.cookie },
      payload: { message: 'Your invoice is under Billing > Orders & Invoices.' },
    });
    expect(reply.statusCode).toBe(200);
    const ticket = reply.json<{ ticket: { status: string; timeline: Array<{ label: string; note: string }> } }>().ticket;
    expect(ticket.status).toBe('IN_PROGRESS');
    expect(ticket.timeline.at(-1)).toMatchObject({ label: 'Reply from support', note: 'Your invoice is under Billing > Orders & Invoices.' });

    const mine = await app.inject({ method: 'GET', url: '/v1/support/tickets', headers: { cookie: customer.cookie } });
    const seen = mine.json<{ tickets: Array<{ timeline: Array<{ note: string }> }> }>().tickets[0]!;
    expect(seen.timeline.some((e) => e.note?.includes('Orders & Invoices'))).toBe(true);

    const logs = await store.listAuditLogs(50);
    expect(logs.some((l) => l.action === 'SUPPORT_TICKET_REPLIED')).toBe(true);
  });
});

describe('admin domain actions and notes', () => {
  it('lets an admin unlock, change nameservers, extend a domain and add notes, all audit-logged', async () => {
    const { app, store, registrar } = await setupApp();
    const admin = await register(app, 'ops@zoiko.test', { firstName: 'Ops', lastName: 'Admin' }, '4155553333');
    await store.updateUser(admin.userId, { role: 'admin' });
    const buyer = await register(app, 'owner@example.com', { firstName: 'Own', lastName: 'Er' }, '5125554444');
    const owner = (await store.findUserById(buyer.userId))!;

    await registrar.register({
      domainName: 'ownersite.com',
      years: 1,
      expectedPrice: { amountMinor: (registrar as unknown as { priceMinor: number }).priceMinor, currency: 'USD' },
    } as never);
    const reg = await store.confirmRegistration(
      {
        operationId: (
          await store.createOperation({
            tenantId: owner.tenantId,
            idempotencyKey: 'seed-op',
            requestHash: 'h',
            action: 'register',
            nameALabel: 'ownersite.com',
            accountId: 'fake-a',
            state: 'SUBMITTING',
            years: 1,
            priceMinor: 1000,
            currency: 'USD',
          })
        ).op.operationId,
        tenantId: owner.tenantId,
        nameALabel: 'ownersite.com',
        nameULabel: 'ownersite.com',
        accountId: 'fake-a',
        sponsorId: 'fake-sponsor-a',
        externalRef: 'domain:ownersite.com',
        expiresAt: new Date(Date.now() + 200 * 86_400_000).toISOString(),
        source: 'registrar_response',
        autoRenew: false,
      },
      1,
    );
    const domainId = reg.domainId!;
    const seededDomain = store.domains.get(domainId);
    if (seededDomain) seededDomain.transferLockUntil = null;
    const base = `/v1/admin/customers/${buyer.userId}`;
    const post = (url: string, payload: unknown, cookie = admin.cookie) =>
      app.inject({ method: 'POST', url, headers: { cookie }, payload: payload as object });

    // Reason is required; customers are refused.
    expect((await post(`${base}/domains/${domainId}/lock`, { locked: false })).statusCode).toBe(422);
    expect((await post(`${base}/domains/${domainId}/lock`, { locked: false, reason: 'customer asked' }, buyer.cookie)).statusCode).toBe(403);

    const unlock = await post(`${base}/domains/${domainId}/lock`, { locked: false, reason: 'Customer is moving registrars' });
    expect(unlock.statusCode).toBe(200);
    expect(unlock.json<{ domain: { registrarLock: boolean } }>().domain.registrarLock).toBe(false);

    // A domain from another workspace is refused.
    const other = await register(app, 'other@example.com', { firstName: 'Oth', lastName: 'Er' }, '5125555555');
    const wrong = await post(`/v1/admin/customers/${other.userId}/domains/${domainId}/lock`, { locked: true, reason: 'wrong customer' });
    expect(wrong.statusCode).toBe(404);

    const ns = await post(`${base}/domains/${domainId}/nameservers`, {
      mode: 'CUSTOM',
      nameservers: ['ns1.example.net', 'ns2.example.net'],
      reason: 'Customer asked support to fix DNS',
    });
    expect(ns.statusCode).toBe(200);

    const ext = await post(`${base}/domains/${domainId}/extend`, { years: 1, reason: 'Goodwill after outage' });
    expect(ext.statusCode).toBe(200);
    expect(new Date(ext.json<{ domain: { expiresAt: string } }>().domain.expiresAt).getTime()).toBeGreaterThan(Date.now() + 300 * 86_400_000);
    expect((await post(`${base}/domains/${domainId}/extend`, { years: 5, reason: 'too many years' })).statusCode).toBe(422);

    const noted = await post(`${base}/notes`, { note: 'Called in about transfer, verified by email.' });
    expect(noted.statusCode).toBe(200);
    const detail = await app.inject({ method: 'GET', url: base, headers: { cookie: admin.cookie } });
    expect(detail.json<{ notes: Array<{ note: string }> }>().notes[0]!.note).toContain('verified by email');

    const logs = (await store.listAuditLogs(50)).map((l) => l.action);
    for (const a of ['ADMIN_DOMAIN_UNLOCKED', 'ADMIN_DOMAIN_NAMESERVERS_CHANGED', 'ADMIN_DOMAIN_EXTENDED', 'ADMIN_CUSTOMER_NOTE_ADDED']) {
      expect(logs).toContain(a);
    }
    const note = (await store.listNotifications(owner.tenantId)).some((n) => n.title.includes('Zoiko support updated'));
    expect(note).toBe(true);
  });
});

describe('admin account safety controls', () => {
  it('suspends, blocks sign-in and sessions, reactivates, and can sign a customer out everywhere', async () => {
    const { app, store, sent } = await setupApp();
    const admin = await register(app, 'safety@zoiko.test', { firstName: 'Safe', lastName: 'Admin' }, '4155556666');
    await store.updateUser(admin.userId, { role: 'admin' });
    const cust = await register(app, 'suspect@example.com', { firstName: 'Sus', lastName: 'Pect' }, '5125557777');
    const base = `/v1/admin/customers/${cust.userId}`;
    const post = (path: string, payload: unknown, cookie = admin.cookie) =>
      app.inject({ method: 'POST', url: `${base}/${path}`, headers: { cookie }, payload: payload as object });
    const me = async (cookie: string) => ({ statusCode: (await app.inject({ method: 'GET', url: '/v1/auth/me', headers: { cookie } })).json<{ authenticated: boolean }>().authenticated ? 200 : 401 });

    // Reason required, customers refused, admins protected.
    expect((await post('suspend', {})).statusCode).toBe(422);
    expect((await post('suspend', { reason: 'fraud review' }, cust.cookie)).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/v1/admin/customers/${admin.userId}/suspend`, headers: { cookie: admin.cookie }, payload: { reason: 'testing self' } })).statusCode).toBe(403);

    // Sign out everywhere ends the existing session but the account can sign in again.
    expect((await me(cust.cookie)).statusCode).toBe(200);
    expect((await post('sign-out-everywhere', { reason: 'Possible stolen session' })).statusCode).toBe(200);
    expect((await me(cust.cookie)).statusCode).toBe(401);
    const relogin = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'suspect@example.com', password: 'Password123!' } });
    expect(relogin.statusCode).toBe(200);
    const liveCookie = sessionCookie(relogin.headers);
    expect((await me(liveCookie)).statusCode).toBe(200);

    // Suspend: live session dies, sign-in is refused with a clear code.
    const sus = await post('suspend', { reason: 'Chargeback fraud investigation' });
    expect(sus.statusCode).toBe(200);
    expect(sus.json<{ suspendedAt: string | null }>().suspendedAt).toBeTruthy();
    expect((await post('suspend', { reason: 'again please' })).statusCode).toBe(409);
    expect((await me(liveCookie)).statusCode).toBe(401);
    const blocked = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'suspect@example.com', password: 'Password123!' } });
    expect(blocked.statusCode).toBe(403);
    expect(JSON.stringify(blocked.json())).toContain('ACCOUNT_SUSPENDED');
    const detail = await app.inject({ method: 'GET', url: base, headers: { cookie: admin.cookie } });
    expect(detail.json<{ customer: { suspendedAt: string | null; suspendedReason: string | null } }>().customer.suspendedReason).toBe('Chargeback fraud investigation');

    // Reactivate: sign-in works again.
    expect((await post('reactivate', { reason: 'Investigation cleared' })).statusCode).toBe(200);
    expect((await post('reactivate', { reason: 'already active' })).statusCode).toBe(409);
    const back = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'suspect@example.com', password: 'Password123!' } });
    expect(back.statusCode).toBe(200);

    await new Promise((r) => setTimeout(r, 30));
    const status = sent.filter((m) => /account has been (suspended|reactivated)/.test(m.subject));
    expect(status.map((m) => m.subject.includes('suspended'))).toEqual([true, false]);
    expect(status.every((m) => String(m.to).includes('suspect@example.com'))).toBe(true);

    const logs = (await store.listAuditLogs(50)).map((l) => l.action);
    for (const a of ['ADMIN_ACCOUNT_SUSPENDED', 'ADMIN_ACCOUNT_REACTIVATED', 'ADMIN_ACCOUNT_SIGNED_OUT_EVERYWHERE']) expect(logs).toContain(a);
  });
});

describe('admin roles', () => {
  it('limits support and finance admins to their own actions and lets only a super admin change roles', async () => {
    const { app, store } = await setupApp();
    const mk = async (email: string, adminRole?: 'super_admin' | 'support' | 'finance') => {
      const u = await register(app, email, { firstName: 'Ad', lastName: 'Min' }, `41555${Math.floor(10000 + Math.random() * 89999)}`);
      await store.updateUser(u.userId, { role: 'admin' });
      if (adminRole) await store.setAdminRole(u.userId, adminRole);
      return u;
    };
    const legacy = await mk('legacy@zoiko.test'); // no role set => super admin
    const support = await mk('support@zoiko.test', 'support');
    const finance = await mk('finance@zoiko.test', 'finance');
    const cust = await register(app, 'someone@example.com', { firstName: 'Some', lastName: 'One' }, '5125559999');
    const call = (method: 'GET' | 'POST' | 'PATCH', url: string, cookie: string, payload?: unknown) =>
      app.inject({ method, url, headers: { cookie }, payload: payload as object | undefined });
    const base = `/v1/admin/customers/${cust.userId}`;

    // Existing admins keep full access.
    expect((await call('GET', '/v1/admin/permissions', legacy.cookie)).json<{ adminRole: string }>().adminRole).toBe('super_admin');
    expect((await call('GET', '/v1/admin/audit-logs', legacy.cookie)).statusCode).toBe(200);

    // Support: customers, notes, sign-out; no suspend, refunds, pricing, audit, roles.
    expect((await call('GET', base, support.cookie)).statusCode).toBe(200);
    expect((await call('POST', `${base}/notes`, support.cookie, { note: 'hello' })).statusCode).toBe(200);
    expect((await call('POST', `${base}/sign-out-everywhere`, support.cookie, { reason: 'stolen session' })).statusCode).toBe(200);
    const noSuspend = await call('POST', `${base}/suspend`, support.cookie, { reason: 'fraud review' });
    expect(noSuspend.statusCode).toBe(403);
    expect(noSuspend.body).toContain('ADMIN_ROLE_FORBIDDEN');
    for (const url of ['/v1/admin/audit-logs', '/v1/admin/pricing', '/v1/admin/admins', '/v1/admin/coupons', '/v1/admin/reconciliation']) {
      expect((await call('GET', url, support.cookie)).statusCode).toBe(403);
    }

    // Finance: billing and pricing; no tickets, no suspend, no sign-out.
    expect((await call('GET', '/v1/admin/pricing', finance.cookie)).statusCode).not.toBe(403);
    expect((await call('GET', '/v1/admin/reconciliation', finance.cookie)).statusCode).not.toBe(403);
    expect((await call('GET', '/v1/admin/support/tickets', finance.cookie)).statusCode).toBe(403);
    expect((await call('GET', '/v1/admin/abuse-reports', finance.cookie)).statusCode).toBe(403);
    expect((await call('POST', `${base}/suspend`, finance.cookie, { reason: 'fraud review' })).statusCode).toBe(403);
    expect((await call('POST', `${base}/sign-out-everywhere`, finance.cookie, { reason: 'stolen session' })).statusCode).toBe(403);
    expect((await call('GET', '/v1/admin/permissions', finance.cookie)).json<{ permissions: string[] }>().permissions).toContain('billing.manage');

    // Role management: super only, not on yourself, audit-logged.
    expect((await call('PATCH', `/v1/admin/admins/${support.userId}/role`, support.cookie, { adminRole: 'super_admin' })).statusCode).toBe(403);
    expect((await call('PATCH', `/v1/admin/admins/${legacy.userId}/role`, legacy.cookie, { adminRole: 'support' })).statusCode).toBe(403);
    expect((await call('PATCH', `/v1/admin/admins/${support.userId}/role`, legacy.cookie, { adminRole: 'bogus' })).statusCode).toBe(422);
    const promote = await call('PATCH', `/v1/admin/admins/${support.userId}/role`, legacy.cookie, { adminRole: 'finance' });
    expect(promote.statusCode).toBe(200);
    expect((await call('GET', '/v1/admin/pricing', support.cookie)).statusCode).not.toBe(403);
    expect((await call('GET', '/v1/admin/admins', legacy.cookie)).json<{ admins: unknown[] }>().admins).toHaveLength(3);
    expect((await store.listAuditLogs(50)).map((l) => l.action)).toContain('ADMIN_ROLE_CHANGED');
  });
});
