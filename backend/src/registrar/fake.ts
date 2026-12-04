import {
  RegistrarError,
  type AvailabilityResult,
  type RegisterRequest,
  type RegisterResult,
  type RegistrarAdapter,
  type RegistrarDomain,
} from './types.js';

export interface FakeAdapterOptions {
  accountId?: string;
  sponsorId?: string;
  priceMinor?: number;
  /** Names that are already taken. */
  taken?: string[];
  /** Simulate a timeout AFTER the registration succeeded (lost response). */
  failAfterCommit?: (name: string) => boolean;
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

  async listDomains(): Promise<RegistrarDomain[]> {
    return [...this.domains.values()];
  }
}
