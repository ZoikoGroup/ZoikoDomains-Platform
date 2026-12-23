// Stage 5 on real Postgres: the same flows as zalfie-billing.test.ts, with the database doing the locking.
// Runs only when ZALFIE_PG_TEST_URL points at a throwaway database with every migration applied (see zalfie-postgres.test.ts).
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthUser } from '@zoiko/shared';
import { InvoiceService } from '../src/services/invoice-service.js';
import { PaymentService } from '../src/services/payment-service.js';
import { PostgresStore } from '../src/store/postgres.js';
import { ZalfieBillingService } from '../src/zalfie/billing.js';
import { PostgresZalfieChargeStore } from '../src/zalfie/billing-store-postgres.js';
import { ZalfieCatalogService } from '../src/zalfie/catalog.js';
import { addMonthsUtc, ZalfieCreditJobs } from '../src/zalfie/credit-jobs.js';
import { PostgresZalfieCreditStore } from '../src/zalfie/credit-store-postgres.js';
import { PostgresZalfieEntitlementStore } from '../src/zalfie/entitlement-store-postgres.js';
import { ZalfieEntitlementService } from '../src/zalfie/entitlements.js';
import { seedZalfieNonProd } from '../src/zalfie/seed.js';
import { PostgresZalfieCatalogStore } from '../src/zalfie/store-postgres.js';
import { FakeStripe } from './helpers/fake-stripe.js';

const PG_URL = process.env.ZALFIE_PG_TEST_URL;
const DAY = 24 * 60 * 60 * 1000;
let pool: pg.Pool;
beforeAll(() => {
  if (PG_URL) pool = new pg.Pool({ connectionString: PG_URL, max: 25 });
});
afterAll(async () => {
  await pool?.end();
});

async function setup() {
  let now = new Date();
  const store = new PostgresStore(pool);
  const tenantId = `tenant-${randomUUID()}`;
  const email = `owner-${randomUUID()}@bakery.example`;
  const stored = await store.createUser({
    tenantId, customerId: String(Math.floor(10_000_000 + Math.random() * 89_999_999)), email, passwordHash: 'x',
    displayName: 'Owner', emailVerified: true, onboardingCompleted: true,
  });
  await store.setDefaultPaymentMethod(tenantId, 'pm_card');
  const user = { userId: stored.userId, tenantId, email, displayName: 'Owner' } as unknown as AuthUser;
  const dom = await pool.query(
    `INSERT INTO domains (tenant_id, name_alabel, name_ulabel, lifecycle_state) VALUES ($1,$2,$2,'ACTIVE') RETURNING domain_id`,
    [tenantId, `bake-${randomUUID().slice(0, 8)}.com`],
  );
  const domainId = String(dom.rows[0].domain_id);
  const catalogStore = new PostgresZalfieCatalogStore(pool);
  await seedZalfieNonProd(catalogStore, 'test');
  const catalog = new ZalfieCatalogService(catalogStore, { paidEnabled: true });
  const ents = new PostgresZalfieEntitlementStore(pool);
  const credits = new PostgresZalfieCreditStore(pool);
  const charges = new PostgresZalfieChargeStore(pool, () => now);
  const entitlementService = new ZalfieEntitlementService(ents, store, { now: () => now });
  const stripe = new FakeStripe();
  const billing = new ZalfieBillingService(
    {
      catalog, entitlementService, entitlements: ents, charges, credits, costs: catalogStore,
      creditJobs: new ZalfieCreditJobs(credits, ents, catalogStore, { now: () => now }),
      payments: new PaymentService(store, stripe), store,
      invoices: new InvoiceService(store, { legalName: 'Zoiko Tech Inc.', address: null, taxIds: [] }),
    },
    { now: () => now },
  );
  const balance = async () => (await credits.getBalance(tenantId, domainId, now)).total;
  const start = async (sku: 'site' = 'site', term: 'monthly' | 'annual' = 'monthly') => {
    const q = await billing.quote(tenantId, { domainId, sku, term });
    return billing.startCheckout(user, { domainId, sku, term, expectedPriceMinor: q.subtotalMinor, consent: true }, `key-${randomUUID()}`);
  };
  const buy = async () => {
    const started = await start();
    stripe.confirm(stripe.lastIntentId());
    return billing.completeCheckout(user, started.charge.chargeId, stripe.lastIntentId());
  };
  return { store, tenantId, user, domainId, billing, charges, ents, credits, stripe, entitlementService, balance, start, buy, advance: (ms: number) => { now = new Date(now.getTime() + ms); }, now: () => now };
}

