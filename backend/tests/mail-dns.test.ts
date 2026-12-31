import { describe, expect, it } from 'vitest';
import type { AuthUser, DnsRecordDto, MailDnsRecordDto } from '@zoiko/shared';
import { MailDnsConflictError, MailDnsLinker, mergeSpf, unmergeSpf, type MailDnsResolver } from '../src/mail/mail-dns.js';

const actor = { userId: 'u1', tenantId: 't1', email: 'a@b.c', displayName: 'A' } as AuthUser;

function zoneWriter(initial: Partial<DnsRecordDto>[] = []) {
  let n = 0;
  const zone: DnsRecordDto[] = initial.map((r) => ({
    recordId: `r${n++}`, domainId: 'd1', ttl: 3600, priority: null, createdAt: '', updatedAt: '', type: 'A', name: '@', value: '', ...r,
  }) as DnsRecordDto);
  const writer = {
    list: async () => zone.map((r) => ({ ...r })),
    create: async (_a: AuthUser, _d: string, i: { type: string; name: string; value: string; ttl: number; priority?: number | null }) => {
      const rec = { recordId: `r${n++}`, domainId: 'd1', createdAt: '', updatedAt: '', ...i, priority: i.priority ?? null } as DnsRecordDto;
      zone.push(rec);
      return rec;
    },
    update: async (_a: AuthUser, _d: string, id: string, patch: Partial<DnsRecordDto>) => {
      const r = zone.find((x) => x.recordId === id)!;
      Object.assign(r, patch);
      return r;
    },
    remove: async (_a: AuthUser, _d: string, id: string) => {
      zone.splice(zone.findIndex((x) => x.recordId === id), 1);
    },
  };
  return { zone, writer };
}

const wanted: MailDnsRecordDto[] = [
  { type: 'MX', name: '@', value: 'mx.mail.test', priority: 10, purpose: 'RECEIVE' },
  { type: 'TXT', name: '@', value: 'v=spf1 include:spf.mail.test ~all', purpose: 'SPF' },
  { type: 'TXT', name: 'dkim._domainkey', value: 'v=DKIM1; k=rsa; p=KEY', purpose: 'DKIM' },
  { type: 'TXT', name: '_dmarc', value: 'v=DMARC1; p=none', purpose: 'DMARC' },
];

describe('SPF merge', () => {
  it('adds our include before the policy and keeps the policy', () => {
    expect(mergeSpf('v=spf1 include:_spf.google.com -all', 'v=spf1 include:spf.mail.test ~all')).toBe(
      'v=spf1 include:_spf.google.com include:spf.mail.test -all',
    );
    expect(mergeSpf('v=spf1 include:spf.mail.test ~all', 'v=spf1 include:spf.mail.test ~all')).toBe('v=spf1 include:spf.mail.test ~all');
    expect(mergeSpf('"v=spf1 a"', 'v=spf1 include:x ~all')).toBe('v=spf1 a include:x ~all');
  });
  it('removes only our include', () => {
    expect(unmergeSpf('v=spf1 include:_spf.google.com include:spf.mail.test -all', 'v=spf1 include:spf.mail.test ~all')).toBe(
      'v=spf1 include:_spf.google.com -all',
    );
    expect(unmergeSpf('v=spf1 include:spf.mail.test ~all', 'v=spf1 include:spf.mail.test ~all')).toBeNull();
  });
});

