import type { Money } from '../domain/money.js';
import {
  RegistrarError,
  type AvailabilityResult,
  type RegisterRequest,
  type RegisterResult,
  type RegistrarAdapter,
  type RegistrarDomain,
  type RegistrantVerification,
} from './types.js';

export interface FakeAdapterOptions {
  accountId?: string;
  sponsorId?: string;
  priceMinor?: number;
  /** Names that are already taken. */
  taken?: string[];
  /** Simulate a timeout AFTER the registration succeeded (lost response). */
  failAfterCommit?: (name: string) => boolean;
  /** Simulate a renew that timed out BEFORE the registry applied it (expiry NOT advanced). */
  failRenewBeforeCommit?: (name: string) => boolean;
}

/**
 * Deterministic in-memory registrar used for tests and to prove the platform is not
 * locked to one supplier (ARCH V42 "synthetic second adapter").
 */
export class FakeRegistrarAdapter implements RegistrarAdapter {
  readonly accountId: string;
  readonly sponsorId: string;
  private readonly priceMinor: number;
  private readonly taken: Set<string>;
  private readonly domains = new Map<string, RegistrarDomain>();
  private orderSeq = 1000;
  /** Count of register calls that reached the "registry", for duplicate-effect tests. */
  registerCalls = 0;

  constructor(private readonly opts: FakeAdapterOptions = {}) {
    this.accountId = opts.accountId ?? 'fake-a';
    this.sponsorId = opts.sponsorId ?? 'fake-sponsor-a';
    this.priceMinor = opts.priceMinor ?? 1299;
    this.taken = new Set(opts.taken ?? ['google.com', 'example.com']);
  }

  async checkAvailability(names: string[]): Promise<AvailabilityResult[]> {
    return names.map((domainName) => {
      const heldByUs = this.domains.has(domainName);
      const available = !this.taken.has(domainName) && !heldByUs;
      return {
        domainName,
        available,
        premium: false,
        purchasePrice: available ? { amountMinor: this.priceMinor, currency: 'USD' } : undefined,
        renewalPrice:
          available || heldByUs ? { amountMinor: this.priceMinor, currency: 'USD' } : undefined,
      };
    });
  }

  async register(req: RegisterRequest): Promise<RegisterResult> {
    if (this.taken.has(req.domainName) || this.domains.has(req.domainName)) {
      throw new RegistrarError('REJECTED', 'Domain is not available', 409);
    }
    if (req.expectedPrice.amountMinor !== this.priceMinor * req.years) {
      throw new RegistrarError('REJECTED', 'Price changed', 400);
    }
    this.registerCalls++;
    const expires = new Date();
    expires.setUTCFullYear(expires.getUTCFullYear() + req.years);
    const domain: RegistrarDomain = {
      domainName: req.domainName,
      expiresAt: expires.toISOString(),
      status: 'ACTIVE',
      locked: true,
      autorenew: false,
      nameservers: ['ns1.fake-registrar.test', 'ns2.fake-registrar.test'],
    };
    this.domains.set(req.domainName, domain);

    if (this.opts.failAfterCommit?.(req.domainName)) {
      throw new RegistrarError('AMBIGUOUS', 'Simulated timeout after commit');
    }
    return {
      domainName: req.domainName,
      externalRef: `order:${this.orderSeq++}`,
      expiresAt: domain.expiresAt,
      charged: { amountMinor: req.expectedPrice.amountMinor, currency: 'USD' },
    };
  }

  async renew(req: RegisterRequest): Promise<RegisterResult> {
    const existing = this.domains.get(req.domainName);
    if (!existing) {
      throw new RegistrarError('REJECTED', 'Domain is not held in this registrar account', 404);
    }
    if (req.expectedPrice.amountMinor !== this.priceMinor * req.years) {
      throw new RegistrarError('REJECTED', 'Renewal price changed', 400);
    }
    if (this.opts.failRenewBeforeCommit?.(req.domainName)) {
      // Registry never applied the renewal: expiry stays put, response is ambiguous.
      throw new RegistrarError('AMBIGUOUS', 'Simulated timeout before renewal applied');
    }
    const baseDate = existing.expiresAt ? new Date(existing.expiresAt) : new Date();
    baseDate.setUTCFullYear(baseDate.getUTCFullYear() + req.years);
    existing.expiresAt = baseDate.toISOString();
    this.domains.set(req.domainName, existing);

    if (this.opts.failAfterCommit?.(req.domainName)) {
      throw new RegistrarError('AMBIGUOUS', 'Simulated timeout after renewal');
    }
    return {
      domainName: req.domainName,
      externalRef: `renew:${this.orderSeq++}`,
      expiresAt: existing.expiresAt,
      charged: { amountMinor: req.expectedPrice.amountMinor, currency: 'USD' },
    };
  }

  async getDomain(name: string): Promise<RegistrarDomain | null> {
    return this.domains.get(name) ?? null;
  }

