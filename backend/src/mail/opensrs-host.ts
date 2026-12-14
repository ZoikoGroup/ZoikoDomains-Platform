import type { MailDnsRecordDto } from '@zoiko/shared';
import { MailHostError, type MailHostAdapter } from './host.js';

/**
 * OpenSRS Hosted Email (OMA) adapter.
 *
 * The OMA is JSON over HTTPS: every method is `POST <apiUrl>/<method>` with a `credentials`
 * object, and every response carries `success` plus `error` / `error_number` on failure.
 *
 * Provider references are the natural OpenSRS keys:
 *  - domain:  the domain name
 *  - mailbox: the mailbox address
 *  - alias:   `<mailbox address>|<alias address>` (aliases live on the mailbox's `aliases` list)
 *  - forward: the forward-only address (an OpenSRS user of type "forward")
 */

/** OMA error numbers we act on. */
const ERR_NOT_FOUND = 2;
const ERR_EXISTS = 23;

export interface OpenSrsMailConfig {
  /** e.g. https://admin.test.hostedemail.com/api (test) or the production cluster URL. */
  apiUrl: string;
  user: string;
  password: string;
  /** White-labelled host customers use for webmail/IMAP/SMTP. */
  mailHost: string;
  /** MX target for customer domains (from the OpenSRS control panel). */
  mxHost: string;
  /** SPF include for customer domains. */
  spfInclude: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface OmaResponse {
  success: boolean;
  error?: string;
  error_number?: number;
  attributes?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  [k: string]: unknown;
}

const MB = 1024 * 1024;

export class OpenSrsMailHost implements MailHostAdapter {
  readonly name = 'opensrs';
  readonly mailHost: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly cfg: OpenSrsMailConfig) {
    if (!cfg.apiUrl || !cfg.user || !cfg.password) {
      throw new Error('OpenSRS mail: OPENSRS_MAIL_API_URL, OPENSRS_MAIL_USER and OPENSRS_MAIL_PASSWORD are required');
    }
    this.mailHost = cfg.mailHost;
    this.fetchImpl = cfg.fetchImpl ?? fetch;
  }

