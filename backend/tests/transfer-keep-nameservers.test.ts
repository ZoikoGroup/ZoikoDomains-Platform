import { describe, expect, it, vi } from 'vitest';
import { lookupCurrentNameservers } from '../src/domain/current-nameservers.js';
import { OpenproviderAdapter } from '../src/registrar/openprovider.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { DomainService } from '../src/services/domain-service.js';
import { MemoryStore } from '../src/store/memory.js';

async function setup() {
  const store = new MemoryStore();
  await store.ensureAccount({
    accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST',
  });
  const registrar = new FakeRegistrarAdapter();
  const domains = new DomainService(store, registrar);
  const user = await store.createUser({
    email: 'owner@example.com',
    passwordHash: 'x',
    displayName: 'Owner',
    firstName: 'Own',
    lastName: 'Er',
  } as Parameters<MemoryStore['createUser']>[0]);
  let seq = 0;
  const transfer = (domainName: string) =>
    domains.transferIn({
      tenantId: user.tenantId,
      idempotencyKey: `t-${++seq}`,
      domainName,
      authCode: 'Abc!12345',
      years: 1,
      autoRenew: true,
      priceMinor: 1099,
      currency: 'USD',
    });
  return { domains, registrar, transfer };
}

describe('inbound transfers keep the current nameservers', () => {
  it('sends the nameservers found in DNS with the transfer', async () => {
    const t = await setup();
    const lookup = vi.fn(async () => [{ name: 'ns1.other-host.net' }, { name: 'ns2.other-host.net' }]);
    t.domains.setNameserverLookup(lookup);
    const op = await t.transfer('keepme.com');
    expect(op.state).toBe('PENDING_EXTERNAL');
    expect(lookup).toHaveBeenCalledWith('keepme.com');
    expect(t.registrar.lastTransferNameservers).toEqual([{ name: 'ns1.other-host.net' }, { name: 'ns2.other-host.net' }]);
  });

  it('falls back to the default group when the lookup finds nothing or fails', async () => {
    const t = await setup();
    t.domains.setNameserverLookup(async () => null);
    await t.transfer('unknown-ns.com');
    expect(t.registrar.lastTransferNameservers).toBeUndefined();

    t.domains.setNameserverLookup(async () => {
      throw new Error('dns down');
    });
    const op = await t.transfer('dns-down.com');
    expect(op.state).toBe('PENDING_EXTERNAL');
    expect(t.registrar.lastTransferNameservers).toBeUndefined();
  });
});

describe('Openprovider transfer request', () => {
  function adapter(capture: (body: Record<string, unknown>) => void) {
    const fetchImpl = (async (input: URL | string, init: RequestInit = {}) => {
      const url = String(input);
      if (url.endsWith('/auth/login')) return new Response(JSON.stringify({ code: 0, data: { token: 't' } }), { status: 200 });
      if (url.endsWith('/domains/transfer')) {
        capture(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ code: 0, data: { id: 7, status: 'REQ' } }), { status: 200 });
      }
      return new Response(JSON.stringify({ code: 0, data: {} }), { status: 200 });
    }) as typeof fetch;
    return new OpenproviderAdapter({
      username: 'u',
      password: 'p',
      baseUrl: 'https://api.sandbox.openprovider.nl/v1',
      defaultHandle: 'XX000001-GB',
      nsGroup: 'dns-zoiko',
      fetchFn: fetchImpl,
    });
  }

  it('sends name_servers (with glue IPs) instead of the ns_group when given', async () => {
    let body: Record<string, unknown> = {};
    await adapter((b) => (body = b)).transferDomain({
      domainName: 'example.com',
      authCode: 'x',
      years: 1,
      autoRenew: false,
      ownerHandle: 'XX000001-GB',
      nameservers: [{ name: 'ns1.example.com', ip: '192.0.2.1' }, { name: 'ns2.host.net' }],
    });
    expect(body.ns_group).toBeUndefined();
    expect(body.name_servers).toEqual([
      { name: 'ns1.example.com', ip: '192.0.2.1', seq_nr: 0 },
      { name: 'ns2.host.net', seq_nr: 1 },
    ]);
  });

  it('uses the ns_group when no nameservers are known', async () => {
    let body: Record<string, unknown> = {};
    await adapter((b) => (body = b)).transferDomain({ domainName: 'example.com', authCode: 'x', years: 1, autoRenew: false, ownerHandle: 'XX000001-GB' });
    expect(body.ns_group).toBe('dns-zoiko');
    expect(body.name_servers).toBeUndefined();
  });
});