describe('MailDnsLinker', () => {
  it('returns the provider records as-is (Zoiko Mail owns autoconfig, ZoikoDomains adds nothing)', () => {
    const l = new MailDnsLinker(zoneWriter().writer);
    const d = l.desired(wanted, 'mail.zoikodomains.com');
    expect(d.filter((r) => r.purpose === 'AUTOCONFIG')).toHaveLength(0);
    expect(d.map((r) => r.purpose)).toEqual(['RECEIVE', 'SPF', 'DKIM', 'DMARC']);
  });

  it('writes all records into an empty zone', async () => {
    const { zone, writer } = zoneWriter([{ type: 'A', name: '@', value: '1.2.3.4' }]);
    const l = new MailDnsLinker(writer);
    const res = await l.apply(actor, 'd1', l.desired(wanted, 'mail.z.com'), { replaceMx: false });
    expect(res.added).toBe(4);
    expect(zone.find((r) => r.type === 'MX')).toMatchObject({ value: 'mx.mail.test', priority: 10 });
    expect(zone.find((r) => r.type === 'A')).toBeTruthy(); // website untouched
    // Re-applying changes nothing.
    expect(await l.apply(actor, 'd1', l.desired(wanted, 'mail.z.com'), { replaceMx: false })).toEqual({ added: 0, updated: 0, removed: 0 });
  });

  it('refuses to take over mail from another provider without confirmation', async () => {
    const { zone, writer } = zoneWriter([{ type: 'MX', name: '@', value: 'aspmx.l.google.com', priority: 1 }]);
    const l = new MailDnsLinker(writer);
    await expect(l.apply(actor, 'd1', wanted, { replaceMx: false })).rejects.toBeInstanceOf(MailDnsConflictError);
    // Only the DKIM key (own name, harmless) is written; MX, SPF and autoconfig stay untouched.
    expect(zone.filter((r) => r.name !== '@' || r.type !== 'MX').every((r) => r.name.includes('_domainkey'))).toBe(true);
    expect(zone.filter((r) => r.type === 'MX').map((r) => r.value)).toEqual(['aspmx.l.google.com']);
    expect(zone.some((r) => r.type === 'TXT' && r.name === '@')).toBe(false);
    await l.apply(actor, 'd1', wanted, { replaceMx: true });
    expect(zone.filter((r) => r.type === 'MX').map((r) => r.value)).toEqual(['mx.mail.test']);
  });

  it('merges into an existing SPF and keeps an existing DMARC policy', async () => {
    const { zone, writer } = zoneWriter([
      { type: 'TXT', name: '@', value: 'v=spf1 include:sendgrid.net -all' },
      { type: 'TXT', name: '_dmarc', value: 'v=DMARC1; p=reject' },
    ]);
    const l = new MailDnsLinker(writer);
    await l.apply(actor, 'd1', wanted, { replaceMx: false });
    expect(zone.filter((r) => r.type === 'TXT' && r.name === '@')).toHaveLength(1);
    expect(zone.find((r) => r.name === '@' && r.type === 'TXT')!.value).toBe('v=spf1 include:sendgrid.net include:spf.mail.test -all');
    expect(zone.find((r) => r.name === '_dmarc')!.value).toBe('v=DMARC1; p=reject');
  });

  it('does not overwrite a customer record on autoconfig', async () => {
    const { zone, writer } = zoneWriter([{ type: 'A', name: 'autoconfig', value: '9.9.9.9' }]);
    const l = new MailDnsLinker(writer);
    await l.apply(actor, 'd1', l.desired(wanted, 'mail.z.com'), { replaceMx: false });
    expect(zone.filter((r) => r.name === 'autoconfig')).toHaveLength(1);
  });

  it('accepts an autoconfig CNAME supplied in the provider record set', () => {
    const l = new MailDnsLinker(zoneWriter().writer);
    const zone = [{ recordId: 'x', domainId: 'd1', type: 'CNAME', name: 'autoconfig', value: 'mail-stg.op-email.eu', ttl: 900, priority: null, createdAt: '', updatedAt: '' }] as DnsRecordDto[];
    const providerAutoconfig = [{ type: 'CNAME', name: 'autoconfig', value: 'mail-stg.op-email.eu', purpose: 'AUTOCONFIG' }] as MailDnsRecordDto[];
    const { statuses } = l.inspect(zone, l.desired(providerAutoconfig, ''));
    expect(statuses.find((s) => s.record.name === 'autoconfig')!.zone).toBe('OK');
  });

  it('removes only Zoiko Mail records', async () => {
    const { zone, writer } = zoneWriter([
      { type: 'A', name: '@', value: '1.2.3.4' },
      { type: 'TXT', name: '@', value: 'v=spf1 include:sendgrid.net -all' },
    ]);
    const l = new MailDnsLinker(writer);
    const desired = l.desired(wanted, 'mail.z.com');
    await l.apply(actor, 'd1', desired, { replaceMx: false });
    await l.remove(actor, 'd1', desired);
    expect(zone.map((r) => `${r.type} ${r.name} ${r.value}`).sort()).toEqual([
      'A @ 1.2.3.4',
      'TXT @ v=spf1 include:sendgrid.net -all',
      'TXT _dmarc v=DMARC1; p=none',
    ]);
  });

  it('checks the zone and public DNS', async () => {
    const { writer } = zoneWriter();
    const resolver: MailDnsResolver = {
      resolveMx: async () => [{ exchange: 'mx.mail.test.', priority: 10 }],
      resolveTxt: async (h) =>
        h === 'example.com' ? [['v=spf1 include:spf.mail.test ', '~all']] : h.startsWith('_dmarc') ? [['v=DMARC1; p=none']] : [],
      resolveCname: async () => {
        throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' });
      },
    };
    const l = new MailDnsLinker(writer, resolver);
    const res = await l.check('t1', 'd1', 'example.com', wanted);
    expect(res.records.map((r) => [r.record.purpose, r.zone, r.live])).toEqual([
      ['RECEIVE', 'MISSING', 'OK'],
      ['SPF', 'MISSING', 'OK'],
      ['DKIM', 'MISSING', 'MISSING'],
      ['DMARC', 'MISSING', 'OK'],
    ]);
    expect(res.receivingReady).toBe(true);
    expect(res.allLive).toBe(false);
  });

  it('flags MX that points elsewhere as a mismatch', async () => {
    const resolver: MailDnsResolver = {
      resolveMx: async () => [{ exchange: 'aspmx.l.google.com', priority: 1 }],
      resolveTxt: async () => [],
      resolveCname: async () => [],
    };
    const res = await new MailDnsLinker(zoneWriter().writer, resolver).check('t1', null, 'example.com', wanted);
    expect(res.records[0]!.live).toBe('MISMATCH');
    expect(res.receivingReady).toBe(false);
  });
});

