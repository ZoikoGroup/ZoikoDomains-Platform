import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PostgresZalfieEntitlementStore } from '../src/zalfie/entitlement-store-postgres.js';
import type { ZalfieEntitlementInput } from '../src/zalfie/entitlement-store.js';
import { seedZalfieNonProd } from '../src/zalfie/seed.js';
import { PostgresZalfieCatalogStore } from '../src/zalfie/store-postgres.js';
import { ZalfieCatalogService } from '../src/zalfie/catalog.js';

// Runs only against a throwaway database that already has every migration applied:
//   docker run -d --name zalfie-test-pg -e POSTGRES_PASSWORD=x -e POSTGRES_DB=zalfie_test -p 127.0.0.1:55432:5432 postgres:16
//   DATABASE_URL=postgres://postgres:x@127.0.0.1:55432/zalfie_test npm run migrate
//   ZALFIE_PG_TEST_URL=postgres://postgres:x@127.0.0.1:55432/zalfie_test npx vitest run tests/zalfie-postgres.test.ts
const PG_URL = process.env.ZALFIE_PG_TEST_URL;
let pool: pg.Pool;
beforeAll(() => {
  if (PG_URL) pool = new pg.Pool({ connectionString: PG_URL, max: 20 });
});
afterAll(async () => {
  await pool?.end();
});

const newDomain = async (tenantId: string, name = `pg-${randomUUID().slice(0, 8)}.com`) => {
  const r = await pool.query(
    `INSERT INTO domains (tenant_id, name_alabel, name_ulabel, lifecycle_state) VALUES ($1,$2,$2,'ACTIVE') RETURNING domain_id`,
    [tenantId, name],
  );
  return { domainId: String(r.rows[0].domain_id), name };
};

