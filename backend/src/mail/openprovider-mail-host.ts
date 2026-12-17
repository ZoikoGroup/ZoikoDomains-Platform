import { randomBytes } from 'node:crypto';
import type { MailDnsRecordDto } from '@zoiko/shared';
import { MailHostError, type ExistingMailbox, type MailHostAdapter } from './host.js';

/**
 * Openprovider Email (Mailcow-based) adapter, REST API /v1/mailcow/*.
 *
 * How Openprovider sells mailboxes: you buy a mailbox *subscription* (POST /mailcow/orders),
 * which appears after a short delay as an unassigned order; POST /mailcow/orders/assign then
 * turns a free subscription into a real mailbox (address + password). Deleting the order
 * removes the mailbox and ends its subscription (checked on the sandbox).
 *
 * Provider references:
 *  - domain:  "example.com"
 *  - mailbox: "user@example.com"
 *  - alias:   "alias:<id>" (Openprovider alias id), or "addr:<alias address>" if the id was not found
 *
 * API gaps (no endpoint exists):
 *  - Forwarding to outside addresses: not supported (supportsForwarding = false).
 *  - Suspend: emulated by switching the mailbox to a random password, which blocks
 *    IMAP/SMTP/webmail sign-in. Un-suspending cannot bring the old password back, so the
 *    customer sets a new one (webmail "Forgot password" or the Email page).
 */

export interface OpenproviderMailConfig {
  /** e.g. https://api.openprovider.eu/v1 (live) or https://api.sandbox.openprovider.nl/v1 */
  apiUrl: string;
  username: string;
  password: string;
  /** Openprovider customer handle that owns the email domains. */
  ownerHandle: string;
  /** White-labelled host customers use for webmail/IMAP/SMTP. */
  mailHost: string;
  /** MX target for customer domains. */
  mxHost: string;
  /** SPF value for customer domains. */
  spf: string;
  /** How long to wait for a newly bought subscription to appear (ms). */
  orderWaitMs?: number;
  /** How many times to try assigning a mailbox to a subscription (default 4). */
  assignAttempts?: number;
  pollIntervalMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

interface OpEnvelope<T> {
  code: number;
  desc?: string;
  data?: T;
}

interface OpOrder {
  id: number;
  domain?: { name?: string; extension?: string };
  status?: string;
  mailbox_status?: string;
  mailbox?: string;
  name?: string;
  quota?: number;
  quota_used?: number;
}

interface OpAlias {
  id: number;
  alias?: string;
  mailbox?: string;
  active?: boolean;
}

const TOKEN_TTL_MS = 50 * 60 * 1000;
/** Openprovider "object not found" style codes seen for mail objects. */
const MAILBOX_NOT_FOUND = 30064;

function splitDomain(domain: string): { name: string; extension: string } {
  const clean = domain.trim().toLowerCase().replace(/\.$/, '');
  const i = clean.indexOf('.');
  if (i <= 0) throw new MailHostError(`Invalid domain: ${domain}`, false, 'BAD_DOMAIN');
  return { name: clean.slice(0, i), extension: clean.slice(i + 1) };
}

function splitAddress(address: string): { local: string; domain: string } {
  const clean = address.trim().toLowerCase();
  const at = clean.lastIndexOf('@');
  if (at <= 0) throw new MailHostError(`Invalid address: ${address}`, false, 'BAD_ADDRESS');
  return { local: clean.slice(0, at), domain: clean.slice(at + 1) };
}

/** Full address of an order's mailbox (the API may return the local part or the full address). */
function orderAddress(o: OpOrder): string | null {
  if (!o.mailbox) return null;
  const mb = o.mailbox.toLowerCase();
  if (mb.includes('@')) return mb;
  const n = o.domain?.name;
  const e = o.domain?.extension;
  return n && e ? `${mb}@${n}.${e}`.toLowerCase() : null;
}

/** quota_used is in bytes (checked on the live account: quota 16106127360 = 15 GB). */
export function usedMbFrom(value: unknown): number {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n / (1024 * 1024));
}

