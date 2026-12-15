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
  resolveMx(host: string): Promise<{ exchange: string; priority: number }[]>;
  resolveTxt(host: string): Promise<string[][]>;
  resolveCname(host: string): Promise<string[]>;
}

export const systemResolver: MailDnsResolver = {
  resolveMx: (h) => dnsPromises.resolveMx(h),
  resolveTxt: (h) => dnsPromises.resolveTxt(h),
  resolveCname: (h) => dnsPromises.resolveCname(h),
};

const TTL = 3600;
const norm = (v: string) => v.trim().toLowerCase().replace(/\.$/, '');
const isSpf = (v: string) => /^"?v=spf1\b/i.test(v.trim());
const unquote = (v: string) => v.trim().replace(/^"|"$/g, '');

/** The mechanisms ("include:x", "a", "mx", "ip4:..") of an SPF value, without v=spf1 and the final all. */
function spfMechanisms(spf: string): string[] {
  return unquote(spf)
    .split(/\s+/)
    .slice(1)
    .filter((t) => t && !/^[~?+-]?all$/i.test(t));
}

/** Add the mechanisms of `wanted` to `existing`, keeping the existing policy (~all / -all). */
export function mergeSpf(existing: string, wanted: string): string {
  const tokens = unquote(existing).split(/\s+/).filter(Boolean);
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
  const have = new Set(spfMechanisms(existing).map((m) => m.toLowerCase()));
  return spfMechanisms(wanted).every((m) => have.has(m.toLowerCase()));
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

  /** Records Zoiko Mail needs, plus mail-client autoconfig for the provider's mail host. */
  desired(providerRecords: MailDnsRecordDto[], mailHost: string): MailDnsRecordDto[] {
    const out = [...providerRecords];
    if (mailHost && mailHost.includes('.')) {
      for (const name of ['autoconfig', 'autodiscover']) {
        if (!out.some((r) => r.name === name)) out.push({ type: 'CNAME', name, value: mailHost, purpose: 'AUTOCONFIG' });
      }
    }
    return out;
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
        const spf = at('@', 'TXT').find((r) => isSpf(r.value));
        return { record: d, zone: !spf ? 'MISSING' : spfCovers(spf.value, d.value) ? 'OK' : 'CONFLICT', live: 'UNKNOWN' };
      }
      if (d.purpose === 'DMARC') {
        // A customer's own DMARC policy is kept as it is.
        const any = at(d.name, 'TXT').some((r) => /^"?v=DMARC1/i.test(r.value));
        return { record: d, zone: any ? 'OK' : 'MISSING', live: 'UNKNOWN' };
      }
      if (d.purpose === 'AUTOCONFIG' && at(d.name, 'CNAME').length > 0) {
        // Optional mail-app setup: an existing CNAME (often the provider's own) is fine.
        return { record: d, zone: 'OK', live: 'UNKNOWN' };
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
    opts: { replaceMx: boolean },
  ): Promise<{ added: number; updated: number; removed: number }> {
    const zone = await this.writer.list(actor.tenantId, domainId);
    const { otherMx } = this.inspect(zone, desired);
    if (otherMx.length && !opts.replaceMx) throw new MailDnsConflictError(otherMx);
    const counts = { added: 0, updated: 0, removed: 0 };
    const wantedMx = desired.filter((d) => d.type === 'MX').map((d) => norm(d.value));

    for (const r of zone.filter((r) => r.name === '@' && r.type === 'MX' && !wantedMx.includes(norm(r.value)))) {
      await this.writer.remove(actor, domainId, r.recordId);
      counts.removed++;
    }
    for (const d of desired) {
      const current = await this.writer.list(actor.tenantId, domainId);
      const at = (name: string, type: string) => current.filter((r) => r.name === name && r.type === type);
      if (d.type === 'MX') {
        if (!at(d.name, 'MX').some((r) => norm(r.value) === norm(d.value))) {
          await this.writer.create(actor, domainId, { type: 'MX', name: d.name, value: d.value, ttl: TTL, priority: d.priority ?? 10 });
          counts.added++;
        }
      } else if (d.purpose === 'SPF') {
        const spf = at('@', 'TXT').find((r) => isSpf(r.value));
        if (!spf) {
          await this.writer.create(actor, domainId, { type: 'TXT', name: '@', value: d.value, ttl: TTL });
          counts.added++;
        } else if (!spfCovers(spf.value, d.value)) {
          await this.writer.update(actor, domainId, spf.recordId, { value: mergeSpf(spf.value, d.value) });
          counts.updated++;
        }
      } else if (d.purpose === 'DMARC') {
        if (!at(d.name, 'TXT').some((r) => /^"?v=DMARC1/i.test(r.value))) {
          await this.writer.create(actor, domainId, { type: 'TXT', name: d.name, value: d.value, ttl: TTL });
          counts.added++;
        }
      } else if (d.purpose === 'DKIM') {
        // Providers publish DKIM as TXT (the key) or CNAME (pointing at their key).
        const existing = at(d.name, d.type)[0];
        if (!existing) {
          await this.writer.create(actor, domainId, { type: d.type, name: d.name, value: d.value, ttl: TTL });
          counts.added++;
        } else if (norm(unquote(existing.value)) !== norm(d.value)) {
          await this.writer.update(actor, domainId, existing.recordId, { value: d.value });
          counts.updated++;
        }
      } else if (d.type === 'CNAME') {
        // Only on a free name: never overwrite something the customer set up.
        if (!current.some((r) => r.name === d.name)) {
          await this.writer.create(actor, domainId, { type: 'CNAME', name: d.name, value: d.value, ttl: TTL });
          counts.added++;
        }
      }
    }
    return counts;
  }

  /** Take Zoiko Mail's records out of the zone (DMARC and other records stay). */
  async remove(actor: AuthUser, domainId: string, desired: MailDnsRecordDto[]): Promise<number> {
    let removed = 0;
    const zone = await this.writer.list(actor.tenantId, domainId);
    for (const d of desired) {
      if (d.purpose === 'DMARC') continue;
      if (d.purpose === 'SPF') {
        const spf = zone.find((r) => r.name === '@' && r.type === 'TXT' && isSpf(r.value));
        if (!spf) continue;
        const rest = unmergeSpf(spf.value, d.value);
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
    for (const s of statuses) {
      const d = s.record;
      if (d.type === 'MX') {
        const mx = await safe(() => this.resolver.resolveMx(domainName));
        s.live = mx === null ? 'MISSING' : mx.some((m) => norm(m.exchange) === norm(d.value)) ? 'OK' : mx.length ? 'MISMATCH' : 'MISSING';
      } else if (d.type === 'TXT') {
        const txt = (await safe(() => this.resolver.resolveTxt(fqdn(d.name))))?.map((parts) => parts.join('')) ?? [];
        if (d.purpose === 'SPF') {
          const spf = txt.find(isSpf);
          s.live = !spf ? 'MISSING' : spfCovers(spf, d.value) ? 'OK' : 'MISMATCH';
        } else if (d.purpose === 'DMARC') {
          s.live = txt.some((t) => /^v=DMARC1/i.test(t)) ? 'OK' : 'MISSING';
        } else {
          s.live = txt.some((t) => t.replace(/\s+/g, '') === d.value.replace(/\s+/g, '')) ? 'OK' : txt.length ? 'MISMATCH' : 'MISSING';
        }
      } else if (d.type === 'CNAME') {
        const c = await safe(() => this.resolver.resolveCname(fqdn(d.name)));
        const match = c?.some((v) => norm(v) === norm(d.value)) || (d.purpose === 'AUTOCONFIG' && !!c?.length);
        s.live = match ? 'OK' : c?.length ? 'MISMATCH' : 'MISSING';
      }
    }
    const required = statuses.filter((s) => s.record.purpose === 'RECEIVE' || s.record.purpose === 'SPF');
    return {
      records: statuses,
      otherMx,
      receivingReady: required.every((s) => s.live === 'OK'),
      allLive: statuses.every((s) => s.live === 'OK'),
      checkedAt: new Date().toISOString(),
    };
  }
}
