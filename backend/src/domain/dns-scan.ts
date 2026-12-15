// Reads a domain's current DNS records from the nameservers that serve it now, so they can be
// copied into the Zoiko zone before the domain is moved to Zoiko DNS ("Move DNS to Zoiko").
//
// DNS has no "list everything" query (zone transfers are almost always refused), so we ask the
// current nameservers directly for the apex and a broad list of common names (www, mail, DKIM
// selectors, SRV services...). The customer reviews the result and can add anything we missed.
import { randomBytes } from 'node:crypto';
import { Resolver } from 'node:dns/promises';
import type { DnsRecordType } from '@zoiko/shared';

export interface ScannedRecord {
  type: DnsRecordType;
  /** Relative name: '@' for the domain itself, 'www', '_dmarc', ... */
  name: string;
  value: string;
  ttl: number;
  priority: number | null;
}

export interface DnsScanResult {
  /** Nameservers that answered (the domain's current DNS host). */
  nameservers: string[];
  /** True when answers came straight from those nameservers (not a cache). */
  authoritative: boolean;
  records: ScannedRecord[];
  /** The domain answers for any name (*): shown as one wildcard record. */
  wildcard: boolean;
}

export type DnsScanner = (domainName: string) => Promise<DnsScanResult>;

/** Common host names checked for A / AAAA / CNAME / MX / TXT. */
export const COMMON_NAMES = [
  'www', 'mail', 'webmail', 'email', 'smtp', 'imap', 'pop', 'pop3', 'mx', 'ftp', 'sftp',
  'autodiscover', 'autoconfig', 'cpanel', 'whm', 'webdisk', 'admin', 'portal', 'app', 'api',
  'blog', 'shop', 'store', 'm', 'mobile', 'dev', 'staging', 'test', 'beta', 'docs', 'help',
  'support', 'status', 'cdn', 'static', 'assets', 'img', 'images', 'media', 'files', 'vpn',
  'remote', 'secure', 'login', 'auth', 'my', 'news', 'forum', 'calendar', 'meet', 'crm',
  'link', 'links', 'go', 'track', 'click', 'lists', 'em', 'bounce', 'ns1', 'ns2',
];

/** DKIM selectors used by common mail providers. */
export const DKIM_SELECTORS = [
  'default', 'dkim', 'mail', 'google', 'selector1', 'selector2', 'k1', 'k2', 'k3', 's1', 's2',
  'smtp', 'mx', 'zoho', 'zmail', 'protonmail', 'protonmail2', 'protonmail3', 'mandrill',
  'mailchimp', 'sendgrid', 'smtpapi', 'resend', 'amazonses', 'everlytickey1', 'everlytickey2',
  'sig1', 'pm', 'fm1', 'fm2', 'fm3', 'hs1', 'hs2', 'titan', 'mailjet', 'brevo', 'sib', 'key1', 'key2',
];

/** Other TXT names (verification and policies). */
export const TXT_NAMES = ['_dmarc', '_domainkey', '_mta-sts', '_smtp._tls', '_github-challenge', '_acme-challenge', '_amazonses'];

/** SRV services (Microsoft 365, calendars, chat, mail clients). */
export const SRV_NAMES = [
  '_autodiscover._tcp', '_sip._tls', '_sipfederationtls._tcp', '_sip._tcp', '_sip._udp',
  '_caldav._tcp', '_caldavs._tcp', '_carddav._tcp', '_carddavs._tcp', '_imap._tcp', '_imaps._tcp',
  '_pop3._tcp', '_pop3s._tcp', '_submission._tcp', '_submissions._tcp', '_xmpp-client._tcp',
  '_xmpp-server._tcp', '_minecraft._tcp',
];

const DEFAULT_TTL = 3600;
const clampTtl = (t: number | undefined) => Math.min(86_400, Math.max(60, Math.round(t ?? DEFAULT_TTL)));
const host = (h: string) => h.toLowerCase().replace(/\.$/, '');

interface Lookups {
  ns(name: string): Promise<string[]>;
  a(name: string): Promise<Array<{ address: string; ttl: number }>>;
  aaaa(name: string): Promise<Array<{ address: string; ttl: number }>>;
  cname(name: string): Promise<string[]>;
  mx(name: string): Promise<Array<{ exchange: string; priority: number }>>;
  txt(name: string): Promise<string[][]>;
  srv(name: string): Promise<Array<{ name: string; port: number; priority: number; weight: number }>>;
  caa(name: string): Promise<Array<{ critical: number; issue?: string; issuewild?: string; iodef?: string }>>;
}

