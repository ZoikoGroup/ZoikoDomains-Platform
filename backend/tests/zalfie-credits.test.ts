import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryZalfieCreditStore, type ZalfieCreditStore } from '../src/zalfie/credit-store.js';
import { PostgresZalfieCreditStore } from '../src/zalfie/credit-store-postgres.js';
import { MemoryZalfieEntitlementStore } from '../src/zalfie/entitlement-store.js';
import { addMonthsUtc, ZalfieCreditJobs } from '../src/zalfie/credit-jobs.js';
import { seedZalfieNonProd } from '../src/zalfie/seed.js';
import { MemoryZalfieCatalogStore } from '../src/zalfie/store.js';

// The same checks run against the in-memory store AND a real Postgres. Postgres runs only when
// ZALFIE_PG_TEST_URL points at a throwaway database, for example:
//   docker run -d --name zalfie-test-pg -e POSTGRES_PASSWORD=x -e POSTGRES_DB=zalfie_test -p 127.0.0.1:55432:5432 postgres:16
//   ZALFIE_PG_TEST_URL=postgres://postgres:x@127.0.0.1:55432/zalfie_test npx vitest run tests/zalfie-credits.test.ts
const PG_URL = process.env.ZALFIE_PG_TEST_URL;
let pool: pg.Pool | undefined;
beforeAll(async () => {
  if (!PG_URL) return;
  pool = new pg.Pool({ connectionString: PG_URL, max: 30 });
  const sql = readFileSync(resolve(__dirname, '../../database/migrations/080_zalfie_credit_ledger.sql'), 'utf8');
  await pool.query(sql);
});
afterAll(async () => {
  await pool?.end();
});

