import type {
  AuthUser,
  ChildNameserverDto,
  CreateChildNameserverInput,
  CreateDnsRecordInput,
  CreateRedirectInput,
  DnsHistoryEntryDto,
  DnsRecordDto,
  DnsRecordType,
  DomainActivityLogDto,
  DomainContactsDto,
  DomainRedirectDto,
  OrderAddonDto,
  UpdateDnsRecordInput,
  UpdateDnssecInput,
  UpdateDomainContactsInput,
  UpdateNameserversInput,
} from '@zoiko/shared';
import { promises as dnsPromises } from 'node:dns';
import type { RegistrarAdapter, RegistrantVerification } from '../registrar/types.js';
import type { DomainRecord, Store } from '../store/types.js';
import type { EmailService } from './email-service.js';
import { ProblemError } from './errors.js';
import { dnsRecordProblem } from '../domain/dns-validation.js';
import { isPrivacyAllowed, privacyUnavailableReason, requiresRegistrantVerification, tldOf } from '../domain/addons.js';
import { brandedDefaultNameservers, defaultNameservers, isDefaultNameservers, presentNameservers, usesZoikoDns, OPENPROVIDER_NAMESERVERS } from '../domain/nameservers.js';
import { recordsMissingOn, scanDomainDns, type DnsScanner } from '../domain/dns-scan.js';
import { verifyRecords, type HostExists, type LiveLookup } from '../domain/dns-verify.js';
import { whiteLabel } from '../domain/white-label.js';
import type { DnsMovePreviewDto, DnsMoveResultDto, DnsVerifyResultDto, MoveDnsToZoikoInput } from '@zoiko/shared';


export interface DomainManagementBundle {
  domain: DomainRecord;
  contactVerificationStatus?: string;
  records: DnsRecordDto[];
  childNameservers: ChildNameserverDto[];
  redirects: DomainRedirectDto[];
  addons: OrderAddonDto[];
  /** False when the registry for this domain ending forbids WHOIS privacy. */
  privacyAllowed: boolean;
  privacyUnavailableReason: string | null;
  dnsHistory: DnsHistoryEntryDto[];
  activityLogs: DomainActivityLogDto[];
}

function buildDefaultRecords(domainName: string, forwardingIpv4?: string): Array<{
  type: DnsRecordType;
  name: string;
  value: string;
  ttl: number;
  priority: number | null;
}> {
  const web = forwardingIpv4
    ? [
        // Parked page until the owner connects a website.
        { type: 'A' as const, name: '@', value: forwardingIpv4, ttl: 3600, priority: null },
        { type: 'CNAME' as const, name: 'www', value: domainName, ttl: 3600, priority: null },
      ]
    : [];
  return [...web, { type: 'TXT', name: '@', value: 'v=spf1 ~all', ttl: 3600, priority: null }];
}

const MANAGEMENT_SYNC_TTL_MS = 60_000;
/** Max time to wait for a live registrar sync on page load before falling back to stored
 *  values + a background sync, so a slow registrar never hangs the domain page. */
const MANAGEMENT_SYNC_AWAIT_MS = 3_000;
/** How long the account-wide registrant-verification snapshot is reused before re-paging the registrar. */
const VERIFICATION_SNAPSHOT_TTL_MS = 10 * 60_000;
/** Max domains to check with fresh per-domain reads before falling back to the account snapshot. */
const PER_DOMAIN_VERIFICATION_LIMIT = 30;

export class DomainDnsService {
  private readonly managementSyncCache = new Map<
    string,
    { syncedAt: number; contactVerificationStatus?: string; privacyAllowed?: boolean }
  >();
  private readonly inFlightSyncs = new Set<string>();
  /** Account-wide registrant-verification snapshot, cached to avoid paging the whole account per request. */
  private verificationSnapshot?: { at: number; byName: Map<string, RegistrantVerification> };

  invalidateManagementCache(tenantId: string, domainId: string): void {
    this.managementSyncCache.delete(`${tenantId}:${domainId}`);
  }

  /** Cached map of domainName (a-label, lowercased) -> registrant verification state across the account. */
  private async getVerificationSnapshot(forceFresh = false): Promise<Map<string, RegistrantVerification>> {
    if (!this.registrar.listRegistrantVerifications) return new Map();
    const fresh =
      !forceFresh && this.verificationSnapshot && Date.now() - this.verificationSnapshot.at < VERIFICATION_SNAPSHOT_TTL_MS;
    if (fresh && this.verificationSnapshot) return this.verificationSnapshot.byName;
    const list = await this.registrar.listRegistrantVerifications();
    const byName = new Map(list.map((v) => [v.domainName.toLowerCase(), v] as const));
    this.verificationSnapshot = { at: Date.now(), byName };
    return byName;
  }

  /** Domains the given tenant owns whose registrant email is not yet verified (PENDING or FAILED). */
  async listPendingVerifications(
    tenantId: string,
  ): Promise<Array<{ domainId: string; domainName: string; status: 'PENDING' | 'FAILED'; deadline: string | null }>> {
    // Only gTLDs the tenant owns can need verification; ccTLDs (.uk etc.) are exempt.
    const domains = (await this.store.listDomains(tenantId)).filter(
      (d) => d.lifecycleState === 'ACTIVE' && requiresRegistrantVerification(d.nameALabel),
    );
    if (domains.length === 0) return [];
    const out: Array<{ domainId: string; domainName: string; status: 'PENDING' | 'FAILED'; deadline: string | null }> = [];

    // For a typical (small) portfolio, read each domain's status directly — always fresh, so the
    // banner clears the moment the owner verifies. Fall back to the cached account snapshot for
    // large portfolios to avoid a burst of per-domain calls on every page load.
    if (this.registrar.getRegistrantVerification && domains.length <= PER_DOMAIN_VERIFICATION_LIMIT) {
      const results = await Promise.all(
        domains.map(async (d) => {
          const v = await this.registrar.getRegistrantVerification!(d.nameALabel).catch(() => null);
          if (this.verificationSnapshot && v) this.verificationSnapshot.byName.set(d.nameALabel.toLowerCase(), v);
          return v && v.status !== 'VERIFIED'
            ? { domainId: d.domainId, domainName: d.nameULabel, status: v.status, deadline: v.deadline }
            : null;
        }),
      );
      return results.filter((r): r is NonNullable<typeof r> => r !== null);
    }

    const byName = await this.getVerificationSnapshot();
    if (byName.size === 0) return [];
    for (const d of domains) {
      const v = byName.get(d.nameALabel.toLowerCase());
      if (v && v.status !== 'VERIFIED') {
        out.push({ domainId: d.domainId, domainName: d.nameULabel, status: v.status, deadline: v.deadline });
      }
    }
    return out;
  }

  /** Current registrant email-verification state for one of the tenant's domains. */
  async getDomainVerification(
    tenantId: string,
    domainId: string,
    forceFresh = false,
  ): Promise<{
    status: 'VERIFIED' | 'PENDING' | 'FAILED' | 'UNKNOWN' | 'NOT_REQUIRED';
    deadline: string | null;
    email: string | null;
  }> {
    const domain = await this.store.getDomain(tenantId, domainId);
    if (!domain) throw new Error('DOMAIN_NOT_FOUND');
    const email = domain.contacts?.registrant?.email ?? null;
    // ccTLDs (.uk etc.) do not use ICANN gTLD email verification.
    if (!requiresRegistrantVerification(domain.nameALabel)) return { status: 'NOT_REQUIRED', deadline: null, email };
    const key = domain.nameALabel.toLowerCase();

    // Prefer a cheap single-domain read (always fresh) so the status reflects a just-completed
    // verification immediately, rather than waiting for the 10-min account snapshot to expire.
    if (this.registrar.getRegistrantVerification) {
      const v = await this.registrar.getRegistrantVerification(domain.nameALabel).catch(() => null);
      if (v) {
        // Keep the shared snapshot consistent so the global "pending" banner clears too.
        if (this.verificationSnapshot) this.verificationSnapshot.byName.set(key, v);
        return { status: v.status, deadline: v.deadline, email };
      }
    }

    if (!this.registrar.listRegistrantVerifications) return { status: 'UNKNOWN', deadline: null, email };
    const byName = await this.getVerificationSnapshot(forceFresh);
    const v = byName.get(key);
    if (!v) return { status: 'UNKNOWN', deadline: null, email };
    return { status: v.status, deadline: v.deadline, email };
  }

