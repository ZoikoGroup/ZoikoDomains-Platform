import { promises as dnsPromises } from 'node:dns';
import { isIPv6 } from 'node:net';
import { lookup } from '../mail/mail-dns.js';

export type RecordVerifyStatus = 'OK' | 'WARNING' | 'MISMATCH' | 'MISSING' | 'CONFLICT' | 'NOT_USED' | 'UNKNOWN';

export interface VerifiableRecord {
  recordId: string;
  type: string;
  name: string;
  value: string;
  ttl: number;
  priority: number | null;
}

export interface RecordVerifyResult {
  recordId: string;
  status: RecordVerifyStatus;
  /** What the internet answers for this name and type right now. */
  live: string[];
  reason: string;
}

/** Live answers for one name + type, normalised for comparison (throws ENOTFOUND/ENODATA when none). */
export type LiveLookup = (host: string, type: string, zone: string) => Promise<string[]>;

const stripDot = (v: string) => v.trim().replace(/\.$/, '').toLowerCase();
const unquote = (v: string) => v.trim().replace(/"\s+"/g, '').replace(/^"|"$/g, '');

function expandIpv6(ip: string): string {
  if (!isIPv6(ip)) return ip.toLowerCase();
  const [head, tail = ''] = ip.toLowerCase().split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const fill = ip.includes('::') ? Array(8 - h.length - t.length).fill('0') : [];
  return [...h, ...fill, ...t].map((g) => g.padStart(4, '0')).join(':');
}

/** How a stored record should look in a live answer (same shape as liveLookup returns). */
export function expectedLive(r: VerifiableRecord): string {
  switch (r.type) {
    case 'A':
      return r.value.trim();
    case 'AAAA':
      return expandIpv6(r.value.trim());
    case 'CNAME':
    case 'NS':
      return stripDot(r.value);
    case 'MX':
      return `${r.priority ?? 0} ${stripDot(r.value)}`;
    case 'TXT':
      return unquote(r.value);
    case 'SRV': {
      // Stored as "weight port target" (priority separate) or "priority weight port target".
      const t = r.value.trim().split(/\s+/);
      const [w, port, target] = t.length >= 4 ? t.slice(1) : t;
      return `${r.priority ?? (t.length >= 4 ? t[0] : 0)} ${w} ${port} ${stripDot(target ?? '')}`;
    }
    case 'CAA': {
      const m = /^(\d+)\s+(\S+)\s+(.+)$/.exec(r.value.trim());
      return m ? `${m[1]} ${m[2]!.toLowerCase()} ${unquote(m[3]!).toLowerCase()}` : r.value.trim().toLowerCase();
    }
    default:
      return r.value.trim();
  }
}

/** Default lookup: the domain's own nameservers first (exact, no caching delay), then the normal resolver. */
export const liveLookup: LiveLookup = async (host, type, zone) => {
  const q = <T>(fn: (r: dnsPromises.Resolver | typeof dnsPromises) => Promise<T>, cnameMatters = true) =>
    lookup(host, zone, (r) => fn(r), () => fn(dnsPromises), cnameMatters);
  switch (type) {
    case 'A':
      return q((r) => r.resolve4(host));
    case 'AAAA':
      return (await q((r) => r.resolve6(host))).map(expandIpv6);
    case 'CNAME':
      return (await q((r) => r.resolveCname(host), false)).map(stripDot);
    case 'NS':
      return (await q((r) => r.resolveNs(host))).map(stripDot);
    case 'MX':
      return (await q((r) => r.resolveMx(host))).map((m) => `${m.priority} ${stripDot(m.exchange)}`);
    case 'TXT':
      return (await q((r) => r.resolveTxt(host))).map((parts) => parts.join(''));
    case 'SRV':
      return (await q((r) => r.resolveSrv(host))).map((s) => `${s.priority} ${s.weight} ${s.port} ${stripDot(s.name)}`);
    case 'CAA':
      return (await q((r) => r.resolveCaa(host))).map((c) => {
        const tag = (['issue', 'issuewild', 'iodef', 'contactemail', 'contactphone'] as const).find((k) => k in c) ?? 'issue';
        return `${c.critical ?? 0} ${tag} ${String((c as unknown as Record<string, unknown>)[tag] ?? '').toLowerCase()}`;
      });
    default:
      return [];
  }
};

function isPrivateIpv4(ip: string): boolean {
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 172 && b! >= 16 && b! <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b! >= 64 && b! <= 127);
}

/**
 * Does a hostname exist? needIp: it must have an IPv4/IPv6 address (MX/NS/SRV targets). Otherwise
 * any DNS data counts (a CNAME target may hold only TXT, e.g. a DKIM key). Uses the normal resolver.
 */
export type HostExists = (host: string, needIp: boolean) => Promise<boolean>;
const hostExists: HostExists = async (host, needIp) => {
  const results = await Promise.allSettled([dnsPromises.resolve4(host), dnsPromises.resolve6(host)]);
  if (results.some((x) => x.status === 'fulfilled' && x.value.length > 0)) return true;
  if (needIp) return false;
  // ENODATA = the name exists with other record types; only ENOTFOUND means it does not exist.
  return results.some((x) => x.status === 'rejected' && (x.reason as { code?: string }).code === 'ENODATA');
};

