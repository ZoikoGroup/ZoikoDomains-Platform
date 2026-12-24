// Stage 7 on real Postgres. Runs only when ZALFIE_PG_TEST_URL points at a throwaway database with every migration applied
// (see zalfie-postgres.test.ts).
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PostgresZalfieChargeStore } from '../src/zalfie/billing-store-postgres.js';
import { PostgresZalfieControlsStore } from '../src/zalfie/controls-store-postgres.js';
import { PostgresZalfieCreditStore } from '../src/zalfie/credit-store-postgres.js';
import { PostgresZalfieEntitlementStore } from '../src/zalfie/entitlement-store-postgres.js';
import { controlsStoreContract } from './helpers/controls-contract.js';

const PG_URL = process.env.ZALFIE_PG_TEST_URL;
let pool: pg.Pool;
beforeAll(() => {
  if (PG_URL) pool = new pg.Pool({ connectionString: PG_URL, max: 20 });
});
afterAll(async () => {
  await pool?.end();
});

const newDomain = async (tenantId: string, name = `pg-${randomUUID().slice(0, 8)}.com`) => {
  const r = await pool.query(`INSERT INTO domains (tenant_id, name_alabel, name_ulabel, lifecycle_state) VALUES ($1,$2,$2,'ACTIVE') RETURNING domain_id`, [tenantId, name]);
  return { domainId: String(r.rows[0].domain_id), name };
};
const DAY = 86_400_000;

