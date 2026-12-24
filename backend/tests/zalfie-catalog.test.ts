import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { MemoryStore } from '../src/store/memory.js';
import { annualSavingsPercent, ZalfieCatalogService } from '../src/zalfie/catalog.js';
import { seedPlanInputs, seedZalfieNonProd } from '../src/zalfie/seed.js';
import { MemoryZalfieCatalogStore, type ZalfiePlanInput } from '../src/zalfie/store.js';

async function seeded(opts: ConstructorParameters<typeof ZalfieCatalogService>[1] = {}) {
  const store = new MemoryZalfieCatalogStore();
  await seedZalfieNonProd(store, 'test');
  return { store, catalog: new ZalfieCatalogService(store, opts) };
}

const draftPlan = (over: Partial<ZalfiePlanInput> = {}): ZalfiePlanInput => ({
  sku: 'site', version: 2, market: 'US', currency: 'USD', term: 'monthly', priceMinor: 1599, monthlyEquivalentMinor: 1599,
  taxClass: 'digital_service', releaseGate: 'R2', unitsPerMonth: 40, setupGenerations: 1, siteLimit: 1,
  hostingQuota: {}, features: [], status: 'draft', effectiveFrom: null, effectiveTo: null, ...over,
});

describe('Zalfie catalog: what customers can see', () => {
  it('shows only Preview and Site while the other plans are drafts', async () => {
    const { catalog } = await seeded();
    const { plans } = await catalog.getCatalog();
    expect([...new Set(plans.map((p) => p.sku))].sort()).toEqual(['preview', 'site']);
  });

  it('never shows a draft or retired plan, even when its gate is open', async () => {
    const { catalog, store } = await seeded({ openGates: ['R2', 'R3', 'R4', 'R5'] });
    const { plans } = await catalog.getCatalog();
    expect(plans.some((p) => p.sku === 'business' || p.sku === 'agency' || p.sku === 'app')).toBe(false);
    await catalog.savePlan('finance@zoiko.test', draftPlan({ sku: 'site', version: 1, status: 'approved', term: 'monthly', priceMinor: 1499, monthlyEquivalentMinor: 1499 }));
    await catalog.savePlan('finance@zoiko.test', draftPlan({ sku: 'site', version: 1, status: 'retired', term: 'monthly', priceMinor: 1499, monthlyEquivalentMinor: 1499 }));
    const after = (await catalog.getCatalog()).plans.filter((p) => p.sku === 'site' && p.term === 'monthly');
    expect(after).toHaveLength(0);
    expect(await store.listPlans()).not.toHaveLength(0);
  });

  it('shows an approved plan on a closed gate as "coming soon" and not purchasable', async () => {
    const { catalog } = await seeded({ paidEnabled: true });
    await catalog.savePlan('finance@zoiko.test', draftPlan({ sku: 'business', version: 1, releaseGate: 'R3', status: 'approved', term: 'monthly', priceMinor: 2999, monthlyEquivalentMinor: 2999 }));
    const biz = (await catalog.getCatalog()).plans.find((p) => p.sku === 'business')!;
    expect(biz.comingSoon).toBe(true);
    expect(biz.purchasable).toBe(false);
  });

  it('is not purchasable while paid sales are switched off, and the preview is never purchasable', async () => {
    const off = (await (await seeded()).catalog.getCatalog()).plans;
    expect(off.every((p) => !p.purchasable)).toBe(true);
    const on = (await (await seeded({ paidEnabled: true })).catalog.getCatalog()).plans;
    expect(on.find((p) => p.sku === 'site' && p.term === 'annual')!.purchasable).toBe(true);
    expect(on.find((p) => p.sku === 'preview')!.purchasable).toBe(false);
  });

  it('exposes the memo prices for Site and Preview', async () => {
    const { plans } = await (await seeded()).catalog.getCatalog();
    const monthly = plans.find((p) => p.sku === 'site' && p.term === 'monthly')!;
    const annual = plans.find((p) => p.sku === 'site' && p.term === 'annual')!;
    expect(monthly.priceMinor).toBe(1499);
    expect(annual.priceMinor).toBe(14388);
    expect(annual.monthlyEquivalentMinor).toBe(1199);
    expect(annual.annualSavingsPercent).toBe(20);
    expect(monthly.unitsPerMonth).toBe(40);
    expect(plans.find((p) => p.sku === 'preview')!.priceMinor).toBe(0);
  });

  it('hides plans outside their effective dates', async () => {
    const t = new Date('2026-06-01T00:00:00Z');
    const { catalog } = await seeded({ now: () => t });
    await catalog.savePlan('finance@zoiko.test', draftPlan({ sku: 'site', version: 3, status: 'active', effectiveFrom: '2026-07-01T00:00:00Z', priceMinor: 1799, monthlyEquivalentMinor: 1799 }));
    const site = (await catalog.getCatalog()).plans.find((p) => p.sku === 'site' && p.term === 'monthly')!;
    expect(site.version).toBe(1);
  });

  it('shows packs only when packs are on and a pack is active', async () => {
    const { catalog, store } = await seeded({ packsEnabled: true });
    expect((await catalog.getCatalog()).packs).toHaveLength(0); // all seeded packs are only proposals
    await store.upsertPack({ code: 'pack_50', market: 'US', currency: 'USD', units: 50, priceMinor: 499, validityMonths: 12, status: 'active', updatedBy: 'finance' });
    expect((await catalog.getCatalog()).packs.map((p) => p.code)).toEqual(['pack_50']);
    const off = new ZalfieCatalogService(store, { packsEnabled: false });
    expect((await off.getCatalog()).packs).toHaveLength(0);
  });
});

