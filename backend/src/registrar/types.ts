import type { DnssecDsRecordDto, DomainContactDto, DomainContactsDto } from '@zoiko/shared';
import type { Money } from '../domain/money.js';

/**
 * Registrar-neutral adapter contract (ARCH V42-R01, INT21-R17).
 * Adapters only translate protocols. They never own tenant, customer, billing or
 * entitlement truth, and they never decide routing.
 */
/** One call made to the registrar's API, as recorded for diagnostics (never contains credentials or request bodies). */
export interface RegistrarCallLog {
  at: string;
  accountId: string;
  method: string;
  /** The endpoint with ids and domain names removed, e.g. "GET /domains". */
  operation: string;
  /** HTTP status when there was a response. */
  status: number | null;
  ok: boolean;
  durationMs: number;
  error: string | null;
}

export interface RegistrarBalance {
  /** Total funds in the account. */
  amount: number;
  currency: string;
  /** Funds held for pending operations, when the registrar reports them. Spendable ≈ amount - reserved. */
  reserved?: number;
}

export interface RegistrarAdapter {
  /** Stable id for this adapter/account, stored on every operation (route pinning). */
  readonly accountId: string;
  /** Legal registrar of record behind this account (may differ from the provider). */
  readonly sponsorId: string;

  checkAvailability(names: string[]): Promise<AvailabilityResult[]>;
  register(req: RegisterRequest): Promise<RegisterResult>;
  renew(req: RegisterRequest): Promise<RegisterResult>;
  /** Authoritative read used for reconciliation. Returns null when the account does not hold the name. */
  getDomain(name: string): Promise<RegistrarDomain | null>;
  listDomains(): Promise<RegistrarDomain[]>;
  getResellerStats?(): Promise<ResellerStats>;
  /** Receives every API call (timing and outcome) so admins can see errors and slow calls. */
  setCallObserver?(observer: (entry: RegistrarCallLog) => void): void;
  /** Funds left in the reseller account; null when the registrar does not expose it. */
  getAccountBalance?(): Promise<RegistrarBalance | null>;
  /**
   * Whether the registry for this domain ending allows WHOIS privacy (e.g. .us, .ca, .eu
   * forbid it). `tld` has no leading dot. Adapters should cache the answer.
   */
  isPrivateWhoisAllowed?(tld: string): Promise<boolean>;
  updateDomainUpstream?(
    name: string,
    patch: {
      locked?: boolean;
      autorenew?: boolean;
      privacyEnabled?: boolean;
      dnssecEnabled?: boolean;
      nameservers?: string[];
      nameserverGlue?: Record<string, string[]>;
      dsRecords?: DnssecDsRecordDto[];
    },
  ): Promise<void>;
  /** Updates registrant/admin/tech/billing contacts; returns the new owner handle when one was created. */
  updateDomainContacts?(name: string, contacts: DomainContactsDto): Promise<string | undefined>;
  syncDnsZone?(
    name: string,
    records: Array<{ type: string; name: string; value: string; ttl: number; priority?: number | null }>,
  ): Promise<void>;
  /** Records in the registrar-hosted zone; null when there is no zone. Throws when the zone cannot be read. */
  getDnsZoneRecords?(name: string): Promise<Array<{ type: string; name: string; value: string; ttl: number; priority: number | null }> | null>;
  upsertChildNameserver?(hostname: string, ipAddresses: string[]): Promise<void>;
  deleteChildNameserver?(hostname: string): Promise<void>;
  getDomainFullState?(name: string): Promise<{
    locked: boolean;
    autorenew: boolean;
    privacyEnabled: boolean;
    dnssecEnabled: boolean;
    nameservers: string[];
    contactVerificationStatus?: string;
    records: Array<{ type: string; name: string; value: string; ttl: number; priority: number | null }>;
  } | null>;
  getAuthCode?(name: string): Promise<string | null>;
  /** ICANN registrant email verification state for every domain in the account. */
  listRegistrantVerifications?(): Promise<RegistrantVerification[]>;
  /** Fresh registrant email-verification state for ONE domain (cheap, no account-wide paging). */
  getRegistrantVerification?(domainName: string): Promise<RegistrantVerification | null>;
  /** Re-send the ICANN registrant email-verification message for one domain. Returns the recipient. */
  restartRegistrantVerification?(domainName: string): Promise<{ sentTo: string }>;
  /** Wholesale price to transfer `domainName` in (includes the 1-year extension). */
  getTransferPrice?(domainName: string): Promise<Money | null>;
  /** Our cost to register for one year, from the price list (no registry availability lookup). */
  getCreatePrice?(domainName: string): Promise<Money | null>;
  /** Our cost to renew for one year, from the price list. Used to price a transfer when the
   *  registry does not quote a transfer fee separately (e.g. NASK .pl returns 0 for transfer). */
  getRenewalPrice?(domainName: string): Promise<Money | null>;
  transferDomain?(input: {
    domainName: string;
    /** EPP code; empty for IPS-tag endings (.uk), which have none. */
    authCode: string;
    years: number;
    autoRenew: boolean;
    ownerHandle?: string;
    /** Keep these nameservers (the domain's current ones). Absent: the registrar's default group. */
    nameservers?: Array<{ name: string; ip?: string }>;
    /** Registry-specific domain data (e.g. .ca legal_type). */
    domainAdditionalData?: Record<string, unknown>;
  }): Promise<RegisterResult>;
  ensureCustomerHandle?(contact: DomainContactDto, extensionData?: ContactExtensionData[]): Promise<string>;
  deleteDomain?(name: string): Promise<void>;
  restoreDomain?(name: string): Promise<{ expiresAt?: string }>;
  /** Wholesale price to restore a domain from redemption/RGP, or null when the registry does not quote one. */
  getRestorePrice?(domainName: string): Promise<Money | null>;
}

