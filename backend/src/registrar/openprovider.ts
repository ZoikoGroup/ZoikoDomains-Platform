import type { Money } from '../domain/money.js';
import { splitStreetNumber, toOpenproviderPhone } from './contact-format.js';
import { resolveNs, resolveSoa } from 'node:dns/promises';
import {
  normalizePostalCode,
  findTldPolicy,
  type DnssecDsRecordDto,
  type DomainContactDto,
  type DomainContactsDto,
} from '@zoiko/shared';
import { fromMinorUnits, toMinorUnits } from '../domain/money.js';
import {
  RegistrarError,
  type AvailabilityResult,
  type RegisterRequest,
  type RegisterResult,
  type RegistrarAdapter,
  type RegistrarBalance,
  type RegistrarCallLog,
  type RegistrarDomain,
  type RegistrarDomainStatus,
  type ResellerStats,
  type RegistrantVerification,
  type ContactExtensionData,
} from './types.js';

export interface OpenproviderOptions {
  baseUrl: string;
  username: string;
  password: string;
  defaultHandle?: string;
  nsGroup?: string;
  /** Account currency for the reseller balance (the /resellers endpoint does not report it). Default USD. */
  balanceCurrency?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

interface OpEnvelope<T> {
  code?: number;
  desc?: string;
  data?: T;
  warnings?: Array<{ code?: number; desc?: string; data?: unknown }>;
}

/**
 * Openprovider often puts the real reason (the registry's message) outside `desc`:
 * in `data` (a string, or an object with a message) or in `warnings`. Collect it.
 */
function opErrorDetail(env: OpEnvelope<unknown>): string {
  const parts: string[] = [];
  const add = (v: unknown) => {
    if (typeof v === 'string' && v.trim()) parts.push(v.trim());
    else if (v && typeof v === 'object') {
      for (const k of ['message', 'reason', 'registry_message', 'registryMessage', 'error', 'desc', 'description']) {
        const x = (v as Record<string, unknown>)[k];
        if (typeof x === 'string' && x.trim()) parts.push(x.trim());
      }
    }
  };
  if (env.data !== undefined && env.data !== null) add(env.data);
  for (const w of env.warnings ?? []) {
    add(w.desc);
    add(w.data);
  }
  return [...new Set(parts)].filter((p) => p !== env.desc).join(' ').slice(0, 500);
}

interface OpMoney {
  price?: number;
  currency?: string;
}

interface OpCheckResult {
  domain?: string;
  status?: string;
  reason?: string;
  is_premium?: boolean;
  premium?: boolean;
  price?: {
    product?: OpMoney;
    reseller?: OpMoney;
  };
}

interface OpDomain {
  id?: number;
  name?: string;
  extension?: string;
  domain?: {
    name?: string;
    extension?: string;
  };
  status?: string;
  expiration_date?: string;
  is_locked?: boolean;
  autorenew?: string;
  name_servers?: Array<{ name?: string }>;
}

const TOKEN_TTL_MS = 40 * 60 * 60 * 1000;

/**
 * Openprovider REST API v1 adapter (sandbox, or live when explicitly enabled in config).
 * Legal sponsor of record is Hosting Concepts B.V. d/b/a Openprovider (IANA ID 1647).
 */
export class OpenproviderAdapter implements RegistrarAdapter {
  /** Kept separate so sandbox records in the database are never mistaken for live ones. */
  readonly accountId: string;
  readonly sponsorId = 'iana:1647';

  private readonly baseUrl: string;
  private readonly nsGroup: string;
  private readonly balanceCurrency: string;
  private readonly timeoutMs: number;
  private readonly availabilityCache = new Map<string, { value: AvailabilityResult; expires: number }>();
  private readonly fetchFn: typeof fetch;

  private observer?: (entry: RegistrarCallLog) => void;
  private cachedToken?: { value: string; expiresAt: number };
  private inflightLogin?: Promise<string>;

  constructor(private readonly opts: OpenproviderOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.accountId = this.baseUrl.includes('sandbox') ? 'openprovider-sandbox' : 'openprovider-live';
    this.nsGroup = opts.nsGroup ?? 'dns-openprovider';
    // The /resellers endpoint does not return a currency, so it is configured (account currency).
    this.balanceCurrency = (opts.balanceCurrency ?? 'USD').toUpperCase();
    this.timeoutMs = opts.timeoutMs ?? 25_000;
    this.fetchFn = opts.fetchFn ?? fetch;
  }