describe.skipIf(!PG_URL)('Zalfie stores on real Postgres', () => {
  it('catalog: seeds once, never duplicates, and serves only Preview and Site', async () => {
    const store = new PostgresZalfieCatalogStore(pool);
    await seedZalfieNonProd(store, 'test');
    const n = (await store.listPlans()).length;
    await seedZalfieNonProd(store, 'test');
    expect(await store.listPlans()).toHaveLength(n);
    const { plans } = await new ZalfieCatalogService(store).getCatalog();
    expect([...new Set(plans.map((p) => p.sku))].sort()).toEqual(['preview', 'site']);
    expect(plans.find((p) => p.sku === 'site' && p.term === 'annual')).toMatchObject({ priceMinor: 14388, monthlyEquivalentMinor: 1199, annualSavingsPercent: 20 });
  });

  it('catalog: keeps a before/after history of plan changes', async () => {
    const store = new PostgresZalfieCatalogStore(pool);
    const catalog = new ZalfieCatalogService(store);
    const version = 100 + Math.floor(Math.random() * 100000);
    const base = { sku: 'site', version, market: 'US', currency: 'USD', term: 'monthly', priceMinor: 1999, monthlyEquivalentMinor: 1999, taxClass: 'digital_service', releaseGate: 'R2', unitsPerMonth: 40, setupGenerations: 1, siteLimit: 1, hostingQuota: {}, features: ['a'] as string[], effectiveFrom: null, effectiveTo: null } as const;
    const draft = await catalog.savePlan('finance@zoiko.test', { ...base, status: 'draft' });
    await catalog.savePlan('finance@zoiko.test', { ...base, status: 'active' });
    const history = await catalog.listPlanHistory(draft.planId);
    expect(history.map((h) => h.action)).toEqual(['CREATED', 'STATUS_draft_TO_active']);
    expect(history[1]!.after!.approvedBy).toBe('finance@zoiko.test');
    await expect(catalog.savePlan('x', { ...base, priceMinor: 1, monthlyEquivalentMinor: 1, status: 'active' })).rejects.toMatchObject({ code: 'ZALFIE_PLAN_LOCKED' });
  });

  it('trial: twelve simultaneous starts for one name make exactly one trial, whoever asks', async () => {
    const store = new PostgresZalfieEntitlementStore(pool);
    const name = `trial-${randomUUID().slice(0, 8)}.com`;
    const a = await newDomain('pg-tenant-a', name);
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        store.startTrial({ domainName: i % 2 ? name.toUpperCase() : name, domainId: a.domainId, tenantId: i % 3 ? 'pg-tenant-a' : 'pg-tenant-b', startedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 86400000).toISOString() }),
      ),
    );
    expect(results.filter((r) => r.created)).toHaveLength(1);
    const owner = results.find((r) => r.created)!.trial.tenantId;
    expect(new Set(results.map((r) => r.trial.tenantId))).toEqual(new Set([owner])); // everyone sees the same trial
  });

  it('trial: survives the domain record being released and registered again under a new id', async () => {
    const store = new PostgresZalfieEntitlementStore(pool);
    const first = await newDomain('pg-tenant-a');
    await store.startTrial({ domainName: first.name, domainId: first.domainId, tenantId: 'pg-tenant-a', startedAt: new Date().toISOString(), expiresAt: new Date().toISOString() });
    await pool.query(`UPDATE domains SET lifecycle_state = 'RELEASED' WHERE domain_id = $1`, [first.domainId]);
    const again = await newDomain('pg-tenant-b', first.name);
    const r = await store.startTrial({ domainName: first.name, domainId: again.domainId, tenantId: 'pg-tenant-b', startedAt: new Date().toISOString(), expiresAt: new Date().toISOString() });
    expect(r.created).toBe(false);
    expect(r.trial.tenantId).toBe('pg-tenant-a');
  });

  it('entitlements: one per domain, another account cannot take it over, refresh list skips free sites', async () => {
    const store = new PostgresZalfieEntitlementStore(pool);
    const t = `pg-tenant-${randomUUID().slice(0, 6)}`;
    const d = await newDomain(t);
    const input = (over: Partial<ZalfieEntitlementInput> = {}): ZalfieEntitlementInput => ({
      tenantId: t, domainId: d.domainId, planSku: 'site', planVersion: 1, term: 'annual', status: 'active', source: 'purchase', bundleSku: null,
      periodStart: '2026-12-01T00:00:00Z', periodEnd: '2027-12-01T00:00:00Z', graceUntil: null, nextCreditRefreshAt: '2026-12-01T00:00:00Z',
      cancelAtPeriodEnd: false, exportUntil: null, ...over,
    });
    const first = await store.upsertEntitlement(input());
    const second = await store.upsertEntitlement(input({ status: 'grace' }));
    expect(second.entitlementId).toBe(first.entitlementId);
    await expect(store.upsertEntitlement(input({ tenantId: 'someone-else' }))).rejects.toThrow(/another account/);
    expect(await store.getEntitlementByDomain('someone-else', d.domainId)).toBeNull();
    await store.upsertEntitlement(input({ status: 'active' }));
    const due = await store.listDueForCreditRefresh(new Date('2026-12-23T00:00:00Z'), 1000);
    expect(due.some((e) => e.entitlementId === first.entitlementId)).toBe(true);
    const free = await newDomain(t);
    await store.upsertEntitlement(input({ domainId: free.domainId, source: 'legacy_free', term: 'none' }));
    const due2 = await store.listDueForCreditRefresh(new Date('2026-12-23T00:00:00Z'), 1000);
    expect(due2.some((e) => e.domainId === free.domainId)).toBe(false);
  });

  it('trial: counts previews started from one hashed address in a time window, and stores no raw address', async () => {
    const store = new PostgresZalfieEntitlementStore(pool);
    const hash = randomUUID().replace(/-/g, '').padEnd(64, '0');
    const now = Date.now();
    for (const minutesAgo of [10, 60, 60 * 30]) {
      const d = await newDomain('pg-tenant-ip');
      await store.startTrial({ domainName: d.name, domainId: d.domainId, tenantId: 'pg-tenant-ip', startedAt: new Date(now - minutesAgo * 60000).toISOString(), expiresAt: new Date(now + 86400000).toISOString(), startIpHash: hash });
    }
    expect(await store.countTrialsStartedByIp(hash, new Date(now - 24 * 3600 * 1000))).toBe(2); // the 30-hour-old one is outside the window
    expect(await store.countTrialsStartedByIp('f'.repeat(64), new Date(now - 24 * 3600 * 1000))).toBe(0);
    const cols = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'zalfie_trials'`);
    expect(cols.rows.map((r: { column_name: string }) => r.column_name)).not.toContain('start_ip');
  });

  it('startup check: finds live websites that are not yet marked as free legacy sites', async () => {
    const store = new PostgresZalfieEntitlementStore(pool);
    const t = `pg-tenant-${randomUUID().slice(0, 6)}`;
    const before = await store.countPublishedSitesWithoutEntitlement();
    const live = await newDomain(t);
    const content = JSON.stringify({ headline: 'x' });
    await pool.query(`INSERT INTO domain_starter_pages (domain_id, tenant_id, draft, published) VALUES ($1,$2,$3::jsonb,$3::jsonb)`, [live.domainId, t, content]);
    expect(await store.countPublishedSitesWithoutEntitlement()).toBe(before + 1);
    await store.backfillLegacyFree();
    expect(await store.countPublishedSitesWithoutEntitlement()).toBe(0);
  });

  it('backfill: marks published websites as legacy_free, only once, and leaves drafts alone', async () => {
    const store = new PostgresZalfieEntitlementStore(pool);
    const t = `pg-tenant-${randomUUID().slice(0, 6)}`;
    const live = await newDomain(t);
    const draftOnly = await newDomain(t);
    const content = JSON.stringify({ headline: 'x' });
    await pool.query(`INSERT INTO domain_starter_pages (domain_id, tenant_id, draft, published) VALUES ($1,$2,$3::jsonb,$3::jsonb)`, [live.domainId, t, content]);
    await pool.query(`INSERT INTO domain_starter_pages (domain_id, tenant_id, draft) VALUES ($1,$2,$3::jsonb)`, [draftOnly.domainId, t, content]);
    expect(await store.backfillLegacyFree()).toBeGreaterThanOrEqual(1);
    expect(await store.getEntitlementByDomain(t, live.domainId)).toMatchObject({ source: 'legacy_free', status: 'active', term: 'none' });
    expect(await store.getEntitlementByDomain(t, draftOnly.domainId)).toBeNull();
    expect(await store.backfillLegacyFree()).toBe(0);
  });
});