describe('lookupCurrentNameservers', () => {
  it('returns null for a name that does not exist', async () => {
    expect(await lookupCurrentNameservers('this-domain-should-not-exist-zx81.com', 3000)).toBeNull();
  });
});

describe('pre-payment transfer check', () => {
  it('refuses a transfer quote when the registry shows a blocker, and allows it otherwise', async () => {
    const store = new MemoryStore();
    await store.ensureAccount({
      accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST',
    });
    const registrar = new FakeRegistrarAdapter({ taken: ['locked-away.com', 'free-to-go.com'] });
    const domains = new DomainService(store, registrar);
    const user = await store.createUser({
      email: 'q@example.com', passwordHash: 'x', displayName: 'Q', firstName: 'Q', lastName: 'R',
    } as Parameters<MemoryStore['createUser']>[0]);
    const base = { domainName: '', checked: true, registered: true, registrar: 'Other', createdAt: null, lastTransferredAt: null, expiresAt: null, warnings: [] };
    domains.setTransferChecker(async (name) =>
      name === 'locked-away.com'
        ? { ...base, domainName: name, blockers: [{ code: 'TRANSFER_LOCKED' as const, message: 'locked at your current registrar' }] }
        : { ...base, domainName: name, blockers: [] },
    );
    const quote = (domainName: string) =>
      domains.createQuote({ tenantId: user.tenantId, userId: user.userId, domainName, operation: 'TRANSFER', years: 1 } as Parameters<DomainService['createQuote']>[0]);

    await expect(quote('locked-away.com')).rejects.toMatchObject({ code: 'TRANSFER_NOT_READY', extra: { code: 'TRANSFER_LOCKED' } });
    await expect(quote('free-to-go.com')).resolves.toMatchObject({ operation: 'TRANSFER' });
    expect((await domains.checkTransfer('Locked-Away.com')).blockers[0]!.code).toBe('TRANSFER_LOCKED');
  });
});

describe('registry details on transfers (.us / .ca / .eu)', () => {
  async function setupWithHandles() {
    const store = new MemoryStore();
    await store.ensureAccount({
      accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST',
    });
    const registrar = new FakeRegistrarAdapter();
    const handles: unknown[] = [];
    (registrar as unknown as { ensureCustomerHandle: (c: unknown, ext?: unknown) => Promise<string> }).ensureCustomerHandle =
      async (_c, ext) => {
        handles.push(ext);
        return `H-${handles.length}`;
      };
    const domains = new DomainService(store, registrar);
    const user = await store.createUser({
      email: 'reg@example.com', passwordHash: 'x', displayName: 'Reg', firstName: 'Reg', lastName: 'Istrant',
      phone: '+1.5555550100', addressLine1: '1 Main St', city: 'Austin', postalCode: '73301', country: 'US',
    } as Parameters<MemoryStore['createUser']>[0]);
    let seq = 0;
    const transfer = (domainName: string, registryData: Record<string, string>) =>
      domains.transferIn({
        tenantId: user.tenantId, userId: user.userId, idempotencyKey: `r-${++seq}`, domainName, authCode: 'Abc!12345',
        years: 1, autoRenew: true, priceMinor: 1099, currency: 'USD', registryData,
      });
    return { registrar, handles, transfer };
  }

  it('creates a dedicated contact with the .us nexus answers', async () => {
    const t = await setupWithHandles();
    await t.transfer('shop.us', { usNexusCategory: 'C11', usPurpose: 'P1' });
    expect(t.handles[0]).toEqual([{ name: 'us', data: { nexus_category: 'C11', applicant_purpose: 'P1' } }]);
    expect(t.registrar.lastTransfer?.ownerHandle).toBe('H-1');
  });

  it('sends the .ca legal type as domain data', async () => {
    const t = await setupWithHandles();
    await t.transfer('shop.ca', { caLegalType: 'CCT' });
    expect(t.registrar.lastTransfer?.domainAdditionalData).toEqual({ legal_type: 'CCT' });
  });

  it('sends nothing extra for endings without registry rules', async () => {
    const t = await setupWithHandles();
    await t.transfer('plain.com', {});
    expect(t.handles[0]).toBeUndefined();
    expect(t.registrar.lastTransfer?.domainAdditionalData).toBeUndefined();
  });
});