  async checkAvailability(names: string[]): Promise<AvailabilityResult[]> {
    if (names.length === 0) return [];
    let rawResults: AvailabilityResult[];
    if (names.length === 1) {
      rawResults = await this.checkBatch(names, this.timeoutMs);
    } else {
      await this.getToken();
      // The registrar answers a single name in ~1s but stalls on multi-name batches (some TLDs hang
      // the whole batch). Check names one by one in parallel, with a small concurrency cap.
      const itemTimeoutMs = Math.min(this.timeoutMs, 3_500);
      let anySucceeded = false;
      let lastError: unknown;
      const out: AvailabilityResult[] = new Array(names.length);
      let next = 0;
      const worker = async () => {
        while (next < names.length) {
          const i = next++;
          const domainName = names[i]!;
          const cached = this.availabilityCache.get(domainName);
          if (cached && cached.expires > Date.now()) {
            anySucceeded = true;
            out[i] = cached.value;
            continue;
          }
          try {
            const [single] = await this.checkBatch([domainName], itemTimeoutMs);
            anySucceeded = true;
            out[i] = single ?? { domainName, available: false, premium: false, checkFailed: true };
            if (single) this.availabilityCache.set(domainName, { value: single, expires: Date.now() + 60_000 });
          } catch (err) {
            if (err instanceof RegistrarError && (err.status === 401 || err.status === 403)) throw err;
            lastError = err;
            out[i] = { domainName, available: false, premium: false, checkFailed: true };
            // Remember slow/failing names briefly so repeat searches don't wait for them again.
            this.availabilityCache.set(domainName, { value: out[i]!, expires: Date.now() + 30_000 });
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(16, names.length) }, () => worker()));
      if (!anySucceeded && lastError) {
        throw lastError;
      }
      rawResults = out;
    }

    // Sandbox OT&E zones miss real-world registered domains (e.g. zoikosocial.com); cross-check live DNS/RDAP when running against real sandbox.
    if (!this.opts.fetchFn && this.baseUrl.includes('sandbox')) {
      return this.crossCheckLiveRegistration(rawResults);
    }
    return rawResults;
  }

  private async crossCheckLiveRegistration(results: AvailabilityResult[]): Promise<AvailabilityResult[]> {
    return Promise.all(
      results.map(async (item, index) => {
        if (!item.available) return item;
        const takenLive = await isRegisteredLive(item.domainName, index === 0);
        if (!takenLive) return item;
        return {
          ...item,
          available: false,
        };
      }),
    );
  }

  private async checkBatch(names: string[], timeoutMs: number): Promise<AvailabilityResult[]> {
    const body = await this.call<{ results?: OpCheckResult[] }>(
      'POST',
      '/domains/check',
      {
        domains: names.map((n) => splitDomain(n)),
        with_price: true,
      },
      false,
      timeoutMs,
    );

    const byName = new Map<string, OpCheckResult>();
    for (const item of body.results ?? []) {
      if (item.domain) byName.set(item.domain.toLowerCase(), item);
    }

    return names.map((domainName) => {
      const r = byName.get(domainName.toLowerCase());
      if (!r) {
        return { domainName, available: false, premium: false };
      }
      const available = r.status === 'free';
      const chosenPrice = pickPrice(r.price);
      return {
        domainName: r.domain ?? domainName,
        available,
        premium: Boolean(r.is_premium || r.premium),
        purchasePrice:
          chosenPrice && typeof chosenPrice.price === 'number' && chosenPrice.currency
            ? { amountMinor: toMinorUnits(chosenPrice.price), currency: chosenPrice.currency }
            : undefined,
      };
    });
  }

  async register(req: RegisterRequest): Promise<RegisterResult> {
    const [avail] = await this.checkAvailability([req.domainName]);
    if (!avail?.available) {
      throw new RegistrarError('REJECTED', 'Domain is not available', 409);
    }
    if (!avail.purchasePrice) {
      throw new RegistrarError('REJECTED', 'Registrar pricing unavailable for domain', 422);
    }
    if (
      avail.purchasePrice.currency !== req.expectedPrice.currency ||
      avail.purchasePrice.amountMinor * req.years !== req.expectedPrice.amountMinor
    ) {
      throw new RegistrarError('REJECTED', 'Price or currency changed before registration', 409);
    }

    const owner = this.requireOwner(req.ownerHandle);
    const roles = this.opts.defaultHandle ?? owner;
    const { name, extension } = splitDomain(req.domainName);
    const payload: Record<string, unknown> = {
      domain: { name, extension },
      period: req.years,
      // The customer is always the registrant; Zoiko's handle (if configured) takes the other roles.
      owner_handle: owner,
      admin_handle: roles,
      tech_handle: roles,
      billing_handle: roles,
      ns_group: this.nsGroup,
      // Zoiko owns renewal billing; the registrar must never auto-renew on our account.
      autorenew: 'off',
    };
    if (avail.premium) {
      payload.accept_premium_fee = fromMinorUnits(avail.purchasePrice.amountMinor);
    }
    if (req.domainAdditionalData && Object.keys(req.domainAdditionalData).length > 0) {
      payload.additional_data = req.domainAdditionalData;
    }

    const data = await this.call<OpDomain>('POST', '/domains', payload);
    if (!data?.id && !extractDomainName(data)) {
      throw new RegistrarError('AMBIGUOUS', 'Registrar returned success without domain details');
    }
    return {
      domainName: req.domainName,
      externalRef: data.id != null ? `op:${data.id}` : `domain:${req.domainName}`,
      expiresAt: normalizeOpDate(data.expiration_date),
      charged: req.expectedPrice,
    };
  }

