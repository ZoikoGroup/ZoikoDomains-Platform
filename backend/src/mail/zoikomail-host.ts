// MailHostAdapter backed by the standalone Zoiko Mail product (the Titan-style mail app).
//
// This is the provider selected by MAIL_PROVIDER=zoikomail. ZoikoDomains stays the record of
// what customers bought; this adapter turns that into Zoiko Mail service-API calls. It
// authenticates as a service client (short-lived bearer token) and provisions domains and
// mailboxes inside the one admin workspace that holds all ZoikoDomains customers.
//
// Scope note: provisioning (enableDomain, createMailbox), lifecycle (password, suspend, restore,
// delete) and published DNS records (dnsRecords) are wired to Zoiko Mail. Aliases, forwards and
// domain removal are not wired yet and throw a clear error; they come in a follow-up.
import type { MailDnsRecordDto } from '@zoiko/shared';
import { MailHostError, type MailHostAdapter } from './host.js';

export interface ZoikoMailHostConfig {
  /** Base URL of the Zoiko Mail API, including the version prefix, e.g. http://localhost:5000/api/v1 */
  apiUrl: string;
  clientId: string;
  clientSecret: string;
  /** Host name customers use for webmail/IMAP/SMTP (white-labelled). */
  mailHost: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

function notWired(op: string): never {
  throw new MailHostError(
    `${op} is not available through the Zoiko Mail integration yet.`,
    false,
    'ZOIKOMAIL_NOT_WIRED',
  );
}

const RECORD_TYPES = new Set(['MX', 'TXT', 'CNAME']);

/**
 * Map Zoiko Mail's free-form `purpose` onto ZoikoDomains' fixed set, falling back to the record's
 * content so admin-entered records still land in the right category (SPF merge, DMARC keep, etc.).
 */
function mapPurpose(type: string, name: string, value: string, rawPurpose: unknown): MailDnsRecordDto['purpose'] {
  const p = String(rawPurpose ?? '').toUpperCase();
  if (p === 'SPF') return 'SPF';
  if (p === 'DKIM') return 'DKIM';
  if (p === 'DMARC') return 'DMARC';
  if (p === 'MX' || p === 'RECEIVE') return 'RECEIVE';
  if (p === 'OWNERSHIP' || p === 'VERIFICATION') return 'OWNERSHIP';
  if (p === 'AUTOCONFIG' || p === 'AUTODISCOVER') return 'AUTOCONFIG';
  // Unknown/custom purpose: infer from the record itself.
  if (type === 'MX') return 'RECEIVE';
  const v = value.toLowerCase();
  const n = name.toLowerCase();
  if (/^"?v=spf1\b/.test(v)) return 'SPF';
  if (/^"?v=dmarc1\b/.test(v) || n.startsWith('_dmarc')) return 'DMARC';
  if (/^"?v=dkim1\b/.test(v) || n.includes('_domainkey')) return 'DKIM';
  // Safe default: AUTOCONFIG's apply branch only special-cases existing CNAMEs, otherwise the
  // record is written as-is — so an unrecognised record is never silently merged or dropped.
  return 'AUTOCONFIG';
}

/** One Zoiko Mail published record -> a ZoikoDomains MailDnsRecordDto, or null if malformed. */
function toMailDnsRecord(raw: unknown): MailDnsRecordDto | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { type?: unknown; name?: unknown; value?: unknown; priority?: unknown; purpose?: unknown };
  const type = String(r.type ?? '').toUpperCase();
  const name = typeof r.name === 'string' ? r.name.trim() : '';
  const value = typeof r.value === 'string' ? r.value.trim() : '';
  if (!RECORD_TYPES.has(type) || !name || !value) return null;
  const record: MailDnsRecordDto = {
    type: type as MailDnsRecordDto['type'],
    name,
    value,
    purpose: mapPurpose(type, name, value, r.purpose),
  };
  const priority = typeof r.priority === 'number' ? r.priority : Number(r.priority);
  if (type === 'MX' && Number.isFinite(priority)) record.priority = priority;
  return record;
}

export class ZoikoMailHost implements MailHostAdapter {
  readonly name = 'zoikomail';
  readonly mailHost: string;
  // Zoiko Mail owns the mailbox outright; a delete removes it, so there is no reusable empty seat.
  readonly reusableSeats = false;

  private readonly base: string;
  private readonly fetchImpl: typeof fetch;
  private token: { value: string; expiresAt: number } | null = null;
  private tokenInFlight: Promise<string> | null = null;

  constructor(private readonly cfg: ZoikoMailHostConfig) {
    this.base = cfg.apiUrl.replace(/\/$/, '');
    this.mailHost = cfg.mailHost;
    this.fetchImpl = cfg.fetchImpl ?? fetch;
  }

  async enableDomain(domainName: string): Promise<{ providerRef: string }> {
    const data = await this.call('POST', '/service/domains', { domainName: domainName.toLowerCase() });
    const id = typeof data.id === 'string' ? data.id : '';
    if (!id) throw new MailHostError('Zoiko Mail did not return a domain id.', true);
    return { providerRef: id };
  }

  async createMailbox(input: {
    domainRef: string;
    address: string;
    displayName: string;
    password: string;
    storageGb: number;
  }): Promise<{ providerRef: string; zoikomailMailboxId: string }> {
    const localPart = input.address.slice(0, input.address.lastIndexOf('@')) || input.address;
    const data = await this.call('POST', '/service/mailboxes', {
      domainId: input.domainRef,
      localPart,
      displayName: input.displayName,
      password: input.password,
      storageGb: input.storageGb,
    });
    const id = typeof data.mailboxId === 'string' ? data.mailboxId : '';
    if (!id) throw new MailHostError('Zoiko Mail did not return a mailbox id.', true);
    // The Zoiko Mail mailbox id is both the provider ref and the SSO link id.
    return { providerRef: id, zoikomailMailboxId: id };
  }

  /**
   * DNS records for the domain, as published by a Zoiko Mail admin. Empty until the admin has
   * reviewed and Submitted the record set in Zoiko Mail — then the whole set arrives at once.
   * `providerRef` is the Zoiko Mail domain id.
   */
  async dnsRecords(_domainName: string, providerRef: string): Promise<MailDnsRecordDto[]> {
    if (!providerRef) return [];
    const data = await this.call('GET', `/service/domains/${encodeURIComponent(providerRef)}/dns-records`);
    const raw = Array.isArray(data.records) ? (data.records as unknown[]) : [];
    return raw.map(toMailDnsRecord).filter((r): r is MailDnsRecordDto => r !== null);
  }

  /** Read-only; nothing to report until usage sync is wired. Safe default keeps usage polling working. */
  async usage(_providerRef: string): Promise<{ usedMb: number }> {
    return { usedMb: 0 };
  }

  // ── Lifecycle ────────────────────────────────────────────────────────────────────────────────

  /** `providerRef` is the Zoiko Mail mailbox id. */
  async setPassword(providerRef: string, password: string): Promise<void> {
    await this.call('PUT', `/service/mailboxes/${encodeURIComponent(providerRef)}/password`, { password });
  }

  /** Full block (suspend) / restore of a mailbox. */
  async setSuspended(providerRef: string, suspended: boolean): Promise<void> {
    const action = suspended ? 'suspend' : 'restore';
    await this.call('POST', `/service/mailboxes/${encodeURIComponent(providerRef)}/${action}`, {});
  }

  async deleteMailbox(providerRef: string): Promise<void> {
    await this.call('DELETE', `/service/mailboxes/${encodeURIComponent(providerRef)}`);
  }

  /**
   * Display-name and storage changes. Zoiko Mail has no change-display-name endpoint yet, so a
   * display-name-only change is accepted here (it updates ZoikoDomains' own record) without failing
   * the user's action; it simply is not mirrored. Storage changes are not wired yet either.
   */
  async updateMailbox(_providerRef: string, _change: { displayName?: string; storageGb?: number }): Promise<void> {
    // No-op: nothing to mirror to Zoiko Mail for these fields yet (see follow-up).
  }

  // ── Not wired to Zoiko Mail yet (follow-up step) ─────────────────────────────────────────────
  async removeDomain(_providerRef: string): Promise<void> {
    notWired('Removing a domain');
  }
  async addAlias(): Promise<{ providerRef: string }> {
    notWired('Adding an alias');
  }
  async removeAlias(): Promise<void> {
    notWired('Removing an alias');
  }
  async addForward(): Promise<{ providerRef: string }> {
    notWired('Adding a forward');
  }
  async removeForward(): Promise<void> {
    notWired('Removing a forward');
  }

  // ── Service-API plumbing ─────────────────────────────────────────────────────────────────────

  private async call(method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.getToken(attempt === 1);
      const res = await this.send(method, path, body, {
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': randomKey(),
      });
      if (res.status === 401 && attempt === 0) {
        this.token = null; // token expired/revoked mid-flight: refresh and retry once
        continue;
      }
      return this.readData(res, `call ${path}`);
    }
    throw new MailHostError(`Zoiko Mail request to ${path} failed.`, true);
  }

  private async getToken(forceNew: boolean): Promise<string> {
    const now = Date.now();
    if (!forceNew && this.token && this.token.expiresAt > now + 30_000) return this.token.value;
    if (this.tokenInFlight) return this.tokenInFlight;
    this.tokenInFlight = (async () => {
      const res = await this.send('POST', '/service/auth/token', {
        clientId: this.cfg.clientId,
        clientSecret: this.cfg.clientSecret,
      });
      const data = await this.readData(res, 'authenticate with Zoiko Mail');
      const value = typeof data.accessToken === 'string' ? data.accessToken : '';
      if (!value) throw new MailHostError('Zoiko Mail did not return an access token.', true);
      const ttlMs = parseDurationMs(data.expiresIn) ?? 5 * 60_000;
      this.token = { value, expiresAt: Date.now() + ttlMs };
      return value;
    })();
    try {
      return await this.tokenInFlight;
    } finally {
      this.tokenInFlight = null;
    }
  }

  private async send(
    method: string,
    path: string,
    body: unknown,
    headers: Record<string, string> = {},
  ): Promise<Response> {
    try {
      return await this.fetchImpl(`${this.base}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 20_000),
      });
    } catch (err) {
      throw new MailHostError(`Could not reach Zoiko Mail: ${(err as Error).message}`, true);
    }
  }

  private async readData(res: Response, action: string): Promise<Record<string, unknown>> {
    let json: { success?: boolean; data?: Record<string, unknown>; error?: { message?: string } } = {};
    try {
      json = (await res.json()) as typeof json;
    } catch {
      // non-JSON body; fall through to the status-based error below
    }
    if (res.ok && json.success && json.data) return json.data;
    const message = json.error?.message ?? `Zoiko Mail could not ${action} (HTTP ${res.status}).`;
    throw new MailHostError(message, res.status >= 500 || res.status === 429, `HTTP_${res.status}`);
  }
}

/** "10m", "600s", "1h", "7d" -> milliseconds; undefined when it cannot be parsed. */
function parseDurationMs(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined;
  const m = /^(\d+)([smhd])$/.exec(value.trim());
  if (!m) return undefined;
  const n = Number(m[1]);
  const unit = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2]!]!;
  return n * unit;
}

function randomKey(): string {
  return `zd-host-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
