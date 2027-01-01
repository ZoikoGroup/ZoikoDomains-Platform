// The mailbox provider behind Zoiko Mail (Openprovider Email Solution in production).
// Same idea as RegistrarAdapter: ZoikoDomains' database is the record of what customers bought;
// an adapter turns that into provider calls.
import type { MailDnsRecordDto } from '@zoiko/shared';

export class MailHostError extends Error {
  constructor(
    message: string,
    /** true when retrying later may succeed (timeouts, 5xx). */
    readonly retryable: boolean,
    /** Provider's own error code, for logs and support. */
    readonly providerCode?: string,
  ) {
    super(message);
    this.name = 'MailHostError';
  }
}

export interface ExistingMailbox {
  address: string;
  displayName: string;
  providerRef: string;
  usedMb: number;
  aliases: Array<{ address: string; providerRef: string }>;
}

export interface MailHostAdapter {
  readonly name: string;
  /** Host name customers use for webmail, IMAP and SMTP (white-labelled). */
  readonly mailHost: string;
  /** false when the provider cannot forward to outside addresses (default true). */
  readonly supportsForwarding?: boolean;
  /**
   * false when deleting a mailbox at the provider removes it outright, leaving no reusable empty
   * paid seat (Openprovider/Mailcow). Then a delete releases the seat immediately and we never
   * pre-buy or re-buy an empty subscription. Default true (a deleted seat can be kept and reused).
   */
  readonly reusableSeats?: boolean;

  /** Turn on email for a domain at the provider. Idempotent: returns the existing ref if already on. */
  enableDomain(domainName: string): Promise<{ providerRef: string }>;
  /** Remove a domain that has no mailboxes left. */
  removeDomain(providerRef: string): Promise<void>;
  /** DNS records the customer's domain needs for this provider. */
  dnsRecords(domainName: string, providerRef: string): Promise<MailDnsRecordDto[]>;

  createMailbox(input: {
    domainRef: string;
    address: string;
    displayName: string;
    password: string;
    storageGb: number;
  }): Promise<{ providerRef: string; zoikomailMailboxId?: string }>;
  updateMailbox(providerRef: string, change: { displayName?: string; storageGb?: number }): Promise<void>;
  setPassword(providerRef: string, password: string): Promise<void>;
  setSuspended(providerRef: string, suspended: boolean): Promise<void>;
  deleteMailbox(providerRef: string): Promise<void>;
  usage(providerRef: string): Promise<{ usedMb: number }>;

  /**
   * Mailboxes (with their aliases) that already exist at the provider for a domain, e.g. created
   * from another environment or the provider's panel. Optional: used to import them.
   */
  listMailboxes?(domainName: string): Promise<ExistingMailbox[]>;
  /** Buy this many empty mailbox subscriptions now (after the customer has paid), ready for new users. */
  purchaseSeats?(count: number): Promise<void>;
  /** Paid subscriptions at the provider with no mailbox yet, and when each renews. */
  listUnusedSeats?(): Promise<{ id: string; renewAt: string | null }[]>;
  /** Cancel one unused subscription so it does not renew. */
  releaseSeat?(id: string): Promise<void>;

  addAlias(mailboxRef: string, address: string): Promise<{ providerRef: string }>;
  removeAlias(providerRef: string): Promise<void>;

  addForward(domainRef: string, source: string, targets: string[]): Promise<{ providerRef: string }>;
  removeForward(providerRef: string): Promise<void>;
}