export interface ResellerStats {
  connected: boolean;
  totalDomains: number;
  activeDomains: number;
  totalCustomers: number;
}

export interface AvailabilityResult {
  domainName: string;
  available: boolean;
  premium: boolean;
  /** Set when an individual TLD in a multi-TLD lookup failed or timed out upstream. */
  checkFailed?: boolean;
  purchasePrice?: Money;
  renewalPrice?: Money;
}

export interface RegisterRequest {
  domainName: string;
  years: number;
  /** Price the customer accepted. The adapter must send it so the registrar rejects a changed price. */
  expectedPrice: Money;
  autoRenew?: boolean;
  ownerHandle?: string;
  /** Registry fields sent with the domain (e.g. .ca { legal_type: 'CCT' }). */
  domainAdditionalData?: Record<string, string>;
}

/** Registry fields stored on the registrant contact (e.g. .us nexus, .eu citizenship). */
export interface ContactExtensionData {
  name: string;
  data: Record<string, string>;
}

export interface RegisterResult {
  domainName: string;
  externalRef: string;
  expiresAt?: string;
  charged?: Money;
}

/**
 * Normalized registrar-side state of a domain:
 *  ACTIVE  - held and usable in our account
 *  PENDING - requested but not complete yet (e.g. inbound transfer awaiting the losing registrar)
 *  FAILED  - the request ended without effect (transfer refused/expired, registration failed)
 *  DELETED - deleted / in redemption
 */
export type RegistrarDomainStatus = 'ACTIVE' | 'PENDING' | 'FAILED' | 'DELETED';

export interface RegistrarDomain {
  domainName: string;
  status?: RegistrarDomainStatus;
  /** Raw provider status code, for logs and support. */
  rawStatus?: string;
  expiresAt?: string;
  locked?: boolean;
  autorenew?: boolean;
  nameservers?: string[];
}

/**
 * Error classification (ARCH SUP-02): only REJECTED proves the registrar did nothing.
 * Anything ambiguous must become UNKNOWN_OUTCOME and be reconciled, never blindly retried.
 */
export type RegistrarErrorKind = 'REJECTED' | 'AMBIGUOUS';

export class RegistrarError extends Error {
  constructor(
    readonly kind: RegistrarErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export interface RegistrantVerification {
  domainName: string;
  /** Normalized: VERIFIED | PENDING (not yet verified) | FAILED (deadline passed, domain may be suspended). */
  status: 'VERIFIED' | 'PENDING' | 'FAILED';
  /** When the registry suspends the domain if still unverified (null if unknown). */
  deadline: string | null;
}
