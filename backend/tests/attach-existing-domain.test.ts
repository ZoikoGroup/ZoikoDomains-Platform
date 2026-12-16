import { describe, expect, it } from 'vitest';
import type { TransferCheckDto } from '@zoiko/shared';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { DomainService } from '../src/services/domain-service.js';
import { MemoryStore } from '../src/store/memory.js';

async function setup() {
  const store = new MemoryStore();
  await store.ensureAccount({ accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST' });
  const registrar = new FakeRegistrarAdapter();
  const domains = new DomainService(store, registrar);
  const mk = (email: string) =>
    store.createUser({ tenantId: `t-${email}`, email, passwordHash: 'x', displayName: 'U', firstName: 'U', lastName: 'U' } as Parameters<MemoryStore['createUser']>[0]);
  const a = await mk('a@example.com');
  if (!a.tenantId) throw new Error('no tenant');
  const b = await mk('b@example.com');
  // Domain in our registrar account with no order (tag changed first).
  (registrar as unknown as { domains: Map<string, unknown> }).domains.set('tagged.co.uk', {
    domainName: 'tagged.co.uk', status: 'ACTIVE', expiresAt: '2027-01-01T00:00:00.000Z',
  });
  return { store, registrar, domains, a, b };
}

describe('admin: attach a domain already in our registrar account', () => {
  it('adds it to exactly one customer; a second attach is refused', async () => {
    const t = await setup();
    const op = await t.domains.attachExistingDomain(t.a.tenantId, 'tagged.co.uk');
    expect(op.state).toBe('CONFIRMED');
    expect((await t.store.listDomains(t.a.tenantId)).map((d) => d.nameALabel)).toEqual(['tagged.co.uk']);
    await expect(t.domains.attachExistingDomain(t.b.tenantId, 'tagged.co.uk')).rejects.toMatchObject({ code: 'DOMAIN_ALREADY_MANAGED' });
    await expect(t.domains.attachExistingDomain(t.a.tenantId, 'tagged.co.uk')).rejects.toMatchObject({ code: 'DOMAIN_ALREADY_MANAGED' });
    expect(await t.store.listDomains(t.b.tenantId)).toHaveLength(0);
  });

  it('refuses a domain our registrar does not hold', async () => {
    const t = await setup();
    await expect(t.domains.attachExistingDomain(t.a.tenantId, 'nothere.co.uk')).rejects.toMatchObject({ code: 'DOMAIN_NOT_IN_ACCOUNT' });
  });

  it('explains a .uk tag changed before ordering instead of "already registered"', async () => {
    const t = await setup();
    const base: TransferCheckDto = {
      domainName: 'tagged.co.uk', checked: true, registered: true, registrar: 'Hosting Concepts', createdAt: null,
      lastTransferredAt: null, expiresAt: null, warnings: [],
      blockers: [{ code: 'ALREADY_HERE', message: 'already registered through our registrar' }],
    };
    t.domains.setTransferChecker(async () => base);
    const check = await t.domains.checkTransfer('tagged.co.uk');
    expect(check.blockers[0]).toMatchObject({ code: 'TAG_CHANGED_FIRST' });
    expect(check.blockers[0]!.message).toMatch(/Don't place a new order/);
    // Once it is in an account, the normal message stays.
    await t.domains.attachExistingDomain(t.a.tenantId, 'tagged.co.uk');
    expect((await t.domains.checkTransfer('tagged.co.uk')).blockers[0]!.code).toBe('ALREADY_HERE');
  });
});
