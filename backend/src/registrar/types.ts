import type { Money } from '../domain/money.js';

/**
 * Registrar-neutral adapter contract (ARCH V42-R01, INT21-R17).
 * Adapters only translate protocols. They never own tenant, customer, billing or
 * entitlement truth, and they never decide routing.
 */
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
}

export interface RegisterResult {
  domainName: string;
  externalRef: string;
  expiresAt?: string;
  charged?: Money;
}

export interface RegistrarDomain {
  domainName: string;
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
