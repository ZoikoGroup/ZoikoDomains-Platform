import { describe, expect, it, vi } from 'vitest';
import { OpenproviderAdapter } from '../src/registrar/openprovider.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { EmailService, type EmailSendPayload, type EmailTransport } from '../src/services/email-service.js';
import { MemoryStore } from '../src/store/memory.js';

class CaptureTransport implements EmailTransport {
  readonly sent: EmailSendPayload[] = [];
  async send(payload: EmailSendPayload): Promise<{ id: string | null; error?: string | null }> {
    this.sent.push(payload);
    return { id: `wl_${this.sent.length}` };
  }
}

describe('White-Labeling & Per-Customer Registrar Handles', () => {
  it('sends ICANN verification email branded as Zoiko Domains with no registrar partner wording', async () => {
    const store = new MemoryStore();
    const transport = new CaptureTransport();
    const email = new EmailService(store, {
      from: 'Zoiko Domains <no-reply@zoikodomains.com>',
      replyTo: 'support@zoikodomains.com',
      appUrl: 'http://localhost:3001',
      transport,
    });

    await email.sendRegistrantVerificationEmail({
      userId: 'u-wl-1',
      to: 'cust@example.com',
      name: 'Alice',
      domainName: 'alice.com',
      deadline: '2026-12-20T00:00:00.000Z',
      failed: false,
    });

    expect(transport.sent).toHaveLength(1);
    const msg = transport.sent[0]!;
    expect(msg.html).toContain('from Zoiko Domains (no-reply@zoikodomains.com)');
    expect(msg.text).toContain('from Zoiko Domains (no-reply@zoikodomains.com)');
    expect(msg.html.toLowerCase()).not.toContain('registrar partner');
    expect(msg.html.toLowerCase()).not.toContain('openprovider');
    expect(msg.text.toLowerCase()).not.toContain('registrar partner');
  });

  it('creates and reuses per-customer registrar contact handle via POST /customers and initializes clean DNS zone', async () => {
    const store = new MemoryStore();
    await store.ensureAccount({
      accountId: 'openprovider-sandbox',
      providerId: 'openprovider',
      sponsorId: 'hosting-concepts-bv',
      mode: 'WHOLESALE',
      environment: 'SANDBOX',
    });

    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const path = new URL(String(url)).pathname.replace(/^\/v1beta/, '');
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path, body });

      if (path === '/auth/login') {
        return new Response(JSON.stringify({ code: 0, data: { token: 'tok-wl' } }), { status: 200 });
      }
      if (path === '/domains/check') {
        const reqDomains = (body?.domains ?? []) as Array<{ name: string; extension: string }>;
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              results: reqDomains.map((d) => ({
                domain: `${d.name}.${d.extension}`,
                status: 'free',
                is_premium: false,
                price: { reseller: { price: 10.0, currency: 'USD' } },
              })),
            },
          }),
          { status: 200 },
        );
      }
      if (path === '/customers' && method === 'POST') {
        return new Response(JSON.stringify({ code: 0, data: { handle: 'ZOIKO-CUST-991' } }), { status: 200 });
      }
      if (path === '/domains' && method === 'POST') {
        return new Response(
          JSON.stringify({ code: 0, data: { id: 777, expiration_date: '2027-12-08 00:00:00' } }),
          { status: 200 },
        );
      }
      if (path.startsWith('/dns/zones/') && method === 'PUT') {
        return new Response(JSON.stringify({ code: 0, data: {} }), { status: 200 });
      }
      return new Response(JSON.stringify({ code: 0, data: {} }), { status: 200 });
    });

    const adapter = new OpenproviderAdapter({
      baseUrl: 'https://api.sandbox.openprovider.eu/v1beta',
      username: 'u',
      password: 'p',
      fetchFn: fetchMock as unknown as typeof fetch,
    });
    const domains = new DomainService(store, adapter);

    const user = await store.createUser({
      tenantId: 't-wl-1',
      customerId: '88880001',
      email: 'alice@example.com',
      passwordHash: 'hash',
      displayName: 'Alice Example',
      firstName: 'Alice',
      lastName: 'Example',
      companyName: 'Example LLC',
      country: 'US',
      phone: '+14155550101',
      addressLine1: '100 Market St',
      city: 'San Francisco',
      stateRegion: 'CA',
      postalCode: '94105',
      emailVerified: true,
      onboardingCompleted: true,
    });

    // First registration creates handle ZOIKO-CUST-991 and syncs clean DNS zone
    await domains.register({
      tenantId: user.tenantId,
      userId: user.userId,
      idempotencyKey: 'wl-reg-1',
      domainName: 'wl-one.com',
      years: 1,
      expectedPriceMinor: 1000,
      currency: 'USD',
    });

    const savedUser = await store.findUserById(user.userId);
    expect(savedUser?.registrarContactHandle).toBe('ZOIKO-CUST-991');

    const customerPosts = calls.filter((c) => c.method === 'POST' && c.path === '/customers');
    expect(customerPosts).toHaveLength(1);
    const domainPosts = calls.filter((c) => c.method === 'POST' && c.path === '/domains');
    expect(domainPosts[0]?.body).toMatchObject({ owner_handle: 'ZOIKO-CUST-991' });
    const zoneSyncs = calls.filter((c) => c.method === 'PUT' && c.path === '/dns/zones/wl-one.com');
    expect(zoneSyncs).toHaveLength(1);

    // Second registration reuses ZOIKO-CUST-991 without calling POST /customers again
    await domains.register({
      tenantId: user.tenantId,
      userId: user.userId,
      idempotencyKey: 'wl-reg-2',
      domainName: 'wl-two.com',
      years: 1,
      expectedPriceMinor: 1000,
      currency: 'USD',
    });
    expect(calls.filter((c) => c.method === 'POST' && c.path === '/customers')).toHaveLength(1);
  });

  it('falls back cleanly when user profile is incomplete', async () => {
    const store = new MemoryStore();
    await store.ensureAccount({
      accountId: 'fake-a',
      providerId: 'fake',
      sponsorId: 'fake-sponsor-a',
      mode: 'SYNTHETIC',
      environment: 'TEST',
    });
    const registrar = new FakeRegistrarAdapter({ priceMinor: 1000 });
    const domains = new DomainService(store, registrar);

    const incompleteUser = await store.createUser({
      tenantId: 't-wl-2',
      customerId: '88880002',
      email: 'incomplete@example.com',
      passwordHash: 'hash',
      displayName: 'Incomplete',
    });

    const res = await domains.register({
      tenantId: incompleteUser.tenantId,
      userId: incompleteUser.userId,
      idempotencyKey: 'wl-reg-incomplete',
      domainName: 'wl-incomplete.com',
      years: 1,
      expectedPriceMinor: 1000,
      currency: 'USD',
    });
    expect(res.operation.state).toBe('CONFIRMED');
  });

  it('applies ICANN 60-day transfer lock and sends notices when domain owner changes', async () => {
    const store = new MemoryStore();
    await store.ensureAccount({
      accountId: 'fake-a',
      providerId: 'fake',
      sponsorId: 'fake-sponsor-a',
      mode: 'SYNTHETIC',
      environment: 'TEST',
    });
    const transport = new CaptureTransport();
    const email = new EmailService(store, {
      from: 'Zoiko Domains <no-reply@zoikodomains.com>',
      replyTo: 'support@zoikodomains.com',
      appUrl: 'http://localhost:3001',
      transport,
    });
    const registrar = new FakeRegistrarAdapter({ priceMinor: 1000 });
    const domains = new DomainService(store, registrar, undefined, undefined, email);
    const dns = new DomainDnsService(store, registrar, email);

    const user = await store.createUser({
      tenantId: 't-icann-60',
      customerId: '99990001',
      email: 'owner@example.com',
      passwordHash: 'hash',
      displayName: 'Owner',
    });

    await domains.register({
      tenantId: user.tenantId,
      userId: user.userId,
      idempotencyKey: 'reg-icann-60',
      domainName: 'icannlock.com',
      years: 1,
      expectedPriceMinor: 1000,
      currency: 'USD',
    });
    const [domain] = await store.listDomains(user.tenantId);

    await store.updateDomainSettings(user.tenantId, domain!.domainId, { transferLockUntil: null }); // registration lock ended
    // Unlock first, then change owner -> must re-lock for 60 days and block unlocking
    await dns.updateSettingsWithLog(user, domain!.domainId, { registrarLock: false });
    transport.sent.length = 0;

    const updated = await dns.updateContacts(user, domain!.domainId, {
      applyToAllRoles: true,
      registrant: {
        firstName: 'New',
        lastName: 'Owner',
        organization: 'New Org',
        email: 'newowner@example.com',
        phone: '+14155550199',
        addressLine1: '200 Market St',
        city: 'San Francisco',
        stateRegion: 'CA',
        postalCode: '94105',
        country: 'US',
      },
    });

    expect(updated.registrarLock).toBe(true);
    expect(updated.transferLockUntil).toBeTruthy();
    const daysLocked = Math.round(
      (new Date(updated.transferLockUntil!).getTime() - Date.now()) / (24 * 60 * 60 * 1000),
    );
    expect(daysLocked).toBeGreaterThanOrEqual(59);
    expect(daysLocked).toBeLessThanOrEqual(60);

    expect(transport.sent.map((m) => m.to)).toEqual(['owner@example.com', 'newowner@example.com']);
    expect(transport.sent[0]!.html).toContain('60-day transfer lock');

    // Disabling transfer lock during the 60-day window must be rejected
    await expect(
      dns.updateSettingsWithLog(user, domain!.domainId, { registrarLock: false }),
    ).rejects.toMatchObject({ code: 'ICANN_60_DAY_TRANSFER_LOCK' });
  });
});
