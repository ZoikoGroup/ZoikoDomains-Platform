import { promises as dnsPromises } from 'node:dns';
import type {
  AuthUser,
  CreateDnsRecordInput,
  DnsRecordDto,
  MailDnsCheckDto,
  MailDnsRecordDto,
  MailDnsRecordStatusDto,
  UpdateDnsRecordInput,
} from '@zoiko/shared';

/**
 * Links Zoiko Mail to the domain's DNS, the way GoDaddy/Hostinger do it:
 *  - apply:  writes MX, SPF (merged into an existing SPF), DKIM, DMARC and mail-client
 *            autoconfig records into the domain's Zoiko DNS zone, through DomainDnsService
 *            (so changes get DNS history, undo and activity log entries);
 *  - check:  compares the zone and the public DNS (what the world sees) with what is needed;
 *  - remove: takes the mail records out again when email is removed from the domain.
 */

/** Writes go through DomainDnsService (history, zone sync, activity log). */
export interface MailDnsWriter {
  list(tenantId: string, domainId: string): Promise<DnsRecordDto[]>;
  create(actor: AuthUser, domainId: string, input: CreateDnsRecordInput): Promise<DnsRecordDto>;
  update(actor: AuthUser, domainId: string, recordId: string, patch: UpdateDnsRecordInput): Promise<DnsRecordDto>;
  remove(actor: AuthUser, domainId: string, recordId: string): Promise<void>;
}

export interface MailDnsResolver {
  /** `zone` is the customer's registered domain: lookups never go above it. */
  resolveMx(host: string, zone?: string): Promise<{ exchange: string; priority: number }[]>;
  resolveTxt(host: string, zone?: string): Promise<string[][]>;
  resolveCname(host: string, zone?: string): Promise<string[]>;
}

/**
 * "Check DNS" asks the domain's own (authoritative) nameservers first, so a record shows as live the
 * moment it is published: the server's normal resolver can keep remembering "not found" for up to the
 * zone's negative-cache time (often 1 hour) after an early check.
 *
 * Safety rules, so this can never be less accurate than the normal resolver:
 *  - only the registered domain's own NS set is used (never the parent/registry servers);
 *  - authoritative servers do not follow CNAMEs, so if a TXT/MX name turns out to be a CNAME, or the
 *    answer is anything but a clean "no such record", the normal resolver decides;
 *  - if direct queries time out (outbound DNS blocked), they are skipped for 10 minutes.
 */
const NS_CACHE_MS = 2 * 60 * 1000;
const authoritativeCache = new Map<string, { resolver: dnsPromises.Resolver | null; until: number }>();
let authoritativeDownUntil = 0;

async function authoritativeFor(zone: string): Promise<dnsPromises.Resolver | null> {
  const key = zone.toLowerCase().replace(/\.$/, '');
  const hit = authoritativeCache.get(key);
  if (hit && hit.until > Date.now()) return hit.resolver;
  let resolver: dnsPromises.Resolver | null = null;
  try {
    const ns = await dnsPromises.resolveNs(key);
    const ips = (
      await Promise.all(
        ns.slice(0, 4).map(async (n) => [
          ...(await dnsPromises.resolve4(n).catch(() => [] as string[])),
          ...(await dnsPromises.resolve6(n).catch(() => [] as string[])),
        ]),
      )
    ).flat();
    if (ips.length) {
      resolver = new dnsPromises.Resolver({ timeout: 2500, tries: 1 });
      resolver.setServers(ips);
    }
  } catch {
    resolver = null; // no delegation / lookup failed: use the normal resolver
  }
  if (authoritativeCache.size > 500) authoritativeCache.clear();
  authoritativeCache.set(key, { resolver, until: Date.now() + NS_CACHE_MS });
  return resolver;
}

export async function lookup<T>(
  host: string,
  zone: string | undefined,
  query: (r: dnsPromises.Resolver) => Promise<T>,
  fallback: () => Promise<T>,
  cnameMatters: boolean,
): Promise<T> {
  const r = !zone || Date.now() < authoritativeDownUntil ? null : await authoritativeFor(zone).catch(() => null);
  if (r) {
    try {
      return await query(r);
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === 'ETIMEOUT' || code === 'ECONNREFUSED') authoritativeDownUntil = Date.now() + 10 * 60 * 1000;
      if (code === 'ENOTFOUND') throw err; // name does not exist in the zone: definite
      if (code === 'ENODATA' && cnameMatters) {
        // The name may be a CNAME (authoritative servers do not follow it): let the normal resolver decide.
        const isAlias = await r.resolveCname(host).then((c) => c.length > 0).catch(() => false);
        if (!isAlias) throw err;
      } else if (code === 'ENODATA') {
        throw err;
      }
    }
  }
  return fallback();
}

