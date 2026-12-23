// Storage for Zalfie charges (one row per payment attempt). Same two-implementation pattern as the other stores.
import { randomUUID } from 'node:crypto';
import type { ZalfiePlanSnapshot } from './catalog.js';
import type { ZalfieSku } from './store.js';

export type ZalfieChargeKind = 'PURCHASE' | 'RENEWAL' | 'CHANGE';
export type ZalfieChargeStatus = 'PENDING' | 'PAID' | 'FAILED' | 'UNKNOWN' | 'VOID' | 'REFUNDED' | 'CHARGEBACK';
export type ZalfieChargeTerm = 'monthly' | 'annual';

export interface ZalfieChargeRecord {
  chargeId: string;
  tenantId: string;
  domainId: string;
  kind: ZalfieChargeKind;
  planSku: ZalfieSku;
  planVersion: number;
  term: ZalfieChargeTerm;
  /** The plan exactly as it was when the customer agreed. Later price changes never touch it. */
  planSnapshot: ZalfiePlanSnapshot;
  periodStart: string;
  periodEnd: string;
  subtotalMinor: number;
  taxMinor: number;
  currency: string;
  prorationCreditMinor: number;
  status: ZalfieChargeStatus;
  paymentIntentId: string | null;
  failureReason: string | null;
  idempotencyKey: string;
  consentAt: string | null;
  createdAt: string;
  paidAt: string | null;
  refundedAt: string | null;
}

export type NewZalfieCharge = Omit<ZalfieChargeRecord, 'chargeId' | 'createdAt' | 'paidAt' | 'refundedAt' | 'taxMinor'> & { taxMinor?: number };

export type ZalfieChargePatch = Partial<Pick<ZalfieChargeRecord, 'paymentIntentId' | 'taxMinor' | 'failureReason'>>;

export interface ZalfieChargeStore {
  /** Create a charge. With an idempotency key already used by this customer, nothing is created and `created` is false. */
  createCharge(input: NewZalfieCharge): Promise<{ charge: ZalfieChargeRecord; created: boolean }>;
  getCharge(tenantId: string, chargeId: string): Promise<ZalfieChargeRecord | null>;
  /** For background jobs, which work across customers. */
  getChargeById(chargeId: string): Promise<ZalfieChargeRecord | null>;
  getChargeByKey(tenantId: string, idempotencyKey: string): Promise<ZalfieChargeRecord | null>;
  /** The charge paid with this Stripe payment, if it is one of ours. */
  getChargeByIntent(paymentIntentId: string): Promise<ZalfieChargeRecord | null>;
  updateCharge(chargeId: string, patch: ZalfieChargePatch): Promise<ZalfieChargeRecord | null>;
  /**
   * Change status only if the charge is currently one of `from`. Returns the updated charge, or null if it was not
   * in one of those states. This is how two simultaneous confirmations of the same payment apply it only once.
   */
  transition(
    chargeId: string,
    from: ZalfieChargeStatus[],
    to: ZalfieChargeStatus,
    patch?: ZalfieChargePatch & { failureReason?: string | null },
  ): Promise<ZalfieChargeRecord | null>;
  listChargesForDomain(tenantId: string, domainId: string, limit: number): Promise<ZalfieChargeRecord[]>;
  /** The newest charges across all customers, for Finance. Optionally only one status. */
  listRecentCharges(limit: number, status?: ZalfieChargeStatus): Promise<ZalfieChargeRecord[]>;
  /** Every charge created since `since`, oldest first. For Finance reports. */
  listChargesSince(since: Date, limit: number): Promise<ZalfieChargeRecord[]>;
  /** Charges still PENDING or UNKNOWN that were created before `before`. For reconciliation. */
  listOpenCharges(before: Date, limit: number): Promise<ZalfieChargeRecord[]>;
}

const clone = <T>(v: T): T => structuredClone(v);

export class MemoryZalfieChargeStore implements ZalfieChargeStore {
  private charges = new Map<string, ZalfieChargeRecord>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  async createCharge(input: NewZalfieCharge): Promise<{ charge: ZalfieChargeRecord; created: boolean }> {
    const dup = [...this.charges.values()].find((c) => c.tenantId === input.tenantId && c.idempotencyKey === input.idempotencyKey);
    if (dup) return { charge: clone(dup), created: false };
    const charge: ZalfieChargeRecord = {
      ...clone(input),
      taxMinor: input.taxMinor ?? 0,
      chargeId: randomUUID(),
      createdAt: this.now().toISOString(),
      paidAt: null,
      refundedAt: null,
    };
    this.charges.set(charge.chargeId, charge);
    return { charge: clone(charge), created: true };
  }

  async getCharge(tenantId: string, chargeId: string): Promise<ZalfieChargeRecord | null> {
    const c = this.charges.get(chargeId);
    return c && c.tenantId === tenantId ? clone(c) : null;
  }

  async getChargeById(chargeId: string): Promise<ZalfieChargeRecord | null> {
    const c = this.charges.get(chargeId);
    return c ? clone(c) : null;
  }

  async getChargeByIntent(paymentIntentId: string): Promise<ZalfieChargeRecord | null> {
    const c = [...this.charges.values()].find((x) => x.paymentIntentId === paymentIntentId);
    return c ? clone(c) : null;
  }

  async getChargeByKey(tenantId: string, idempotencyKey: string): Promise<ZalfieChargeRecord | null> {
    const c = [...this.charges.values()].find((x) => x.tenantId === tenantId && x.idempotencyKey === idempotencyKey);
    return c ? clone(c) : null;
  }

  async updateCharge(chargeId: string, patch: ZalfieChargePatch): Promise<ZalfieChargeRecord | null> {
    const c = this.charges.get(chargeId);
    if (!c) return null;
    Object.assign(c, patch);
    return clone(c);
  }

  async transition(
    chargeId: string,
    from: ZalfieChargeStatus[],
    to: ZalfieChargeStatus,
    patch: ZalfieChargePatch = {},
  ): Promise<ZalfieChargeRecord | null> {
    const c = this.charges.get(chargeId);
    if (!c || !from.includes(c.status)) return null;
    Object.assign(c, patch);
    c.status = to;
    const now = this.now().toISOString();
    if (to === 'PAID') c.paidAt = now;
    if (to === 'REFUNDED' || to === 'CHARGEBACK') c.refundedAt = now;
    return clone(c);
  }

  async listChargesForDomain(tenantId: string, domainId: string, limit: number): Promise<ZalfieChargeRecord[]> {
    return [...this.charges.values()]
      .filter((c) => c.tenantId === tenantId && c.domainId === domainId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map(clone);
  }

  async listRecentCharges(limit: number, status?: ZalfieChargeStatus): Promise<ZalfieChargeRecord[]> {
    return [...this.charges.values()]
      .filter((c) => !status || c.status === status)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map(clone);
  }

  async listChargesSince(since: Date, limit: number): Promise<ZalfieChargeRecord[]> {
    return [...this.charges.values()]
      .filter((c) => Date.parse(c.createdAt) >= since.getTime())
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .slice(0, limit)
      .map(clone);
  }

  async listOpenCharges(before: Date, limit: number): Promise<ZalfieChargeRecord[]> {
    return [...this.charges.values()]
      .filter((c) => (c.status === 'PENDING' || c.status === 'UNKNOWN') && Date.parse(c.createdAt) < before.getTime())
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .slice(0, limit)
      .map(clone);
  }
}