  async renew(req: RegisterRequest): Promise<RegisterResult> {
    const existing = await this.findRawDomain(req.domainName);
    if (!existing?.id) {
      throw new RegistrarError('REJECTED', 'Domain is not held in this registrar account', 404);
    }

    const data = await this.call<OpDomain>('POST', `/domains/${existing.id}/renew`, {
      domain: splitDomain(req.domainName),
      period: req.years,
    });
    if (!data?.id && !data?.expiration_date) {
      throw new RegistrarError('AMBIGUOUS', 'Registrar returned success without renewal details');
    }
    return {
      domainName: req.domainName,
      externalRef: `op-renew:${data.id ?? existing.id}`,
      expiresAt: normalizeOpDate(data.expiration_date),
      charged: req.expectedPrice,
    };
  }

  async getDomain(name: string): Promise<RegistrarDomain | null> {
    const found = await this.findRawDomain(name);
    return found ? mapDomain(found) : null;
  }

  async listDomains(): Promise<RegistrarDomain[]> {
    const out: RegistrarDomain[] = [];
    const limit = 100;
    let offset = 0;

    for (;;) {
      const data = await this.call<{ results?: OpDomain[]; total?: number }>(
        'GET',
        `/domains?limit=${limit}&offset=${offset}`,
      );
      const batch = data.results ?? [];
      out.push(...batch.map(mapDomain));
      if (batch.length < limit || (typeof data.total === 'number' && out.length >= data.total)) {
        break;
      }
      offset += limit;
    }
    return out;
  }

  async listRegistrantVerifications(): Promise<RegistrantVerification[]> {
    const out: RegistrantVerification[] = [];
    const limit = 100;
    for (let offset = 0; ; offset += limit) {
      const data = await this.call<{
        results?: Array<OpDomain & { verification_email_status?: string; verification_email_exp_date?: string }>;
        total?: number;
      }>('GET', `/domains?limit=${limit}&offset=${offset}&with_verification_email=true`);
      const batch = data.results ?? [];
      for (const d of batch) {
        const v = normalizeVerification(d);
        if (v) out.push(v);
      }
      if (batch.length < limit || (typeof data.total === 'number' && offset + limit >= data.total)) break;
    }
    return out;
  }

  /** Fresh registrant-verification state for ONE domain (cheap single call, no account-wide paging). */
  async getRegistrantVerification(domainName: string): Promise<RegistrantVerification | null> {
    const clean = domainName.trim().toLowerCase().replace(/\.$/, '');
    const data = await this.call<{
      results?: Array<
        OpDomain & {
          verification_email_status?: string;
          verification_email_exp_date?: string;
          owner_handle?: string;
        }
      >;
    }>('GET', `/domains?full_name=${encodeURIComponent(clean)}&with_verification_email=true&limit=1`);
    const match = (data.results ?? []).find((d) => extractDomainName(d) === clean) ?? data.results?.[0];
    if (!match) return null;
    const v = normalizeVerification(match);
    if (!v || v.status === 'VERIFIED' || !match.owner_handle) return v;
    // The domain-level flag can lag behind the owner contact's own email verification (the one the
    // customer actually confirms via the link). Cross-check the customer record and upgrade to
    // VERIFIED if that says the email is confirmed — never downgrade.
    try {
      const cust = await this.call<{ email_verification_status?: string }>(
        'GET',
        `/customers/${encodeURIComponent(match.owner_handle)}`,
      );
      const cs = (cust.email_verification_status ?? '').toLowerCase();
      if (cs === 'act' || cs === 'active' || cs === 'verified') return { ...v, status: 'VERIFIED' };
    } catch {
      // Best-effort cross-check; keep the domain-level status on failure.
    }
    return v;
  }

  /**
   * Ask the registry to (re)send the ICANN registrant email-verification message to the domain's
   * owner contact. Uses Openprovider's "restart email verification" endpoint. Returns the address
   * the verification link was sent to.
   */
  async restartRegistrantVerification(domainName: string): Promise<{ sentTo: string }> {
    const raw = (await this.findRawDomain(domainName)) as (OpDomain & { owner_handle?: string }) | null;
    if (!raw?.owner_handle) {
      throw new RegistrarError('REJECTED', `${domainName} was not found at the registrar`, 404);
    }
    const customer = await this.call<{ email?: string }>(
      'GET',
      `/customers/${encodeURIComponent(raw.owner_handle)}`,
    );
    const email = customer.email?.trim();
    if (!email) {
      throw new RegistrarError('REJECTED', 'No owner email is on file at the registrar for this domain.', 422);
    }
    await this.call('POST', '/customers/verifications/emails/restart', {
      email,
      handle: raw.owner_handle,
      language: 'en',
    });
    return { sentTo: email };
  }

  setCallObserver(observer: (entry: RegistrarCallLog) => void): void {
    this.observer = observer;
  }

  /**
   * Funds in the reseller account. Openprovider's `GET /resellers` returns `balance` (total) and
   * `reserved_balance` (held for pending ops); spendable ≈ balance - reserved. No currency is reported,
   * so the configured account currency is used. Returns null if no numeric balance is present.
   */
  async getAccountBalance(): Promise<RegistrarBalance | null> {
    // GET /resellers returns the reseller record directly in `data`: { balance, reserved_balance, ... }.
    // It does NOT include a currency, so we use the configured account currency (default USD).
    const data = await this.call<Record<string, unknown>>('GET', '/resellers');
    const toNum = (v: unknown): number =>
      typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
    const amount = toNum(data.balance);
    if (!Number.isFinite(amount)) return null;
    const reserved = toNum(data.reserved_balance);
    return {
      amount,
      currency: this.balanceCurrency,
      ...(Number.isFinite(reserved) ? { reserved } : {}),
    };
  }

