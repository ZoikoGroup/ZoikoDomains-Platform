import { randomUUID } from 'node:crypto';
import type { MailDnsRecordDto } from '@zoiko/shared';
import { MailHostError, type ExistingMailbox, type MailHostAdapter } from './host.js';

interface FakeMailbox {
  address: string;
  displayName: string;
  storageGb: number;
  suspended: boolean;
  usedMb: number;
  domainRef: string;
}

/**
 * In-memory stand-in for the mailbox provider, used in tests and local development until the
 * Openprovider Email API is available. Records follow Openprovider's published DNS setup.
 */
export class FakeMailHost implements MailHostAdapter {
  readonly name = 'fake';
  readonly mailHost: string;
  readonly domains = new Map<string, string>(); // ref -> domain name
  readonly mailboxes = new Map<string, FakeMailbox>();
  readonly aliases = new Map<string, { mailboxRef: string; address: string }>();
  readonly forwards = new Map<string, { domainRef: string; source: string; targets: string[] }>();
  /** Seats bought after payment (purchaseSeats calls). */
  readonly seatPurchases: number[] = [];
  /** Make the next call(s) fail, for error-path tests. */
  failNext: MailHostError | null = null;

  constructor(opts: { mailHost?: string } = {}) {
    this.mailHost = opts.mailHost ?? 'mail.zoikodomains.com';
  }

  private maybeFail() {
    if (this.failNext) {
      const err = this.failNext;
      this.failNext = null;
      throw err;
    }
  }

  async enableDomain(domainName: string) {
    this.maybeFail();
    for (const [ref, name] of this.domains) if (name === domainName) return { providerRef: ref };
    const ref = `fdom_${randomUUID()}`;
    this.domains.set(ref, domainName);
    return { providerRef: ref };
  }

  async removeDomain(providerRef: string) {
    this.maybeFail();
    if ([...this.mailboxes.values()].some((m) => m.domainRef === providerRef)) {
      throw new MailHostError('Domain still has mailboxes', false, 'DOMAIN_NOT_EMPTY');
    }
    this.domains.delete(providerRef);
  }

  async dnsRecords(domainName: string): Promise<MailDnsRecordDto[]> {
    const target = 'mail.op-email.eu';
    return [
      { type: 'MX', name: '@', value: target, priority: 10, purpose: 'RECEIVE' },
      { type: 'TXT', name: '@', value: 'v=spf1 mx a -all', purpose: 'SPF' },
      { type: 'CNAME', name: 'zdfake._domainkey', value: `zdfake.${domainName}.dkim.op-email.eu`, purpose: 'DKIM' },
      { type: 'TXT', name: '_dmarc', value: 'v=DMARC1; p=none', purpose: 'DMARC' },
      { type: 'CNAME', name: 'autodiscover', value: target, purpose: 'AUTOCONFIG' },
      { type: 'CNAME', name: 'autoconfig', value: target, purpose: 'AUTOCONFIG' },
    ];
  }

  async createMailbox(input: { domainRef: string; address: string; displayName: string; password: string; storageGb: number }) {
    this.maybeFail();
    if (!this.domains.has(input.domainRef)) throw new MailHostError('Unknown domain', false, 'DOMAIN_NOT_FOUND');
    if ([...this.mailboxes.values()].some((m) => m.address === input.address)) {
      throw new MailHostError('Mailbox already exists', false, 'MAILBOX_EXISTS');
    }
    const ref = `fmbx_${randomUUID()}`;
    this.mailboxes.set(ref, {
      address: input.address,
      displayName: input.displayName,
      storageGb: input.storageGb,
      suspended: false,
      usedMb: 0,
      domainRef: input.domainRef,
    });
    return { providerRef: ref };
  }

  private mailbox(ref: string) {
    const m = this.mailboxes.get(ref);
    if (!m) throw new MailHostError('Unknown mailbox', false, 'MAILBOX_NOT_FOUND');
    return m;
  }

  async updateMailbox(ref: string, change: { displayName?: string; storageGb?: number }) {
    this.maybeFail();
    const m = this.mailbox(ref);
    if (change.displayName !== undefined) m.displayName = change.displayName;
    if (change.storageGb !== undefined) m.storageGb = change.storageGb;
  }

  async setPassword(ref: string, _password?: string) {
    this.maybeFail();
    this.mailbox(ref);
  }

  async setSuspended(ref: string, suspended: boolean) {
    this.maybeFail();
    this.mailbox(ref).suspended = suspended;
  }

  async deleteMailbox(ref: string) {
    this.maybeFail();
    this.mailboxes.delete(ref);
    for (const [aref, a] of this.aliases) if (a.mailboxRef === ref) this.aliases.delete(aref);
  }

  async usage(ref: string) {
    return { usedMb: this.mailbox(ref).usedMb };
  }

  /** Unused provider subscriptions (tests set renewAt). */
  readonly unusedSeats: { id: string; renewAt: string | null }[] = [];
  readonly releasedSeats: string[] = [];

  async purchaseSeats(count: number): Promise<void> {
    this.seatPurchases.push(count);
  }

  async listUnusedSeats() {
    return this.unusedSeats.map((x) => ({ ...x }));
  }

  async releaseSeat(id: string): Promise<void> {
    const i = this.unusedSeats.findIndex((x) => x.id === id);
    if (i >= 0) this.unusedSeats.splice(i, 1);
    this.releasedSeats.push(id);
  }

  async listMailboxes(domainName: string): Promise<ExistingMailbox[]> {
    this.maybeFail();
    const suffix = `@${domainName.toLowerCase()}`;
    return [...this.mailboxes.entries()]
      .filter(([, m]) => m.address.endsWith(suffix))
      .map(([ref, m]) => ({
        address: m.address,
        displayName: m.displayName,
        providerRef: ref,
        usedMb: m.usedMb,
        aliases: [...this.aliases.entries()]
          .filter(([, a]) => a.mailboxRef === ref)
          .map(([aref, a]) => ({ address: a.address, providerRef: aref })),
      }));
  }

  async addAlias(mailboxRef: string, address: string) {
    this.maybeFail();
    this.mailbox(mailboxRef);
    const ref = `fals_${randomUUID()}`;
    this.aliases.set(ref, { mailboxRef, address });
    return { providerRef: ref };
  }

  async removeAlias(ref: string) {
    this.maybeFail();
    this.aliases.delete(ref);
  }

  async addForward(domainRef: string, source: string, targets: string[]) {
    this.maybeFail();
    const ref = `ffwd_${randomUUID()}`;
    this.forwards.set(ref, { domainRef, source, targets: [...targets] });
    return { providerRef: ref };
  }

  async removeForward(ref: string) {
    this.maybeFail();
    this.forwards.delete(ref);
  }
}
