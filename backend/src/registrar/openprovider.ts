import { resolveNs, resolveSoa } from 'node:dns/promises';
import { findTldPolicy } from '@zoiko/shared';
import { fromMinorUnits, toMinorUnits } from '../domain/money.js';
import {
  RegistrarError,
  type AvailabilityResult,
  type RegisterRequest,
  type RegisterResult,
  type RegistrarAdapter,
  type RegistrarDomain,
} from './types.js';

export interface OpenproviderOptions {
  baseUrl: string;
  username: string;
  password: string;
  defaultHandle?: string;
  nsGroup?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

interface OpEnvelope<T> {
  code?: number;
  desc?: string;
  data?: T;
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
 * Openprovider REST API v1 adapter (sandbox only in this prototype).
 * Legal sponsor of record is Hosting Concepts B.V. d/b/a Openprovider (IANA ID 1647).
 */
export class OpenproviderAdapter implements RegistrarAdapter {
  readonly accountId = 'openprovider-sandbox';
  readonly sponsorId = 'iana:1647';

  private readonly baseUrl: string;
  private readonly nsGroup: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  private cachedToken?: { value: string; expiresAt: number };
  private inflightLogin?: Promise<string>;
  private cachedHandle?: string;

  constructor(private readonly opts: OpenproviderOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.nsGroup = opts.nsGroup ?? 'dns-openprovider';
    this.timeoutMs = opts.timeoutMs ?? 25_000;
    this.fetchFn = opts.fetchFn ?? fetch;
    this.cachedHandle = opts.defaultHandle;
  }

  async checkAvailability(names: string[]): Promise<AvailabilityResult[]> {
    if (names.length === 0) return [];
    let rawResults: AvailabilityResult[];
    if (names.length === 1) {
      rawResults = await this.checkBatch(names, this.timeoutMs);
    } else {
      await this.getToken();
      const chunkSize = 8;
      const chunkTimeoutMs = Math.min(this.timeoutMs, 6_000);
      const itemTimeoutMs = Math.min(this.timeoutMs, 5_000);
      const chunks: string[][] = [];
      for (let i = 0; i < names.length; i += chunkSize) {
        chunks.push(names.slice(i, i + chunkSize));
      }

      let anySucceeded = false;
      let lastError: unknown;

      const chunkResults = await Promise.all(
        chunks.map(async (chunk) => {
          try {
            const rows = await this.checkBatch(chunk, chunkTimeoutMs);
            anySucceeded = true;
            return rows;
          } catch (err) {
            if (err instanceof RegistrarError && (err.status === 401 || err.status === 403)) {
              throw err;
            }
            lastError = err;
            // Isolate slow/hanging sandbox TLDs inside the chunk so other TLDs still return live results.
            return Promise.all(
              chunk.map(async (domainName): Promise<AvailabilityResult> => {
                try {
                  const [single] = await this.checkBatch([domainName], itemTimeoutMs);
                  anySucceeded = true;
                  return single ?? { domainName, available: false, premium: false, checkFailed: true };
                } catch (singleErr) {
                  lastError = singleErr;
                  return { domainName, available: false, premium: false, checkFailed: true };
                }
              }),
            );
          }
        }),
      );

      if (!anySucceeded && lastError) {
        throw lastError;
      }
      rawResults = chunkResults.flat();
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

    const handle = await this.resolveDefaultHandle();
    const { name, extension } = splitDomain(req.domainName);
    const payload: Record<string, unknown> = {
      domain: { name, extension },
      period: req.years,
      owner_handle: handle,
      admin_handle: handle,
      tech_handle: handle,
      billing_handle: handle,
      ns_group: this.nsGroup,
    };
    if (avail.premium) {
      payload.accept_premium_fee = fromMinorUnits(avail.purchasePrice.amountMinor);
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

  private async findRawDomain(domainName: string): Promise<OpDomain | null> {
    const clean = domainName.trim().toLowerCase().replace(/\.$/, '');
    const data = await this.call<{ results?: OpDomain[] }>(
      'GET',
      `/domains?full_name=${encodeURIComponent(clean)}&limit=10`,
    );
    const match = (data.results ?? []).find((d) => extractDomainName(d) === clean);
    return match ?? null;
  }

  private async resolveDefaultHandle(): Promise<string> {
    if (this.cachedHandle) return this.cachedHandle;
    const data = await this.call<{ results?: Array<{ handle?: string }> }>('GET', '/customers?limit=1');
    const handle = data.results?.[0]?.handle;
    if (!handle) {
      throw new RegistrarError(
        'REJECTED',
        'No default registrant contact handle configured on registrar account.',
        422,
      );
    }
    this.cachedHandle = handle;
    return handle;
  }

  private async getToken(forceRefresh = false): Promise<string> {
    if (!forceRefresh && this.cachedToken && this.cachedToken.expiresAt > Date.now()) {
      return this.cachedToken.value;
    }
    if (this.inflightLogin) return this.inflightLogin;

    this.inflightLogin = (async () => {
      const raw = await this.requestJson<OpEnvelope<{ token?: string }>>(
        'POST',
        '/auth/login',
        { username: this.opts.username, password: this.opts.password, ip: '0.0.0.0' },
      );
      const token = raw.data?.token;
      if (!token) {
        throw new RegistrarError('REJECTED', raw.desc || 'Registrar authentication failed', 401);
      }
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
    try {
      const envelope = await this.requestJson<OpEnvelope<T>>(method, path, body, token, timeoutMs);
      if (envelope.code !== undefined && envelope.code !== 0) {
        throw new RegistrarError(
          'REJECTED',
          envelope.desc || `Registrar error ${envelope.code}`,
        );
      }
      return (envelope.data ?? {}) as T;
    } catch (err) {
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
  };
}

function safeMessage(text: string): string | undefined {
  try {
    const j = JSON.parse(text) as { desc?: unknown; message?: unknown; code?: unknown };
    const parts = [j.desc, j.message].filter((p): p is string => typeof p === 'string' && p.length > 0);
    if (parts.length) return parts.join(': ').slice(0, 300);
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