/** Problems with a record that is live but probably not what the customer wants. */
async function sanityProblem(r: VerifiableRecord, live: string[], domainName: string, exists: HostExists, look: LiveLookup): Promise<string | null> {
  const v = r.value.trim();
  if (r.type === 'A' && isPrivateIpv4(v)) {
    return `${v} is a private/internal network address, so visitors on the internet cannot reach it. Use your server's public IP address.`;
  }
  if (r.type === 'AAAA' && /^(fe80:|fc|fd|::1$)/i.test(v)) {
    return `${v} is a private/link-local IPv6 address that the internet cannot reach. Use your server's public IPv6 address.`;
  }
  if (r.type === 'CNAME' || r.type === 'MX' || r.type === 'NS' || r.type === 'SRV') {
    const target = stripDot(r.type === 'SRV' ? (v.split(/\s+/).pop() ?? '') : v);
    const needIp = r.type !== 'CNAME';
    if (target && target !== '.' && !(await exists(target, needIp))) {
      return needIp
        ? `${target} has no IP address, so this ${r.type} record leads nowhere. Check the spelling with the service that gave you this value.`
        : `${target} does not exist, so this alias leads nowhere. Check the spelling with the service that gave you this value.`;
    }
    if (r.type === 'MX' && (await look(target, 'CNAME', target).catch(() => [] as string[])).length) {
      return `${target} is an alias (CNAME). Mail servers must point at a real host name, so some senders will reject mail. Use the host name your email provider gives for MX.`;
    }
  }
  if (r.type === 'TXT') {
    if (/^v=spf1/i.test(unquote(v)) && live.filter((t) => /^v=spf1/i.test(t)).length > 1) {
      return `There is more than one SPF record (v=spf1) on this name. Only one is allowed, so receivers treat SPF as failed. Merge them into one record.`;
    }
    if (r.name === '_dmarc' || r.name.startsWith('_dmarc.')) {
      if (!/^v=DMARC1;\s*p=(none|quarantine|reject)\b/i.test(unquote(v))) {
        return 'A DMARC record must start with "v=DMARC1; p=none" (or p=quarantine / p=reject). As written, receivers ignore it.';
      }
    }
  }
  if (r.type === 'CNAME' && stripDot(v) === (r.name === '@' ? domainName : `${r.name}.${domainName}`)) {
    return 'This CNAME points to itself, which creates a loop. Point it to a different host name.';
  }
  return null;
}

function ttlText(seconds: number): string {
  if (seconds < 120) return `${seconds} seconds`;
  if (seconds < 7200) return `${Math.round(seconds / 60)} minutes`;
  return `${Math.round(seconds / 3600)} hours`;
}

/**
 * Compare each saved record with what is live. `delegationProblem` is set when the domain's
 * nameservers are not the ones serving this zone, so none of these records are in use.
 */
export async function verifyRecords(
  domainName: string,
  records: VerifiableRecord[],
  opts: { delegationProblem?: string | null; lookup?: LiveLookup; hostExists?: HostExists } = {},
): Promise<RecordVerifyResult[]> {
  const look = opts.lookup ?? liveLookup;
  const fqdn = (n: string) => (n === '@' ? domainName : `${n}.${domainName}`);
  return Promise.all(
    records.map(async (r): Promise<RecordVerifyResult> => {
      if (opts.delegationProblem) return { recordId: r.recordId, status: 'NOT_USED', live: [], reason: opts.delegationProblem };
      const host = fqdn(r.name);
      const want = expectedLive(r);
      let live: string[];
      try {
        live = await look(host, r.type, domainName);
      } catch (err) {
        const code = (err as { code?: string }).code;
        if (code !== 'ENOTFOUND' && code !== 'ENODATA') {
          return { recordId: r.recordId, status: 'UNKNOWN', live: [], reason: 'The DNS check could not be completed right now. Please try again in a minute.' };
        }
        live = [];
      }
      const norm = (v: string) => (r.type === 'TXT' ? v : v.toLowerCase());
      if (live.some((v) => norm(v) === norm(want))) {
        const problem = await sanityProblem(r, live, domainName, opts.hostExists ?? hostExists, look).catch(() => null);
        if (problem) return { recordId: r.recordId, status: 'WARNING', live, reason: `Live, but: ${problem}` };
        return {
          recordId: r.recordId,
          status: 'OK',
          live,
          reason: `Live and correct. Networks that cached an older answer may take up to ${ttlText(r.ttl)} (the TTL) to update.`,
        };
      }
      if (r.type !== 'CNAME') {
        const alias = await look(host, 'CNAME', domainName).catch(() => [] as string[]);
        if (alias.length) {
          return {
            recordId: r.recordId,
            status: 'CONFLICT',
            live: alias,
            reason: `${host} is a CNAME (alias) to ${alias[0]}, so a ${r.type} record on the same name is ignored. Remove the CNAME or use a different host name.`,
          };
        }
      }
      if (live.length === 0) {
        return {
          recordId: r.recordId,
          status: 'MISSING',
          live,
          reason: `Not live yet: the DNS servers for ${domainName} do not return this ${r.type} record. If you saved it within the last minute, verify again shortly; otherwise save it again or contact support.`,
        };
      }
      return {
        recordId: r.recordId,
        status: 'MISMATCH',
        live,
        reason: `Live ${r.type} for ${host} is ${live.slice(0, 3).join(', ')}${live.length > 3 ? '…' : ''}, which does not match the value you entered (${want}). Check for a typo or an extra record with an old value.`,
      };
    }),
  );
}