/** A fresh resolver per query: one shared resolver queues parallel queries and is far slower. */
function lookupsFor(servers: string[], timeout: number): Lookups {
  const r = () => {
    const x = new Resolver({ timeout, tries: 2 });
    x.setServers(servers);
    return x;
  };
  return {
    ns: (n) => r().resolveNs(n),
    a: (n) => r().resolve4(n, { ttl: true }),
    aaaa: (n) => r().resolve6(n, { ttl: true }),
    cname: (n) => r().resolveCname(n),
    mx: (n) => r().resolveMx(n),
    txt: (n) => r().resolveTxt(n),
    srv: (n) => r().resolveSrv(n),
    caa: (n) => r().resolveCaa(n) as Promise<Array<{ critical: number; issue?: string; issuewild?: string; iodef?: string }>>,
  };
}

const none = async <T>(p: Promise<T[]>): Promise<T[]> => p.catch(() => [] as T[]);

/** Runs tasks with a small concurrency limit (be gentle with the customer's DNS host). */
async function pool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]!);
    }),
  );
}

/** False only on NXDOMAIN (the name has no records of any type). */
async function nameExists(q: Lookups, fqdn: string): Promise<boolean> {
  try {
    await q.cname(fqdn);
    return true;
  } catch (err) {
    return (err as { code?: string }).code !== 'ENOTFOUND';
  }
}

/** Reads the records of one name; a CNAME excludes every other type at that name. */
async function readName(q: Lookups, fqdn: string, rel: string, out: ScannedRecord[], apex: boolean): Promise<boolean> {
  if (!apex) {
    let cname: string[] = [];
    try {
      cname = await q.cname(fqdn);
    } catch (err) {
      // NXDOMAIN: the name does not exist at all, so no other type can exist there.
      if ((err as { code?: string }).code === 'ENOTFOUND') return false;
    }
    if (cname[0]) {
      out.push({ type: 'CNAME', name: rel, value: host(cname[0]), ttl: DEFAULT_TTL, priority: null });
      return true;
    }
  }
  const [a, aaaa, mx, txt] = await Promise.all([none(q.a(fqdn)), none(q.aaaa(fqdn)), none(q.mx(fqdn)), none(q.txt(fqdn))]);
  for (const r of a) out.push({ type: 'A', name: rel, value: r.address, ttl: clampTtl(r.ttl), priority: null });
  for (const r of aaaa) out.push({ type: 'AAAA', name: rel, value: r.address, ttl: clampTtl(r.ttl), priority: null });
  const aTtl = a[0]?.ttl ?? aaaa[0]?.ttl;
  for (const r of mx) {
    // "MX 0 ." (null MX) means "no mail"; keep it as-is only if a real host.
    if (r.exchange && r.exchange !== '.') out.push({ type: 'MX', name: rel, value: host(r.exchange), ttl: clampTtl(aTtl), priority: r.priority });
  }
  for (const chunks of txt) out.push({ type: 'TXT', name: rel, value: chunks.join(''), ttl: clampTtl(aTtl), priority: null });
  return a.length + aaaa.length + mx.length + txt.length > 0;
}

/**
 * Scans `domainName` on the nameservers that serve it now (authoritative answers), falling back
 * to public resolvers if those can't be reached.
 */
