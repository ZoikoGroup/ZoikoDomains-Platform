// Non-production sample catalog taken from the proposed price book in ZD-ZAL-COM-001 (V1.0).
// These are PROPOSED values for testing only. Live prices need Finance and Founder approval.
import type { ZalfieCatalogStore, ZalfieGate, ZalfiePlanInput, ZalfiePlanStatus, ZalfieSku } from './store.js';

const SEED_ACTOR = 'seed:nonprod';
/** Placeholder until SRE supplies certified hosting quotas. */
const HOSTING_PLACEHOLDER = { placeholder: true, note: 'Awaiting certified quotas from SRE' };

interface PlanSpec {
  sku: ZalfieSku;
  gate: ZalfieGate;
  status: ZalfiePlanStatus;
  /** Monthly price and the annual-equivalent monthly price, in cents. Null = not priced. */
  monthly: number | null;
  annualEquivalent: number | null;
  units: number;
  setup: number;
  sites: number;
  features: string[];
}

const PLAN_SPECS: PlanSpec[] = [
  {
    sku: 'preview', gate: 'R2', status: 'active', monthly: 0, annualEquivalent: null, units: 0, setup: 0, sites: 0,
    features: ['1 private homepage', 'Up to 2 scoped refinements, one time', '30-day access', 'No live hosting'],
  },
  {
    sku: 'site', gate: 'R2', status: 'active', monthly: 1499, annualEquivalent: 1199, units: 40, setup: 1, sites: 1,
    features: ['1 published site', 'Managed hosting', 'Custom domain connection', 'Secure forms', 'Versioning and export', 'Basic insights'],
  },
  {
    sku: 'business', gate: 'R3', status: 'draft', monthly: 2999, annualEquivalent: 2499, units: 120, setup: 1, sites: 1,
    features: ['Everything in Site', 'Certified inbox', 'Bookings', 'Front desk and growth tools'],
  },
  {
    sku: 'commerce', gate: 'R3', status: 'draft', monthly: 4999, annualEquivalent: 3999, units: 200, setup: 1, sites: 1,
    features: ['Everything in Business', 'Catalog and checkout', 'Orders', 'Members and subscriptions (subject to certification)'],
  },
  {
    sku: 'agency', gate: 'R4', status: 'draft', monthly: 11999, annualEquivalent: 9999, units: 600, setup: 10, sites: 10,
    features: ['Up to 10 sites', 'Pooled credits', 'Client permissions and handover', 'Approvals and libraries'],
  },
];

export function seedPlanInputs(): ZalfiePlanInput[] {
  const out: ZalfiePlanInput[] = [];
  for (const s of PLAN_SPECS) {
    const base = {
      sku: s.sku, version: 1, market: 'US', currency: 'USD', taxClass: 'digital_service',
      releaseGate: s.gate, unitsPerMonth: s.units, setupGenerations: s.setup, siteLimit: s.sites,
      hostingQuota: HOSTING_PLACEHOLDER, features: s.features, status: s.status,
      effectiveFrom: null, effectiveTo: null,
    } as const;
    if (s.sku === 'preview') {
      out.push({ ...base, term: 'none', priceMinor: 0, monthlyEquivalentMinor: 0 });
      continue;
    }
    out.push({ ...base, term: 'monthly', priceMinor: s.monthly!, monthlyEquivalentMinor: s.monthly! });
    out.push({ ...base, term: 'annual', priceMinor: s.annualEquivalent! * 12, monthlyEquivalentMinor: s.annualEquivalent! });
  }
  // Applications (R5) has no price book yet: a placeholder row that can never be sold.
  out.push({
    sku: 'app', version: 1, market: 'US', currency: 'USD', term: 'monthly', priceMinor: 0, monthlyEquivalentMinor: 0,
    taxClass: 'digital_service', releaseGate: 'R5', unitsPerMonth: 0, setupGenerations: 0, siteLimit: 0,
    hostingQuota: {}, features: [], status: 'draft', effectiveFrom: null, effectiveTo: null,
  });
  return out;
}

/** Writes the sample catalog. Refuses to run in production. Safe to run more than once. */
export async function seedZalfieNonProd(store: ZalfieCatalogStore, nodeEnv: string): Promise<{ plans: number }> {
  if (nodeEnv === 'production') {
    throw new Error('Refusing to seed the Zalfie sample catalog in production. Live prices must be approved and entered by Finance.');
  }
  const plans = seedPlanInputs();
  for (const p of plans) {
    const saved = await store.upsertPlan({ ...p, approvedBy: p.status === 'active' ? SEED_ACTOR : null, approvedAt: p.status === 'active' ? new Date().toISOString() : null });
    await store.appendPlanAudit({ planId: saved.planId, actor: SEED_ACTOR, action: 'SEEDED', before: null, after: saved });
  }
  // Illustrative only. 43 = $0.86 full generation / $0.02 per standard unit (memo section 03); recalibrate after workload tests.
  await store.upsertCreditCost({ action: 'standard_edit', units: 1, description: 'One standard scoped edit', status: 'draft', updatedBy: SEED_ACTOR });
  await store.upsertCreditCost({ action: 'full_generation', units: 43, description: 'Full site generation (illustrative)', status: 'draft', updatedBy: SEED_ACTOR });
  for (const [code, units, price] of [['pack_50', 50, 499], ['pack_150', 150, 1299], ['pack_500', 500, 3999]] as const) {
    await store.upsertPack({ code, market: 'US', currency: 'USD', units, priceMinor: price, validityMonths: 12, status: 'proposed', updatedBy: SEED_ACTOR });
  }
  return { plans: plans.length };
}