  /** Domain endings whose registry forbids WHOIS privacy (same as the Openprovider sandbox). */
  readonly privacyBlockedTlds = new Set(['us', 'ca', 'eu', 'in']);

  async isPrivateWhoisAllowed(tld: string): Promise<boolean> {
    return !this.privacyBlockedTlds.has(tld.replace(/^\./, '').toLowerCase());
  }

  /** Wholesale transfer price (USD minor); null simulates a registrar without a price. */
  transferPriceMinor: number | null = 1099;
  /** Domains whose registrant email is unverified (tests set this). */
  unverified = new Map<string, { status: 'PENDING' | 'FAILED'; deadline: string | null }>();

  async listRegistrantVerifications(): Promise<RegistrantVerification[]> {
    return [...this.unverified].map(([domainName, v]) => ({ domainName, ...v }));
  }

  async getRegistrantVerification(domainName: string): Promise<RegistrantVerification | null> {
    const key = domainName.trim().toLowerCase().replace(/\.$/, '');
    const v = this.unverified.get(key);
    return v ? { domainName: key, ...v } : { domainName: key, status: 'VERIFIED', deadline: null };
  }

  async restartRegistrantVerification(domainName: string): Promise<{ sentTo: string }> {
    return { sentTo: `owner@${domainName}` };
  }

  async getTransferPrice(_domainName: string): Promise<Money | null> {
    return this.transferPriceMinor === null ? null : { amountMinor: this.transferPriceMinor, currency: 'USD' };
  }

  /** Wholesale renewal price (USD minor); null simulates a registry that does not quote one.
   *  Used as the transfer-price fallback for registries that return 0 for transfer. */
  renewalPriceMinor: number | null = 1099;

  async getRenewalPrice(_domainName: string): Promise<Money | null> {
    return this.renewalPriceMinor === null ? null : { amountMinor: this.renewalPriceMinor, currency: 'USD' };
  }

  /** Wholesale create price (USD minor); last-resort transfer-price fallback. */
  createPriceMinor: number | null = 1099;

  async getCreatePrice(_domainName: string): Promise<Money | null> {
    return this.createPriceMinor === null ? null : { amountMinor: this.createPriceMinor, currency: 'USD' };
  }

  /** Wholesale restore price for tests; null simulates a registry that does not quote one. */
  restorePriceMinor: number | null = 8000;

  async getRestorePrice(_domainName: string): Promise<Money | null> {
    return this.restorePriceMinor === null ? null : { amountMinor: this.restorePriceMinor, currency: 'USD' };
  }

  /** Records restore calls (tests) and reactivates the fake domain. */
  lastRestore?: string;

  async restoreDomain(name: string): Promise<{ expiresAt?: string }> {
    this.lastRestore = name;
    const existing = this.domains.get(name);
    if (existing) existing.status = 'ACTIVE';
    return { expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString() };
  }

  /** Names whose inbound transfer the fake registrar refuses outright. */
  readonly refuseTransfers = new Set<string>();
  /** Nameservers sent with the last transfer request (tests). */
  /** Last transfer's owner handle and registry data (tests). */
  lastTransfer?: { ownerHandle?: string; domainAdditionalData?: Record<string, unknown> };
  lastTransferNameservers?: Array<{ name: string; ip?: string }>;

  async transferDomain(input: {
    domainName: string;
    authCode: string;
    years: number;
    autoRenew: boolean;
    nameservers?: Array<{ name: string; ip?: string }>;
    ownerHandle?: string;
    domainAdditionalData?: Record<string, unknown>;
  }): Promise<RegisterResult> {
    this.lastTransferNameservers = input.nameservers;
    this.lastTransfer = { ownerHandle: input.ownerHandle, domainAdditionalData: input.domainAdditionalData };
    if (this.domains.has(input.domainName)) {
      throw new RegistrarError('REJECTED', 'Domain is already in this registrar account', 409);
    }
    const ipsTag = /\.uk$/i.test(input.domainName);
    if ((!input.authCode && !ipsTag) || this.refuseTransfers.has(input.domainName)) {
      throw new RegistrarError('REJECTED', 'Invalid authorization code', 400);
    }
    this.domains.set(input.domainName, {
      domainName: input.domainName,
      status: 'PENDING',
      rawStatus: 'REQ',
      locked: false,
      autorenew: false,
    });
    return { domainName: input.domainName, externalRef: `transfer:${this.orderSeq++}` };
  }

  /** Test helper: move a domain's registrar status (e.g. finish or fail a pending transfer). */
  setStatus(name: string, status: RegistrarDomain['status'], expiresAt?: string): void {
    const d = this.domains.get(name);
    if (!d) throw new Error(`fake registrar does not hold ${name}`);
    d.status = status;
    if (expiresAt) d.expiresAt = expiresAt;
  }

  async listDomains(): Promise<RegistrarDomain[]> {
    return [...this.domains.values()];
  }
}
