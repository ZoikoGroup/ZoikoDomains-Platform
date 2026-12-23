// Storage for the Zalfie catalog. Kept apart from the main Store (like Zoiko Mail) so it merges cleanly.
import { randomUUID } from 'node:crypto';

export const ZALFIE_SKUS = ['preview', 'site', 'business', 'commerce', 'agency', 'app'] as const;
export type ZalfieSku = (typeof ZALFIE_SKUS)[number];
export type ZalfieTerm = 'none' | 'monthly' | 'annual';
export type ZalfieGate = 'R2' | 'R3' | 'R4' | 'R5';
export type ZalfiePlanStatus = 'draft' | 'approved' | 'active' | 'retired';

export interface ZalfiePlanRecord {
  planId: string;
  sku: ZalfieSku;
  version: number;
  market: string;
  currency: string;
  term: ZalfieTerm;
  /** Charged per billing period in minor units; for an annual term, the whole year. */
  priceMinor: number;
  /** Per-month price for display only. */
  monthlyEquivalentMinor: number;
  taxClass: string;
  releaseGate: ZalfieGate;
  unitsPerMonth: number;
  setupGenerations: number;
  siteLimit: number;
  hostingQuota: Record<string, unknown>;
  features: string[];
  status: ZalfiePlanStatus;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ZalfiePlanInput = Omit<ZalfiePlanRecord, 'planId' | 'createdAt' | 'updatedAt' | 'approvedBy' | 'approvedAt'> & {
  approvedBy?: string | null;
  approvedAt?: string | null;
};

export interface ZalfiePlanAuditRecord {
  auditId: number;
  planId: string;
  actor: string;
  action: string;
  before: ZalfiePlanRecord | null;
  after: ZalfiePlanRecord | null;
  createdAt: string;
}

export interface ZalfieCreditCostRecord {
  action: string;
  units: number;
  description: string;
  status: 'draft' | 'approved' | 'retired';
  updatedBy: string | null;
  updatedAt: string;
}

export interface ZalfiePackRecord {
  packId: string;
  code: string;
  market: string;
  currency: string;
  units: number;
  priceMinor: number;
  validityMonths: number;
  status: 'proposed' | 'approved' | 'active' | 'retired';
  updatedBy: string | null;
  updatedAt: string;
}

export interface ZalfieCatalogStore {
  listPlans(filter?: { market?: string; currency?: string }): Promise<ZalfiePlanRecord[]>;
  getPlan(planId: string): Promise<ZalfiePlanRecord | null>;
  /** Insert a plan, or replace the one with the same sku/version/market/currency/term. Never touches audit. */
  upsertPlan(input: ZalfiePlanInput): Promise<ZalfiePlanRecord>;
  appendPlanAudit(entry: { planId: string; actor: string; action: string; before: ZalfiePlanRecord | null; after: ZalfiePlanRecord | null }): Promise<void>;
  listPlanAudit(planId: string): Promise<ZalfiePlanAuditRecord[]>;
  listCreditCosts(): Promise<ZalfieCreditCostRecord[]>;
  upsertCreditCost(input: { action: string; units: number; description: string; status: ZalfieCreditCostRecord['status']; updatedBy: string | null }): Promise<ZalfieCreditCostRecord>;
  listPacks(filter?: { market?: string; currency?: string }): Promise<ZalfiePackRecord[]>;
  upsertPack(input: Omit<ZalfiePackRecord, 'packId' | 'updatedAt'>): Promise<ZalfiePackRecord>;
}

const clone = <T>(v: T): T => structuredClone(v);

export class MemoryZalfieCatalogStore implements ZalfieCatalogStore {
  private plans = new Map<string, ZalfiePlanRecord>();
  private audit: ZalfiePlanAuditRecord[] = [];
  private costs = new Map<string, ZalfieCreditCostRecord>();
  private packs = new Map<string, ZalfiePackRecord>();
  private auditSeq = 0;

  async listPlans(filter: { market?: string; currency?: string } = {}): Promise<ZalfiePlanRecord[]> {
    return [...this.plans.values()]
      .filter((p) => (!filter.market || p.market === filter.market) && (!filter.currency || p.currency === filter.currency))
      .sort((a, b) => a.sku.localeCompare(b.sku) || a.version - b.version || a.term.localeCompare(b.term))
      .map(clone);
  }

  async getPlan(planId: string): Promise<ZalfiePlanRecord | null> {
    const p = this.plans.get(planId);
    return p ? clone(p) : null;
  }

  async upsertPlan(input: ZalfiePlanInput): Promise<ZalfiePlanRecord> {
    const now = new Date().toISOString();
    const existing = [...this.plans.values()].find(
      (p) => p.sku === input.sku && p.version === input.version && p.market === input.market && p.currency === input.currency && p.term === input.term,
    );
    const record: ZalfiePlanRecord = {
      ...input,
      approvedBy: input.approvedBy ?? null,
      approvedAt: input.approvedAt ?? null,
      planId: existing?.planId ?? randomUUID(),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.plans.set(record.planId, record);
    return clone(record);
  }

  async appendPlanAudit(entry: { planId: string; actor: string; action: string; before: ZalfiePlanRecord | null; after: ZalfiePlanRecord | null }): Promise<void> {
    this.audit.push({ auditId: ++this.auditSeq, ...clone(entry), createdAt: new Date().toISOString() });
  }

  async listPlanAudit(planId: string): Promise<ZalfiePlanAuditRecord[]> {
    return this.audit.filter((a) => a.planId === planId).map(clone);
  }

  async listCreditCosts(): Promise<ZalfieCreditCostRecord[]> {
    return [...this.costs.values()].sort((a, b) => a.action.localeCompare(b.action)).map(clone);
  }

  async upsertCreditCost(input: { action: string; units: number; description: string; status: ZalfieCreditCostRecord['status']; updatedBy: string | null }): Promise<ZalfieCreditCostRecord> {
    const record: ZalfieCreditCostRecord = { ...input, updatedAt: new Date().toISOString() };
    this.costs.set(record.action, record);
    return clone(record);
  }

  async listPacks(filter: { market?: string; currency?: string } = {}): Promise<ZalfiePackRecord[]> {
    return [...this.packs.values()]
      .filter((p) => (!filter.market || p.market === filter.market) && (!filter.currency || p.currency === filter.currency))
      .sort((a, b) => a.units - b.units)
      .map(clone);
  }

  async upsertPack(input: Omit<ZalfiePackRecord, 'packId' | 'updatedAt'>): Promise<ZalfiePackRecord> {
    const existing = [...this.packs.values()].find((p) => p.code === input.code && p.market === input.market && p.currency === input.currency);
    const record: ZalfiePackRecord = { ...input, packId: existing?.packId ?? randomUUID(), updatedAt: new Date().toISOString() };
    this.packs.set(record.packId, record);
    return clone(record);
  }
}
