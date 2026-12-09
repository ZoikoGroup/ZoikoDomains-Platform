import type {
  AuthUser,
  CreateRedirectInput,
  DnsRecordDto,
  DomainRedirectDto,
  ForwardingHostDto,
  ForwardingStatusDto,
} from '@zoiko/shared';
import type { DomainRecord, Store } from '../store/types.js';
import type { DomainDnsService } from './domain-dns-service.js';
import { ProblemError } from './errors.js';

/** Hosts a parked page answers on. */
const PARKED_HOSTS = ['@', 'www'];
/** Record types that decide where a host's web traffic goes. */
const WEB_TYPES = new Set(['A', 'AAAA', 'CNAME']);
const CACHE_MS = 30_000;

export type ForwardingDecision =
  | { kind: 'redirect'; status: 301 | 302; location: string }
  | { kind: 'parked'; domainName: string }
  | null;

type HostRule = { kind: 'redirect-rule'; redirect: DomainRedirectDto } | { kind: 'parked'; domainName: string } | null;

/** Nameservers are ours (registrar default / Zoiko), so records we save are live. */
export function isManagedNameservers(ns: string[]): boolean {
  return ns.length === 0 || ns.every((n) => /(^|\.)(zoikodomains\.com|openprovider\.(nl|be|eu|com))\.?$/i.test(n));
}

const fqdnOf = (host: string, domain: string) => (host === '@' ? domain : `${host}.${domain}`);

/**
 * URL forwarding and parked pages. Rules are served by the forwarding HTTP server
 * (forwarding-app.ts); for domains on our DNS this service also points each host's A record
 * at that server, and removes the record again when nothing needs it.
 */
export class ForwardingService {
  private cache = new Map<string, { at: number; value: HostRule }>();

  constructor(
    private readonly store: Store,
    private readonly dns: DomainDnsService,
    private readonly opts: { forwardingIpv4?: string; appUrl: string },
  ) {}

  isConfigured(): boolean {
    return Boolean(this.opts.forwardingIpv4);
  }

  get appUrl(): string {
    return this.opts.appUrl;
  }

  /** DNS is ours (registrar default / Zoiko nameservers), so records take effect. */
  isManagedDns(domain: DomainRecord): boolean {
    return isManagedNameservers(domain.nameservers ?? []);
  }

  // ------------------------------------------------------------------ owner actions

  async status(tenantId: string, domainId: string): Promise<ForwardingStatusDto> {
    const domain = await this.requireDomain(tenantId, domainId);
    const [records, redirects, parking] = await Promise.all([
      this.store.listDnsRecords(tenantId, domainId),
      this.store.listRedirects(tenantId, domainId),
      this.store.getParking(tenantId, domainId),
    ]);
    const managed = this.isManagedDns(domain);
    const hosts: ForwardingHostDto[] = redirects.map((r) => ({
      host: r.sourceHost,
      fqdn: fqdnOf(r.sourceHost, domain.nameULabel),
      mode: 'REDIRECT',
      target: r.targetUrl,
      dnsReady: this.hostReady(records, r.sourceHost, domain.nameALabel),
    }));
    if (parking) {
      for (const h of PARKED_HOSTS) {
        if (hosts.some((x) => x.host === h)) continue;
        hosts.push({ host: h, fqdn: fqdnOf(h, domain.nameULabel), mode: 'PARKED', target: null, dnsReady: this.hostReady(records, h, domain.nameALabel) });
      }
    }
    const ip = this.opts.forwardingIpv4 ?? null;
    let setupHint: string | null = null;
    if (!ip && hosts.length > 0) {
      setupHint = 'Forwarding is being set up on our side. Your rules are saved and start working automatically.';
    } else if (ip && !managed && hosts.length > 0) {
      setupHint = `Your domain uses other nameservers. At your DNS provider, add an A record pointing to ${ip} for: ${hosts.map((h) => h.fqdn).join(', ')}.`;
    }
    return { configured: Boolean(ip), forwardingIp: ip, managedDns: managed, parkingEnabled: Boolean(parking), hosts, setupHint };
  }