describe('Zalfie catalog: savings are calculated, not typed', () => {
  it('matches the memo percentages', () => {
    expect(annualSavingsPercent(1499, 14388)).toBe(20.0); // Site
    expect(annualSavingsPercent(2999, 29988)).toBe(16.7); // Business
    expect(annualSavingsPercent(4999, 47988)).toBe(20.0); // Commerce
    expect(annualSavingsPercent(11999, 119988)).toBe(16.7); // Agency
  });

  it('compares an annual plan only with the monthly plan of the same version', async () => {
    const { catalog } = await seeded();
    // A newer monthly price must not change the savings shown on the older annual plan.
    await catalog.savePlan('finance@zoiko.test', draftPlan({ sku: 'site', version: 2, term: 'monthly', priceMinor: 1999, monthlyEquivalentMinor: 1999, status: 'active' }));
    const annual = (await catalog.getCatalog()).plans.find((p) => p.sku === 'site' && p.term === 'annual')!;
    expect(annual.version).toBe(1);
    expect(annual.annualSavingsPercent).toBe(20);
    // With no monthly plan of its own version, no savings figure is shown at all.
    await catalog.savePlan('finance@zoiko.test', draftPlan({ sku: 'site', version: 3, term: 'annual', priceMinor: 14400, monthlyEquivalentMinor: 1200, status: 'active' }));
    const v3 = (await catalog.getCatalog()).plans.find((p) => p.sku === 'site' && p.term === 'annual')!;
    expect(v3.version).toBe(3);
    expect(v3.annualSavingsPercent).toBeNull();
  });

  it('every seeded annual plan agrees with the memo once its plan is shown', async () => {
    const { catalog } = await seeded({ openGates: ['R2', 'R3', 'R4'] });
    for (const sku of ['business', 'commerce', 'agency'] as const) {
      for (const p of seedPlanInputs().filter((x) => x.sku === sku)) {
        await catalog.savePlan('finance@zoiko.test', { ...p, status: 'active' });
      }
    }
    const by = Object.fromEntries((await catalog.getCatalog()).plans.filter((p) => p.term === 'annual').map((p) => [p.sku, p.annualSavingsPercent]));
    expect(by).toEqual({ site: 20, business: 16.7, commerce: 20, agency: 16.7 });
  });
});

describe('Zalfie catalog: price is frozen at order time', () => {
  it('returns an immutable snapshot that a later price change cannot alter', async () => {
    const { catalog } = await seeded({ paidEnabled: true });
    const snap = await catalog.getPlanSnapshot('site', 'annual');
    expect(snap.priceMinor).toBe(14388);
    expect(Object.isFrozen(snap)).toBe(true);
    await catalog.savePlan('finance@zoiko.test', draftPlan({ sku: 'site', version: 2, term: 'annual', priceMinor: 15600, monthlyEquivalentMinor: 1300, status: 'active' }));
    expect(snap.priceMinor).toBe(14388);
    expect((await catalog.getPlanSnapshot('site', 'annual')).priceMinor).toBe(15600);
  });

  it('refuses unsold, unreleased or free plans', async () => {
    const off = (await seeded()).catalog;
    await expect(off.getPlanSnapshot('site', 'annual')).rejects.toMatchObject({ code: 'ZALFIE_SALES_CLOSED' });
    const on = (await seeded({ paidEnabled: true })).catalog;
    await expect(on.getPlanSnapshot('business', 'annual')).rejects.toMatchObject({ code: 'ZALFIE_PLAN_UNAVAILABLE' });
    await expect(on.getPlanSnapshot('preview', 'none')).rejects.toMatchObject({ code: 'ZALFIE_PLAN_NOT_PURCHASABLE' });
  });
});