  /** Records one API call for diagnostics. Never throws and never includes request bodies or tokens. */
  private observe(method: string, path: string, startedAt: number, outcome: { ok: true } | { ok: false; error: unknown }): void {
    if (!this.observer) return;
    const operation = `${method} ${path.split('?')[0]!.split('/').map((s) => (/^\d+$/.test(s) ? ':id' : s.includes('.') || s.includes('%2E') ? ':name' : s)).join('/')}`;
    const err = outcome.ok ? null : outcome.error;
    try {
      this.observer({
        at: new Date(startedAt).toISOString(),
        accountId: this.accountId,
        method,
        operation,
        status: err instanceof RegistrarError ? (err.status ?? null) : outcome.ok ? 200 : null,
        ok: outcome.ok,
        durationMs: Math.max(0, Date.now() - startedAt),
        error: err ? (err instanceof Error ? err.message : String(err)).slice(0, 300) : null,
      });
    } catch {
      // diagnostics must never affect a registrar call
    }
  }

  async getResellerStats(): Promise<ResellerStats> {
    const data = await this.call<{
      customer?: { total?: number };
      domain?: { total?: number; by_status?: Record<string, number> };
    }>('GET', '/resellers/statistics');
    return {
      connected: true,
      totalDomains: Number(data.domain?.total ?? 0),
      activeDomains: Number(data.domain?.by_status?.ACT ?? 0),
      totalCustomers: Number(data.customer?.total ?? 0),
    };
  }

  async updateDomainUpstream(
    name: string,
    patch: {
      locked?: boolean;
      autorenew?: boolean;
      privacyEnabled?: boolean;
      dnssecEnabled?: boolean;
      nameservers?: string[];
      /** IP addresses for nameservers inside the domain itself (glue). */
      nameserverGlue?: Record<string, string[]>;
      dsRecords?: DnssecDsRecordDto[];
    },
  ): Promise<void> {
    const existing = await this.findRawDomain(name);
    // Never report a change as done when the registrar does not hold the domain.
    if (!existing?.id) throw new RegistrarError('REJECTED', `${name} was not found at the registrar`, 404);
    const body: Record<string, unknown> = {};
    if (patch.locked !== undefined) body.is_locked = patch.locked;
    // Customer auto-renew is a Zoiko setting; keep the registrar flag pinned off.
    if (patch.autorenew !== undefined) body.autorenew = 'off';
    if (patch.privacyEnabled !== undefined) body.is_private_whois_enabled = patch.privacyEnabled;
    if (patch.dnssecEnabled !== undefined) body.is_dnssec_enabled = patch.dnssecEnabled;
    if (patch.nameservers && patch.nameservers.length >= 2) {
      body.name_servers = patch.nameservers.map((ns) => {
        const ips = patch.nameserverGlue?.[ns] ?? [];
        const ip = ips.find((a) => a.includes('.'));
        const ip6 = ips.find((a) => a.includes(':'));
        return { name: ns, ...(ip ? { ip } : {}), ...(ip6 ? { ip6 } : {}) };
      });
    }
    if (patch.dsRecords && patch.dsRecords.length > 0) {
      body.dnssec_keys = patch.dsRecords.map((k) => ({
        key_tag: k.keyTag,
        alg: k.algorithm,
        digest_type: k.digestType,
        digest: k.digest,
      }));
    }
    if (Object.keys(body).length === 0) return;
    await this.call('PUT', `/domains/${existing.id}`, body);
  }

  async updateDomainContacts(name: string, contacts: DomainContactsDto): Promise<string | undefined> {
    const existing = await this.findRawDomain(name);
    if (!existing?.id || !contacts.registrant) return undefined;
    const ownerHandle = await this.createCustomerHandle(contacts.registrant);
    const adminHandle = contacts.admin ? await this.createCustomerHandle(contacts.admin) : ownerHandle;
    const techHandle = contacts.tech ? await this.createCustomerHandle(contacts.tech) : ownerHandle;
    const billingHandle = contacts.billing ? await this.createCustomerHandle(contacts.billing) : ownerHandle;
    await this.call('PUT', `/domains/${existing.id}`, {
      owner_handle: ownerHandle,
      admin_handle: adminHandle,
      tech_handle: techHandle,
      billing_handle: billingHandle,
    });
    return ownerHandle;
  }