export async function scanDomainDns(domainName: string, opts: { timeoutMs?: number; lookups?: Lookups } = {}): Promise<DnsScanResult> {
  const domain = host(domainName);
  const timeout = opts.timeoutMs ?? 3000;
  let q = opts.lookups;
  let nameservers: string[] = [];
  let authoritative = false;

  if (!q) {
    const pub = new Resolver({ timeout, tries: 2 });
    pub.setServers(['8.8.8.8', '1.1.1.1']);
    nameservers = (await pub.resolveNs(domain).catch(() => [] as string[])).map(host).sort();
    // Ask the domain's own nameservers, so answers are current (not cached).
    const ips = (
      await Promise.all(nameservers.slice(0, 4).map((n) => pub.resolve4(n).catch(() => [] as string[])))
    ).flat();
    if (ips.length > 0) {
      q = lookupsFor([...new Set(ips)].slice(0, 4), timeout);
      authoritative = true;
    } else {
      q = lookupsFor(['8.8.8.8', '1.1.1.1'], timeout);
    }
  } else {
    nameservers = (await none(q.ns(domain))).map(host).sort();
    authoritative = true;
  }

  const records: ScannedRecord[] = [];

  // Wildcard: a random name that resolves means "*" exists; names that only match it are skipped.
  const probe = `zx-${randomBytes(6).toString('hex')}`;
  const wildRecords: ScannedRecord[] = [];
  const wildcard = await readName(q, `${probe}.${domain}`, '*', wildRecords, false);
  const wildKey = new Set(wildRecords.map((r) => `${r.type}|${r.value}`));
  if (wildcard) records.push(...wildRecords);

  // Apex: A, AAAA, MX, TXT, CAA (+ subdomain delegations are handled per name below).
  await readName(q, domain, '@', records, true);
  for (const c of await none(q.caa(domain))) {
    const tag = c.issue !== undefined ? 'issue' : c.issuewild !== undefined ? 'issuewild' : c.iodef !== undefined ? 'iodef' : null;
    if (tag) {
      const v = (c as Record<string, unknown>)[tag] as string;
      records.push({ type: 'CAA', name: '@', value: `${c.critical ?? 0} ${tag} "${v}"`, ttl: DEFAULT_TTL, priority: null });
    }
  }

  const names = [
    ...COMMON_NAMES,
    ...TXT_NAMES,
    ...DKIM_SELECTORS.map((s) => `${s}._domainkey`),
  ];
  await pool(names, 16, async (rel) => {
    const found: ScannedRecord[] = [];
    const exists = await nameExists(q!, `${rel}.${domain}`);
    if (exists) await readName(q!, `${rel}.${domain}`, rel, found, false);
    // Drop answers that only come from the wildcard.
    const own = wildcard ? found.filter((r) => !wildKey.has(`${r.type}|${r.value}`)) : found;
    records.push(...own);
    // Delegated subdomain (its own nameservers).
    if (own.length === 0 && exists && !rel.startsWith('_')) {
      const ns = (await none(q!.ns(`${rel}.${domain}`))).map(host).filter((n) => !nameservers.includes(n));
      for (const n of ns) records.push({ type: 'NS', name: rel, value: n, ttl: DEFAULT_TTL, priority: null });
    }
  });
  await pool(SRV_NAMES, 12, async (rel) => {
    for (const s of await none(q!.srv(`${rel}.${domain}`))) {
      records.push({ type: 'SRV', name: rel, value: `${s.weight} ${s.port} ${host(s.name)}`, ttl: DEFAULT_TTL, priority: s.priority });
    }
  });

  // De-duplicate and order: apex first, then by name and type.
  const seen = new Set<string>();
  const unique = records.filter((r) => {
    const k = `${r.type}|${r.name}|${r.value}|${r.priority ?? ''}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const rank = (n: string) => (n === '@' ? 0 : n === '*' ? 2 : 1);
  unique.sort((x, y) => rank(x.name) - rank(y.name) || x.name.localeCompare(y.name) || x.type.localeCompare(y.type));
  return { nameservers, authoritative, records: unique, wildcard };
}

/**
 * Asks the given nameservers (by host name) whether they serve `records` for `domain`.
 * Returns the records they do not answer with yet. Only A, AAAA, CNAME, MX and TXT are checked.
 */
export async function recordsMissingOn(
  nameservers: string[],
  domainName: string,
  records: Array<Pick<ScannedRecord, 'type' | 'name' | 'value' | 'priority'>>,
  timeoutMs = 3000,
): Promise<Array<Pick<ScannedRecord, 'type' | 'name' | 'value' | 'priority'>>> {
  const domain = host(domainName);
  const pub = new Resolver({ timeout: timeoutMs, tries: 2 });
  pub.setServers(['8.8.8.8', '1.1.1.1']);
  const ips = [...new Set((await Promise.all(nameservers.map((n) => pub.resolve4(n).catch(() => [] as string[])))).flat())];
  if (ips.length === 0) return records.slice();
  const q = lookupsFor(ips.slice(0, 4), timeoutMs);
  const checkable = records.filter((r) => ['A', 'AAAA', 'CNAME', 'MX', 'TXT'].includes(r.type));
  const missing: typeof records = [];
  await pool(checkable, 8, async (r) => {
    const fqdn = r.name === '@' ? domain : `${r.name}.${domain}`;
    let ok = false;
    if (r.type === 'A') ok = (await none(q.a(fqdn))).some((x) => x.address === r.value);
    else if (r.type === 'AAAA') ok = (await none(q.aaaa(fqdn))).some((x) => x.address.toLowerCase() === r.value.toLowerCase());
    else if (r.type === 'CNAME') ok = (await none(q.cname(fqdn))).some((x) => host(x) === host(r.value));
    else if (r.type === 'MX') ok = (await none(q.mx(fqdn))).some((x) => host(x.exchange) === host(r.value) && (r.priority == null || x.priority === r.priority));
    else if (r.type === 'TXT') ok = (await none(q.txt(fqdn))).some((x) => x.join('') === r.value);
    if (!ok) missing.push(r);
  });
  return missing;
}
