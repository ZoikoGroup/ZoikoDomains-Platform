import { describe, expect, it, vi } from 'vitest';
import type { DnsScanResult } from '../src/domain/dns-scan.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { MemoryStore } from '../src/store/memory.js';

const SCAN: DnsScanResult = {
  nameservers: ['ns1.oldhost.net', 'ns2.oldhost.net'],
  authoritative: true,
  wildcard: false,
  records: [
    { type: 'A', name: '@', value: '203.0.113.10', ttl: 300, priority: null },
    { type: 'CNAME', name: 'www', value: 'example.com', ttl: 3600, priority: null },
    { type: 'MX', name: '@', value: 'mx.mailhost.net', ttl: 3600, priority: 10 },
    { type: 'TXT', name: '@', value: 'v=spf1 include:mailhost.net ~all', ttl: 3600, priority: null },
  ],
};

async function setup(accountId = 'fake-a') {
  const store = new MemoryStore();
  await store.ensureAccount({ accountId, providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST' });
  const registrar = new FakeRegistrarAdapter({ accountId });
  const domains = new DomainService(store, registrar);
  const dns = new DomainDnsService(store, registrar);
  dns.setDnsMoveTools({ nameserverExists: async () => true });
  const user = await store.createUser({
    email: 'owner@example.com',
    passwordHash: 'x',
    displayName: 'Owner',
    firstName: 'Own',
    lastName: 'Er',
  } as Parameters<MemoryStore['createUser']>[0]);
  const { operation } = await domains.register({
    tenantId: user.tenantId,
    idempotencyKey: 'reg-1',
    domainName: 'movetest-zoiko.com',
    years: 1,
    expectedPriceMinor: 1299,
    currency: 'USD',
  });
  const domainId = operation.domainId!;
  const actor = { ...user, userId: user.userId, tenantId: user.tenantId } as Parameters<DomainDnsService['moveDnsToZoiko']>[0];
  // The domain uses another DNS host (e.g. after a transfer that kept its nameservers).
  await dns.updateNameservers(actor, domainId, { mode: 'CUSTOM', nameservers: ['ns1.oldhost.net', 'ns2.oldhost.net'] });
  dns.setDnsMoveTools({ scanner: async () => SCAN });
  return { store, dns, domainId, actor, tenantId: user.tenantId };
}

const input = (records = SCAN.records) => ({ records: records.map((r) => ({ ...r })), confirm: true as const });

describe('Move DNS to Zoiko', () => {
  it('previews the records found at the current DNS host', async () => {
    const t = await setup();
    const p = await t.dns.previewDnsMove(t.tenantId, t.domainId);
    expect(p.alreadyOnZoiko).toBe(false);
    expect(p.currentNameservers).toEqual(['ns1.oldhost.net', 'ns2.oldhost.net']);
    expect(p.records).toHaveLength(4);
    expect(p.records.every((r) => r.problem === null)).toBe(true);
  });

  it('copies the records, then switches to Zoiko nameservers', async () => {
    const t = await setup();
    const res = await t.dns.moveDnsToZoiko(t.actor, t.domainId, input());
    expect(res.recordsCopied).toBe(4);
    const zone = await t.store.listDnsRecords(t.tenantId, t.domainId);
    expect(zone.map((r) => `${r.type} ${r.name} ${r.value}`).sort()).toEqual(
      ['A @ 203.0.113.10', 'CNAME www example.com', 'MX @ mx.mailhost.net', 'TXT @ v=spf1 include:mailhost.net ~all'].sort(),
    );
    expect(zone.find((r) => r.type === 'MX')!.priority).toBe(10);
    const domain = await t.store.getDomain(t.tenantId, t.domainId);
    expect(domain!.nameservers).toEqual([]); // [] = Zoiko default nameservers
    // Now on Zoiko: preview says so and a second move is refused.
    expect((await t.dns.previewDnsMove(t.tenantId, t.domainId)).alreadyOnZoiko).toBe(true);
    await expect(t.dns.moveDnsToZoiko(t.actor, t.domainId, input())).rejects.toMatchObject({ code: 'ALREADY_ON_ZOIKO_DNS' });
  });

  it('rejects invalid records and CNAME clashes without changing anything', async () => {
    const t = await setup();
    await expect(
      t.dns.moveDnsToZoiko(t.actor, t.domainId, input([{ type: 'A', name: '@', value: 'not-an-ip', ttl: 3600, priority: null }])),
    ).rejects.toMatchObject({ code: 'INVALID_DNS_RECORD' });
    await expect(
      t.dns.moveDnsToZoiko(
        t.actor,
        t.domainId,
        input([
          { type: 'CNAME', name: 'www', value: 'example.com', ttl: 3600, priority: null },
          { type: 'A', name: 'www', value: '203.0.113.10', ttl: 3600, priority: null },
        ]),
      ),
    ).rejects.toMatchObject({ code: 'INVALID_DNS_RECORD' });
    const domain = await t.store.getDomain(t.tenantId, t.domainId);
    expect(domain!.nameservers).toEqual(['ns1.oldhost.net', 'ns2.oldhost.net']);
  });

  it('live: does NOT switch nameservers when Zoiko DNS does not serve the records yet', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 1000 });
    try {
      const t = await setup('openprovider-live');
      const check = vi.fn(async (_ns: string[], _d: string, recs: Array<{ type: string }>) => recs.slice(0, 1));
      t.dns.setDnsMoveTools({ zoneCheck: check as never });
      const settled = t.dns.moveDnsToZoiko(t.actor, t.domainId, input()).catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(await settled).toMatchObject({ code: 'ZONE_NOT_READY' });
      expect(check).toHaveBeenCalledTimes(4);
      const domain = await t.store.getDomain(t.tenantId, t.domainId);
      expect(domain!.nameservers).toEqual(['ns1.oldhost.net', 'ns2.oldhost.net']);

      // Once Zoiko DNS serves them, the move completes and is marked verified.
      t.dns.setDnsMoveTools({ zoneCheck: (async () => []) as never });
      const res = await t.dns.moveDnsToZoiko(t.actor, t.domainId, input());
      expect(res.verified).toBe(true);
      expect((await t.store.getDomain(t.tenantId, t.domainId))!.nameservers).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});
