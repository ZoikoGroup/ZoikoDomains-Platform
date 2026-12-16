import { describe, expect, it } from 'vitest';
import { UpdateDnsRecordSchema } from '@zoiko/shared';
import { MemoryStore } from '../src/store/memory.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { DomainService } from '../src/services/domain-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';

async function setup(opts: { liveFailingRegistrar?: boolean } = {}) {
  const store = new MemoryStore();
  await store.ensureAccount({ accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST' });
  const registrar = new FakeRegistrarAdapter();
  const user = await store.createUser({ email: 'dns@zoiko.test', passwordHash: 'hash', displayName: 'DNS' } as never);
  await new DomainService(store, registrar).register({
    tenantId: user.tenantId, userId: user.userId, idempotencyKey: 'dns-1', domainName: 'zonetest.com', years: 1, expectedPriceMinor: 1299, currency: 'USD',
  });
  const [domain] = await store.listDomains(user.tenantId);
  let dnsRegistrar: FakeRegistrarAdapter = registrar;
  if (opts.liveFailingRegistrar) {
    // Behaves like the live registrar refusing the zone.
    dnsRegistrar = Object.assign(Object.create(registrar), {
      accountId: 'live-account',
      syncDnsZone: async () => {
        throw new Error('zone rejected');
      },
    });
  }
  const dns = new DomainDnsService(store, dnsRegistrar);
  return { store, dns, actor: user as never, domainId: domain!.domainId, tenantId: user.tenantId };
}

describe('DNS zone safety', () => {
  it('editing only the value keeps the TTL', () => {
    expect(UpdateDnsRecordSchema.parse({ value: '1.2.3.4' })).toEqual({ value: '1.2.3.4' });
  });

  it('turns a full host name into a relative one', async () => {
    const { dns, actor, domainId } = await setup();
    const a = await dns.createDnsRecord(actor, domainId, { type: 'A', name: 'shop.zonetest.com', value: '1.2.3.4', ttl: 300 });
    const b = await dns.createDnsRecord(actor, domainId, { type: 'TXT', name: 'zonetest.com', value: 'hello-verify', ttl: 300 });
    expect([a.name, b.name]).toEqual(['shop', '@']);
  });

  it('rejects a CNAME next to other records, duplicates and MX without priority', async () => {
    const { dns, actor, domainId } = await setup();
    await dns.createDnsRecord(actor, domainId, { type: 'A', name: 'app', value: '1.2.3.4', ttl: 300 });
    await expect(dns.createDnsRecord(actor, domainId, { type: 'CNAME', name: 'app', value: 'x.example.net', ttl: 300 })).rejects.toMatchObject({ status: 422 });
    await expect(dns.createDnsRecord(actor, domainId, { type: 'A', name: 'app', value: '1.2.3.4', ttl: 300 })).rejects.toMatchObject({ status: 422 });
    await expect(dns.createDnsRecord(actor, domainId, { type: 'MX', name: '@', value: 'mx.example.net', ttl: 300 })).rejects.toMatchObject({ status: 422 });
  });

  it('puts the zone back when the registrar refuses a change', async () => {
    const { store, dns, actor, domainId, tenantId } = await setup({ liveFailingRegistrar: true });
    const before = (await store.listDnsRecords(tenantId, domainId)).map((r) => `${r.type} ${r.name} ${r.value}`).sort();
    await expect(dns.createDnsRecord(actor, domainId, { type: 'A', name: 'new', value: '5.6.7.8', ttl: 300 })).rejects.toBeTruthy();
    const after = (await store.listDnsRecords(tenantId, domainId)).map((r) => `${r.type} ${r.name} ${r.value}`).sort();
    expect(after).toEqual(before);
  });
});

describe('nameservers and provider sync', () => {
  it('requires a child nameserver (glue) before using ns1.<own domain>', async () => {
    const { dns, actor, domainId } = await setup();
    await expect(
      dns.updateNameservers(actor, domainId, { mode: 'CUSTOM', nameservers: ['ns1.zonetest.com', 'ns2.zonetest.com'] } as never),
    ).rejects.toMatchObject({ code: 'GLUE_REQUIRED' });
    await dns.upsertChildNameserver(actor, domainId, { prefix: 'ns1', ipAddresses: ['192.0.2.10'] } as never);
    await dns.upsertChildNameserver(actor, domainId, { prefix: 'ns2', ipAddresses: ['192.0.2.11'] } as never);
    const updated = await dns.updateNameservers(actor, domainId, { mode: 'CUSTOM', nameservers: ['ns1.zonetest.com', 'ns2.zonetest.com'] } as never);
    expect(updated.nameservers).toEqual(['ns1.zonetest.com', 'ns2.zonetest.com']);
  });

  it('will not remove a child nameserver the domain still uses', async () => {
    const { dns, actor, domainId, store, tenantId } = await setup();
    await dns.upsertChildNameserver(actor, domainId, { prefix: 'ns1', ipAddresses: ['192.0.2.10'] } as never);
    await dns.upsertChildNameserver(actor, domainId, { prefix: 'ns2', ipAddresses: ['192.0.2.11'] } as never);
    await dns.updateNameservers(actor, domainId, { mode: 'CUSTOM', nameservers: ['ns1.zonetest.com', 'ns2.zonetest.com'] } as never);
    const [child] = await store.listChildNameservers(tenantId, domainId);
    await expect(dns.deleteChildNameserver(actor, domainId, child!.childNsId)).rejects.toMatchObject({ code: 'CHILD_NS_IN_USE' });
  });

  it('mirrors changes made at the DNS provider and keeps ids of unchanged records', async () => {
    const store = new MemoryStore();
    await store.ensureAccount({ accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST' });
    const registrar = new FakeRegistrarAdapter();
    const user = await store.createUser({ email: 'sync@zoiko.test', passwordHash: 'hash', displayName: 'Sync' } as never);
    await new DomainService(store, registrar).register({
      tenantId: user.tenantId, userId: user.userId, idempotencyKey: 'sync-1', domainName: 'synced.com', years: 1, expectedPriceMinor: 1299, currency: 'USD',
    });
    const [domain] = await store.listDomains(user.tenantId);
    await store.replaceDnsRecords(user.tenantId, domain!.domainId, [
      { type: 'A', name: '@', value: '1.1.1.1', ttl: 3600, priority: null },
      { type: 'TXT', name: '@', value: 'old-token', ttl: 3600, priority: null },
    ]);
    const keep = (await store.listDnsRecords(user.tenantId, domain!.domainId)).find((r) => r.type === 'A')!;
    const live = Object.assign(Object.create(registrar), {
      accountId: 'live-account',
      getDnsZoneRecords: async () => [
        { type: 'A', name: '@', value: '1.1.1.1', ttl: 3600, priority: null },
        { type: 'TXT', name: '@', value: '"google-site-verification=abc"', ttl: 300, priority: null },
        { type: 'MX', name: '@', value: 'mx.provider.test', ttl: 30, priority: 5 },
      ],
    });
    const dns = new DomainDnsService(store, live);
    expect(await dns.pullLiveZone(user.tenantId, domain!.domainId)).toBe(true);
    const after = await store.listDnsRecords(user.tenantId, domain!.domainId);
    expect(after.map((r) => `${r.type} ${r.value} ${r.ttl}`).sort()).toEqual([
      'A 1.1.1.1 3600',
      'MX mx.provider.test 30',
      'TXT "google-site-verification=abc" 300',
    ]);
    expect(after.find((r) => r.type === 'A')!.recordId).toBe(keep.recordId);
    expect(await dns.pullLiveZone(user.tenantId, domain!.domainId)).toBe(false); // already in sync
  });
});

describe('Verify delegation check', () => {
  it('treats the registrar nameservers as Zoiko DNS even when branded defaults are configured', async () => {
    const prev = process.env.DEFAULT_NAMESERVERS;
    process.env.DEFAULT_NAMESERVERS = 'ns1.zoikodomains.com,ns2.zoikodomains.com';
    try {
      const { dns, actor, domainId } = await setup();
      dns.setVerifyTools({
        liveNameservers: async () => ['ns1.openprovider.nl', 'ns2.openprovider.be', 'ns3.openprovider.eu'],
        lookup: async () => {
          throw Object.assign(new Error('none'), { code: 'ENODATA' });
        },
      });
      const res = await dns.verifyDnsRecords(actor, domainId);
      expect(res.delegationProblem).toBeNull();
      dns.setVerifyTools({ liveNameservers: async () => ['ns1.cloudflare.com', 'ns2.cloudflare.com'] });
      expect((await dns.verifyDnsRecords(actor, domainId)).delegationProblem).toContain('other nameservers');
    } finally {
      if (prev === undefined) delete process.env.DEFAULT_NAMESERVERS;
      else process.env.DEFAULT_NAMESERVERS = prev;
    }
  });
});