  async syncDnsZone(
    name: string,
    records: Array<{ type: string; name: string; value: string; ttl: number; priority?: number | null }>,
  ): Promise<void> {
    const clean = name.trim().toLowerCase().replace(/\.$/, '');
    const mappedRecords = records.map((r) => ({
      type: r.type,
      name: r.name === '@' ? '' : r.name,
      value: r.value,
      ttl: r.ttl,
      ...(r.priority != null ? { prio: r.priority } : {}),
    }));
    const current = mappedRecords.length === 0 ? await this.getDnsZoneRecords(clean).catch(() => null) : null;
    if (current && current.length > 0) {
      // Emptying a zone that has records: remove them (an empty replace list is not accepted by the provider).
      await this.call('PUT', `/dns/zones/${encodeURIComponent(clean)}`, {
        name: clean,
        type: 'master',
        records: {
          remove: current.map((r) => ({
            type: r.type,
            name: r.name === '@' ? '' : r.name,
            value: r.value,
            ttl: r.ttl,
            ...(r.priority != null ? { prio: r.priority } : {}),
          })),
        },
      });
      return;
    }
    try {
      await this.call('PUT', `/dns/zones/${encodeURIComponent(clean)}`, {
        name: clean,
        type: 'master',
        records: {
          replace: mappedRecords,
        },
      });
    } catch (err) {
      if (isZoneMissing(err)) {
        try {
          await this.call('POST', '/dns/zones', {
            domain: splitDomain(clean),
            type: 'master',
            records: mappedRecords,
          });
        } catch (createErr) {
          // The zone exists, so the first failure is the real reason; do not hide it behind "already exists".
          if (createErr instanceof RegistrarError && /already exists/i.test(createErr.message)) throw err;
          throw createErr;
        }
        return;
      }
      throw err;
    }
  }

  async upsertChildNameserver(hostname: string, ipAddresses: string[]): Promise<void> {
    const clean = hostname.trim().toLowerCase().replace(/\.$/, '');
    const ip6 = ipAddresses.find((ip) => ip.includes(':'));
    try {
      await this.call('POST', '/dns/nameservers', {
        name: clean,
        ip: ipAddresses[0],
        ...(ip6 ? { ip6 } : {}),
      });
    } catch (err) {
      if (err instanceof RegistrarError && err.message.toLowerCase().includes('already exists')) {
        await this.call('PUT', `/dns/nameservers/${encodeURIComponent(clean)}`, {
          name: clean,
          ip: ipAddresses[0],
          ...(ip6 ? { ip6 } : {}),
        });
        return;
      }
      throw err;
    }
  }

  async deleteChildNameserver(hostname: string): Promise<void> {
    const clean = hostname.trim().toLowerCase().replace(/\.$/, '');
    try {
      await this.call('DELETE', `/dns/nameservers/${encodeURIComponent(clean)}`);
    } catch (err) {
      if (err instanceof RegistrarError && err.status === 404) return;
      throw err;
    }
  }

  private readonly tldPrivacyCache = new Map<string, { allowed: boolean; expiresAt: number }>();

  async isPrivateWhoisAllowed(tld: string): Promise<boolean> {
    const key = tld.replace(/^\./, '').toLowerCase();
    const cached = this.tldPrivacyCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.allowed;
    const data = await this.call<{ is_private_whois_allowed?: boolean }>('GET', `/tlds/${encodeURIComponent(key)}`);
    const allowed = data.is_private_whois_allowed === true;
    this.tldPrivacyCache.set(key, { allowed, expiresAt: Date.now() + 24 * 60 * 60 * 1000 });
    return allowed;
  }

  async getDomainFullState(name: string): Promise<{
    locked: boolean;
    autorenew: boolean;
    privacyEnabled: boolean;
    dnssecEnabled: boolean;
    nameservers: string[];
    contactVerificationStatus?: string;
    records: Array<{ type: string; name: string; value: string; ttl: number; priority: number | null }>;
  } | null> {
    const clean = name.trim().toLowerCase().replace(/\.$/, '');
    const raw = (await this.findRawDomain(clean)) as
      | (OpDomain & {
          is_locked?: boolean;
          autorenew?: string;
          is_private_whois_enabled?: boolean;
          is_dnssec_enabled?: boolean;
          owner_handle?: string;
          name_servers?: Array<{ name?: string }>;
        })
      | null;
    if (!raw) return null;

    let contactVerificationStatus: string | undefined;
    if (raw.owner_handle) {
      try {
        const cust = await this.call<{ email_verification_status?: string }>(
          'GET',
          `/customers/${encodeURIComponent(raw.owner_handle)}`,
        );
        contactVerificationStatus = cust.email_verification_status;
      } catch {
        // Optional read
      }
    }

    const nameservers = (raw.name_servers ?? [])
      .map((ns) => ns.name?.trim().toLowerCase())
      .filter((n): n is string => Boolean(n));

    let records: Array<{ type: string; name: string; value: string; ttl: number; priority: number | null }> = [];
    try {
      records = (await this.getDnsZoneRecords(clean)) ?? [];
    } catch {
      // Zone may not exist yet for newly registered domains
    }
    return this.fullStateResult(raw, nameservers, records, contactVerificationStatus);
  }

  async getDnsZoneRecords(
    name: string,
  ): Promise<Array<{ type: string; name: string; value: string; ttl: number; priority: number | null }> | null> {
    const clean = name.trim().toLowerCase().replace(/\.$/, '');
    let records: Array<{ type: string; name: string; value: string; ttl: number; priority: number | null }> = [];
    try {
      const zone = await this.call<{
        records?: Array<{ type?: string; name?: string; value?: string; ttl?: number; prio?: number }>;
      }>('GET', `/dns/zones/${encodeURIComponent(clean)}?with_records=true`);
      records = (zone.records ?? [])
        .filter((r) => r.type && r.type !== 'SOA' && !(r.type === 'NS' && (r.name === clean || !r.name)))
        .map((r) => {
          const recName = (r.name ?? '').toLowerCase();
          const shortName =
            recName === clean || recName === ''
              ? '@'
              : recName.endsWith(`.${clean}`)
                ? recName.slice(0, -(clean.length + 1))
                : recName;
          return {
            type: String(r.type).toUpperCase(),
            name: shortName,
            value: String(r.value ?? ''),
            ttl: Number(r.ttl ?? 3600),
            priority: r.prio != null ? Number(r.prio) : null,
          };
        });
    } catch (err) {
      if (isZoneMissing(err)) return null;
      throw err;
    }
    return records;
  }

