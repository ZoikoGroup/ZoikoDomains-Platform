import type pg from 'pg';
import { FakeMailHost } from './fake-host.js';

/**
 * LOCAL DEVELOPMENT ONLY. The in-memory FakeMailHost, plus: every mailbox created or password set
 * in Zoiko is mirrored as a user on the GreenMail test server, so the same address and password
 * work in the webmail. Mailboxes that the fake host forgot after a restart are restored from the DB.
 */
export class GreenMailDevHost extends FakeMailHost {
  constructor(
    private readonly pool: pg.Pool,
    private readonly apiUrl: string,
    opts: { mailHost?: string } = {},
  ) {
    super(opts);
  }

  private async api(method: 'POST' | 'DELETE', path: string, body?: unknown) {
    const res = await fetch(`${this.apiUrl.replace(/\/$/, '')}${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    }).catch(() => null);
    return res;
  }

  private async setUser(address: string, password: string) {
    await this.api('DELETE', `/api/user/${encodeURIComponent(address)}`);
    const res = await this.api('POST', '/api/user', { email: address, login: address, password });
    if (!res?.ok) console.warn(`[greenmail-dev] could not set user ${address} (${res?.status ?? 'unreachable'})`);
  }

  /** Bring back a mailbox the in-memory host lost (backend restart). */
  private async restore(ref: string): Promise<string | null> {
    const known = this.mailboxes.get(ref);
    if (known) return known.address;
    const r = await this.pool.query(
      `SELECT m.address, m.display_name, d.provider_ref AS domain_ref
         FROM mailboxes m JOIN mail_domains d ON d.mail_domain_id = m.mail_domain_id
        WHERE m.provider_ref = $1`,
      [ref],
    );
    const row = r.rows[0] as { address: string; display_name: string; domain_ref: string | null } | undefined;
    if (!row) return null;
    const domainRef = row.domain_ref ?? '';
    if (domainRef && !this.domains.has(domainRef)) this.domains.set(domainRef, row.address.split('@')[1]!);
    this.mailboxes.set(ref, {
      address: row.address, displayName: row.display_name, storageGb: 10, suspended: false, usedMb: 0, domainRef,
    });
    return row.address;
  }

  override async createMailbox(input: Parameters<FakeMailHost['createMailbox']>[0]) {
    if (input.domainRef && !this.domains.has(input.domainRef)) {
      this.domains.set(input.domainRef, input.address.split('@')[1]!);
    }
    const out = await super.createMailbox(input);
    await this.setUser(input.address, input.password);
    return out;
  }

  override async setPassword(ref: string, password: string) {
    const address = await this.restore(ref);
    await super.setPassword(ref);
    if (address) await this.setUser(address, password);
  }

  override async updateMailbox(ref: string, change: { displayName?: string; storageGb?: number }) {
    await this.restore(ref);
    return super.updateMailbox(ref, change);
  }

  override async setSuspended(ref: string, suspended: boolean) {
    await this.restore(ref);
    return super.setSuspended(ref, suspended);
  }

  override async usage(ref: string) {
    await this.restore(ref);
    return super.usage(ref);
  }

  override async addAlias(mailboxRef: string, address: string) {
    await this.restore(mailboxRef);
    return super.addAlias(mailboxRef, address);
  }

  override async deleteMailbox(ref: string) {
    const address = await this.restore(ref);
    await super.deleteMailbox(ref);
    if (address) await this.api('DELETE', `/api/user/${encodeURIComponent(address)}`);
  }
}
