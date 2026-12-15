import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { DnsRecordDto } from '@zoiko/shared';
import { FakeMailHost } from '../src/mail/fake-host.js';
import { MailDnsLinker, type MailDnsResolver, type MailDnsWriter } from '../src/mail/mail-dns.js';
import { MailService } from '../src/mail/mail-service.js';
import { MemoryMailStore } from '../src/mail/store.js';
import { MemoryStore } from '../src/store/memory.js';

const A = { tenantId: 't-dns', userId: randomUUID(), email: 'owner@acme.com' };
const YEAR = new Date(Date.now() + 365 * 864e5).toISOString();

function setup(initial: Partial<DnsRecordDto>[] = [], nameservers: string[] = []) {
  const store = new MemoryStore();
  const zone: DnsRecordDto[] = [];
  let n = 0;
  const add = (r: Partial<DnsRecordDto>) => {
    const rec = { recordId: `r${n++}`, domainId: 'x', ttl: 3600, priority: null, createdAt: '', updatedAt: '', type: 'A', name: '@', value: '', ...r } as DnsRecordDto;
    zone.push(rec);
    return rec;
  };
  initial.forEach(add);
  const writer: MailDnsWriter = {
    list: async () => zone.map((r) => ({ ...r })),
    create: async (_a, _d, i) => add({ ...i, priority: i.priority ?? null }),
    update: async (_a, _d, id, p) => Object.assign(zone.find((r) => r.recordId === id)!, p),
    remove: async (_a, _d, id) => void zone.splice(zone.findIndex((r) => r.recordId === id), 1),
  };
  const resolver: MailDnsResolver = { resolveMx: async () => [], resolveTxt: async () => [], resolveCname: async () => [] };
  const mail = new MailService(new MemoryMailStore(), store, new FakeMailHost(), new MailDnsLinker(writer, resolver));
  const domainId = randomUUID();
  store.domains.set(domainId, {
    domainId, tenantId: A.tenantId, nameALabel: 'acme.com', nameULabel: 'acme.com', lifecycleState: 'ACTIVE', expiresAt: YEAR,
    sponsorId: null, accountId: null, epoch: null, autoRenew: true, registrarLock: true, dnssecEnabled: false, privacyEnabled: false,
    nameservers,
  });
  return { mail, zone };
}

describe('email <-> domain DNS', () => {
  it('turning on email writes the DNS records and activates the domain', async () => {
    const { mail, zone } = setup([{ type: 'A', name: '@', value: '1.2.3.4' }]);
    const res = await mail.enableDomainWithDns(A, 'acme.com', { replaceMx: false });
    expect(res.dns).toBe('APPLIED');
    expect(res.domain.status).toBe('ACTIVE');
    expect(res.domain.dnsMode).toBe('MANAGED');
    expect(zone.some((r) => r.type === 'MX')).toBe(true);
    expect(zone.some((r) => r.type === 'TXT' && r.value.startsWith('v=spf1'))).toBe(true);
    expect(zone.some((r) => r.name === 'autoconfig')).toBe(true);
  });

  it('asks before taking over email from another provider', async () => {
    const { mail, zone } = setup([{ type: 'MX', name: '@', value: 'aspmx.l.google.com', priority: 1 }]);
    const res = await mail.enableDomainWithDns(A, 'acme.com', { replaceMx: false });
    expect(res).toMatchObject({ dns: 'MX_CONFLICT', otherMx: ['aspmx.l.google.com'] });
    expect(res.domain.status).toBe('PENDING_DNS');
    expect(zone.filter((r) => r.type === 'MX')).toHaveLength(1);
    const again = await mail.applyDns(A, res.domain.mailDomainId, { replaceMx: true });
    expect(again.dns).toBe('APPLIED');
    expect(zone.filter((r) => r.type === 'MX').map((r) => r.value)).not.toContain('aspmx.l.google.com');
  });

  it('domains on other nameservers are not touched', async () => {
    const { mail, zone } = setup([], ['ns1.cloudflare.com', 'ns2.cloudflare.com']);
    const res = await mail.enableDomainWithDns(A, 'acme.com', { replaceMx: false });
    expect(res.dns).toBe('EXTERNAL');
    expect(res.domain.dnsMode).toBe('EXTERNAL');
    expect(zone).toHaveLength(0);
  });

  it('the registrar\'s own nameservers count as Zoiko DNS', async () => {
    const { mail, zone } = setup([], ['ns1.openprovider.nl', 'ns2.openprovider.be', 'ns3.openprovider.eu']);
    const res = await mail.enableDomainWithDns(A, 'acme.com', { replaceMx: false });
    expect(res.dns).toBe('APPLIED');
    expect(zone.some((r) => r.type === 'MX')).toBe(true);
  });

  it('check fills in missing records; removing email cleans them up', async () => {
    const { mail, zone } = setup([{ type: 'A', name: '@', value: '1.2.3.4' }]);
    const { domain } = await mail.enableDomainWithDns(A, 'acme.com', { replaceMx: false });
    zone.splice(zone.findIndex((r) => r.type === 'MX'), 1); // someone deleted MX
    const check = await mail.checkDns(A, domain.mailDomainId);
    expect(check.records.filter((r) => r.zone !== "OK").map((r) => [r.record.purpose, r.record.name, r.record.value, r.zone])).toEqual([]);
    await mail.removeDomain(A, domain.mailDomainId);
    expect(zone.map((r) => `${r.type} ${r.name}`).sort()).toEqual(['A @', 'TXT _dmarc']);
  });
});