describe('Zalfie catalog: plan changes are controlled and logged', () => {
  it('refuses a price change on an approved plan and asks for a new version', async () => {
    const { catalog } = await seeded();
    await expect(
      catalog.savePlan('finance@zoiko.test', draftPlan({ sku: 'site', version: 1, term: 'monthly', priceMinor: 999, monthlyEquivalentMinor: 999, status: 'active' })),
    ).rejects.toMatchObject({ code: 'ZALFIE_PLAN_LOCKED' });
  });

  it('records who approved a plan, and keeps a before/after history', async () => {
    const { catalog } = await seeded();
    const saved = await catalog.savePlan('finance@zoiko.test', draftPlan({ status: 'draft' }));
    expect(saved.approvedBy).toBeNull();
    const approved = await catalog.savePlan('finance@zoiko.test', draftPlan({ status: 'active' }));
    expect(approved.approvedBy).toBe('finance@zoiko.test');
    expect(approved.approvedAt).not.toBeNull();
    const history = await catalog.listPlanHistory(saved.planId);
    expect(history.map((h) => h.action)).toEqual(['CREATED', 'STATUS_draft_TO_active']);
    expect(history[1]!.before!.status).toBe('draft');
    expect(history[1]!.after!.status).toBe('active');
  });

  it('rejects inconsistent numbers', async () => {
    const { catalog } = await seeded();
    const bad = (over: Partial<ZalfiePlanInput>) => catalog.savePlan('f@zoiko.test', draftPlan({ version: 9, ...over }));
    await expect(bad({ term: 'annual', priceMinor: 14000, monthlyEquivalentMinor: 1199 })).rejects.toMatchObject({ code: 'ZALFIE_PLAN_INVALID' });
    await expect(bad({ term: 'monthly', priceMinor: 1499, monthlyEquivalentMinor: 1200 })).rejects.toMatchObject({ code: 'ZALFIE_PLAN_INVALID' });
    await expect(bad({ sku: 'preview', term: 'monthly' })).rejects.toMatchObject({ code: 'ZALFIE_PLAN_INVALID' });
    await expect(bad({ sku: 'app', status: 'active' })).rejects.toMatchObject({ code: 'ZALFIE_PLAN_INVALID' });
  });
});

describe('Zalfie sample catalog seed', () => {
  it('refuses to run in production', async () => {
    const store = new MemoryZalfieCatalogStore();
    await expect(seedZalfieNonProd(store, 'production')).rejects.toThrow(/production/);
    expect(await store.listPlans()).toHaveLength(0);
  });

  it('can be run twice without duplicating plans, and marks costs and packs as not approved', async () => {
    const { store } = await seeded();
    const n = (await store.listPlans()).length;
    await seedZalfieNonProd(store, 'development');
    expect(await store.listPlans()).toHaveLength(n);
    expect((await store.listCreditCosts()).every((c) => c.status === 'draft')).toBe(true);
    expect((await store.listPacks()).every((p) => p.status === 'proposed')).toBe(true);
  });

  it('seeds Applications as an unpriced draft that cannot be sold', async () => {
    const { store, catalog } = await seeded({ paidEnabled: true, openGates: ['R2', 'R3', 'R4', 'R5'] });
    const app = (await store.listPlans()).find((p) => p.sku === 'app')!;
    expect(app.priceMinor).toBe(0);
    expect(app.status).toBe('draft');
    await expect(catalog.getPlanSnapshot('app', 'monthly')).rejects.toMatchObject({ code: 'ZALFIE_PLAN_UNAVAILABLE' });
  });
});

describe('Zalfie catalog routes', () => {
  async function appWith(catalog?: ZalfieCatalogService) {
    const store = new MemoryStore();
    const registrar = new FakeRegistrarAdapter();
    const app = buildApp(new DomainService(store, registrar), new AuthService(store, { exposeDevPreviewOtp: true }), {
      store, registrar, zalfieCatalog: catalog,
    });
    return app;
  }

  it('serves the catalog publicly, read-only, with no draft plans', async () => {
    const { catalog } = await seeded();
    const app = await appWith(catalog);
    const res = await app.inject({ method: 'GET', url: '/v1/zalfie/catalog' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { paidEnabled: boolean; plans: Array<{ sku: string; approvedBy?: unknown }> };
    expect(body.paidEnabled).toBe(false);
    expect(body.plans.map((p) => p.sku)).toContain('site');
    expect(body.plans.some((p) => 'approvedBy' in p)).toBe(false);
    expect(res.headers['cache-control']).toContain('max-age=60');
    await app.close();
  });

  it('rejects a bad market or currency', async () => {
    const { catalog } = await seeded();
    const app = await appWith(catalog);
    const res = await app.inject({ method: 'GET', url: '/v1/zalfie/catalog?currency=EURO' });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    await app.close();
  });

  it('keeps plan management behind an admin sign-in', async () => {
    const { catalog } = await seeded();
    const app = await appWith(catalog);
    expect((await app.inject({ method: 'GET', url: '/v1/admin/zalfie/plans' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'PUT', url: '/v1/admin/zalfie/plans', payload: {} })).statusCode).toBe(401);
    await app.close();
  });

  it('has no Zalfie routes when the catalog is not configured', async () => {
    const app = await appWith(undefined);
    expect((await app.inject({ method: 'GET', url: '/v1/zalfie/catalog' })).statusCode).toBe(404);
    await app.close();
  });
});