export const systemResolver: MailDnsResolver = {
  resolveMx: (h, zone) => lookup(h, zone, (r) => r.resolveMx(h), () => dnsPromises.resolveMx(h), true),
  resolveTxt: (h, zone) => lookup(h, zone, (r) => r.resolveTxt(h), () => dnsPromises.resolveTxt(h), true),
  resolveCname: (h, zone) => lookup(h, zone, (r) => r.resolveCname(h), () => dnsPromises.resolveCname(h), false),
};

const TTL = 3600;
const norm = (v: string) => v.trim().toLowerCase().replace(/\.$/, '');
const isSpf = (v: string) => /^"?v=spf1\b/i.test(v.trim());
/** TXT value without quotes; long values stored as several strings ("abc" "def") are joined. */
const unquote = (v: string) => v.trim().replace(/"\s+"/g, '').replace(/^"|"$/g, '');

/** The mechanisms ("include:x", "a", "mx", "ip4:..") of an SPF value, without v=spf1 and the final all. */
function spfMechanisms(spf: string): string[] {
  return unquote(spf)
    .split(/\s+/)
    .slice(1)
    .filter((t) => t && !/^[~?+-]?all$/i.test(t));
}

/** Add the mechanisms of `wanted` to `existing`, keeping the existing policy (~all / -all). */
/**
 * Includes we used to publish that point at names with no SPF record. An include with no
 * record makes the whole SPF check fail (RFC 7208 permerror), so they are dropped on update.
 */
const BROKEN_SPF_INCLUDES = /^[~?+-]?include:(?:spf\.op-email\.eu|_spf\.zoikodomains\.com)\.?$/i;

export function mergeSpf(existing: string, wanted: string): string {
  // "redirect=" is ignored once an "all" is present, so turn it into an include that keeps working.
  let tokens = unquote(existing).split(/\s+/).filter((t) => t && !BROKEN_SPF_INCLUDES.test(t));
  const redirect = tokens.find((t) => /^redirect=/i.test(t));
  if (redirect) tokens = [...tokens.filter((t) => t !== redirect), `include:${redirect.slice('redirect='.length)}`];
  const allIdx = tokens.findIndex((t) => /^[~?+-]?all$/i.test(t));
  const missing = spfMechanisms(wanted).filter((m) => !tokens.some((t) => t.toLowerCase() === m.toLowerCase()));
  if (missing.length === 0) return tokens.join(' ');
  if (allIdx === -1) return [...tokens, ...missing, '~all'].join(' ');
  return [...tokens.slice(0, allIdx), ...missing, ...tokens.slice(allIdx)].join(' ');
}

/** Remove the mechanisms of `wanted` from `existing`. Returns null when nothing but "v=spf1 ~all" is left. */
export function unmergeSpf(existing: string, wanted: string): string | null {
  const drop = new Set(spfMechanisms(wanted).map((m) => m.toLowerCase()));
  const tokens = unquote(existing).split(/\s+/).filter((t) => t && !drop.has(t.toLowerCase()));
  return spfMechanisms(tokens.join(' ')).length === 0 ? null : tokens.join(' ');
}

function spfCovers(existing: string, wanted: string): boolean {
  if (spfMechanisms(existing).some((m) => BROKEN_SPF_INCLUDES.test(m))) return false; // needs cleaning
  const have = new Set(spfMechanisms(existing).map((m) => m.toLowerCase()));
  return spfMechanisms(wanted).every((m) => have.has(m.toLowerCase()));
}

const SPF_LOOKUP_TERMS = /^[~?+-]?(include:|a\b|a:|a\/|mx\b|mx:|mx\/|ptr\b|ptr:|exists:)|^redirect=/i;

/**
 * DNS lookups an SPF record needs (RFC 7208 allows at most 10; above that receivers fail SPF).
 * Follows include:/redirect= up to 10 levels. Returns null if it could not be worked out.
 */
export async function countSpfLookups(spf: string, resolveTxt: (host: string) => Promise<string[][]>, depth = 0): Promise<number | null> {
  if (depth > 10) return null;
  let total = 0;
  for (const term of unquote(spf).split(/\s+/).slice(1)) {
    if (!SPF_LOOKUP_TERMS.test(term)) continue;
    total++;
    const target = /^[~?+-]?include:(.+)$/i.exec(term)?.[1] ?? /^redirect=(.+)$/i.exec(term)?.[1];
    if (target) {
      const txt = await resolveTxt(target).catch(() => null);
      const child = txt?.map((p) => p.join('')).find(isSpf);
      if (!child) continue; // a broken include is reported by receivers anyway; don't guess
      const n = await countSpfLookups(child, resolveTxt, depth + 1);
      if (n === null) return null;
      total += n;
    }
    if (total > 10) return total;
  }
  return total;
}