let seq = 0;
const NOW = new Date('2026-12-23T10:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const uid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
const tenant = () => `tenant-${Math.random().toString(36).slice(2)}-${++seq}`;

type Factory = { name: string; make: () => ZalfieCreditStore; enabled: boolean };
const factories: Factory[] = [
  { name: 'memory', make: () => new MemoryZalfieCreditStore(), enabled: true },
  { name: 'postgres', make: () => new PostgresZalfieCreditStore(pool!), enabled: Boolean(PG_URL) },
];

for (const f of factories) {
  describe.skipIf(!f.enabled)(`credit ledger (${f.name})`, () => {
    const setup = async (grants: Array<{ kind: 'trial' | 'plan' | 'pack'; units: number; expiresAt?: string | null }>) => {
      const store = f.make();
      const t = tenant();
      const d = uid();
      for (const g of grants) {
        await store.grant({ tenantId: t, domainId: g.kind === 'pack' ? null : d, kind: g.kind, units: g.units, expiresAt: g.expiresAt ?? null, grantKey: null });
      }
      return { store, t, d };
    };
    const reserve = (s: ZalfieCreditStore, t: string, d: string, units: number, key: string, now = NOW) =>
      s.reserve({ tenantId: t, domainId: d, idempotencyKey: key, action: 'standard_edit', units, now });

    it('spends trial credits first, then plan, then the pack that expires soonest', async () => {
      const { store, t, d } = await setup([
        { kind: 'pack', units: 10, expiresAt: new Date(NOW.getTime() + 300 * DAY).toISOString() },
        { kind: 'pack', units: 10, expiresAt: new Date(NOW.getTime() + 100 * DAY).toISOString() },
        { kind: 'plan', units: 10, expiresAt: new Date(NOW.getTime() + 20 * DAY).toISOString() },
        { kind: 'trial', units: 5, expiresAt: new Date(NOW.getTime() + 20 * DAY).toISOString() },
      ]);
      const out = await reserve(store, t, d, 18, 'job-key-1');
      expect(out.kind).toBe('reserved');
      await store.settle((out as { job: { jobId: string } }).job.jobId, 18, 0, NOW);
      const bal = await store.getBalance(t, d, NOW);
      expect(bal).toMatchObject({ trial: 0, plan: 0, pack: 17 }); // 5 trial + 10 plan + 3 from a pack
      // The 3 came from the pack that expires in 100 days. After it expires, the 300-day pack is still full.
      const day150 = new Date(NOW.getTime() + 150 * DAY);
      expect((await store.getBalance(t, d, day150)).pack).toBe(10);
    });

    it('refuses when the balance is too small, and takes nothing', async () => {
      const { store, t, d } = await setup([{ kind: 'plan', units: 5 }]);
      const out = await reserve(store, t, d, 6, 'job-key-1');
      expect(out).toEqual({ kind: 'insufficient', available: 5 });
      expect((await store.getBalance(t, d, NOW)).total).toBe(5);
      // the refused key leaves no trace, so a smaller request with the same key can still go ahead
      expect((await reserve(store, t, d, 5, 'job-key-1')).kind).toBe('reserved');
    });

    it('charges once and gives back the unused part; settling twice changes nothing', async () => {
      const { store, t, d } = await setup([{ kind: 'plan', units: 10 }]);
      const job = ((await reserve(store, t, d, 8, 'job-key-1')) as { job: { jobId: string } }).job;
      expect((await store.getBalance(t, d, NOW)).total).toBe(2);
      const a = await store.settle(job.jobId, 3, 12_345, NOW);
      const b = await store.settle(job.jobId, 8, 99, NOW);
      expect(a).toMatchObject({ status: 'settled', unitsSettled: 3, unitsReleased: 5, vendorCostMicros: 12_345 });
      expect(b.unitsSettled).toBe(3);
      expect((await store.getBalance(t, d, NOW)).total).toBe(7);
    });

    it('never charges more than was reserved', async () => {
      const { store, t, d } = await setup([{ kind: 'plan', units: 10 }]);
      const job = ((await reserve(store, t, d, 4, 'job-key-1')) as { job: { jobId: string } }).job;
      const done = await store.settle(job.jobId, 999, 0, NOW);
      expect(done.unitsSettled).toBe(4);
      expect((await store.getBalance(t, d, NOW)).total).toBe(6);
    });

    it('charges nothing on release, records the supplier cost, and a release after settle does nothing', async () => {
      const { store, t, d } = await setup([{ kind: 'trial', units: 3 }, { kind: 'plan', units: 10 }]);
      const job = ((await reserve(store, t, d, 6, 'job-key-1')) as { job: { jobId: string } }).job;
      const rel = await store.release(job.jobId, 'ai_failed', 4_200, NOW);
      expect(rel).toMatchObject({ status: 'released', unitsReleased: 6, unitsSettled: 0, vendorCostMicros: 4_200, reason: 'ai_failed' });
      expect(await store.getBalance(t, d, NOW)).toMatchObject({ trial: 3, plan: 10, total: 13 });
      const again = await store.release(job.jobId, 'ai_failed', 0, NOW);
      expect(again.vendorCostMicros).toBe(4_200);
      const second = ((await reserve(store, t, d, 2, 'job-key-2')) as { job: { jobId: string } }).job;
      await store.settle(second.jobId, 2, 0, NOW);
      await store.release(second.jobId, 'late', 0, NOW);
      expect((await store.getBalance(t, d, NOW)).total).toBe(11);
    });

    it('charges a request key only once, however many arrive together', async () => {
      const { store, t, d } = await setup([{ kind: 'plan', units: 100 }]);
      const results = await Promise.all(Array.from({ length: 20 }, () => reserve(store, t, d, 5, 'same-key-for-all')));
      expect(results.filter((r) => r.kind === 'reserved')).toHaveLength(1);
      expect(results.filter((r) => r.kind === 'replay')).toHaveLength(19);
      expect((await store.getBalance(t, d, NOW)).total).toBe(95);
    });

    it('never goes below zero: 50 simultaneous requests against 10 credits get exactly 10', async () => {
      const { store, t, d } = await setup([{ kind: 'plan', units: 10 }]);
      const results = await Promise.all(Array.from({ length: 50 }, (_, i) => reserve(store, t, d, 1, `burst-key-${i}`)));
      expect(results.filter((r) => r.kind === 'reserved')).toHaveLength(10);
      expect(results.filter((r) => r.kind === 'insufficient')).toHaveLength(40);
      expect((await store.getBalance(t, d, NOW)).total).toBe(0);
    });

    it('keeps the books right when requests are settled and released at the same time', async () => {
      const { store, t, d } = await setup([{ kind: 'trial', units: 4 }, { kind: 'plan', units: 30 }]);
      const jobs: string[] = [];
      for (let i = 0; i < 12; i++) jobs.push(((await reserve(store, t, d, 2, `mix-key-${i}`)) as { job: { jobId: string } }).job.jobId);
      await Promise.all(
        jobs.flatMap((id, i) => [
          i % 2 === 0 ? store.settle(id, 2, 0, NOW) : store.release(id, 'ai_failed', 0, NOW),
          // a second, conflicting call for the same job must not double anything
          i % 2 === 0 ? store.release(id, 'conflict', 0, NOW) : store.settle(id, 2, 0, NOW),
        ]),
      );
      const bal = await store.getBalance(t, d, NOW);
      const all = await Promise.all(jobs.map((id) => store.getJob(id)));
      const charged = all.reduce((n, j) => n + j!.unitsSettled, 0);
      expect(all.every((j) => j!.status !== 'reserved')).toBe(true);
      expect(bal.total + charged).toBe(34); // every credit is either still there or was charged: none lost, none invented
    });

    it('does not let one customer spend another customer\'s credits, or another site\'s', async () => {
      const { store, t, d } = await setup([{ kind: 'plan', units: 10 }, { kind: 'pack', units: 5 }]);
      expect((await reserve(store, tenant(), d, 1, 'job-key-1')).kind).toBe('insufficient');
      expect((await reserve(store, t, uid(), 6, 'job-key-2')).kind).toBe('insufficient'); // plan credits belong to one site
      expect((await reserve(store, t, uid(), 5, 'job-key-3')).kind).toBe('reserved'); // pack credits work on any of the customer's sites
    });

    it('ignores expired credits, which is how "no rollover" works', async () => {
      const { store, t, d } = await setup([{ kind: 'plan', units: 10, expiresAt: new Date(NOW.getTime() + DAY).toISOString() }]);
      expect((await store.getBalance(t, d, NOW)).total).toBe(10);
      const later = new Date(NOW.getTime() + 2 * DAY);
      expect((await store.getBalance(t, d, later)).total).toBe(0);
      expect((await reserve(store, t, d, 1, 'job-key-1', later)).kind).toBe('insufficient');
    });

    it('a grant with the same key never adds twice', async () => {
      const store = f.make();
      const t = tenant();
      const d = uid();
      const key = `grant-${t}`;
      const a = await store.grant({ tenantId: t, domainId: d, kind: 'plan', units: 10, expiresAt: null, grantKey: key });
      const b = await store.grant({ tenantId: t, domainId: d, kind: 'plan', units: 10, expiresAt: null, grantKey: key });
      expect([a.created, b.created]).toEqual([true, false]);
      expect((await store.getBalance(t, d, NOW)).total).toBe(10);
    });

    it('stops a site at its job limit, counts only jobs that were not given back, and is exact under a burst', async () => {
      const { store, t, d } = await setup([{ kind: 'trial', units: 100 }]);
      const limited = (key: string) =>
        store.reserve({ tenantId: t, domainId: d, idempotencyKey: key, action: 'full_generation', units: 1, now: NOW, limit: { action: 'full_generation', max: 1 } });
      const first = await limited('limit-key-1');
      expect(first.kind).toBe('reserved');
      expect(await limited('limit-key-2')).toEqual({ kind: 'limit_reached', used: 1 });
      // a job that was given back does not count, so the slot is free again
      await store.release((first as { job: { jobId: string } }).job.jobId, 'ai_failed', 0, NOW);
      const retry = await limited('limit-key-3');
      expect(retry.kind).toBe('reserved');
      await store.settle((retry as { job: { jobId: string } }).job.jobId, 1, 0, NOW);
      // a charged job does count
      expect((await limited('limit-key-4')).kind).toBe('limit_reached');
      // other kinds of job are not held back by this limit
      expect((await reserve(store, t, d, 1, 'edit-key-1')).kind).toBe('reserved');
      // and the credits were not touched by the refused requests
      expect((await store.getBalance(t, d, NOW)).total).toBe(98);
    });

    it('lets exactly one of many simultaneous requests through a limit of one', async () => {
      const { store, t, d } = await setup([{ kind: 'trial', units: 100 }]);
      const results = await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          store.reserve({ tenantId: t, domainId: d, idempotencyKey: `race-key-${i}`, action: 'standard_edit', units: 1, now: NOW, limit: { action: 'standard_edit', max: 2 } }),
        ),
      );
      expect(results.filter((r) => r.kind === 'reserved')).toHaveLength(2);
      expect(results.filter((r) => r.kind === 'limit_reached')).toHaveLength(10);
      expect((await store.getBalance(t, d, NOW)).total).toBe(98);
    });

    it('adds up what the AI supplier cost for a site, failed attempts included', async () => {
      const { store, t, d } = await setup([{ kind: 'plan', units: 10 }]);
      const a = ((await reserve(store, t, d, 1, 'cost-key-1')) as { job: { jobId: string } }).job;
      const b = ((await reserve(store, t, d, 1, 'cost-key-2')) as { job: { jobId: string } }).job;
      await store.settle(a.jobId, 1, 40_000, NOW);
      await store.release(b.jobId, 'ai_failed', 25_000, NOW);
      expect(await store.getVendorCostMicros(t, d)).toBe(65_000);
      expect(await store.getVendorCostMicros(tenant(), d)).toBe(0); // another customer's number is separate
    });

    it('lists requests that have held credits too long', async () => {
      const { store, t, d } = await setup([{ kind: 'plan', units: 10 }]);
      await reserve(store, t, d, 1, 'job-key-1', new Date(NOW.getTime() - 30 * 60 * 1000));
      await reserve(store, t, d, 1, 'job-key-2', NOW);
      const stale = await store.listStaleReserved(new Date(NOW.getTime() - 10 * 60 * 1000), 50);
      expect(stale.filter((j) => j.tenantId === t).map((j) => j.idempotencyKey)).toEqual(['job-key-1']);
    });
  });
}