/** No paid, unallocated mailbox is waiting at Openprovider. */
/** Openprovider gives "2027-01-14 10:40:51" (UTC). */
function toIso(v: string | undefined): string | null {
  if (!v) return null;
  const d = new Date(v.includes('T') ? v : `${v.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export const NO_FREE_SUBSCRIPTION = 'NO_FREE_SUBSCRIPTION';

export class OpenproviderMailHost implements MailHostAdapter {
  readonly name = 'openprovider';
  readonly mailHost: string;
  readonly supportsForwarding = false;
  // Deleting a mailbox at Openprovider cancels its subscription outright: no refund, no empty seat
  // left behind. So a delete must drop the seat immediately and we never hold a paid empty slot.
  readonly reusableSeats = false;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private token: { value: string; expiresAt: number } | null = null;

  constructor(private readonly cfg: OpenproviderMailConfig) {
    if (!cfg.apiUrl || !cfg.username || !cfg.password) {
      throw new Error('Openprovider mail: API URL, username and password are required');
    }
    if (!cfg.ownerHandle) throw new Error('Openprovider mail: owner handle is required');
    this.mailHost = cfg.mailHost;
    this.fetchImpl = cfg.fetchImpl ?? fetch;
    this.sleep = cfg.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  // ---------------------------------------------------------------- HTTP

  private url(path: string) {
    return `${this.cfg.apiUrl.replace(/\/+$/, '')}${path}`;
  }

  private async raw<T>(method: string, path: string, body?: unknown, token?: string): Promise<OpEnvelope<T>> {
    let res: Response;
    try {
      res = await this.fetchImpl(this.url(path), {
        method,
        headers: {
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 60_000),
      });
    } catch (err) {
      const timedOut = (err as Error).name === 'TimeoutError';
      throw new MailHostError(`Openprovider ${method} ${path}: ${timedOut ? 'timed out' : 'unreachable'}`, true, 'NETWORK');
    }
    let env: OpEnvelope<T> | null = null;
    try {
      env = (await res.json()) as OpEnvelope<T>;
    } catch {
      env = null;
    }
    if (!env || typeof env.code !== 'number') {
      throw new MailHostError(`Openprovider ${method} ${path}: HTTP ${res.status}`, res.status >= 500 || res.status === 429, `HTTP_${res.status}`);
    }
    return env;
  }

  private async getToken(force = false): Promise<string> {
    if (!force && this.token && this.token.expiresAt > Date.now()) return this.token.value;
    const env = await this.raw<{ token?: string }>('POST', '/auth/login', {
      username: this.cfg.username,
      password: this.cfg.password,
      ip: '0.0.0.0',
    });
    const value = env.data?.token;
    if (env.code !== 0 || !value) throw new MailHostError('Openprovider login failed', false, String(env.code));
    this.token = { value, expiresAt: Date.now() + TOKEN_TTL_MS };
    return value;
  }

  /** Authenticated call. Returns the envelope; throws MailHostError unless code 0 or in `allow`. */
  private async call<T>(method: string, path: string, body?: unknown, allow: number[] = []): Promise<OpEnvelope<T>> {
    let env = await this.raw<T>(method, path, body, await this.getToken());
    if (env.code === 196 || env.code === 10001) {
      // Expired/invalid token: log in again once.
      env = await this.raw<T>(method, path, body, await this.getToken(true));
    }
    if (env.code === 0 || allow.includes(env.code)) return env;
    throw new MailHostError(`Openprovider ${method} ${path}: ${env.desc || 'request failed'} (code ${env.code})`, false, String(env.code));
  }

  // ---------------------------------------------------------------- lookups

  private async listOrders(query = ''): Promise<OpOrder[]> {
    const all: OpOrder[] = [];
    for (let offset = 0; offset < 5000; offset += 100) {
      const env = await this.call<{ results?: OpOrder[]; total?: number }>('GET', `/mailcow/orders?limit=100&offset=${offset}${query}`);
      const page = env.data?.results ?? [];
      all.push(...page);
      if (page.length < 100) break;
    }
    return all;
  }

  private async findOrder(address: string): Promise<OpOrder | null> {
    const want = address.toLowerCase();
    const { local } = splitAddress(want);
    for (const q of [`&mailbox=${encodeURIComponent(want)}`, `&mailbox=${encodeURIComponent(local)}`]) {
      const hit = (await this.listOrders(q)).find((o) => orderAddress(o) === want);
      if (hit) return hit;
    }
    return null;
  }

  private async requireOrder(address: string): Promise<OpOrder> {
    const o = await this.findOrder(address);
    if (!o) throw new MailHostError(`Mailbox ${address} not found at Openprovider`, false, String(MAILBOX_NOT_FOUND));
    return o;
  }

  private static isFree(o: OpOrder) {
    return !o.mailbox && (o.status ?? 'active').toLowerCase() === 'active';
  }

  // ---------------------------------------------------------------- domains

  async enableDomain(domainName: string) {
    const domain = domainName.trim().toLowerCase();
    if (await this.domainExists(domain)) return { providerRef: domain };
    await this.call('POST', '/mailcow/domains', {
      domain: splitDomain(domain),
      description: `Zoiko Mail ${domain}`,
      owner_handle: (await this.domainOwnerHandle(domain)) ?? this.cfg.ownerHandle,
    });
    return { providerRef: domain };
  }

  /** Owner handle of the domain when it is registered in this same Openprovider account. */
  private async domainOwnerHandle(domain: string): Promise<string | null> {
    try {
      const env = await this.call<{ results?: { owner_handle?: string; domain?: { name?: string; extension?: string } }[] }>(
        'GET',
        `/domains?full_name=${encodeURIComponent(domain)}&limit=1`,
      );
      const hit = (env.data?.results ?? []).find((r) => `${r.domain?.name}.${r.domain?.extension}`.toLowerCase() === domain);
      return hit?.owner_handle || null;
    } catch {
      return null;
    }
  }

  private async domainExists(domain: string): Promise<boolean> {
    for (let offset = 0; offset < 5000; offset += 100) {
      const env = await this.call<{ results?: { domain?: { name?: string; extension?: string } }[] }>(
        'GET',
        `/mailcow/domains/list?limit=100&offset=${offset}`,
      );
      const page = env.data?.results ?? [];
      if (page.some((r) => `${r.domain?.name}.${r.domain?.extension}`.toLowerCase() === domain)) return true;
      if (page.length < 100) return false;
    }
    return false;
  }

  async removeDomain(providerRef: string) {
    const d = splitDomain(providerRef);
    if (!(await this.domainExists(providerRef.toLowerCase()))) return;
    await this.call('DELETE', `/mailcow/domains?domain.name=${encodeURIComponent(d.name)}&domain.extension=${encodeURIComponent(d.extension)}`);
  }

  async dnsRecords(domainName: string): Promise<MailDnsRecordDto[]> {
    const records: MailDnsRecordDto[] = [
      { type: 'MX', name: '@', value: this.cfg.mxHost, priority: 10, purpose: 'RECEIVE' },
      { type: 'TXT', name: '@', value: this.cfg.spf, purpose: 'SPF' },
    ];
    try {
      const d = splitDomain(domainName);
      const env = await this.call<{
        dkim_selector?: string;
        dkim_text?: string;
        txt_record?: { name?: string; value?: string };
        /** Outgoing mail is signed by Amazon SES: its DKIM keys are published as these CNAMEs. */
        dkim_record?: Array<{ name?: string; record_type?: string; value?: string }>;
      }>('GET', `/mailcow/dkim?domain.name=${encodeURIComponent(d.name)}&domain.extension=${encodeURIComponent(d.extension)}`);
      // Show hosts relative to the customer's domain.
      const suffix = `.${domainName.toLowerCase()}`;
      const relative = (n: string) => (n.toLowerCase().endsWith(suffix) ? n.slice(0, -suffix.length) : n).replace(/\.$/, '');
      const selector = env.data?.dkim_selector || 'dkim';
      // txt_record: the sending domain's TXT (SES verification on the live account, a DKIM key elsewhere).
      const txtValue = env.data?.txt_record?.value || (env.data?.dkim_record?.length ? '' : env.data?.dkim_text);
      if (txtValue) {
        records.push({ type: 'TXT', name: relative(env.data?.txt_record?.name || `${selector}._domainkey`), value: txtValue, purpose: 'DKIM' });
      }
      for (const r of env.data?.dkim_record ?? []) {
        const type = (r.record_type ?? '').toUpperCase();
        if (!r.name || !r.value || (type !== 'CNAME' && type !== 'TXT')) continue;
        records.push({ type, name: relative(r.name), value: r.value.replace(/\.$/, ''), purpose: 'DKIM' });
      }
    } catch {
      // DKIM key not available yet (domain just added): MX/SPF are still correct.
    }
    records.push({ type: 'TXT', name: '_dmarc', value: 'v=DMARC1; p=none', purpose: 'DMARC' });
    return records;
  }

  // ---------------------------------------------------------------- mailboxes

  /** Buy one mailbox subscription and wait until it shows up as a free order. */
  /** Called once a payment is confirmed: buys the paid seats so creating a user never buys anything. */
  async purchaseSeats(count: number): Promise<void> {
    if (count < 1) return;
    await this.call('POST', '/mailcow/orders', { quantity: String(count), period: '1' });
  }

  async listUnusedSeats(): Promise<{ id: string; renewAt: string | null }[]> {
    return (await this.listOrders())
      .filter(OpenproviderMailHost.isFree)
      .map((o) => ({ id: String(o.id), renewAt: toIso((o as { renew_at?: string }).renew_at) }));
  }

  async releaseSeat(id: string): Promise<void> {
    const order = (await this.listOrders()).find((o) => String(o.id) === id);
    if (!order || !OpenproviderMailHost.isFree(order)) return; // gone, or a mailbox took it meanwhile
    await this.call('DELETE', `/mailcow/orders/${order.id}`);
  }

  private async buySubscription(): Promise<void> {
    const before = new Set((await this.listOrders()).map((o) => o.id));
    await this.call('POST', '/mailcow/orders', { quantity: '1', period: '1' });
    const deadline = Date.now() + (this.cfg.orderWaitMs ?? 180_000);
    while (Date.now() < deadline) {
      await this.sleep(this.cfg.pollIntervalMs ?? 5_000);
      if ((await this.listOrders()).some((o) => !before.has(o.id) && OpenproviderMailHost.isFree(o))) return;
    }
    throw new MailHostError('Openprovider: the new mailbox subscription is not ready yet', true, 'ORDER_PENDING');
  }

  async createMailbox(input: { domainRef: string; address: string; displayName: string; password: string; storageGb: number }) {
    const address = input.address.toLowerCase();
    const { local, domain } = splitAddress(address);
    if (await this.findOrder(address)) {
      throw new MailHostError(`Mailbox ${address} already exists at Openprovider`, false, 'EXISTS');
    }
    // Never buys here: seats are bought once the payment is confirmed (purchaseSeats).
    if (!(await this.listOrders()).some(OpenproviderMailHost.isFree)) {
      throw new MailHostError('Openprovider: no unallocated mailbox subscription', false, NO_FREE_SUBSCRIPTION);
    }

    // Mailboxes made in Openprovider's panel carry the domain's owner handle; send it too.
    const ownerHandle = (await this.domainOwnerHandle(domain)) ?? this.cfg.ownerHandle;
    const assign = () =>
      this.call<OpOrder>('POST', '/mailcow/orders/assign', {
        name: input.displayName,
        owner_handle: ownerHandle,
        domain: splitDomain(domain),
        mailbox: local,
        password: input.password,
        reset_password: false,
        // Must be a string: since Dec 2026 a number fails with "Invalid request" (code 80),
        // verified against the Openprovider sandbox.
        subscription_period: '1',
      });
    // A just-bought subscription shows "active" a little before Openprovider accepts an assign:
    // retry a few times (never buying again) instead of failing with a paid, unused subscription.
    let env: Awaited<ReturnType<typeof assign>> | null = null;
    const attempts = this.cfg.assignAttempts ?? 4;
    for (let i = 1; ; i++) {
      try {
        env = await assign();
        break;
      } catch (err) {
        if (await this.findOrder(address)) break; // it worked despite the error
        const definite = err instanceof MailHostError && err.providerCode === 'EXISTS';
        if (definite || i >= attempts) throw err;
        await this.sleep(this.cfg.pollIntervalMs ?? 5_000);
      }
    }
    const assigned = env?.data;
    if (!assigned?.id && !(await this.findOrder(address))) {
      throw new MailHostError(`Openprovider did not create ${address}`, true, 'ASSIGN_UNCONFIRMED');
    }
    return { providerRef: address };
  }

  async updateMailbox(providerRef: string, change: { displayName?: string; storageGb?: number }) {
    const { local, domain } = splitAddress(providerRef);
    if (change.displayName !== undefined) {
      await this.call('POST', '/mailcow/mailbox/name/modify', { domain: splitDomain(domain), mailbox: local, name: change.displayName });
    }
    if (change.storageGb !== undefined) {
      // Openprovider can only increase storage.
      await this.call('POST', '/mailcow/mailbox/quota/increase', {
        domain: splitDomain(domain),
        mailbox: local,
        quota: change.storageGb * 1024,
      });
    }
  }

  async setPassword(providerRef: string, password: string) {
    const { local, domain } = splitAddress(providerRef);
    const order = await this.requireOrder(providerRef);
    // Throws on failure: a reset must never report success when nothing changed.
    await this.call('POST', '/mailcow/mailbox/edit', {
      domain: splitDomain(domain),
      mailbox: local,
      ...(order.name ? { name: order.name } : {}),
      password,
      password_confirmation: password,
      reset_password: false,
    });
  }

  async setSuspended(providerRef: string, suspended: boolean) {
    if (!suspended) return; // see class comment: customer sets a new password after reactivation
    const lock = `Zs${randomBytes(18).toString('base64url')}9!a`;
    await this.setPassword(providerRef, lock);
  }

  async deleteMailbox(providerRef: string) {
    const order = await this.findOrder(providerRef);
    if (!order) return;
    await this.call('DELETE', `/mailcow/orders/${order.id}`);
  }

  async usage(providerRef: string) {
    const order = await this.requireOrder(providerRef);
    return { usedMb: usedMbFrom(order.quota_used) };
  }

  async listMailboxes(domainName: string): Promise<ExistingMailbox[]> {
    const domain = domainName.trim().toLowerCase().replace(/\.$/, '');
    const suffix = `@${domain}`;
    const boxes = (await this.listOrders())
      .map((o) => ({ o, address: orderAddress(o) }))
      .filter((x): x is { o: OpOrder; address: string } => !!x.address && x.address.endsWith(suffix))
      // Cancelled/expired subscriptions are not usable mailboxes.
      .filter(({ o }) => !/cancel|delet|expir/i.test(`${o.status ?? ''} ${o.mailbox_status ?? ''}`));
    if (boxes.length === 0) return [];
    const aliases = await this.listAliases();
    return boxes.map(({ o, address }) => ({
      address,
      displayName: (o.name ?? '').trim(),
      providerRef: address,
      usedMb: usedMbFrom(o.quota_used),
      aliases: aliases
        .filter((a) => (a.mailbox ?? '').toLowerCase() === address || (a.mailbox ?? '').toLowerCase() === splitAddress(address).local)
        .map((a) => {
          const v = (a.alias ?? '').toLowerCase();
          const full = v.includes('@') ? v : `${v}@${domain}`;
          return { address: full, providerRef: a.id != null ? `alias:${a.id}` : `addr:${full}` };
        })
        .filter((a) => a.address.endsWith(suffix) && a.address !== address),
    }));
  }

  // ---------------------------------------------------------------- aliases

  private async listAliases(): Promise<OpAlias[]> {
    const all: OpAlias[] = [];
    for (let offset = 0; offset < 10_000; offset += 100) {
      const env = await this.call<{ results?: OpAlias[] }>('GET', `/mailcow/alias?limit=100&offset=${offset}`);
      const page = env.data?.results ?? [];
      all.push(...page);
      if (page.length < 100) break;
    }
    return all;
  }

  private static aliasMatches(a: OpAlias, address: string) {
    const v = (a.alias ?? '').toLowerCase();
    return v === address || v === splitAddress(address).local;
  }

  async addAlias(mailboxRef: string, address: string) {
    const alias = address.toLowerCase();
    const { local: mailboxLocal, domain } = splitAddress(mailboxRef);
    const { local: aliasLocal, domain: aliasDomain } = splitAddress(alias);
    if (aliasDomain !== domain) {
      throw new MailHostError('Aliases must be on the same domain as the mailbox', false, 'ALIAS_DOMAIN');
    }
    const existing = (await this.listAliases()).find((a) => OpenproviderMailHost.aliasMatches(a, alias));
    if (!existing) {
      await this.call('POST', '/mailcow/alias', { domain: splitDomain(domain), mailbox: mailboxLocal, alias: aliasLocal });
    }
    const found = existing ?? (await this.listAliases()).find((a) => OpenproviderMailHost.aliasMatches(a, alias));
    return { providerRef: found?.id != null ? `alias:${found.id}` : `addr:${alias}` };
  }

  async removeAlias(providerRef: string) {
    let id: number | null = null;
    if (providerRef.startsWith('alias:')) id = Number(providerRef.slice(6));
    else if (providerRef.startsWith('addr:')) {
      const address = providerRef.slice(5);
      id = (await this.listAliases()).find((a) => OpenproviderMailHost.aliasMatches(a, address))?.id ?? null;
    } else throw new MailHostError(`Bad alias reference: ${providerRef}`, false, 'BAD_REF');
    if (id == null || !Number.isFinite(id)) return;
    await this.call('DELETE', `/mailcow/alias/${id}`, undefined, [MAILBOX_NOT_FOUND]);
  }

  // ---------------------------------------------------------------- forwards (not offered by Openprovider)

  async addForward(): Promise<{ providerRef: string }> {
    throw new MailHostError('Forwarding to outside addresses is not available with this email provider', false, 'FORWARDING_UNSUPPORTED');
  }

  async removeForward() {
    // Nothing can exist at the provider.
  }

  // ---------------------------------------------------------------- admin

  /** One-time white-label setup: the host customers see for webmail/IMAP/SMTP. */
  async configureWhiteLabelDomain(host: string): Promise<void> {
    await this.call('POST', '/mailcow/white-labels/domain/upsert', { domain: host });
  }

  /** Current white-label setup (admin check). */
  async whiteLabelDomain(): Promise<unknown> {
    return (await this.call('POST', '/mailcow/white-labels/domain', {})).data;
  }
}