  /** Re-send the registry verification email for one of the tenant's domains. Throttled by the caller. */
  async resendRegistrantVerification(tenantId: string, domainId: string): Promise<{ sentTo: string; domainName: string }> {
    const domain = await this.store.getDomain(tenantId, domainId);
    if (!domain) throw new Error('DOMAIN_NOT_FOUND');
    // Never send a verification email for a domain that does not require it (ccTLDs like .uk).
    if (!requiresRegistrantVerification(domain.nameALabel)) throw new Error('VERIFICATION_NOT_REQUIRED');
    if (!this.registrar.restartRegistrantVerification) throw new Error('RESEND_UNSUPPORTED');
    const res = await this.registrar.restartRegistrantVerification(domain.nameALabel);
    this.verificationSnapshot = undefined; // force a fresh read next time
    return { sentTo: res.sentTo, domainName: domain.nameULabel };
  }

  /**
   * Awaitable live sync used on page load so the Overview and DNS views agree the first
   * time a domain is opened: fetch registrar state (nameservers, lock, privacy, dnssec)
   * and persist it, returning the contact-verification status. The heavier live-zone pull
   * still runs in the background. Bounded by MANAGEMENT_SYNC_AWAIT_MS; returns null on
   * timeout or error so the page still loads from stored values.
   */
  private async syncDomainNow(
    tenantId: string,
    domainId: string,
    nameALabel: string,
  ): Promise<{ contactVerificationStatus?: string } | null> {
    if (!this.registrar.getDomainFullState) return null;
    const cacheKey = `${tenantId}:${domainId}`;
    try {
      const live = await Promise.race([
        this.registrar.getDomainFullState(nameALabel),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), MANAGEMENT_SYNC_AWAIT_MS)),
      ]);
      if (!live) return null;
      await this.store.updateDomainSettings(tenantId, domainId, {
        registrarLock: live.locked,
        privacyEnabled: live.privacyEnabled,
        dnssecEnabled: live.dnssecEnabled,
        ...(live.nameservers.length >= 2 ? { nameservers: presentNameservers(live.nameservers) } : {}),
      });
      // The heavier live-zone pull is not needed for the overview; keep it in the background.
      void this.pullLiveZone(tenantId, domainId).catch(() => false);
      const prev = this.managementSyncCache.get(cacheKey);
      this.managementSyncCache.set(cacheKey, {
        syncedAt: Date.now(),
        contactVerificationStatus: live.contactVerificationStatus,
        privacyAllowed: prev?.privacyAllowed,
      });
      return { contactVerificationStatus: live.contactVerificationStatus };
    } catch {
      return null;
    }
  }

  private syncDomainInBackground(tenantId: string, domainId: string, nameALabel: string): void {
    const cacheKey = `${tenantId}:${domainId}`;
    if (!this.registrar.getDomainFullState || this.inFlightSyncs.has(cacheKey)) {
      return;
    }
    this.inFlightSyncs.add(cacheKey);
    void this.registrar
      .getDomainFullState(nameALabel)
      .then(async (live) => {
        if (!live) return;
        await this.store.updateDomainSettings(tenantId, domainId, {
          registrarLock: live.locked,
          privacyEnabled: live.privacyEnabled,
          dnssecEnabled: live.dnssecEnabled,
          ...(live.nameservers.length >= 2 ? { nameservers: presentNameservers(live.nameservers) } : {}),
        });
        await this.pullLiveZone(tenantId, domainId).catch(() => false);
        const prev = this.managementSyncCache.get(cacheKey);
        this.managementSyncCache.set(cacheKey, {
          syncedAt: Date.now(),
          contactVerificationStatus: live.contactVerificationStatus,
          privacyAllowed: prev?.privacyAllowed,
        });
      })
      .catch(() => {
        // Keep local state if upstream read temporarily fails
      })
      .finally(() => {
        this.inFlightSyncs.delete(cacheKey);
      });
  }

  constructor(
    private readonly store: Store,
    private readonly registrar: RegistrarAdapter,
    private readonly emailService?: EmailService,
    private readonly opts: { forwardingIpv4?: string } = {},
  ) {}

  private scanner: DnsScanner = scanDomainDns;
  /** True when a nameserver hostname has an IP address (replaceable in tests). */
  private nameserverExists = (ns: string): Promise<boolean> =>
    Promise.any([dnsPromises.resolve4(ns), dnsPromises.resolve6(ns)])
      .then((ips) => ips.length > 0)
      .catch(() => false);
  private zoneCheck: typeof recordsMissingOn = recordsMissingOn;

  /** Tests: replace the DNS scan and the "do the Zoiko nameservers serve it yet" check. */
  setDnsMoveTools(tools: { scanner?: DnsScanner; zoneCheck?: typeof recordsMissingOn; nameserverExists?: (ns: string) => Promise<boolean> }): void {
    if (tools.nameserverExists) this.nameserverExists = tools.nameserverExists;
    if (tools.scanner) this.scanner = tools.scanner;
    if (tools.zoneCheck) this.zoneCheck = tools.zoneCheck;
  }

  /** Step 1 of "Move DNS to Zoiko": read the records at the domain's current DNS host. */
  async previewDnsMove(tenantId: string, domainId: string): Promise<DnsMovePreviewDto> {
    const domain = await this.requireDomain(tenantId, domainId);
    const zone = await this.store.listDnsRecords(tenantId, domainId);
    const onZoiko = !domain.nameservers || domain.nameservers.length === 0 || isDefaultNameservers(domain.nameservers);
    const zoneRecords = zone.map((r) => ({ type: r.type, name: r.name, value: r.value, priority: r.priority }));
    if (onZoiko) {
      return {
        domainName: domain.nameALabel,
        alreadyOnZoiko: true,
        currentNameservers: [],
        zoikoNameservers: brandedDefaultNameservers(),
        authoritative: true,
        wildcard: false,
        records: [],
        zoneRecords,
      };
    }
    const scan = await this.scanner(domain.nameALabel);
    return {
      domainName: domain.nameALabel,
      alreadyOnZoiko: false,
      currentNameservers: scan.nameservers.length ? scan.nameservers : (domain.nameservers ?? []),
      zoikoNameservers: brandedDefaultNameservers(),
      authoritative: scan.authoritative,
      wildcard: scan.wildcard,
      records: scan.records.map((r) => ({ ...r, problem: dnsRecordProblem(r.type, r.name, r.value) })),
      zoneRecords,
    };
  }

  /**
   * Step 2: copy the confirmed records into the Zoiko zone, check the Zoiko nameservers serve
   * them, then switch the domain to Zoiko nameservers. If the check fails, nameservers are NOT
   * changed (the website and email keep working on the old DNS host).
   */
  async moveDnsToZoiko(actor: AuthUser, domainId: string, input: MoveDnsToZoikoInput): Promise<DnsMoveResultDto> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    if (!domain.nameservers || domain.nameservers.length === 0 || isDefaultNameservers(domain.nameservers)) {
      throw new ProblemError(409, 'ALREADY_ON_ZOIKO_DNS', 'This domain already uses Zoiko DNS.');
    }
    const seen = new Set<string>();
    const records = input.records.filter((r) => {
      const k = `${r.type}|${r.name}|${r.value}|${r.priority ?? ''}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    for (const r of records) {
      if (r.type === 'NS' && r.name === '@') throw new ProblemError(422, 'INVALID_DNS_RECORD', 'Nameserver records for the domain itself are set by the move.');
      const problem = dnsRecordProblem(r.type, r.name, r.value);
      if (problem) throw new ProblemError(422, 'INVALID_DNS_RECORD', `${r.type} ${r.name}: ${problem}`);
      if ((r.type === 'MX' || r.type === 'SRV') && r.priority == null) {
        throw new ProblemError(422, 'INVALID_DNS_RECORD', `${r.type} ${r.name}: a priority is required.`);
      }
    }
    const cnameNames = new Set(records.filter((r) => r.type === 'CNAME').map((r) => r.name));
    const clash = records.find((r) => r.type !== 'CNAME' && cnameNames.has(r.name));
    if (clash) throw new ProblemError(422, 'INVALID_DNS_RECORD', `${clash.name} has a CNAME, so it cannot have other records too.`);

    // 1. Copy into the Zoiko zone (kept in history, so it can be undone).
    const before = await this.store.listDnsRecords(actor.tenantId, domainId);
    const replaced = await this.store.replaceDnsRecords(
      actor.tenantId,
      domainId,
      records.map((r) => ({ type: r.type, name: r.name, value: r.value, ttl: r.ttl, priority: r.priority })),
    );
    await this.syncZoneOrRollback(actor.tenantId, domainId, domain.nameALabel, before, replaced);
    const summary = `Copied ${replaced.length} DNS records from the previous DNS host`;
    await this.store.createDnsHistory({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      changeType: 'ZONE_IMPORTED',
      summary,
      snapshot: replaced,
    });

    // 2. Live account only: make sure the Zoiko nameservers already answer with the copied
    // records (the sandbox zone is not served by the real nameservers, so it can't be checked).
    let verified = false;
    if (this.registrar.accountId === 'openprovider-live') {
      let missing: Array<{ type: string }> = records;
      for (let attempt = 0; attempt < 4 && missing.length > 0; attempt++) {
        if (attempt > 0) await new Promise((r) => setTimeout(r, 3000));
        missing = await this.zoneCheck(defaultNameservers(), domain.nameALabel, records);
      }
      if (missing.length > 0) {
        throw new ProblemError(
          409,
          'ZONE_NOT_READY',
          `Your records were copied, but Zoiko DNS is not serving ${missing.length} of them yet, so your nameservers were not changed. Try again in a few minutes.`,
        );
      }
      verified = true;
    }

    // 3. Switch to Zoiko nameservers.
    await this.updateNameservers(actor, domainId, { mode: 'ZOIKO_DEFAULT' });
    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'NAMESERVERS',
      action: 'DNS_MOVED_TO_ZOIKO',
      summary: `Moved DNS to Zoiko (${replaced.length} records copied)`,
      detail: { recordsCopied: replaced.length, verified, previousNameservers: domain.nameservers ?? [] },
    });
    return { domainName: domain.nameALabel, recordsCopied: replaced.length, verified };
  }

  private async requireDomain(tenantId: string, domainId: string): Promise<DomainRecord> {
    const domain = await this.store.getDomain(tenantId, domainId);
    if (!domain) {
      throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found in your workspace');
    }
    return domain;
  }

  private isLiveRegistrar(): boolean {
    return this.registrar.accountId !== 'fake-a';
  }

  /**
   * Block customer-driven nameserver/DNS changes while a domain is under an admin hold
   * (UDRP_LOCK legal dispute, or CLIENT_HOLD/SERVER_HOLD). Admin paths do not call this.
   */
  private assertNotOnHold(domain: DomainRecord): void {
    if (domain.holdType) {
      throw new ProblemError(
        409,
        'DOMAIN_ON_HOLD',
        `${domain.nameULabel} is on hold (${domain.holdType.replace('_', ' ')}) and cannot be changed. Contact support.`,
      );
    }
  }

  private toWhiteLabelError(err: unknown, fallback: string): ProblemError {
    const raw = err instanceof Error ? err.message : fallback;
    const clean = raw
      .replace(/openprovider|registrar\.eu|hosting\.eu|comodo|sectigo|name\.com/gi, 'Zoiko Domains')
      .trim();
    if (clean.toLowerCase().includes('wpp contract is not signed')) {
      return new ProblemError(
        422,
        'PRIVACY_CONTRACT_REQUIRED',
        'WHOIS privacy protection is currently unavailable for this domain ending.',
      );
    }
    return new ProblemError(422, 'DOMAIN_UPDATE_FAILED', clean || fallback);
  }

  /**
   * Bring our copy of the zone in line with the live zone at the DNS provider (changes made in the
   * provider's panel, by support, or by another tool). Unchanged records keep their ids, so an edit
   * in progress still finds its record. Runs before every edit, so a full-zone push can never wipe
   * records it did not know about. Returns true when something changed.
   */
  async pullLiveZone(tenantId: string, domainId: string): Promise<boolean> {
    if (!this.registrar.getDnsZoneRecords || !this.isLiveRegistrar()) return false;
    const domain = await this.store.getDomain(tenantId, domainId);
    if (!domain || !usesZoikoDns(domain.nameservers)) return false; // DNS hosted elsewhere: nothing to mirror
    let live: Awaited<ReturnType<NonNullable<RegistrarAdapter['getDnsZoneRecords']>>>;
    try {
      live = await this.registrar.getDnsZoneRecords(domain.nameALabel);
    } catch (err) {
      throw this.toWhiteLabelError(err, 'Unable to read the current DNS zone. Please try again.');
    }
    if (!live) return false;
    const types = new Set<string>(['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'SRV', 'CAA', 'NS']);
    const norm = (t: string, v: string) => {
      const x = v.trim().replace(/\.$/, '');
      return t === 'TXT' ? x.replace(/"\s+"/g, '').replace(/^"|"$/g, '') : x.toLowerCase();
    };
    const key = (r: { type: string; name: string; value: string; priority?: number | null }) =>
      `${r.type}|${r.name.toLowerCase()}|${norm(r.type, r.value)}|${r.priority ?? ''}`;
    const wanted = live
      .filter((r) => types.has(r.type))
      .map((r) => ({ ...r, ttl: Math.min(604800, Math.max(1, Math.round(r.ttl || 3600))) }));
    const local = await this.store.listDnsRecords(tenantId, domainId);
    const unmatched = [...local];
    let changed = false;
    for (const w of wanted) {
      const i = unmatched.findIndex((l) => key(l) === key(w));
      if (i >= 0) {
        const [l] = unmatched.splice(i, 1);
        if (l!.ttl !== w.ttl) {
          await this.store.updateDnsRecord(tenantId, domainId, l!.recordId, { ttl: w.ttl });
          changed = true;
        }
      } else {
        await this.store.createDnsRecord({
          tenantId, domainId, type: w.type as DnsRecordType, name: w.name.toLowerCase(), value: w.value, ttl: w.ttl, priority: w.priority,
        });
        changed = true;
      }
    }
    for (const l of unmatched) {
      await this.store.deleteDnsRecord(tenantId, domainId, l.recordId);
      changed = true;
    }
    const owner = changed ? await this.store.findOwnerEmailByTenant(tenantId).catch(() => null) : null;
    if (owner) {
      await this.store.createDnsHistory({
        tenantId,
        domainId,
        actorUserId: owner.userId,
        actorEmail: 'Synced from DNS provider',
        changeType: 'ZONE_SYNCED',
        summary: 'Updated to match changes made at the DNS provider',
        snapshot: await this.store.listDnsRecords(tenantId, domainId),
      }).catch(() => undefined);
    }
    return changed;
  }

  /**
   * "Verify": compare saved records with what the internet answers right now (the domain's own
   * nameservers), with a plain-language reason for anything wrong. Read-only.
   */
  async verifyDnsRecords(actor: AuthUser, domainId: string, recordId?: string): Promise<DnsVerifyResultDto> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    const all = await this.store.listDnsRecords(actor.tenantId, domainId);
    const records = recordId ? all.filter((r) => r.recordId === recordId) : all;
    if (recordId && records.length === 0) throw new ProblemError(404, 'RECORD_NOT_FOUND', 'DNS record not found');
    const delegationProblem = await this.delegationProblem(domain);
    const results = (await verifyRecords(domain.nameALabel, records, { delegationProblem, ...this.verifyTools })).map((r) => ({
      ...r,
      reason: whiteLabel(r.reason),
    }));
    return {
      domainName: domain.nameULabel || domain.nameALabel,
      delegationProblem: whiteLabel(delegationProblem),
      results,
      checkedAt: new Date().toISOString(),
    };
  }

  /** Why records in our zone are not in use (nameservers elsewhere / not live yet); null when they are. */
  private async delegationProblem(domain: DomainRecord): Promise<string | null> {
    if (!usesZoikoDns(domain.nameservers)) {
      return `${domain.nameALabel} uses other nameservers (${(domain.nameservers ?? []).join(', ')}), so records saved here are not used. Add this record at that DNS provider, or switch the nameservers to Zoiko DNS.`;
    }
    if (this.verifyTools.liveNameservers === null) return null;
    let live: string[];
    try {
      live = (await (this.verifyTools.liveNameservers ?? ((d: string) => dnsPromises.resolveNs(d)))(domain.nameALabel)).map((n) =>
        n.toLowerCase().replace(/\.$/, ''),
      );
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === 'ENOTFOUND') {
        return `${domain.nameALabel} is not active on the internet yet (no nameservers are published for it). A new registration or transfer can take a few hours; an expired domain must be renewed first.`;
      }
      return null; // could not tell: check the records themselves
    }
    // Ours = the configured default set (e.g. branded) or the registrar's nameservers that host our zones.
    const ours = new Set([...defaultNameservers(), ...OPENPROVIDER_NAMESERVERS]);
    if (live.length && !live.some((n) => ours.has(n))) {
      return `The internet still sees other nameservers for ${domain.nameALabel} (${live.join(', ')}), so records saved here are not used yet. A nameserver change can take up to 48 hours to spread.`;
    }
    return null;
  }

  /** Tests: replace live lookups used by Verify. `liveNameservers: null` skips the delegation check. */
  private verifyTools: { lookup?: LiveLookup; hostExists?: HostExists; liveNameservers?: ((d: string) => Promise<string[]>) | null } = {};
  setVerifyTools(tools: DomainDnsService['verifyTools']): void {
    this.verifyTools = tools;
  }

  /** Host name relative to the zone: "www.example.com", "www.example.com." → "www"; "example.com" → "@". */
  private relativeName(name: string, domainName: string): string {
    const n = name.trim().toLowerCase().replace(/\.$/, '');
    const d = domainName.toLowerCase();
    if (n === d) return '@';
    return n.endsWith(`.${d}`) ? n.slice(0, -(d.length + 1)) : n;
  }

  /** Rules every zone must meet before it is saved or sent to the registrar. */
  private assertValidZone(records: Array<{ type: string; name: string; value: string; priority?: number | null }>): void {
    const seen = new Set<string>();
    for (const r of records) {
      const key = `${r.type}|${r.name}|${r.value.trim().toLowerCase()}|${r.priority ?? ''}`;
      if (seen.has(key)) throw new ProblemError(422, 'DUPLICATE_DNS_RECORD', `This ${r.type} record for ${r.name} already exists.`);
      seen.add(key);
      if ((r.type === 'MX' || r.type === 'SRV') && r.priority == null) {
        throw new ProblemError(422, 'INVALID_DNS_RECORD', `${r.type} ${r.name}: a priority is required.`);
      }
    }
    const cnames = records.filter((r) => r.type === 'CNAME');
    for (const c of cnames) {
      if (c.name === '@') throw new ProblemError(422, 'INVALID_DNS_RECORD', 'A CNAME cannot be used on the domain itself (@). Use an A/AAAA record instead.');
      if (records.some((r) => r.name === c.name && r !== c)) {
        throw new ProblemError(422, 'INVALID_DNS_RECORD', `${c.name} has a CNAME, so it cannot have any other record (or a second CNAME).`);
      }
    }
  }

  /**
   * Send the zone to the registrar; if the registrar refuses, put our copy back exactly as it was,
   * so what the customer sees always matches what is live.
   */
  private async syncZoneOrRollback(tenantId: string, domainId: string, domainName: string, before: DnsRecordDto[], after: DnsRecordDto[]): Promise<void> {
    try {
      await this.syncZoneSafely(domainName, after);
    } catch (err) {
      await this.store
        .replaceDnsRecords(tenantId, domainId, before.map((r) => ({ type: r.type, name: r.name, value: r.value, ttl: r.ttl, priority: r.priority })))
        .catch(() => undefined);
      throw err;
    }
  }

  private async syncZoneSafely(domainName: string, records: DnsRecordDto[]): Promise<void> {
    if (!this.registrar.syncDnsZone) return;
    try {
      await this.registrar.syncDnsZone(
        domainName,
        records.map((r) => ({
          type: r.type,
          name: r.name,
          value: r.value,
          ttl: r.ttl,
          priority: r.priority,
        })),
      );
    } catch (err) {
      if (this.isLiveRegistrar()) {
        throw this.toWhiteLabelError(err, 'Unable to sync DNS zone');
      }
    }
  }

  private async syncDomainUpstreamSafely(
    domainName: string,
    patch: Parameters<NonNullable<RegistrarAdapter['updateDomainUpstream']>>[1],
  ): Promise<void> {
    if (!this.registrar.updateDomainUpstream) return;
    try {
      await this.registrar.updateDomainUpstream(domainName, patch);
    } catch (err) {
      if (this.isLiveRegistrar()) {
        throw this.toWhiteLabelError(err, 'Unable to update domain settings');
      }
    }
  }

  async getManagementBundle(tenantId: string, domainId: string): Promise<DomainManagementBundle> {
    let domain = await this.requireDomain(tenantId, domainId);
    const cacheKey = `${tenantId}:${domainId}`;
    const cached = this.managementSyncCache.get(cacheKey);
    const cacheFresh = Boolean(cached && Date.now() - cached.syncedAt < MANAGEMENT_SYNC_TTL_MS);
    let contactVerificationStatus = cached?.contactVerificationStatus;

    if (!cacheFresh) {
      // Sync live registrar state (nameservers, lock, privacy) before returning so the
      // Overview and DNS views agree on the first load. If the registrar is slow or fails,
      // fall back to stored values + a background sync for next time.
      const synced = await this.syncDomainNow(tenantId, domainId, domain.nameALabel);
      if (synced) {
        domain = await this.requireDomain(tenantId, domainId);
        contactVerificationStatus = synced.contactVerificationStatus ?? contactVerificationStatus;
      } else {
        this.syncDomainInBackground(tenantId, domainId, domain.nameALabel);
      }
    }

    const [records, childNameservers, redirects, addons, dnsHistory, activityLogs, privacyAllowed] = await Promise.all([
      this.store.listDnsRecords(tenantId, domainId),
      this.store.listChildNameservers(tenantId, domainId),
      this.store.listRedirects(tenantId, domainId),
      this.store.listDomainAddons(tenantId, domainId),
      this.store.listDnsHistory(tenantId, domainId, 50),
      this.store.listDomainActivityLogs(tenantId, domainId, 100),
      cacheFresh && cached?.privacyAllowed !== undefined
        ? Promise.resolve(cached.privacyAllowed)
        : isPrivacyAllowed(this.registrar, domain.nameALabel),
    ]);
    if (!cacheFresh) {
      this.managementSyncCache.set(cacheKey, {
        syncedAt: Date.now(),
        contactVerificationStatus,
        privacyAllowed: privacyAllowed !== false,
      });
    }
    return {
      domain,
      contactVerificationStatus,
      records,
      childNameservers,
      redirects,
      addons,
      privacyAllowed: privacyAllowed !== false,
      privacyUnavailableReason: privacyAllowed === false ? privacyUnavailableReason(tldOf(domain.nameALabel)) : null,
      dnsHistory,
      activityLogs,
    };
  }

  async updateSettingsWithLog(
    actor: AuthUser,
    domainId: string,
    patch: {
      autoRenew?: boolean;
      registrarLock?: boolean;
      dnssecEnabled?: boolean;
      privacyEnabled?: boolean;
    },
  ): Promise<DomainRecord> {
    const current = await this.requireDomain(actor.tenantId, domainId);
    if (patch.registrarLock === false) this.assertNotOnHold(current);
    if (
      patch.registrarLock === false &&
      current.transferLockUntil &&
      new Date(current.transferLockUntil).getTime() > Date.now()
    ) {
      throw new ProblemError(
        409,
        'ICANN_60_DAY_TRANSFER_LOCK',
        `Transfer lock cannot be disabled until ${new Date(current.transferLockUntil).toDateString()} under the ICANN 60-day lock (applied after a new registration, an incoming transfer or an owner change).`,
      );
    }
    if (patch.privacyEnabled === true && !current.privacyEnabled) {
      if ((await isPrivacyAllowed(this.registrar, current.nameALabel)) === false) {
        throw new ProblemError(422, 'PRIVACY_NOT_SUPPORTED_FOR_TLD', privacyUnavailableReason(tldOf(current.nameALabel)));
      }
    }
    const onlyAutoRenew =
      patch.autoRenew !== undefined &&
      patch.registrarLock === undefined &&
      patch.dnssecEnabled === undefined &&
      patch.privacyEnabled === undefined;
    const upstreamPayload = {
      autorenew: patch.autoRenew,
      locked: patch.registrarLock,
      dnssecEnabled: patch.dnssecEnabled,
      privacyEnabled: patch.privacyEnabled,
    };
    if (onlyAutoRenew) {
      // Auto-renew billing is managed locally; sync upstream preference without blocking the toggle.
      void this.syncDomainUpstreamSafely(current.nameALabel, upstreamPayload);
    } else {
      await this.syncDomainUpstreamSafely(current.nameALabel, upstreamPayload);
    }
    this.invalidateManagementCache(actor.tenantId, domainId);
    const updated = await this.store.updateDomainSettings(actor.tenantId, domainId, patch);
    if (!updated) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');

    if (patch.registrarLock !== undefined && patch.registrarLock !== current.registrarLock) {
      await this.store.createDomainActivityLog({
        tenantId: actor.tenantId,
        domainId,
        actorUserId: actor.userId,
        actorEmail: actor.email,
        category: 'LOCK',
        action: patch.registrarLock ? 'DOMAIN_LOCKED' : 'DOMAIN_UNLOCKED',
        summary: patch.registrarLock ? 'Enabled transfer lock' : 'Disabled transfer lock',
        detail: { previous: current.registrarLock, next: patch.registrarLock },
      });
    }
    if (patch.privacyEnabled !== undefined && patch.privacyEnabled !== current.privacyEnabled) {
      await this.store.createDomainActivityLog({
        tenantId: actor.tenantId,
        domainId,
        actorUserId: actor.userId,
        actorEmail: actor.email,
        category: 'PRIVACY',
        action: patch.privacyEnabled ? 'PRIVACY_ENABLED' : 'PRIVACY_DISABLED',
        summary: patch.privacyEnabled ? 'Enabled WHOIS privacy protection' : 'Disabled WHOIS privacy protection',
        detail: { previous: current.privacyEnabled, next: patch.privacyEnabled },
      });
    }
    if (patch.dnssecEnabled !== undefined && patch.dnssecEnabled !== current.dnssecEnabled) {
      await this.store.createDomainActivityLog({
        tenantId: actor.tenantId,
        domainId,
        actorUserId: actor.userId,
        actorEmail: actor.email,
        category: 'DNSSEC',
        action: patch.dnssecEnabled ? 'DNSSEC_ENABLED' : 'DNSSEC_DISABLED',
        summary: patch.dnssecEnabled ? 'Enabled DNSSEC signing' : 'Disabled DNSSEC signing',
        detail: { previous: current.dnssecEnabled, next: patch.dnssecEnabled },
      });
    }
    if (patch.autoRenew !== undefined && patch.autoRenew !== current.autoRenew) {
      await this.store.createDomainActivityLog({
        tenantId: actor.tenantId,
        domainId,
        actorUserId: actor.userId,
        actorEmail: actor.email,
        category: 'AUTO_RENEW',
        action: patch.autoRenew ? 'AUTO_RENEW_ENABLED' : 'AUTO_RENEW_DISABLED',
        summary: patch.autoRenew ? 'Enabled automatic renewal' : 'Disabled automatic renewal',
        detail: { previous: current.autoRenew, next: patch.autoRenew },
      });
    }

    if (patch.registrarLock !== undefined && patch.registrarLock !== current.registrarLock) {
      this.notifyDomainSecurityWithRegistrant({
        actor,
        registrants: [updated.contacts?.registrant],
        domainName: updated.nameALabel,
        actionTitle: patch.registrarLock ? 'Domain Lock Enabled' : 'Domain Lock Disabled',
        summary: patch.registrarLock
          ? `Registrar transfer lock was enabled for ${updated.nameALabel}.`
          : `Registrar transfer lock was disabled for ${updated.nameALabel}.`,
        domainId,
        eventKey: patch.registrarLock ? 'security.domain_locked' : 'security.domain_unlocked',
      });
    }

    return updated;
  }

  /**
   * Apply the same settings patch to many domains the actor owns, one at a time, collecting a
   * per-domain result so one failure (e.g. a TLD that forbids privacy, or an ICANN lock) never
   * blocks the rest. Returns the per-domain outcomes and the domains that were updated.
   */
  async bulkUpdateSettings(
    actor: AuthUser,
    domainIds: readonly string[],
    patch: {
      autoRenew?: boolean;
      registrarLock?: boolean;
      dnssecEnabled?: boolean;
      privacyEnabled?: boolean;
    },
  ): Promise<{
    results: Array<{ domainId: string; status: 'UPDATED' | 'FAILED'; error?: string }>;
    updated: DomainRecord[];
  }> {
    const results: Array<{ domainId: string; status: 'UPDATED' | 'FAILED'; error?: string }> = [];
    const updated: DomainRecord[] = [];
    for (const domainId of domainIds) {
      try {
        const row = await this.updateSettingsWithLog(actor, domainId, patch);
        updated.push(row);
        results.push({ domainId, status: 'UPDATED' });
      } catch (err) {
        results.push({
          domainId,
          status: 'FAILED',
          error: err instanceof Error ? err.message : 'Update failed',
        });
      }
    }
    return { results, updated };
  }

  async updateNameservers(
    actor: AuthUser,
    domainId: string,
    input: UpdateNameserversInput,
  ): Promise<DomainRecord> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    this.assertNotOnHold(domain);
    const useDefault = input.mode === 'ZOIKO_DEFAULT';
    // Default = nameservers that really serve the zone; stored as [] so customers see "Zoiko DNS".
    const nextNs = useDefault
      ? defaultNameservers()
      : [...new Set((input.nameservers ?? []).map((n) => n.trim().toLowerCase()))];

    if (nextNs.length < 2) {
      throw new ProblemError(422, 'INVALID_NAMESERVERS', 'Provide at least 2 distinct nameservers');
    }
    if (nextNs.length > 13) {
      throw new ProblemError(422, 'INVALID_NAMESERVERS', 'At most 13 nameservers can be set');
    }

    // Like other registrars: a nameserver inside this domain (ns1.<domain>) needs a child nameserver
    // (glue IP) first, and any other nameserver must be a hostname that really exists.
    const glue: Record<string, string[]> = {};
    if (!useDefault) {
      const children = await this.store.listChildNameservers(actor.tenantId, domainId);
      for (const ns of nextNs) {
        if (ns === domain.nameALabel || ns.endsWith(`.${domain.nameALabel}`)) {
          const child = children.find((c) => c.hostname.toLowerCase() === ns);
          if (!child || child.ipAddresses.length === 0) {
            throw new ProblemError(
              422,
              'GLUE_REQUIRED',
              `${ns} is inside ${domain.nameALabel}, so it needs an IP address. Add it under "Child nameservers" first, then set it here.`,
            );
          }
          glue[ns] = child.ipAddresses;
        } else if (this.isLiveRegistrar()) {
          const exists = await this.nameserverExists(ns);
          if (!exists) {
            throw new ProblemError(422, 'NAMESERVER_NOT_FOUND', `${ns} does not exist (it has no IP address). Check the spelling with your DNS provider.`);
          }
        }
      }
    }

    await this.syncDomainUpstreamSafely(domain.nameALabel, { nameservers: nextNs, nameserverGlue: glue });
    const updated = await this.store.updateDomainSettings(actor.tenantId, domainId, {
      nameservers: useDefault ? [] : presentNameservers(nextNs),
    });
    if (!updated) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');
    // Show the new nameservers straight away (not a cached registrar read from before the change).
    this.invalidateManagementCache(actor.tenantId, domainId);

    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'NAMESERVERS',
      action: 'NAMESERVERS_UPDATED',
      summary: useDefault ? 'Switched to Zoiko default nameservers' : `Updated nameservers to ${nextNs.join(', ')}`,
      detail: { mode: input.mode, previous: domain.nameservers ?? [], next: useDefault ? [] : nextNs },
    });

    void this.emailService
      ?.sendDnsNoticeEmail({
        userId: actor.userId,
        to: actor.email,
        name: actor.displayName,
        domainName: updated.nameALabel,
        summary: `Nameservers updated for ${updated.nameALabel}.`,
        domainId,
      })
      .catch(() => undefined);

    return updated;
  }

  async updateContacts(
    actor: AuthUser,
    domainId: string,
    input: UpdateDomainContactsInput,
  ): Promise<DomainRecord> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    // Changing the registrant/owner contact on a domain under legal hold must be blocked.
    this.assertNotOnHold(domain);
    const contacts: DomainContactsDto = input.applyToAllRoles
      ? {
          registrant: input.registrant,
          admin: input.registrant,
          tech: input.registrant,
          billing: input.registrant,
        }
      : {
          registrant: input.registrant,
          admin: input.admin ?? input.registrant,
          tech: input.tech ?? input.registrant,
          billing: input.billing ?? input.registrant,
        };

    const prevReg = domain.contacts?.registrant;
    const registrantChanged = prevReg
      ? prevReg.firstName.trim().toLowerCase() !== input.registrant.firstName.trim().toLowerCase() ||
        prevReg.lastName.trim().toLowerCase() !== input.registrant.lastName.trim().toLowerCase() ||
        (prevReg.organization ?? '').trim().toLowerCase() !== (input.registrant.organization ?? '').trim().toLowerCase() ||
        prevReg.email.trim().toLowerCase() !== input.registrant.email.trim().toLowerCase()
      : input.registrant.email.trim().toLowerCase() !== actor.email.trim().toLowerCase();

    const transferLockUntil = registrantChanged
      ? new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString()
      : undefined;

    if (this.registrar.updateDomainContacts) {
      try {
        await this.registrar.updateDomainContacts(domain.nameALabel, contacts);
      } catch (err) {
        if (this.isLiveRegistrar()) {
          throw this.toWhiteLabelError(err, 'Unable to update domain contacts');
        }
      }
    }

    if (registrantChanged) {
      await this.syncDomainUpstreamSafely(domain.nameALabel, { locked: true });
    }

    const updated = await this.store.updateDomainSettings(actor.tenantId, domainId, {
      contacts,
      ...(registrantChanged ? { registrarLock: true, transferLockUntil } : {}),
    });
    if (!updated) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');

    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'OWNERSHIP',
      action: 'OWNERSHIP_UPDATED',
      summary: registrantChanged
        ? `Updated domain owner (${input.registrant.firstName} ${input.registrant.lastName}) — 60-day ICANN transfer lock applied`
        : `Updated domain ownership contact (${input.registrant.firstName} ${input.registrant.lastName})`,
      detail: {
        registrantEmail: input.registrant.email,
        country: input.registrant.country,
        applyToAllRoles: input.applyToAllRoles,
        ...(transferLockUntil ? { icann60DayLockApplied: true, transferLockUntil } : {}),
      },
    });

    if (registrantChanged && transferLockUntil) {
      const lockDateStr = new Date(transferLockUntil).toDateString();
      await this.store.createNotification({
        tenantId: actor.tenantId,
        category: 'security',
        title: `Domain owner changed: ${updated.nameALabel}`,
        detail: `Registrant ownership details were updated. Per ICANN policy, a 60-day transfer lock is active until ${lockDateStr}.`,
        targetRoute: `/domains/${domainId}`,
        actionRequired: false,
      });
    }

    const lockSummary = transferLockUntil
      ? ` Per ICANN policy, a 60-day transfer lock is active until ${new Date(transferLockUntil).toDateString()}.`
      : '';

    this.notifyDomainSecurityWithRegistrant({
      actor,
      registrants: [domain.contacts?.registrant, input.registrant],
      domainName: updated.nameALabel,
      actionTitle: transferLockUntil
        ? 'Domain Owner Changed (60-Day Transfer Lock Applied)'
        : 'Domain Ownership Contact Updated',
      summary: `Registrant or administrative contact details were updated for ${updated.nameALabel}.${lockSummary}`,
      domainId,
      eventKey: 'security.ownership_changed',
    });

    return updated;
  }

  async updateDnssec(
    actor: AuthUser,
    domainId: string,
    input: UpdateDnssecInput,
  ): Promise<DomainRecord> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    this.assertNotOnHold(domain);
    const dsRecords = input.dsRecords ?? domain.dnssecDsRecords ?? [];

    await this.syncDomainUpstreamSafely(domain.nameALabel, {
      dnssecEnabled: input.enabled,
      dsRecords,
    });
    const updated = await this.store.updateDomainSettings(actor.tenantId, domainId, {
      dnssecEnabled: input.enabled,
      dnssecDsRecords: dsRecords,
    });
    if (!updated) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');

    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'DNSSEC',
      action: input.enabled ? 'DNSSEC_CONFIGURED' : 'DNSSEC_DISABLED',
      summary: input.enabled
        ? `DNSSEC enabled (${dsRecords.length} DS key${dsRecords.length === 1 ? '' : 's'})`
        : 'DNSSEC disabled',
      detail: { enabled: input.enabled, dsCount: dsRecords.length },
    });

    return updated;
  }

  async createDnsRecord(
    actor: AuthUser,
    domainId: string,
    input: CreateDnsRecordInput,
    isSubdomainFlow = false,
  ): Promise<DnsRecordDto> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    this.assertNotOnHold(domain);
    await this.pullLiveZone(actor.tenantId, domainId); // never overwrite changes made at the DNS provider
    const name = this.relativeName(input.name, domain.nameALabel);
    const problem = dnsRecordProblem(input.type, name, input.value);
    if (problem) throw new ProblemError(422, 'INVALID_DNS_RECORD', problem);
    const before = await this.store.listDnsRecords(actor.tenantId, domainId);
    this.assertValidZone([...before, { type: input.type, name, value: input.value, priority: input.priority ?? null }]);
    const rec = await this.store.createDnsRecord({
      tenantId: actor.tenantId,
      domainId,
      type: input.type,
      name,
      value: input.value,
      ttl: input.ttl,
      priority: input.priority ?? null,
    });
    const allRecords = await this.store.listDnsRecords(actor.tenantId, domainId);
    await this.syncZoneOrRollback(actor.tenantId, domainId, domain.nameALabel, before, allRecords);

    const summary = `${isSubdomainFlow ? 'Added subdomain' : 'Added'} ${rec.type} record ${rec.name} -> ${rec.value}`;
    await this.store.createDnsHistory({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      changeType: 'RECORD_ADDED',
      summary,
      snapshot: allRecords,
    });
    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: isSubdomainFlow ? 'SUBDOMAINS' : 'DNS_RECORDS',
      action: isSubdomainFlow ? 'SUBDOMAIN_CREATED' : 'DNS_RECORD_CREATED',
      summary,
      detail: { recordId: rec.recordId, type: rec.type, name: rec.name, value: rec.value, ttl: rec.ttl },
    });

    return rec;
  }

  async updateDnsRecord(
    actor: AuthUser,
    domainId: string,
    recordId: string,
    patch: UpdateDnsRecordInput,
  ): Promise<DnsRecordDto> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    this.assertNotOnHold(domain);
    await this.pullLiveZone(actor.tenantId, domainId); // never overwrite changes made at the DNS provider
    const before = await this.store.listDnsRecords(actor.tenantId, domainId);
    const existing = before.find((r) => r.recordId === recordId);
    if (!existing) throw new ProblemError(404, 'RECORD_NOT_FOUND', 'DNS record not found');
    const newName = patch.name !== undefined ? this.relativeName(patch.name, domain.nameALabel) : undefined;
    const merged = {
      type: patch.type ?? existing.type,
      name: newName ?? existing.name,
      value: patch.value ?? existing.value,
      priority: patch.priority !== undefined ? patch.priority : existing.priority,
    };
    const problem = dnsRecordProblem(merged.type, merged.name, merged.value);
    if (problem) throw new ProblemError(422, 'INVALID_DNS_RECORD', problem);
    this.assertValidZone([...before.filter((r) => r.recordId !== recordId), merged]);
    const updated = await this.store.updateDnsRecord(actor.tenantId, domainId, recordId, {
      ...patch,
      name: newName,
    });
    if (!updated) throw new ProblemError(404, 'RECORD_NOT_FOUND', 'DNS record not found');

    const allRecords = await this.store.listDnsRecords(actor.tenantId, domainId);
    await this.syncZoneOrRollback(actor.tenantId, domainId, domain.nameALabel, before, allRecords);

    const summary = `Updated ${updated.type} record ${updated.name} -> ${updated.value}`;
    await this.store.createDnsHistory({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      changeType: 'RECORD_UPDATED',
      summary,
      snapshot: allRecords,
    });
    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'DNS_RECORDS',
      action: 'DNS_RECORD_UPDATED',
      summary,
      detail: { recordId: updated.recordId, type: updated.type, name: updated.name, value: updated.value },
    });

    return updated;
  }

  async deleteDnsRecord(actor: AuthUser, domainId: string, recordId: string): Promise<void> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    this.assertNotOnHold(domain);
    const synced = await this.pullLiveZone(actor.tenantId, domainId); // never overwrite changes made at the DNS provider
    const before = await this.store.listDnsRecords(actor.tenantId, domainId);
    const existing = before.find((r) => r.recordId === recordId);
    // The record was only in our copy and the provider no longer has it: it is already gone, so the delete is done.
    if (!existing && synced) return;
    if (!existing) throw new ProblemError(404, 'RECORD_NOT_FOUND', 'DNS record not found');

    await this.store.deleteDnsRecord(actor.tenantId, domainId, recordId);
    const allRecords = await this.store.listDnsRecords(actor.tenantId, domainId);
    try {
      await this.syncZoneOrRollback(actor.tenantId, domainId, domain.nameALabel, before, allRecords);
    } catch (err) {
      // Removing the last record: if the provider has no zone for this domain there is nothing left to clear there.
      const gone = allRecords.length === 0 && /zone[^.]*(not\s+found|not\s+exist|does\s+not)|not\s+found/i.test(err instanceof Error ? err.message : '');
      if (!gone) throw err;
      await this.store.replaceDnsRecords(actor.tenantId, domainId, []).catch(() => undefined);
    }

    const summary = `Deleted ${existing.type} record ${existing.name} (${existing.value})`;
    await this.store.createDnsHistory({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      changeType: 'RECORD_DELETED',
      summary,
      snapshot: allRecords,
    });
    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'DNS_RECORDS',
      action: 'DNS_RECORD_DELETED',
      summary,
      detail: { recordId, type: existing.type, name: existing.name, value: existing.value },
    });
  }

  async resetDnsRecords(actor: AuthUser, domainId: string): Promise<DnsRecordDto[]> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    await this.pullLiveZone(actor.tenantId, domainId); // never overwrite changes made at the DNS provider
    const defaults = buildDefaultRecords(domain.nameALabel, this.opts.forwardingIpv4);
    const before = await this.store.listDnsRecords(actor.tenantId, domainId);
    const replaced = await this.store.replaceDnsRecords(actor.tenantId, domainId, defaults);
    await this.syncZoneOrRollback(actor.tenantId, domainId, domain.nameALabel, before, replaced);

    const summary = `Reset DNS zone for ${domain.nameALabel} to Zoiko default records`;
    await this.store.createDnsHistory({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      changeType: 'ZONE_RESET',
      summary,
      snapshot: replaced,
    });
    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'DNS_RESET',
      action: 'DNS_ZONE_RESET',
      summary,
      detail: { recordCount: replaced.length },
    });

    void this.emailService
      ?.sendDnsNoticeEmail({
        userId: actor.userId,
        to: actor.email,
        name: actor.displayName,
        domainName: domain.nameALabel,
        summary,
        domainId,
      })
      .catch(() => undefined);

    return replaced;
  }

  async restoreDnsSnapshot(actor: AuthUser, domainId: string, historyId: string): Promise<DnsRecordDto[]> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    await this.pullLiveZone(actor.tenantId, domainId); // never overwrite changes made at the DNS provider
    const entry = await this.store.getDnsHistoryEntry(actor.tenantId, domainId, historyId);
    if (!entry) throw new ProblemError(404, 'HISTORY_NOT_FOUND', 'DNS history snapshot not found');

    const before = await this.store.listDnsRecords(actor.tenantId, domainId);
    const restored = await this.store.replaceDnsRecords(
      actor.tenantId,
      domainId,
      entry.snapshot.map((r) => ({
        type: r.type,
        name: r.name,
        value: r.value,
        ttl: r.ttl,
        priority: r.priority,
      })),
    );
    await this.syncZoneOrRollback(actor.tenantId, domainId, domain.nameALabel, before, restored);

    const summary = `Restored DNS zone from snapshot (${new Date(entry.createdAt).toLocaleString()})`;
    await this.store.createDnsHistory({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      changeType: 'ZONE_RESTORED',
      summary,
      snapshot: restored,
    });
    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'DNS_RECORDS',
      action: 'DNS_SNAPSHOT_RESTORED',
      summary,
      detail: { sourceHistoryId: historyId, recordCount: restored.length },
    });

    void this.emailService
      ?.sendDnsNoticeEmail({
        userId: actor.userId,
        to: actor.email,
        name: actor.displayName,
        domainName: domain.nameALabel,
        summary,
        domainId,
      })
      .catch(() => undefined);

    return restored;
  }

  async upsertChildNameserver(
    actor: AuthUser,
    domainId: string,
    input: CreateChildNameserverInput,
  ): Promise<ChildNameserverDto> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    this.assertNotOnHold(domain);
    const hostname = `${input.prefix}.${domain.nameALabel}`;

    if (this.registrar.upsertChildNameserver) {
      try {
        await this.registrar.upsertChildNameserver(hostname, input.ipAddresses);
      } catch (err) {
        if (this.isLiveRegistrar()) {
          throw this.toWhiteLabelError(err, 'Unable to save child nameserver');
        }
      }
    }

    const child = await this.store.upsertChildNameserver({
      tenantId: actor.tenantId,
      domainId,
      hostname,
      ipAddresses: input.ipAddresses,
    });

    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'CHILD_NS',
      action: 'CHILD_NS_SAVED',
      summary: `Configured child nameserver ${hostname} (${input.ipAddresses.join(', ')})`,
      detail: { hostname, ipAddresses: input.ipAddresses },
    });

    return child;
  }

  async deleteChildNameserver(actor: AuthUser, domainId: string, childNsId: string): Promise<void> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    this.assertNotOnHold(domain);
    const target = (await this.store.listChildNameservers(actor.tenantId, domainId)).find((c) => c.childNsId === childNsId);
    if (!target) throw new ProblemError(404, 'CHILD_NS_NOT_FOUND', 'Child nameserver not found');
    const stillUsed = (domain.nameservers ?? []).some((n) => n.toLowerCase() === target.hostname.toLowerCase());
    if (stillUsed) {
      throw new ProblemError(409, 'CHILD_NS_IN_USE', `${target.hostname} is still one of this domain's nameservers. Change the nameservers first.`);
    }

    // Registrar first (a missing host there is fine), then our copy: never show it removed while it still exists.
    if (this.registrar.deleteChildNameserver) {
      try {
        await this.registrar.deleteChildNameserver(target.hostname);
      } catch (err) {
        if (this.isLiveRegistrar()) throw this.toWhiteLabelError(err, 'Unable to remove the child nameserver');
      }
    }
    const deleted = await this.store.deleteChildNameserver(actor.tenantId, domainId, childNsId);
    if (!deleted) throw new ProblemError(404, 'CHILD_NS_NOT_FOUND', 'Child nameserver not found');

    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'CHILD_NS',
      action: 'CHILD_NS_DELETED',
      summary: `Removed child nameserver ${deleted.hostname}`,
      detail: { hostname: deleted.hostname },
    });
  }

  async upsertRedirect(
    actor: AuthUser,
    domainId: string,
    input: CreateRedirectInput,
  ): Promise<DomainRedirectDto> {
    this.assertNotOnHold(await this.requireDomain(actor.tenantId, domainId));
    const redirect = await this.store.upsertRedirect({
      tenantId: actor.tenantId,
      domainId,
      sourceHost: input.sourceHost,
      targetUrl: input.targetUrl,
      redirectType: input.redirectType as 301 | 302,
      forwardPath: input.forwardPath,
    });

    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'REDIRECTS',
      action: 'REDIRECT_SAVED',
      summary: `Configured ${redirect.redirectType} redirect from ${redirect.sourceHost} to ${redirect.targetUrl}`,
      detail: {
        sourceHost: redirect.sourceHost,
        targetUrl: redirect.targetUrl,
        redirectType: redirect.redirectType,
        forwardPath: redirect.forwardPath,
      },
    });

    return redirect;
  }

  async deleteRedirect(actor: AuthUser, domainId: string, redirectId: string): Promise<void> {
    this.assertNotOnHold(await this.requireDomain(actor.tenantId, domainId));
    const existing = (await this.store.listRedirects(actor.tenantId, domainId)).find(
      (r) => r.redirectId === redirectId,
    );
    if (!existing) throw new ProblemError(404, 'REDIRECT_NOT_FOUND', 'Redirect rule not found');
    await this.store.deleteRedirect(actor.tenantId, domainId, redirectId);

    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'REDIRECTS',
      action: 'REDIRECT_DELETED',
      summary: `Deleted redirect rule for ${existing.sourceHost}`,
      detail: { sourceHost: existing.sourceHost, targetUrl: existing.targetUrl },
    });
  }

  async listActivityLogs(tenantId: string, domainId: string): Promise<DomainActivityLogDto[]> {
    await this.requireDomain(tenantId, domainId);
    return this.store.listDomainActivityLogs(tenantId, domainId, 100);
  }

  async getAuthCode(actor: AuthUser, domainId: string): Promise<string> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    // A domain under an admin hold (UDRP legal dispute, CLIENT/SERVER hold) must not be
    // transferable out: refuse to hand back the EPP/auth code that starts a transfer away.
    this.assertNotOnHold(domain);
    if (domain.transferLockUntil && new Date(domain.transferLockUntil).getTime() > Date.now()) {
      // No code while the 60-day lock runs: stops "receive the domain, then move it out and dispute the charge".
      throw new ProblemError(
        409,
        'ICANN_60_DAY_TRANSFER_LOCK',
        `${domain.nameULabel} cannot be transferred out until ${new Date(domain.transferLockUntil).toDateString()} under the ICANN 60-day lock (applied after a new registration, an incoming transfer or an owner change).`,
      );
    }
    let code: string | null = null;
    if (this.registrar.getAuthCode) {
      try {
        code = await this.registrar.getAuthCode(domain.nameALabel);
      } catch (err) {
        if (this.isLiveRegistrar()) {
          throw this.toWhiteLabelError(err, 'Unable to retrieve authorization code');
        }
      }
    }
    if (!code && this.isLiveRegistrar()) {
      // Never show a made-up code for a real domain: the owner would hand it to another registrar.
      throw new ProblemError(503, 'AUTH_CODE_UNAVAILABLE', 'The transfer code is not available right now. Please try again in a few minutes.');
    }
    // Placeholder only with the development (fake) registrar.
    const authCode = code ?? `ZK-${domain.domainId.slice(0, 8).toUpperCase()}-EPP`;
    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'AUTH_CODE',
      action: 'AUTH_CODE_VIEWED',
      summary: `Viewed EPP authorization code for ${domain.nameALabel}`,
      detail: {},
    });
    this.notifyDomainSecurityWithRegistrant({
      actor,
      registrants: [domain.contacts?.registrant],
      domainName: domain.nameALabel,
      actionTitle: 'EPP Authorization Code Viewed',
      summary: `The EPP authorization (transfer) code for ${domain.nameALabel} was accessed.`,
      domainId,
      eventKey: 'security.auth_code_viewed',
    });
    return authCode;
  }

  /**
   * Start an inbound transfer. The domain is NOT owned until the registrar reports it ACTIVE:
   * the operation stays PENDING_EXTERNAL and the lifecycle job runner completes or fails it.
   * The intent is persisted before the registrar call so a crash can be reconciled.
   */
  async deleteDomain(actor: AuthUser, domainId: string): Promise<DomainRecord> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    // An admin hold freezes the domain: CLIENT_HOLD/SERVER_HOLD do not set registrarLock, so
    // guard on holdType directly or a held domain could be pushed to deletion/redemption.
    this.assertNotOnHold(domain);
    if (domain.registrarLock) {
      throw new ProblemError(409, 'DOMAIN_LOCKED', 'Disable Domain Lock before deleting this domain');
    }
    if (this.registrar.deleteDomain) {
      try {
        await this.registrar.deleteDomain(domain.nameALabel);
      } catch (err) {
        if (this.isLiveRegistrar()) {
          throw this.toWhiteLabelError(err, 'Unable to delete domain');
        }
      }
    }
    const updated = await this.store.updateDomainSettings(actor.tenantId, domainId, {
      lifecycleState: 'DELETED',
    });
    if (!updated) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');

    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'LIFECYCLE',
      action: 'DOMAIN_DELETED',
      summary: `Deleted domain ${domain.nameALabel} (moved to redemption/deleted state)`,
      detail: {},
    });
    this.notifyDomainSecurityWithRegistrant({
      actor,
      registrants: [updated.contacts?.registrant],
      domainName: updated.nameALabel,
      actionTitle: 'Domain Deletion Requested',
      summary: `${updated.nameALabel} was marked for deletion / cancellation.`,
      domainId,
      eventKey: 'domain.deleted_restored',
    });
    return updated;
  }

  // NOTE: customer-facing restore lives in DomainService.restoreDomainPaid — it is a PAID operation
  // (RESTORE quote + checkout) so the registry restore fee is charged. The old free restore here was
  // removed because it silently debited the reseller balance. Admin restore uses the ICANN admin route.

  /**
   * Dispatches domain security notices to the account owner and, when the domain's saved
   * registrant email differs from the owner email, sends a separate scoped copy to each
   * distinct registrant contact (never combining recipients in a shared To/CC list).
   */
  private notifyDomainSecurityWithRegistrant(input: {
    actor: AuthUser;
    registrants: Array<{ email?: string; firstName?: string; lastName?: string } | undefined>;
    domainName: string;
    actionTitle: string;
    summary: string;
    domainId: string;
    eventKey:
      | 'security.domain_unlocked'
      | 'security.domain_locked'
      | 'security.auth_code_viewed'
      | 'security.ownership_changed'
      | 'domain.transfer_initiated'
      | 'domain.deleted_restored';
  }): void {
    if (!this.emailService) return;

    void this.emailService
      .sendSecurityAlertEmail({
        userId: input.actor.userId,
        to: input.actor.email,
        name: input.actor.displayName,
        domainName: input.domainName,
        actionTitle: input.actionTitle,
        summary: input.summary,
        domainId: input.domainId,
        eventKey: input.eventKey,
      })
      .catch(() => undefined);

    const seen = new Set<string>([input.actor.email.trim().toLowerCase()]);
    for (const reg of input.registrants) {
      const email = reg?.email?.trim();
      if (!email) continue;
      const key = email.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);

      const regName = [reg?.firstName, reg?.lastName].filter(Boolean).join(' ').trim() || 'Domain Registrant';
      void this.emailService
        .sendSecurityAlertEmail({
          to: email,
          name: regName,
          domainName: input.domainName,
          actionTitle: input.actionTitle,
          summary: input.summary,
          domainId: input.domainId,
          eventKey: input.eventKey,
        })
        .catch(() => undefined);
    }
  }
}