  async saveRedirect(actor: AuthUser, domainId: string, input: CreateRedirectInput & { replaceExisting?: boolean }): Promise<DomainRedirectDto> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    const source = fqdnOf(input.sourceHost, domain.nameALabel);
    let targetHost: string;
    try {
      targetHost = new URL(input.targetUrl).hostname.toLowerCase();
    } catch {
      throw new ProblemError(422, 'INVALID_TARGET_URL', 'Enter a valid URL starting with https:// or http://');
    }
    if (targetHost === source) {
      throw new ProblemError(422, 'REDIRECT_LOOP', `${source} cannot forward to itself`);
    }
    await this.ensureHostPointsHere(actor, domain, input.sourceHost, Boolean(input.replaceExisting));
    const saved = await this.dns.upsertRedirect(actor, domainId, input);
    this.cache.clear();
    return saved;
  }

  async deleteRedirect(actor: AuthUser, domainId: string, redirectId: string): Promise<void> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    const rule = (await this.store.listRedirects(actor.tenantId, domainId)).find((r) => r.redirectId === redirectId);
    await this.dns.deleteRedirect(actor, domainId, redirectId);
    this.cache.clear();
    if (rule) await this.releaseHostIfUnused(actor, domain, rule.sourceHost);
  }

  async setParking(actor: AuthUser, domainId: string, enabled: boolean, replaceExisting: boolean): Promise<ForwardingStatusDto> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    if (enabled) {
      // Check both hosts before changing either, so a conflict never leaves it half-done.
      if (!replaceExisting) for (const h of PARKED_HOSTS) await this.ensureHostPointsHere(actor, domain, h, false, true);
      for (const h of PARKED_HOSTS) await this.ensureHostPointsHere(actor, domain, h, replaceExisting);
    }
    await this.store.setParking(actor.tenantId, domainId, enabled);
    this.cache.clear();
    if (!enabled) for (const h of PARKED_HOSTS) await this.releaseHostIfUnused(actor, domain, h);
    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'REDIRECTS',
      action: enabled ? 'PARKING_ENABLED' : 'PARKING_DISABLED',
      summary: enabled ? `Parked page turned on for ${domain.nameULabel}` : `Parked page turned off for ${domain.nameULabel}`,
      detail: { replaceExisting },
    });
    return this.status(actor.tenantId, domainId);
  }

  /**
   * Background: park unused domains (no website records at @) whose parking was never
   * decided. An owner who turned parking off is never overridden.
   */
  async autoParkUnusedDomains(limit = 500): Promise<number> {
    if (!this.isConfigured()) return 0;
    let parked = 0;
    for (const domain of await this.store.listAllDomains(limit)) {
      if (domain.lifecycleState !== 'ACTIVE' || !this.isManagedDns(domain)) continue;
      if ((await this.store.getParking(domain.tenantId, domain.domainId)) !== null) continue;
      const records = await this.store.listDnsRecords(domain.tenantId, domain.domainId);
      const redirects = await this.store.listRedirects(domain.tenantId, domain.domainId);
      const apexUsed = records.some((r) => r.name === '@' && WEB_TYPES.has(r.type) && r.value !== this.opts.forwardingIpv4);
      if (apexUsed || redirects.length > 0) {
        await this.store.setParking(domain.tenantId, domain.domainId, false); // in use: decided, leave it alone
        continue;
      }
      const owner = await this.store.findOwnerEmailByTenant(domain.tenantId);
      const actor: AuthUser = {
        userId: owner?.userId ?? domain.tenantId,
        tenantId: domain.tenantId,
        email: 'system@zoikodomains',
        displayName: 'Zoiko automation',
      } as AuthUser;
      try {
        await this.setParking(actor, domain.domainId, true, false);
        parked++;
      } catch {
        await this.store.setParking(domain.tenantId, domain.domainId, false);
      }
    }
    return parked;
  }

  // ------------------------------------------------------------------ serving

  /** What the forwarding server should do for a request to `hostHeader` + `pathAndQuery`. */
  async resolve(hostHeader: string, pathAndQuery: string): Promise<ForwardingDecision> {
    const host = hostHeader.trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
    if (!/^[a-z0-9.-]{1,253}$/.test(host) || !host.includes('.')) return null;
    if (host.split('.').length > 10) return null; // bounds the per-request lookups for random deep names
    const rule = await this.ruleFor(host);
    if (!rule) return null;
    if (rule.kind === 'parked') return rule;
    return { kind: 'redirect', status: rule.redirect.redirectType, location: buildLocation(rule.redirect, pathAndQuery) };
  }

  /** Caddy on-demand TLS: only issue certificates for hosts we actually serve. */
  async servesHost(hostHeader: string): Promise<boolean> {
    return (await this.resolve(hostHeader, '/')) !== null;
  }

  private async ruleFor(host: string): Promise<HostRule> {
    const hit = this.cache.get(host);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
    const value = await this.lookup(host);
    this.cache.delete(host); // re-insert so refreshed entries count as newest
    this.cache.set(host, { at: Date.now(), value });
    // Evict the oldest entries (Map keeps insertion order) instead of dropping the whole cache.
    while (this.cache.size > 5000) this.cache.delete(this.cache.keys().next().value!);
    return value;
  }

  private async lookup(host: string): Promise<HostRule> {
    const labels = host.split('.');
    // Longest registered name first is wrong for e.g. co.uk; try every split, apex first.
    for (let i = 0; i < labels.length - 1; i++) {
      const domainName = labels.slice(i).join('.');
      const sub = i === 0 ? '@' : labels.slice(0, i).join('.');
      const domain = await this.store.findDomainByName(domainName);
      if (!domain || domain.lifecycleState !== 'ACTIVE') continue;
      const redirect = (await this.store.listRedirects(domain.tenantId, domain.domainId)).find((r) => r.sourceHost === sub);
      if (redirect) return { kind: 'redirect-rule' as const, redirect };
      if (PARKED_HOSTS.includes(sub) && (await this.store.getParking(domain.tenantId, domain.domainId))) {
        return { kind: 'parked' as const, domainName: domain.nameULabel };
      }
      return null;
    }
    return null;
  }

  // ------------------------------------------------------------------ DNS wiring

  private hostReady(records: DnsRecordDto[], host: string, domainName: string): boolean {
    const ip = this.opts.forwardingIpv4;
    if (!ip) return false;
    const at = records.filter((r) => r.name === host && WEB_TYPES.has(r.type));
    if (at.some((r) => r.type === 'A' && r.value === ip) && at.every((r) => r.type === 'A' && r.value === ip)) return true;
    // www CNAME -> apex follows the apex.
    const cname = at.find((r) => r.type === 'CNAME');
    if (cname && at.length === 1 && host !== '@' && isApexTarget(cname.value, domainName)) {
      return this.hostReady(records, '@', domainName);
    }
    return false;
  }

  /**
   * Make `host` reach the forwarding server. Existing website records there are only replaced
   * with `replaceExisting`; otherwise a 409 lists them. `checkOnly` validates without changes.
   */
  private async ensureHostPointsHere(actor: AuthUser, domain: DomainRecord, host: string, replaceExisting: boolean, checkOnly = false): Promise<void> {
    const ip = this.opts.forwardingIpv4;
    if (!ip || !this.isManagedDns(domain)) return; // saved; status explains what is needed
    const records = await this.store.listDnsRecords(actor.tenantId, domain.domainId);
    if (this.hostReady(records, host, domain.nameALabel)) return;
    const conflicts = records.filter((r) => r.name === host && WEB_TYPES.has(r.type) && !(r.type === 'A' && r.value === ip));
    if (conflicts.length > 0 && !replaceExisting) {
      throw new ProblemError(
        409,
        'DNS_CONFLICT',
        `${fqdnOf(host, domain.nameULabel)} already points somewhere (${conflicts.map((c) => `${c.type} ${c.value}`).join(', ')}). Confirm to replace it.`,
        { records: conflicts.map((c) => ({ type: c.type, name: c.name, value: c.value })) },
      );
    }
    if (checkOnly) return;
    for (const c of conflicts) await this.dns.deleteDnsRecord(actor, domain.domainId, c.recordId);
    if (!records.some((r) => r.name === host && r.type === 'A' && r.value === ip)) {
      await this.dns.createDnsRecord(actor, domain.domainId, { type: 'A', name: host, value: ip, ttl: 3600 });
    }
  }

  /** Remove our A record at `host` when neither a redirect nor parking needs it any more. */
  private async releaseHostIfUnused(actor: AuthUser, domain: DomainRecord, host: string): Promise<void> {
    const ip = this.opts.forwardingIpv4;
    if (!ip || !this.isManagedDns(domain)) return;
    const stillRedirected = (await this.store.listRedirects(actor.tenantId, domain.domainId)).some((r) => r.sourceHost === host);
    const parked = PARKED_HOSTS.includes(host) && Boolean(await this.store.getParking(domain.tenantId, domain.domainId));
    if (stillRedirected || parked) return;
    const ours = (await this.store.listDnsRecords(actor.tenantId, domain.domainId)).filter(
      (r) => r.name === host && r.type === 'A' && r.value === ip,
    );
    for (const r of ours) await this.dns.deleteDnsRecord(actor, domain.domainId, r.recordId);
  }

  private async requireDomain(tenantId: string, domainId: string): Promise<DomainRecord> {
    const domain = await this.store.getDomain(tenantId, domainId);
    if (!domain) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found in your workspace');
    return domain;
  }
}

function isApexTarget(value: string, domainName: string): boolean {
  const v = value.toLowerCase().replace(/\.$/, '');
  return v === '@' || v === domainName;
}

/** Target URL, plus the visitor's path and query when "forward path" is on. */
export function buildLocation(rule: Pick<DomainRedirectDto, 'targetUrl' | 'forwardPath'>, pathAndQuery: string): string {
  if (!rule.forwardPath) return rule.targetUrl;
  const target = new URL(rule.targetUrl);
  const incoming = new URL(pathAndQuery.startsWith('/') ? pathAndQuery : `/${pathAndQuery}`, 'http://placeholder');
  const basePath = target.pathname.replace(/\/+$/, '');
  target.pathname = `${basePath}${incoming.pathname}` || '/';
  for (const [k, v] of incoming.searchParams) target.searchParams.append(k, v);
  return target.toString();
}