describe('addMonthsUtc', () => {
  it('keeps the day of the month, and clamps short months', () => {
    expect(addMonthsUtc(new Date('2026-01-31T00:00:00Z'), 1).toISOString()).toBe('2026-02-28T00:00:00.000Z');
    expect(addMonthsUtc(new Date('2026-01-31T00:00:00Z'), 2).toISOString()).toBe('2026-03-31T00:00:00.000Z');
    expect(addMonthsUtc(new Date('2026-11-15T00:00:00Z'), 3).toISOString()).toBe('2027-02-15T00:00:00.000Z');
  });
});

describe('monthly credit refresh and clean-up', () => {
  async function jobsHarness(startAt = NOW) {
    let now = startAt;
    const credits = new MemoryZalfieCreditStore();
    const ents = new MemoryZalfieEntitlementStore();
    const catalog = new MemoryZalfieCatalogStore();
    await seedZalfieNonProd(catalog, 'test');
    const jobs = new ZalfieCreditJobs(credits, ents, catalog, { now: () => now });
    const t = tenant();
    const d = uid();
    const subscribe = (over: Partial<Parameters<MemoryZalfieEntitlementStore['upsertEntitlement']>[0]> = {}) =>
      ents.upsertEntitlement({
        tenantId: t, domainId: d, planSku: 'site', planVersion: 1, term: 'annual', status: 'active', source: 'purchase', bundleSku: null,
        periodStart: startAt.toISOString(), periodEnd: new Date(startAt.getTime() + 365 * DAY).toISOString(), graceUntil: null,
        nextCreditRefreshAt: startAt.toISOString(), cancelAtPeriodEnd: false, exportUntil: null, ...over,
      });
    return { credits, ents, jobs, t, d, subscribe, setNow: (x: Date) => { now = x; } };
  }

  it('gives a paid site its 40 credits, and running it again the same day adds nothing', async () => {
    const h = await jobsHarness();
    await h.subscribe();
    expect(await h.jobs.refreshMonthlyCredits()).toBe(1);
    expect((await h.credits.getBalance(h.t, h.d, NOW)).plan).toBe(40);
    expect(await h.jobs.refreshMonthlyCredits()).toBe(0); // not due any more
    expect((await h.credits.getBalance(h.t, h.d, NOW)).plan).toBe(40);
  });

  it('is safe if the entitlement update is lost after the grant: the same period never grants twice', async () => {
    const h = await jobsHarness();
    const e = await h.subscribe();
    await h.jobs.refreshMonthlyCredits();
    await h.ents.upsertEntitlement({ ...e, nextCreditRefreshAt: NOW.toISOString() }); // pretend the update never happened
    await h.jobs.refreshMonthlyCredits();
    expect((await h.credits.getBalance(h.t, h.d, NOW)).plan).toBe(40);
  });

  it('does not roll unused credits over: next month starts at 40, not 80', async () => {
    const h = await jobsHarness();
    await h.subscribe();
    await h.jobs.refreshMonthlyCredits();
    const nextMonth = addMonthsUtc(NOW, 1);
    h.setNow(new Date(nextMonth.getTime() + 60_000));
    await h.jobs.refreshMonthlyCredits();
    expect((await h.credits.getBalance(h.t, h.d, new Date(nextMonth.getTime() + 60_000))).plan).toBe(40);
  });

  it('gives annual customers the same monthly allowance, and catches up after missed days with one month of credits', async () => {
    const h = await jobsHarness();
    await h.subscribe();
    await h.jobs.refreshMonthlyCredits();
    const later = new Date(addMonthsUtc(NOW, 3).getTime() + 5 * DAY); // the job did not run for three months
    h.setNow(later);
    expect(await h.jobs.refreshMonthlyCredits()).toBe(1);
    expect((await h.credits.getBalance(h.t, h.d, later)).plan).toBe(40);
  });

  it('stops giving credits at the end of the paid period, and skips grandfathered free sites', async () => {
    const h = await jobsHarness();
    await h.subscribe({ term: 'monthly', periodEnd: addMonthsUtc(NOW, 1).toISOString() });
    await h.jobs.refreshMonthlyCredits();
    const afterEnd = new Date(addMonthsUtc(NOW, 1).getTime() + DAY);
    h.setNow(afterEnd);
    expect(await h.jobs.refreshMonthlyCredits()).toBe(0);
    expect((await h.credits.getBalance(h.t, h.d, afterEnd)).total).toBe(0);

    const free = await jobsHarness();
    await free.subscribe({ source: 'legacy_free', term: 'none', periodStart: null, periodEnd: null });
    expect(await free.jobs.refreshMonthlyCredits()).toBe(0);
    expect((await free.credits.getBalance(free.t, free.d, NOW)).total).toBe(0);
  });

  it('gives back credits held by a request that crashed', async () => {
    const h = await jobsHarness();
    await h.credits.grant({ tenantId: h.t, domainId: h.d, kind: 'plan', units: 10, expiresAt: null, grantKey: null });
    await h.credits.reserve({ tenantId: h.t, domainId: h.d, idempotencyKey: 'crashed-request', action: 'standard_edit', units: 4, now: new Date(NOW.getTime() - 60 * 60 * 1000) });
    await h.credits.reserve({ tenantId: h.t, domainId: h.d, idempotencyKey: 'running-request', action: 'standard_edit', units: 2, now: NOW });
    expect((await h.credits.getBalance(h.t, h.d, NOW)).total).toBe(4);
    const summary = await h.jobs.run();
    expect(summary.staleReleased).toBe(1);
    expect((await h.credits.getBalance(h.t, h.d, NOW)).total).toBe(8); // the recent request keeps its hold
  });
});