describe('mail DNS edge cases', () => {
  it('turns an SPF redirect into an include so it keeps working', () => {
    expect(mergeSpf('v=spf1 redirect=_spf.google.com', 'v=spf1 include:spf.mail.test ~all')).toBe(
      'v=spf1 include:_spf.google.com include:spf.mail.test ~all',
    );
  });

  it('reports two SPF records as a conflict instead of OK', () => {
    const l = new MailDnsLinker({} as never);
    const { statuses } = l.inspect(
      [
        { recordId: 'a', type: 'TXT', name: '@', value: 'v=spf1 include:spf.mail.test ~all' },
        { recordId: 'b', type: 'TXT', name: '@', value: 'v=spf1 include:other.test ~all' },
      ] as never,
      [{ type: 'TXT', name: '@', value: 'v=spf1 include:spf.mail.test ~all', purpose: 'SPF' }],
    );
    expect(statuses[0]!.zone).toBe('CONFLICT');
  });

  it('accepts a DMARC CNAME and matches DKIM names regardless of case', () => {
    const l = new MailDnsLinker({} as never);
    const desired = l.desired(
      [
        { type: 'TXT', name: '_dmarc', value: 'v=DMARC1; p=none', purpose: 'DMARC' },
        { type: 'CNAME', name: 'ABC._domainkey', value: 'abc.dkim.example', purpose: 'DKIM' },
      ],
      '',
    );
    const { statuses } = l.inspect(
      [
        { recordId: 'a', type: 'CNAME', name: '_dmarc', value: 'dmarc.service.test' },
        { recordId: 'b', type: 'CNAME', name: 'abc._domainkey', value: 'abc.dkim.example' },
      ] as never,
      desired,
    );
    expect(statuses.map((s) => s.zone)).toEqual(['OK', 'OK']);
  });
});

describe('SPF ownership and limits', () => {
  it('removing email takes out only the SPF entries Zoiko added', async () => {
    const { zone, writer } = zoneWriter([{ type: 'TXT', name: '@', value: 'v=spf1 include:spf.mail.test include:_spf.google.com ~all' }]);
    const l = new MailDnsLinker(writer);
    // Customer already had our include before Zoiko Mail: nothing of theirs is removed.
    await l.remove(actor, 'd1', wanted, []);
    expect(zone.find((r) => r.type === 'TXT')!.value).toBe('v=spf1 include:spf.mail.test include:_spf.google.com ~all');
    await l.remove(actor, 'd1', wanted, ['include:spf.mail.test']);
    expect(zone.find((r) => r.type === 'TXT')!.value).toBe('v=spf1 include:_spf.google.com ~all');
  });

  it('counts SPF lookups through includes and flags more than 10', async () => {
    const { countSpfLookups } = await import('../src/mail/mail-dns.js');
    const txt = async (h: string) => (h === 'big.test' ? [['v=spf1 include:a.test include:b.test include:c.test include:d.test include:e.test include:f.test ~all']] : [['v=spf1 ip4:192.0.2.1 ~all']]);
    expect(await countSpfLookups('v=spf1 include:big.test mx a ~all', txt)).toBe(9);
    expect(await countSpfLookups('v=spf1 include:big.test include:big.test ~all', txt)).toBeGreaterThan(10);
  });
});