  private fullStateResult(
    raw: Record<string, any>,
    nameservers: string[],
    records: Array<{ type: string; name: string; value: string; ttl: number; priority: number | null }>,
    contactVerificationStatus: string | undefined,
  ) {
    return {
      locked: Boolean(raw.is_locked),
      autorenew: raw.autorenew !== 'off',
      privacyEnabled: Boolean(raw.is_private_whois_enabled),
      dnssecEnabled: Boolean(raw.is_dnssec_enabled),
      nameservers,
      contactVerificationStatus,
      records,
    };
  }

  async getAuthCode(name: string): Promise<string | null> {
    const raw = (await this.findRawDomain(name)) as (OpDomain & { auth_code?: string }) | null;
    return raw?.auth_code ?? null;
  }

  async getCreatePrice(domainName: string): Promise<Money | null> {
    return this.priceFor(domainName, 'create', 10_000);
  }

  async getTransferPrice(domainName: string): Promise<Money | null> {
    return this.priceFor(domainName, 'transfer');
  }

  async getRenewalPrice(domainName: string): Promise<Money | null> {
    return this.priceFor(domainName, 'renew', 10_000);
  }

  async getRestorePrice(domainName: string): Promise<Money | null> {
    return this.priceFor(domainName, 'restore');
  }

  /** Price-list lookup only: fast and independent of the registry being reachable. */
  private async priceFor(
    domainName: string,
    operation: 'create' | 'transfer' | 'restore' | 'renew',
    timeoutMs?: number,
  ): Promise<Money | null> {
    const { name, extension } = splitDomain(domainName);
    const data = await this.call<{ price?: { product?: OpMoney; reseller?: OpMoney } }>(
      'GET',
      `/domains/prices?domain.name=${encodeURIComponent(name)}&domain.extension=${encodeURIComponent(extension)}&operation=${operation}&period=1`,
      undefined,
      false,
      timeoutMs,
    );
    // reseller = what Openprovider charges us; product = list price (fallback only).
    const money = data.price?.reseller ?? data.price?.product;
    if (!money || typeof money.price !== 'number' || !money.currency) return null;
    return { amountMinor: toMinorUnits(money.price), currency: money.currency.toUpperCase() };
  }

  async transferDomain(input: {
    domainName: string;
    authCode: string;
    years: number;
    autoRenew: boolean;
    ownerHandle?: string;
    nameservers?: Array<{ name: string; ip?: string }>;
    domainAdditionalData?: Record<string, unknown>;
  }): Promise<RegisterResult> {
    const handle = this.requireOwner(input.ownerHandle);
    // Keep the domain's current nameservers when known, so DNS (website, email) is untouched.
    const ns =
      input.nameservers && input.nameservers.length >= 2
        ? { name_servers: input.nameservers.map((n, i) => ({ name: n.name, ...(n.ip ? { ip: n.ip } : {}), seq_nr: i })) }
        : { ns_group: this.nsGroup };
    const data = await this.call<OpDomain>('POST', '/domains/transfer', {
      domain: splitDomain(input.domainName),
      // .uk (IPS tag) transfers have no code: Openprovider then waits for the tag change.
      ...(input.authCode ? { auth_code: input.authCode } : {}),
      period: input.years,
      owner_handle: handle,
      admin_handle: handle,
      tech_handle: handle,
      billing_handle: handle,
      ...ns,
      ...(input.domainAdditionalData ? { additional_data: input.domainAdditionalData } : {}),
      autorenew: 'off',
    });
    return {
      domainName: input.domainName,
      externalRef: data.id != null ? `op-transfer:${data.id}` : `transfer:${input.domainName}`,
      expiresAt: normalizeOpDate(data.expiration_date),
    };
  }

  async deleteDomain(name: string): Promise<void> {
    const existing = await this.findRawDomain(name);
    if (!existing?.id) return;
    await this.call('DELETE', `/domains/${existing.id}`);
  }

  async restoreDomain(name: string): Promise<{ expiresAt?: string }> {
    const existing = await this.findRawDomain(name);
    if (!existing?.id) {
      throw new RegistrarError('REJECTED', 'Domain not found for restore', 404);
    }
    const data = await this.call<OpDomain>('POST', `/domains/${existing.id}/restore`);
    return { expiresAt: normalizeOpDate(data.expiration_date) };
  }

  async ensureCustomerHandle(contact: DomainContactDto, extensionData?: ContactExtensionData[]): Promise<string> {
    return this.createCustomerHandle(contact, extensionData);
  }