export class MailDnsConflictError extends Error {
  constructor(readonly otherMx: string[]) {
    super('The domain already receives email elsewhere');
  }
}

export class MailDnsLinker {
  constructor(
    private readonly writer: MailDnsWriter,
    private readonly resolver: MailDnsResolver = systemResolver,
  ) {}

  /**
   * The records to write into the zone. Zoiko Mail is the single source of truth: whatever it
   * publishes (MX, SPF, DKIM, DMARC, ownership, and optionally autoconfig/autodiscover) is applied
   * as-is. ZoikoDomains no longer adds autoconfig/autodiscover itself — if those client-autosetup
   * records are wanted, Zoiko Mail includes them in its published set pointing at its own mail host.
   */
  desired(providerRecords: MailDnsRecordDto[], _mailHost: string): MailDnsRecordDto[] {
    return providerRecords.map((r) => ({ ...r, name: r.name.toLowerCase() }));
  }

  /** Compare the zone with what is needed. */
  inspect(zone: DnsRecordDto[], desired: MailDnsRecordDto[]): { statuses: MailDnsRecordStatusDto[]; otherMx: string[] } {
    const at = (name: string, type: string) => zone.filter((r) => r.name === name && r.type === type);
    const wantedMx = desired.filter((d) => d.type === 'MX').map((d) => norm(d.value));
    const otherMx = at('@', 'MX')
      .map((r) => norm(r.value))
      .filter((v) => !wantedMx.includes(v));
    const statuses = desired.map((d): MailDnsRecordStatusDto => {
      if (d.type === 'MX') {
        const ok = at('@', 'MX').some((r) => norm(r.value) === norm(d.value));
        return { record: d, zone: ok ? 'OK' : otherMx.length ? 'CONFLICT' : 'MISSING', live: 'UNKNOWN' };
      }
      if (d.purpose === 'SPF') {
        const spfs = at('@', 'TXT').filter((r) => isSpf(r.value));
        // Two SPF records make SPF fail everywhere (permerror): never report that as OK.
        if (spfs.length > 1) return { record: d, zone: 'CONFLICT', live: 'UNKNOWN' };
        const spf = spfs[0];
        return { record: d, zone: !spf ? 'MISSING' : spfCovers(spf.value, d.value) ? 'OK' : 'CONFLICT', live: 'UNKNOWN' };
      }
      if (d.purpose === 'DMARC') {
        // A customer's own DMARC policy is kept as it is (also when it is a CNAME to a DMARC service).
        const any = at(d.name, 'TXT').some((r) => /^"?v=DMARC1/i.test(r.value)) || at(d.name, 'CNAME').length > 0;
        return { record: d, zone: any ? 'OK' : 'MISSING', live: 'UNKNOWN' };
      }
      if (d.purpose === 'AUTOCONFIG' && at(d.name, 'CNAME').length > 0) {
        // Optional mail-app setup: an existing CNAME (often the provider's own) is fine.
        return { record: d, zone: 'OK', live: 'UNKNOWN' };
      }
      if (d.purpose === 'OWNERSHIP') {
        // A verification TXT coexists with other TXT (e.g. SPF) on the same name: match by value only.
        const ok = at(d.name, 'TXT').some((r) => norm(unquote(r.value)) === norm(d.value));
        return { record: d, zone: ok ? 'OK' : 'MISSING', live: 'UNKNOWN' };
      }
      const same = at(d.name, d.type).find((r) => norm(unquote(r.value)) === norm(d.value));
      const taken = zone.some((r) => r.name === d.name && (r.type === d.type || r.type === 'CNAME' || d.type === 'CNAME'));
      return { record: d, zone: same ? 'OK' : taken ? 'CONFLICT' : 'MISSING', live: 'UNKNOWN' };
    });
    return { statuses, otherMx: [...new Set(otherMx)] };
  }

  /** Write the mail records into the zone. Throws MailDnsConflictError if MX points elsewhere and replaceMx is false. */
  async apply(
    actor: AuthUser,
    domainId: string,
    desired: MailDnsRecordDto[],
    opts: { replaceMx: boolean; onSpfAdded?: (mechanisms: string[]) => Promise<void> },
  ): Promise<{ added: number; updated: number; removed: number }> {
    const zone = await this.writer.list(actor.tenantId, domainId);
    const { otherMx } = this.inspect(zone, desired);
    // MX elsewhere and no permission to replace it: still write the other records (e.g. a late DKIM
    // key), leave MX alone, and report the conflict at the end.
    const mxBlocked = otherMx.length > 0 && !opts.replaceMx;
    const counts = { added: 0, updated: 0, removed: 0 };
    const wantedMx = desired.filter((d) => d.type === 'MX').map((d) => norm(d.value));

    if (!mxBlocked) for (const r of zone.filter((r) => r.name === '@' && r.type === 'MX' && !wantedMx.includes(norm(r.value)))) {
      await this.writer.remove(actor, domainId, r.recordId);
      counts.removed++;
    }
    for (const d of desired) {
      // Mail still goes elsewhere: only the DKIM key (its own unique name, harmless) may be written.
      if (mxBlocked && d.purpose !== 'DKIM') continue;
      const current = await this.writer.list(actor.tenantId, domainId);
      const at = (name: string, type: string) => current.filter((r) => r.name === name && r.type === type);
      if (d.type === 'MX') {
        if (!at(d.name, 'MX').some((r) => norm(r.value) === norm(d.value))) {
          await this.writer.create(actor, domainId, { type: 'MX', name: d.name, value: d.value, ttl: TTL, priority: d.priority ?? 10 });
          counts.added++;
        }
      } else if (d.purpose === 'SPF') {
        const spfs = at('@', 'TXT').filter((r) => isSpf(r.value));
        if (spfs.length > 1) continue; // customer must merge their SPF records first (shown as CONFLICT)
        const spf = spfs[0];
        if (!spf) {
          await this.writer.create(actor, domainId, { type: 'TXT', name: '@', value: d.value, ttl: TTL });
          counts.added++;
          await opts.onSpfAdded?.(spfMechanisms(d.value));
        } else if (!spfCovers(spf.value, d.value)) {
          const have = new Set(spfMechanisms(spf.value).map((m) => m.toLowerCase()));
          await this.writer.update(actor, domainId, spf.recordId, { value: mergeSpf(spf.value, d.value) });
          counts.updated++;
          // Remember only what we added, so removing email never takes away the customer's own entries.
          await opts.onSpfAdded?.(spfMechanisms(d.value).filter((m) => !have.has(m.toLowerCase())));
        }
      } else if (d.purpose === 'DMARC') {
        if (!current.some((r) => r.name === d.name)) {
          await this.writer.create(actor, domainId, { type: 'TXT', name: d.name, value: d.value, ttl: TTL });
          counts.added++;
        }
      } else if (d.purpose === 'DKIM') {
        // Providers publish DKIM as TXT (the key) or CNAME (pointing at their key).
        const existing = at(d.name, d.type)[0];
        // A different record type already on this name (e.g. CNAME vs TXT): never write next to it.
        if (!existing && current.some((r) => r.name === d.name)) continue;
        if (!existing) {
          await this.writer.create(actor, domainId, { type: d.type, name: d.name, value: d.value, ttl: TTL });
          counts.added++;
        } else if (norm(unquote(existing.value)) !== norm(d.value)) {
          await this.writer.update(actor, domainId, existing.recordId, { value: d.value });
          counts.updated++;
        }
      } else if (d.purpose === 'OWNERSHIP') {
        // A verification TXT: additive and coexists with SPF/other TXT on the same name.
        if (!at(d.name, 'TXT').some((r) => norm(unquote(r.value)) === norm(d.value))) {
          await this.writer.create(actor, domainId, { type: 'TXT', name: d.name, value: d.value, ttl: TTL });
          counts.added++;
        }
      } else if (d.type === 'CNAME') {
        // Only on a free name: never overwrite something the customer set up.
        if (!current.some((r) => r.name === d.name)) {
          await this.writer.create(actor, domainId, { type: 'CNAME', name: d.name, value: d.value, ttl: TTL });
          counts.added++;
        }
      }
    }
    if (mxBlocked) throw new MailDnsConflictError(otherMx);
    return counts;
  }

  /** Take Zoiko Mail's records out of the zone (DMARC and other records stay). */
  /** `ownedSpf`: SPF entries Zoiko added (when known); only those are taken out of the customer's SPF. */
  async remove(actor: AuthUser, domainId: string, desired: MailDnsRecordDto[], ownedSpf?: string[]): Promise<number> {
    let removed = 0;
    const zone = await this.writer.list(actor.tenantId, domainId);
    for (const d of desired) {
      if (d.purpose === 'DMARC') continue;
      if (d.purpose === 'SPF') {
        const spf = zone.find((r) => r.name === '@' && r.type === 'TXT' && isSpf(r.value));
        if (!spf) continue;
        const rest = unmergeSpf(spf.value, ownedSpf ? `v=spf1 ${ownedSpf.join(' ')}` : d.value);
        if (rest === null) await this.writer.remove(actor, domainId, spf.recordId);
        else if (rest !== unquote(spf.value)) await this.writer.update(actor, domainId, spf.recordId, { value: rest });
        removed++;
        continue;
      }
      for (const r of zone.filter((r) => r.name === d.name && r.type === d.type && norm(unquote(r.value)) === norm(d.value))) {
        await this.writer.remove(actor, domainId, r.recordId);
        removed++;
      }
    }
    return removed;
  }

  /** Zone + public DNS status of every needed record. */
  async check(tenantId: string, domainId: string | null, domainName: string, desired: MailDnsRecordDto[]): Promise<MailDnsCheckDto> {
    const zone = domainId ? await this.writer.list(tenantId, domainId) : [];
    const { statuses, otherMx } = this.inspect(zone, desired);
    const fqdn = (name: string) => (name === '@' ? domainName : `${name}.${domainName}`);
    const safe = async <T>(fn: () => Promise<T>): Promise<T | null> => {
      try {
        return await fn();
      } catch {
        return null;
      }
    };
    const issues: string[] = [];
    await Promise.all(statuses.map(async (s) => {
      const d = s.record;
      if (d.type === 'MX') {
        const mx = await safe(() => this.resolver.resolveMx(domainName, domainName));
        s.live = mx === null ? 'MISSING' : mx.some((m) => norm(m.exchange) === norm(d.value)) ? 'OK' : mx.length ? 'MISMATCH' : 'MISSING';
      } else if (d.type === 'TXT') {
        const txt = (await safe(() => this.resolver.resolveTxt(fqdn(d.name), domainName)))?.map((parts) => parts.join('')) ?? [];
        if (d.purpose === 'SPF') {
          const spfs = txt.filter(isSpf);
          s.live = spfs.length === 0 ? 'MISSING' : spfs.length === 1 && spfCovers(spfs[0]!, d.value) ? 'OK' : 'MISMATCH';
          if (spfs.length > 1) {
            issues.push(`SPF: ${domainName} has ${spfs.length} SPF records. Only one is allowed, so receivers treat SPF as failed. Merge them into a single "v=spf1 …" record.`);
          } else if (spfs.length === 1) {
            if (!spfCovers(spfs[0]!, d.value)) {
              issues.push(`SPF: the live SPF record does not include ${spfMechanisms(d.value).join(' ')}, so email sent from Zoiko Mail may go to spam.`);
            }
            const lookups = await countSpfLookups(spfs[0]!, (h) => this.resolver.resolveTxt(h));
            if (lookups !== null && lookups > 10) {
              s.live = 'MISMATCH';
              issues.push(`SPF: the SPF record needs ${lookups} DNS lookups; the limit is 10, so receivers treat SPF as failed. Remove services you no longer send from, or ask your DNS provider about SPF flattening.`);
            }
          }
        } else if (d.purpose === 'DMARC') {
          // resolveTxt follows a CNAME, so a DMARC service's policy is found too.
          s.live = txt.some((t) => /^v=DMARC1/i.test(t)) ? 'OK' : 'MISSING';
        } else {
          s.live = txt.some((t) => t.replace(/\s+/g, '') === unquote(d.value).replace(/\s+/g, '')) ? 'OK' : txt.length ? 'MISMATCH' : 'MISSING';
        }
      } else if (d.type === 'CNAME') {
        const c = await safe(() => this.resolver.resolveCname(fqdn(d.name), domainName));
        const match = c?.some((v) => norm(v) === norm(d.value)) || (d.purpose === 'AUTOCONFIG' && !!c?.length);
        s.live = match ? 'OK' : c?.length ? 'MISMATCH' : 'MISSING';
      }
    }));
    // Receiving depends on MX only; SPF affects sending and is reported separately.
    const required = statuses.filter((s) => s.record.purpose === 'RECEIVE');
    return {
      records: statuses,
      otherMx,
      receivingReady: required.every((s) => s.live === 'OK'),
      allLive: statuses.every((s) => s.live === 'OK'),
      issues,
      checkedAt: new Date().toISOString(),
    };
  }
}
