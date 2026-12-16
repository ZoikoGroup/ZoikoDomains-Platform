import { describe, expect, it } from 'vitest';
import { expectedLive, verifyRecords, type LiveLookup } from '../src/domain/dns-verify.js';

const rec = (type: string, name: string, value: string, priority: number | null = null) => ({ recordId: `${type}-${name}-${value}`, type, name, value, ttl: 3600, priority });
const zone: Record<string, string[]> = {
  'A example.com': ['203.0.113.5'],
  'CNAME www.example.com': ['example.com'],
  'MX example.com': ['10 mail.provider.test'],
  'TXT example.com': ['v=spf1 include:a.test ~all', 'v=spf1 include:b.test ~all'],
  'TXT _dmarc.example.com': ['DMARC p=none'],
  'AAAA v6.example.com': ['2001:0db8:0000:0000:0000:0000:0000:0001'],
  'A lan.example.com': ['192.168.1.20'],
  'CNAME shop.example.com': ['shops.myshopify.com'],
};
const lookup: LiveLookup = async (host, type) => {
  const v = zone[`${type} ${host}`];
  if (!v) throw Object.assign(new Error('none'), { code: 'ENODATA' });
  return v;
};
const exists = async (h: string) => h !== 'typo.provider.test';
const run = (records: ReturnType<typeof rec>[], delegationProblem: string | null = null) =>
  verifyRecords('example.com', records, { lookup, hostExists: exists, delegationProblem });

describe('DNS Verify', () => {
  it('confirms correct records, including compressed IPv6', async () => {
    const [a, v6] = await run([rec('A', '@', '203.0.113.5'), rec('AAAA', 'v6', '2001:db8::1')]);
    expect([a!.status, v6!.status]).toEqual(['OK', 'OK']);
  });

  it('explains a wrong value with what is live', async () => {
    const [r] = await run([rec('A', '@', '203.0.113.9')]);
    expect(r!.status).toBe('MISMATCH');
    expect(r!.reason).toContain('203.0.113.5');
  });

  it('reports a record that is not live', async () => {
    const [r] = await run([rec('TXT', 'verify', 'token-123')]);
    expect(r!.status).toBe('MISSING');
  });

  it('flags a record hidden behind a CNAME', async () => {
    const [r] = await run([rec('A', 'www', '203.0.113.5')]);
    expect(r!.status).toBe('CONFLICT');
    expect(r!.reason).toContain('CNAME');
  });

  it('warns about private IPs, two SPF records and broken DMARC', async () => {
    zone['A lan.example.com'] = ['192.168.1.20'];
    const [lan, spf, dmarc] = await run([
      rec('A', 'lan', '192.168.1.20'),
      rec('TXT', '@', 'v=spf1 include:a.test ~all'),
      rec('TXT', '_dmarc', 'DMARC p=none'),
    ]);
    expect([lan!.status, spf!.status, dmarc!.status]).toEqual(['WARNING', 'WARNING', 'WARNING']);
    expect(lan!.reason).toContain('private');
    expect(spf!.reason).toContain('more than one SPF');
    expect(dmarc!.reason).toContain('v=DMARC1');
  });

  it('warns when a CNAME target does not exist', async () => {
    zone['CNAME typo.example.com'] = ['typo.provider.test'];
    const [r] = await run([rec('CNAME', 'typo', 'typo.provider.test.')]);
    expect(r!.status).toBe('WARNING');
    expect(r!.reason).toContain('does not exist');
  });

  it('marks every record not in use when nameservers point elsewhere', async () => {
    const res = await run([rec('A', '@', '203.0.113.5')], 'uses other nameservers');
    expect(res[0]!.status).toBe('NOT_USED');
  });

  it('formats MX, SRV and CAA the way DNS answers them', () => {
    expect(expectedLive(rec('MX', '@', 'Mail.Provider.test.', 10))).toBe('10 mail.provider.test');
    expect(expectedLive(rec('SRV', '_sip._tcp', '5 5060 sip.provider.test', 10))).toBe('10 5 5060 sip.provider.test');
    expect(expectedLive(rec('CAA', '@', '0 issue "letsencrypt.org"'))).toBe('0 issue letsencrypt.org');
  });
});