  private async createCustomerHandle(c: DomainContactDto, extensionData?: ContactExtensionData[]): Promise<string> {
    const data = await this.call<{ handle?: string }>('POST', '/customers', {
      ...(extensionData && extensionData.length > 0 ? { extension_additional_data: extensionData } : {}),
      name: { first_name: c.firstName, last_name: c.lastName },
      company_name: c.organization || undefined,
      email: c.email,
      phone: this.requirePhone(c.phone),
      address: {
        ...splitStreetNumber(c.addressLine1),
        city: c.city,
        state: c.stateRegion || undefined,
        zipcode: normalizePostalCode(c.postalCode, c.country),
        country: c.country,
      },
    });
    if (!data.handle) {
      throw new RegistrarError('REJECTED', 'Unable to save domain contact profile', 422);
    }
    return data.handle;
  }

  private async findRawDomain(domainName: string): Promise<OpDomain | null> {
    const clean = domainName.trim().toLowerCase().replace(/\.$/, '');
    const data = await this.call<{ results?: OpDomain[] }>(
      'GET',
      `/domains?full_name=${encodeURIComponent(clean)}&limit=10`,
    );
    const match = (data.results ?? []).find((d) => extractDomainName(d) === clean);
    return match ?? null;
  }

  /** A domain must always be registered to the customer, never to a shared or default contact. */
  private requireOwner(ownerHandle: string | undefined): string {
    if (!ownerHandle) {
      throw new RegistrarError(
        'REJECTED',
        'Complete your profile (name, phone with country code, address, city, postal code, country) before registering domains.',
        422,
      );
    }
    return ownerHandle;
  }

  private requirePhone(phone: string): ReturnType<typeof toOpenproviderPhone> & object {
    const parsed = toOpenproviderPhone(phone);
    if (!parsed) {
      throw new RegistrarError('REJECTED', 'Your phone number needs a country code (for example +91 9876543210).', 422);
    }
    return parsed;
  }


  private async getToken(forceRefresh = false): Promise<string> {
    if (!forceRefresh && this.cachedToken && this.cachedToken.expiresAt > Date.now()) {
      return this.cachedToken.value;
    }
    if (this.inflightLogin) return this.inflightLogin;

    this.inflightLogin = (async () => {
      const startedAt = Date.now();
      let raw: OpEnvelope<{ token?: string }>;
      try {
        raw = await this.requestJson<OpEnvelope<{ token?: string }>>(
          'POST',
          '/auth/login',
          { username: this.opts.username, password: this.opts.password, ip: '0.0.0.0' },
        );
      } catch (err) {
        this.observe('POST', '/auth/login', startedAt, { ok: false, error: err });
        throw err;
      }
      const token = raw.data?.token;
      if (!token) {
        const failure = new RegistrarError('REJECTED', raw.desc || 'Registrar authentication failed', 401);
        this.observe('POST', '/auth/login', startedAt, { ok: false, error: failure });
        throw failure;
      }
      this.observe('POST', '/auth/login', startedAt, { ok: true });
      this.cachedToken = { value: token, expiresAt: Date.now() + TOKEN_TTL_MS };
      return token;
    })().finally(() => {
      this.inflightLogin = undefined;
    });

    return this.inflightLogin;
  }

  private async call<T>(
    method: string,
    path: string,
    body?: unknown,
    retriedAuth = false,
    timeoutMs = this.timeoutMs,
  ): Promise<T> {
    const token = await this.getToken();
    const startedAt = Date.now();
    try {
      const envelope = await this.requestJson<OpEnvelope<T>>(method, path, body, token, timeoutMs);
      if (envelope.code !== undefined && envelope.code !== 0) {
        const detail = opErrorDetail(envelope as OpEnvelope<unknown>);
        if (detail) console.warn(`[openprovider] ${method} ${path.split('?')[0]} code ${envelope.code}: ${envelope.desc} | ${detail}`);
        throw new RegistrarError(
          'REJECTED',
          [envelope.desc || `Registrar error ${envelope.code}`, detail && `Registry message: ${detail}`].filter(Boolean).join(' '),
        );
      }
      this.observe(method, path, startedAt, { ok: true });
      return (envelope.data ?? {}) as T;
    } catch (err) {
      this.observe(method, path, startedAt, { ok: false, error: err });
      if (err instanceof RegistrarError && err.status === 401 && !retriedAuth) {
        this.cachedToken = undefined;
        await this.getToken(true);
        return this.call<T>(method, path, body, true, timeoutMs);
      }
      throw err;
    }
  }