describe.skipIf(!PG_URL)('Zalfie controls store on real Postgres', () => {
  controlsStoreContract(() => new PostgresZalfieControlsStore(pool));

  it('the database itself refuses a change approved by the person who asked for it', async () => {
    const store = new PostgresZalfieControlsStore(pool);
    const r = await store.createRequest({ kind: 'plan', summary: 's', payload: {}, requestedBy: 'a@x.test' });
    await expect(pool.query(`UPDATE zalfie_change_requests SET status = 'approved', decided_by = 'a@x.test' WHERE request_id = $1`, [r.requestId])).rejects.toThrow();
    await expect(store.decideRequest(r.requestId, 'approved', 'a@x.test', null)).rejects.toThrow();
    expect((await store.getRequest(r.requestId))!.status).toBe('pending');
  });

  it('twenty simultaneous approvals of one request: exactly one wins', async () => {
    const store = new PostgresZalfieControlsStore(pool);
    const r = await store.createRequest({ kind: 'credit_cost', summary: 's', payload: {}, requestedBy: 'a@x.test' });
    const out = await Promise.all(Array.from({ length: 20 }, (_, i) => store.decideRequest(r.requestId, 'approved', `b${i}@x.test`, null)));
    expect(out.filter(Boolean)).toHaveLength(1);
  });

  it('twenty simultaneous identical flags make one', async () => {
    const store = new PostgresZalfieControlsStore(pool);
    const key = randomUUID();
    const out = await Promise.all(Array.from({ length: 20 }, () => store.addFlag({ kind: 'trial_budget', subject: 's', dedupeKey: key, detail: {} })));
    expect(out.filter((o) => o.created)).toHaveLength(1);
    expect(new Set(out.map((o) => o.flag.flagId)).size).toBe(1);
  });

  it('credit store: free-preview jobs are marked and summed by day, other jobs are not counted as free-preview', async () => {
    const credits = new PostgresZalfieCreditStore(pool);
    const tenant = `t-${randomUUID()}`;
    const { domainId } = await newDomain(tenant);
    const now = new Date();
    await credits.grant({ tenantId: tenant, domainId, kind: 'trial', units: 100, expiresAt: new Date(now.getTime() + DAY).toISOString(), grantKey: `g-${randomUUID()}` });
    const a = await credits.reserve({ tenantId: tenant, domainId, idempotencyKey: randomUUID(), action: 'full_generation', units: 43, now, trial: true });
    const b = await credits.reserve({ tenantId: tenant, domainId, idempotencyKey: randomUUID(), action: 'standard_edit', units: 1, now });
    if (a.kind !== 'reserved' || b.kind !== 'reserved') throw new Error('expected holds');
    expect(a.job.trial).toBe(true);
    expect(b.job.trial).toBe(false);
    await credits.settle(a.job.jobId, 43, 7_000, now);
    await credits.settle(b.job.jobId, 1, 3_000, now);
    // A window far in the past and future holds only this test's rows from other test files, so use a window around now and compare deltas.
    const from = new Date(now.getTime() - 60_000), to = new Date(now.getTime() + 60_000);
    const all = await credits.sumVendorCostMicros(from, to, false);
    const trial = await credits.sumVendorCostMicros(from, to, true);
    expect(all).toBeGreaterThanOrEqual(10_000);
    expect(trial).toBeGreaterThanOrEqual(7_000);
    expect(all - trial).toBeGreaterThanOrEqual(3_000);
    expect(await credits.sumVendorCostMicros(new Date(now.getTime() + DAY), new Date(now.getTime() + 2 * DAY), false)).toBe(0);
  });

  it('entitlement store: finds expired unbought previews once, skips bought ones, and counts the funnel', async () => {
    const ents = new PostgresZalfieEntitlementStore(pool);
    const tenant = `t-${randomUUID()}`;
    const now = new Date();
    const started = new Date(now.getTime() - 200 * DAY).toISOString();
    const expired = new Date(now.getTime() - 170 * DAY).toISOString();
    const gone = await newDomain(tenant);
    const bought = await newDomain(tenant);
    const t1 = await ents.startTrial({ domainName: gone.name, domainId: gone.domainId, tenantId: tenant, startedAt: started, expiresAt: expired });
    await ents.startTrial({ domainName: bought.name, domainId: bought.domainId, tenantId: tenant, startedAt: started, expiresAt: expired });
    await ents.upsertEntitlement({
      tenantId: tenant, domainId: bought.domainId, planSku: 'site', planVersion: 1, term: 'monthly', status: 'active', source: 'purchase', bundleSku: null,
      periodStart: started, periodEnd: new Date(now.getTime() + DAY).toISOString(), graceUntil: null, nextCreditRefreshAt: null, cancelAtPeriodEnd: false, exportUntil: null,
    });
    const cutoff = new Date(now.getTime() - 90 * DAY);
    const due = (await ents.listUnconvertedTrialsExpiredBefore(cutoff, 5000)).filter((t) => t.tenantId === tenant);
    expect(due.map((t) => t.domainName)).toEqual([gone.name]);
    await ents.markTrialPurged(t1.trial.trialId, now);
    expect((await ents.listUnconvertedTrialsExpiredBefore(cutoff, 5000)).filter((t) => t.tenantId === tenant)).toHaveLength(0);
    expect((await ents.getTrialByDomainName(gone.name))!.draftPurgedAt).not.toBeNull();

    const funnel = await ents.getTrialFunnel(new Date(now.getTime() - 300 * DAY), new Date(now.getTime() - 100 * DAY), now);
    expect(funnel.started).toBeGreaterThanOrEqual(2);
    expect(funnel.converted).toBeGreaterThanOrEqual(1);
    expect(funnel.converted).toBeLessThanOrEqual(funnel.started);
    expect((await ents.listPurchaseEntitlements(100000)).some((e) => e.domainId === bought.domainId)).toBe(true);
  });

  it('chargebacks: a charge can be marked CHARGEBACK and found by its payment, and a dispute is kept and updated', async () => {
    const charges = new PostgresZalfieChargeStore(pool);
    const store = new PostgresZalfieControlsStore(pool);
    const tenant = `t-${randomUUID()}`;
    const { domainId } = await newDomain(tenant);
    const intent = `pi_${randomUUID()}`;
    const { charge } = await charges.createCharge({
      tenantId: tenant, domainId, kind: 'PURCHASE', planSku: 'site', planVersion: 1, term: 'monthly', planSnapshot: {} as never,
      periodStart: new Date().toISOString(), periodEnd: new Date(Date.now() + 30 * DAY).toISOString(), subtotalMinor: 1499, currency: 'USD',
      prorationCreditMinor: 0, status: 'PAID', paymentIntentId: intent, failureReason: null, idempotencyKey: randomUUID(), consentAt: null,
    });
    expect((await charges.getChargeByIntent(intent))!.chargeId).toBe(charge.chargeId);
    expect(await charges.getChargeByIntent(`pi_${randomUUID()}`)).toBeNull();

    const id = `dp_${randomUUID()}`;
    const opened = await store.upsertDispute({ disputeId: id, chargeId: charge.chargeId, tenantId: tenant, amountMinor: 1499, currency: 'usd', reason: 'fraudulent', status: 'needs_response', evidenceDueBy: null, outcome: null });
    expect(opened).toMatchObject({ outcome: null, closedAt: null });
    const lost = await store.upsertDispute({ disputeId: id, chargeId: charge.chargeId, tenantId: tenant, amountMinor: 1499, currency: 'usd', reason: 'fraudulent', status: 'lost', evidenceDueBy: null, outcome: 'lost', closedAt: new Date().toISOString() });
    expect(lost).toMatchObject({ outcome: 'lost', status: 'lost' });
    expect(lost.closedAt).not.toBeNull();
    // A later update that carries no outcome does not erase it.
    const later = await store.upsertDispute({ disputeId: id, chargeId: charge.chargeId, tenantId: tenant, amountMinor: 1499, currency: 'usd', reason: 'fraudulent', status: 'lost', evidenceDueBy: null, outcome: null });
    expect(later.outcome).toBe('lost');

    const marked = await charges.transition(charge.chargeId, ['PAID'], 'CHARGEBACK', { failureReason: 'lost' });
    expect(marked).toMatchObject({ status: 'CHARGEBACK' });
    expect(marked!.refundedAt).not.toBeNull();
    expect(await charges.transition(charge.chargeId, ['PAID'], 'CHARGEBACK')).toBeNull(); // only once
    expect((await charges.listChargesSince(new Date(Date.now() - DAY), 100000)).some((c) => c.chargeId === charge.chargeId)).toBe(true);
  });
});