  /** Call one OMA method. Throws MailHostError unless `allow` lists the error number. */
  private async call(method: string, body: Record<string, unknown>, allow: number[] = []): Promise<OmaResponse> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.cfg.apiUrl.replace(/\/$/, '')}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ credentials: { user: this.cfg.user, password: this.cfg.password }, ...body }),
        signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 20_000),
      });
    } catch (err) {
      throw new MailHostError(`OpenSRS ${method}: ${(err as Error).name === 'TimeoutError' ? 'timed out' : 'unreachable'}`, true, 'NETWORK');
    }
    if (res.status >= 500 || res.status === 429) {
      throw new MailHostError(`OpenSRS ${method}: HTTP ${res.status}`, true, `HTTP_${res.status}`);
    }
    let data: OmaResponse;
    try {
      data = (await res.json()) as OmaResponse;
    } catch {
      throw new MailHostError(`OpenSRS ${method}: invalid response (HTTP ${res.status})`, res.status >= 500, `HTTP_${res.status}`);
    }
    if (data.success) return data;
    const code = Number(data.error_number);
    if (allow.includes(code)) return data;
    throw new MailHostError(`OpenSRS ${method}: ${data.error ?? 'request failed'}`, false, String(data.error_number ?? 'UNKNOWN'));
  }

  private async getUser(address: string): Promise<OmaResponse> {
    return this.call('get_user', { user: address });
  }

  /**
   * change_user on an unknown address CREATES it. Updates must only touch existing users,
   * so check first (get_user throws error 2 when the user does not exist).
   */
  private async updateUser(address: string, attributes: Record<string, unknown>) {
    await this.getUser(address);
    await this.call('change_user', { user: address, attributes });
  }

  async enableDomain(domainName: string) {
    const domain = domainName.toLowerCase();
    // create_only: an existing domain returns 23, which means "already on" — idempotent.
    await this.call('change_domain', { domain, attributes: {}, create_only: true }, [ERR_EXISTS]);
    return { providerRef: domain };
  }

  async removeDomain(providerRef: string) {
    await this.call('delete_domain', { domain: providerRef }, [ERR_NOT_FOUND]);
  }

  async dnsRecords(): Promise<MailDnsRecordDto[]> {
    return [
      { type: 'MX', name: '@', value: this.cfg.mxHost, priority: 10, purpose: 'RECEIVE' },
      { type: 'TXT', name: '@', value: `v=spf1 include:${this.cfg.spfInclude} ~all`, purpose: 'SPF' },
    ];
  }

  async createMailbox(input: { domainRef: string; address: string; displayName: string; password: string; storageGb: number }) {
    const address = input.address.toLowerCase();
    await this.call('change_user', {
      user: address,
      create_only: true,
      attributes: {
        type: 'mailbox',
        name: input.displayName,
        password: input.password,
        quota: input.storageGb * 1024, // MB (OMA examples: 5120 => 5 GiB)
        delivery_local: true,
      },
    });
    return { providerRef: address };
  }

  async updateMailbox(providerRef: string, change: { displayName?: string; storageGb?: number }) {
    const attributes: Record<string, unknown> = {};
    if (change.displayName !== undefined) attributes.name = change.displayName;
    if (change.storageGb !== undefined) attributes.quota = change.storageGb * 1024;
    if (Object.keys(attributes).length === 0) return;
    await this.updateUser(providerRef, attributes);
  }

  async setPassword(providerRef: string, password: string) {
    // Throws on failure: a password reset must never report success when nothing changed.
    await this.updateUser(providerRef, { password });
  }

  async setSuspended(providerRef: string, suspended: boolean) {
    // Block sign-in and sending; keep receiving (smtpin) so no mail is lost while unpaid.
    const v = suspended ? 'suspended' : 'enabled';
    await this.updateUser(providerRef, {
      service_imap4: v,
      service_pop3: v,
      service_webmail: v,
      service_smtprelay: v,
      service_smtprelay_webmail: v,
    });
  }

  async deleteMailbox(providerRef: string) {
    await this.call('delete_user', { user: providerRef }, [ERR_NOT_FOUND]);
  }

  async usage(providerRef: string) {
    const data = await this.getUser(providerRef);
    const quota = (data.metadata?.quota ?? {}) as { bytes_used?: number | string };
    const bytes = Number(quota.bytes_used ?? 0);
    return { usedMb: Number.isFinite(bytes) ? Math.round(bytes / MB) : 0 };
  }

  private async aliasesOf(address: string): Promise<string[]> {
    const data = await this.getUser(address);
    const list = data.attributes?.aliases;
    return Array.isArray(list) ? list.map((a) => String(a).toLowerCase()) : [];
  }

  async addAlias(mailboxRef: string, address: string) {
    const alias = address.toLowerCase();
    const current = await this.aliasesOf(mailboxRef);
    if (!current.includes(alias)) {
      await this.call('change_user', { user: mailboxRef, attributes: { aliases: [...current, alias] } });
    }
    return { providerRef: `${mailboxRef}|${alias}` };
  }

  async removeAlias(providerRef: string) {
    const [mailbox, alias] = providerRef.split('|');
    if (!mailbox || !alias) throw new MailHostError(`Bad alias reference: ${providerRef}`, false, 'BAD_REF');
    let current: string[];
    try {
      current = await this.aliasesOf(mailbox);
    } catch (err) {
      if (err instanceof MailHostError && err.providerCode === String(ERR_NOT_FOUND)) return; // mailbox gone
      throw err;
    }
    if (!current.includes(alias)) return;
    await this.call('change_user', { user: mailbox, attributes: { aliases: current.filter((a) => a !== alias) } });
  }

  async addForward(_domainRef: string, source: string, targets: string[]) {
    const address = source.toLowerCase();
    await this.call('change_user', {
      user: address,
      create_only: true,
      attributes: {
        type: 'forward',
        delivery_local: false,
        delivery_forward: true,
        forward_recipients: targets,
      },
    });
    return { providerRef: address };
  }

  async removeForward(providerRef: string) {
    await this.call('delete_user', { user: providerRef }, [ERR_NOT_FOUND]);
  }
}