describe.skipIf(!PG_URL)('Zalfie billing on real Postgres', () => {
  it('buy: pays, turns the plan on, grants credits once, and issues a numbered invoice and PDF', async () => {
    const c = await setup();
    const { charge } = await c.buy();
    expect(charge.status).toBe('PAID');
    expect((await c.entitlementService.getEffective(c.tenantId, c.domainId)).state).toBe('paid');
    expect(await c.balance()).toBe(83);
    const view = await c.billing.getBilling(c.tenantId, c.domainId);
    expect(view.charges[0]!.invoiceNumber).toMatch(/^INV-/);
    const pdf = await c.billing.invoicePdf(c.tenantId, charge.chargeId);
    expect(Buffer.from(pdf.bytes).subarray(0, 4).toString()).toBe('%PDF');
  });

  it('eight simultaneous confirmations of one payment activate it once and grant credits once', async () => {
    const c = await setup();
    const started = await c.start();
    const pi = c.stripe.lastIntentId();
    c.stripe.confirm(pi);
    const r = await Promise.allSettled(Array.from({ length: 8 }, () => c.billing.completeCheckout(c.user, started.charge.chargeId, pi)));
    expect(r.every((x) => x.status === 'fulfilled')).toBe(true);
    expect(await c.balance()).toBe(83);
    expect(c.stripe.refunds).toHaveLength(0);
    const rows = await pool.query(`SELECT count(*)::int AS n FROM invoices WHERE zalfie_charge_id = $1`, [started.charge.chargeId]);
    expect(rows.rows[0].n).toBe(1);
  });

  it('twenty requests with the same Idempotency-Key make one charge', async () => {
    const c = await setup();
    const key = `same-${randomUUID()}`;
    // The price comes from the catalog: another test file in this shared database adds a newer Site price.
    const price = (await c.billing.quote(c.tenantId, { domainId: c.domainId, sku: 'site', term: 'monthly' })).subtotalMinor;
    const input = { domainId: c.domainId, sku: 'site' as const, term: 'monthly' as const, expectedPriceMinor: price, consent: true };
    const r = await Promise.all(Array.from({ length: 20 }, () => c.billing.startCheckout(c.user, input, key)));
    expect(new Set(r.map((x) => x.charge.chargeId)).size).toBe(1);
    const n = await pool.query(`SELECT count(*)::int AS n FROM zalfie_charges WHERE tenant_id = $1`, [c.tenantId]);
    expect(n.rows[0].n).toBe(1);
  });

  it('three servers renewing at the same moment charge once', async () => {
    const c = await setup();
    await c.buy();
    const firstEnd = (await c.entitlementService.getEffective(c.tenantId, c.domainId)).periodEnd!;
    c.advance(31 * DAY);
    await Promise.all([c.billing.runBilling(), c.billing.runBilling(), c.billing.runBilling()]);
    const rows = await pool.query(`SELECT status, count(*)::int AS n FROM zalfie_charges WHERE tenant_id = $1 AND kind = 'RENEWAL' GROUP BY status`, [c.tenantId]);
    expect(rows.rows).toEqual([{ status: 'PAID', n: 1 }]);
    // The billing run covers every customer in this shared test database, so count only this customer's payments.
    const mine = c.stripe.captured.filter((x) => c.stripe.intents.get(x.id)!.metadata.tenantId === c.tenantId);
    expect(mine).toHaveLength(2); // the purchase and exactly one renewal
    const e = await c.entitlementService.getEffective(c.tenantId, c.domainId);
    expect(e.state).toBe('paid');
    expect(e.periodEnd).toBe(addMonthsUtc(new Date(firstEnd), 1).toISOString());
  });

  it('a declined card goes through grace to offline, and a refund ends a plan and removes credits', async () => {
    const c = await setup();
    await c.buy();
    c.stripe.declineWith = 'declined';
    c.advance(31 * DAY);
    await c.billing.runBilling();
    expect((await c.entitlementService.getEffective(c.tenantId, c.domainId)).state).toBe('grace');
    c.advance(8 * DAY);
    await c.billing.runBilling();
    const e = await c.entitlementService.getEffective(c.tenantId, c.domainId);
    expect(e.state).toBe('lapsed');
    expect(e.exportUntil).not.toBeNull();

    const d = await setup();
    const { charge } = await d.buy();
    await d.billing.refund(charge.chargeId, 'test refund');
    expect((await d.entitlementService.getEffective(d.tenantId, d.domainId)).state).toBe('lapsed');
    expect(await d.balance()).toBe(0);
    expect((await d.billing.invoicePdf(d.tenantId, charge.chargeId, 'CREDIT_NOTE')).filename).toMatch(/^CN-/);
    await Promise.all([d.billing.refund(charge.chargeId, 'again'), d.billing.refund(charge.chargeId, 'again')]);
    expect(d.stripe.refunds).toHaveLength(1);
  });

  it('upgrade on real Postgres: prorated charge and only the extra credits', async () => {
    const c = await setup();
    await c.buy();
    c.advance(10 * DAY);
    const before = await c.balance();
    const q = await c.billing.quote(c.tenantId, { domainId: c.domainId, sku: 'site', term: 'annual' });
    expect(q.kind).toBe('CHANGE');
    const started = await c.start('site', 'annual');
    c.stripe.confirm(c.stripe.lastIntentId());
    await c.billing.completeCheckout(c.user, started.charge.chargeId, c.stripe.lastIntentId());
    const e = await c.entitlementService.getEffective(c.tenantId, c.domainId);
    expect(e.plan).toMatchObject({ sku: 'site', term: 'annual' });
    expect(await c.balance()).toBe(before); // same units per month on both terms: nothing extra is granted
  });

  it('the database refuses an invoice with no source or two sources, and a second invoice of the same kind for one charge', async () => {
    const c = await setup();
    const { charge } = await c.buy();
    const row = (order: string | null, zalfie: string | null) =>
      pool.query(
        `INSERT INTO invoices (tenant_id, order_id, zalfie_charge_id, kind, number, currency, subtotal_minor, tax_minor, total_minor, snapshot)
         VALUES ($1,$2,$3,'INVOICE',$4,'USD',1,0,1,'{}'::jsonb)`,
        [c.tenantId, order, zalfie, `X-${randomUUID()}`],
      );
    await expect(row(null, null)).rejects.toThrow();
    await expect(row(randomUUID(), charge.chargeId)).rejects.toThrow();
    await expect(row(null, charge.chargeId)).rejects.toThrow(); // already has its INVOICE
  });

  it('lists recent charges newest first and by status', async () => {
    const c = await setup();
    const { charge } = await c.buy();
    const recent = await c.charges.listRecentCharges(200);
    expect(recent.some((x) => x.chargeId === charge.chargeId)).toBe(true);
    const times = recent.map((x) => x.createdAt);
    expect([...times].sort().reverse()).toEqual(times);
    expect((await c.charges.listRecentCharges(200, 'REFUNDED')).every((x) => x.status === 'REFUNDED')).toBe(true);
    expect((await c.billing.listForAdmin(5))[0]).toHaveProperty('customerEmail');
  });

  it('the charge store settles a payment exactly once under contention', async () => {
    const c = await setup();
    const started = await c.start();
    const wins = await Promise.all(
      Array.from({ length: 15 }, () => c.charges.transition(started.charge.chargeId, ['PENDING', 'UNKNOWN'], 'PAID')),
    );
    expect(wins.filter(Boolean)).toHaveLength(1);
  });
});