  private async requestJson<T>(
    method: string,
    path: string,
    body?: unknown,
    token?: string,
    timeoutMs = this.timeoutMs,
  ): Promise<T> {
    let res: Response;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;

    try {
      res = await this.fetchFn(this.baseUrl + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new RegistrarError('AMBIGUOUS', `Registrar request failed: ${(err as Error).name}`);
    }

    const text = await res.text();
    if (res.ok) {
      try {
        return (text ? JSON.parse(text) : {}) as T;
      } catch {
        throw new RegistrarError('AMBIGUOUS', 'Registrar returned invalid JSON', res.status);
      }
    }

    const message = safeMessage(text) ?? `HTTP ${res.status}`;
    const kind = res.status >= 400 && res.status < 500 && res.status !== 408 ? 'REJECTED' : 'AMBIGUOUS';
    throw new RegistrarError(kind, message, res.status);
  }
}

export function splitDomain(domainName: string): { name: string; extension: string } {
  const clean = domainName.trim().toLowerCase().replace(/\.$/, '');
  const policy = findTldPolicy(clean);
  if (policy && clean.endsWith(policy.tld)) {
    const extension = policy.tld.slice(1);
    const name = clean.slice(0, -(policy.tld.length));
    if (name) return { name, extension };
  }
  const labels = clean.split('.');
  return {
    name: labels.slice(0, -1).join('.'),
    extension: labels[labels.length - 1] ?? '',
  };
}

function pickPrice(price?: OpCheckResult['price']): OpMoney | undefined {
  if (!price) return undefined;
  // Prefer Openprovider's USD product rate when available so gTLD storefront quotes remain USD.
  if (price.product?.currency === 'USD' && typeof price.product.price === 'number') {
    return price.product;
  }
  if (typeof price.product?.price === 'number' && price.product.currency) {
    return price.product;
  }
  if (typeof price.reseller?.price === 'number' && price.reseller.currency) {
    return price.reseller;
  }
  return undefined;
}

function extractDomainName(d?: OpDomain): string {
  const name = d?.domain?.name ?? d?.name;
  const extension = d?.domain?.extension ?? d?.extension;
  return name && extension ? `${name}.${extension}`.toLowerCase() : '';
}

/** Normalize one Openprovider domain record's email-verification fields into a RegistrantVerification. */
function normalizeVerification(
  d: OpDomain & { verification_email_status?: string; verification_email_exp_date?: string },
): RegistrantVerification | null {
  const name = extractDomainName(d);
  if (!name) return null;
  const raw = (d.verification_email_status ?? '').toLowerCase();
  const status: RegistrantVerification['status'] =
    raw === 'verified' || raw === '' ? 'VERIFIED' : raw === 'failed' ? 'FAILED' : 'PENDING';
  const exp = d.verification_email_exp_date;
  const deadline = exp && !exp.startsWith('0000') ? new Date(exp.replace(' ', 'T') + 'Z').toISOString() : null;
  return { domainName: name, status, deadline };
}

function normalizeOpDate(raw?: string): string | undefined {
  if (!raw) return undefined;
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw) ? raw.replace(' ', 'T') + 'Z' : raw;
}

function mapDomain(d: OpDomain): RegistrarDomain {
  return {
    domainName: extractDomainName(d),
    expiresAt: normalizeOpDate(d.expiration_date),
    locked: d.is_locked,
    autorenew: d.autorenew === 'on',
    nameservers: d.name_servers?.map((n) => n.name).filter((n): n is string => Boolean(n)),
    status: mapOpStatus(d.status),
    rawStatus: d.status,
  };
}

/**
 * Openprovider domain status codes: ACT active, REQ requested, PEN pending, SCH scheduled,
 * FAI failed, DEL deleted, DEL-DEL / DEL-RQ deletion states.
 */
function mapOpStatus(status: string | undefined): RegistrarDomainStatus | undefined {
  if (!status) return undefined;
  const s = status.toUpperCase();
  if (s === 'ACT') return 'ACTIVE';
  if (s === 'FAI') return 'FAILED';
  if (s.startsWith('DEL')) return 'DELETED';
  return 'PENDING';
}

function safeMessage(text: string): string | undefined {
  try {
    const j = JSON.parse(text) as { desc?: unknown; message?: unknown; code?: unknown; data?: unknown; warnings?: OpEnvelope<unknown>['warnings'] };
    const parts = [j.desc, j.message].filter((p): p is string => typeof p === 'string' && p.length > 0);
    const detail = opErrorDetail({ desc: typeof j.desc === 'string' ? j.desc : undefined, data: j.data, warnings: j.warnings });
    if (detail) {
      console.warn(`[openprovider] error ${String(j.code)}: ${String(j.desc)} | ${detail}`);
      parts.push(`Registry message: ${detail}`);
    }
    if (parts.length) return parts.join(' ').slice(0, 700);
    return typeof j.code === 'number' ? `Registrar error ${j.code}` : undefined;
  } catch {
    return undefined;
  }
}

async function isRegisteredLive(domainName: string, checkRdap: boolean): Promise<boolean> {
  try {
    const ns = await resolveNs(domainName);
    if (ns.length > 0) return true;
  } catch {
    // Continue to SOA / RDAP fallback
  }
  try {
    const soa = await resolveSoa(domainName);
    if (soa?.nsname) return true;
  } catch {
    // Continue to RDAP fallback for primary query
  }
  if (!checkRdap) return false;
  try {
    const res = await fetch(`https://rdap.org/domain/${encodeURIComponent(domainName)}`, {
      method: 'GET',
      signal: AbortSignal.timeout(1_500),
    });
    return res.status === 200;
  } catch {
    return false;
  }
}

/** Openprovider says "Zone specified is not found" (sometimes with HTTP 200 and an error code, not 404). */
function isZoneMissing(err: unknown): boolean {
  return err instanceof RegistrarError && (err.status === 404 || /zone[^.]*not\s+found|zone[^.]*does\s+not\s+exist/i.test(err.message));
}
