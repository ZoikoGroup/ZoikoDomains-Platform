// Stage 5: paid plans. Buying, renewing, upgrading, downgrading, grace, lapsing, cancelling, refunding.
// Runs on the in-memory stores with a fake card provider. The same flows run on real Postgres in zalfie-postgres.test.ts.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { AuthUser } from '@zoiko/shared';
import { InvoiceService } from '../src/services/invoice-service.js';
import { PaymentService } from '../src/services/payment-service.js';
import { makePublishedSiteProvider } from '../src/services/starter-page-service.js';
import { MemoryStore } from '../src/store/memory.js';
import { ZalfieBillingService } from '../src/zalfie/billing.js';
import { MemoryZalfieChargeStore } from '../src/zalfie/billing-store.js';
import { ZalfieCatalogService } from '../src/zalfie/catalog.js';
import { ZalfieCreditJobs } from '../src/zalfie/credit-jobs.js';
import { MemoryZalfieCreditStore } from '../src/zalfie/credit-store.js';
import { MemoryZalfieEntitlementStore } from '../src/zalfie/entitlement-store.js';
import { ZalfieEntitlementService } from '../src/zalfie/entitlements.js';
import { seedPlanInputs, seedZalfieNonProd } from '../src/zalfie/seed.js';
import { MemoryZalfieCatalogStore } from '../src/zalfie/store.js';
import { FakeStripe } from './helpers/fake-stripe.js';

const DAY = 24 * 60 * 60 * 1000;
const START = '2026-12-23T10:00:00.000Z';

export async function billingSetup(opts: { savedCard?: boolean; sellBusiness?: boolean } = {}) {
  let now = new Date(START);
  const store = new MemoryStore();
  const stored = await store.createUser({
    tenantId: 't-zb', customerId: '88880001', email: 'owner@bakery.example', passwordHash: 'x',
    displayName: 'Owner', emailVerified: true, onboardingCompleted: true,
  });
  if (opts.savedCard !== false) await store.setDefaultPaymentMethod('t-zb', 'pm_card');
  const user = { userId: stored.userId, tenantId: 't-zb', email: stored.email, displayName: 'Owner' } as unknown as AuthUser;
  const other = await store.createUser({
    tenantId: 't-other', customerId: '88880002', email: 'other@example.com', passwordHash: 'x',
    displayName: 'Other', emailVerified: true, onboardingCompleted: true,
  });
  const otherUser = { userId: other.userId, tenantId: 't-other', email: other.email, displayName: 'Other' } as unknown as AuthUser;
  const addDomain = (tenantId: string, name: string) => {
    const domainId = randomUUID();
    store.domains.set(domainId, {
      domainId, tenantId, nameALabel: name, nameULabel: name, lifecycleState: 'ACTIVE', expiresAt: null, sponsorId: null,
      accountId: null, epoch: null, autoRenew: true, registrarLock: true, dnssecEnabled: false, privacyEnabled: false,
    });
    return domainId;
  };
  const domainId = addDomain('t-zb', 'bakery.com');

  const catalogStore = new MemoryZalfieCatalogStore();
  await seedZalfieNonProd(catalogStore, 'test');
  if (opts.sellBusiness) {
    // Business is a draft in the seed. For upgrade/downgrade tests it is put on sale.
    for (const p of seedPlanInputs().filter((x) => x.sku === 'business')) await catalogStore.upsertPlan({ ...p, status: 'active' });
  }
  const catalog = new ZalfieCatalogService(catalogStore, {
    openGates: opts.sellBusiness ? ['R2', 'R3'] : ['R2'], paidEnabled: true, packsEnabled: false,
  });
  const ents = new MemoryZalfieEntitlementStore();
  const credits = new MemoryZalfieCreditStore();
  const charges = new MemoryZalfieChargeStore(() => now);
  const entitlementService = new ZalfieEntitlementService(ents, store, { now: () => now });
  const stripe = new FakeStripe();
  const payments = new PaymentService(store, stripe);
  const invoices = new InvoiceService(store, { legalName: 'Zoiko Tech Inc.', address: null, taxIds: [] });
  const creditJobs = new ZalfieCreditJobs(credits, ents, catalogStore, { now: () => now });
  const errors: string[] = [];
  const billing = new ZalfieBillingService(
    { catalog, entitlementService, entitlements: ents, charges, credits, creditJobs, costs: catalogStore, payments, store, invoices },
    { now: () => now, logger: { error: (m) => errors.push(m) } },
  );
  const advance = (ms: number) => { now = new Date(now.getTime() + ms); };
  const balance = async (tenantId = 't-zb', d = domainId) => (await credits.getBalance(tenantId, d, now)).total;
  const state = async (tenantId = 't-zb', d = domainId) => (await entitlementService.getEffective(tenantId, d)).state;
  let k = 0;
  const key = () => `idem-key-${++k}-${randomUUID()}`;

  /** Quote, start, confirm the card, complete: what the browser does. */
  const buy = async (sku: 'site' | 'business' = 'site', term: 'monthly' | 'annual' = 'monthly', d = domainId) => {
    const q = await billing.quote('t-zb', { domainId: d, sku, term });
    const started = await billing.startCheckout(user, { domainId: d, sku, term, expectedPriceMinor: q.subtotalMinor, consent: true }, key());
    stripe.confirm(stripe.lastIntentId());
    const done = await billing.completeCheckout(user, started.charge.chargeId, stripe.lastIntentId());
    return { quote: q, started, done };
  };
  const notifications = async () => (await store.listNotifications('t-zb')).map((n) => n.title);
  return {
    now: () => now, store, user, otherUser, domainId, addDomain, ents, credits, charges, catalogStore, billing, entitlementService, stripe,
    invoices, creditJobs, advance, balance, state, buy, key, notifications, errors,
  };
}

describe('Zalfie billing: quote', () => {
  it('shows the term price, the renewal price, what is included and that the domain is separate', async () => {
    const c = await billingSetup();
    const q = await c.billing.quote('t-zb', { domainId: c.domainId, sku: 'site', term: 'annual' });
    expect(q).toMatchObject({ kind: 'PURCHASE', subtotalMinor: 1199 * 12, renewalPriceMinor: 1199 * 12, currency: 'USD', includedSetupGenerations: 1, domainIncluded: false });
    expect(q.periodStart).toBe(START);
    expect(q.periodEnd).toBe('2027-12-23T10:00:00.000Z');
    const m = await c.billing.quote('t-zb', { domainId: c.domainId, sku: 'site', term: 'monthly' });
    expect(m.subtotalMinor).toBe(1499);
  });

  it('refuses plans that are not on sale or not yet released, and the free preview', async () => {
    const c = await billingSetup();
    await expect(c.billing.quote('t-zb', { domainId: c.domainId, sku: 'business', term: 'monthly' })).rejects.toMatchObject({ status: 409 });
    await expect(c.billing.quote('t-zb', { domainId: c.domainId, sku: 'preview', term: 'monthly' })).rejects.toMatchObject({ status: 400 });
  });

  it('does not reveal another customer\'s domain', async () => {
    const c = await billingSetup();
    await expect(c.billing.quote('t-other', { domainId: c.domainId, sku: 'site', term: 'monthly' })).rejects.toMatchObject({ status: 404 });
  });
});

describe('Zalfie billing: buying', () => {
  it('takes the payment, turns the plan on, grants the monthly credits and the included first build, and issues an invoice', async () => {
    const c = await billingSetup();
    expect(await c.state()).toBe('none');
    const { done } = await c.buy('site', 'monthly');
    expect(done.charge.status).toBe('PAID');
    expect(await c.state()).toBe('paid');
    // 40 monthly credits plus the included first build (1 x 43).
    expect(await c.balance()).toBe(40 + 43);
    const e = await c.entitlementService.getEffective('t-zb', c.domainId);
    expect(e.plan).toMatchObject({ sku: 'site', term: 'monthly' });
    expect(e.periodEnd).toBe('2027-01-23T10:00:00.000Z');
    expect(c.stripe.captured).toHaveLength(1);
    const view = await c.billing.getBilling('t-zb', c.domainId);
    expect(view.charges[0]!.invoiceNumber).toMatch(/^INV-/);
    expect(view.nextRenewal).toMatchObject({ priceMinor: 1499, plan: { sku: 'site', term: 'monthly' } });
    expect(await c.notifications()).toContain('Your Zalfie plan is active');
    const pdf = await c.billing.invoicePdf('t-zb', done.charge.chargeId);
    expect(pdf.filename).toMatch(/\.pdf$/);
    expect(Buffer.from(pdf.bytes).subarray(0, 4).toString()).toBe('%PDF');
  });

  it('needs the customer\'s agreement', async () => {
    const c = await billingSetup();
    await expect(
      c.billing.startCheckout(c.user, { domainId: c.domainId, sku: 'site', term: 'monthly', expectedPriceMinor: 1499, consent: false }, c.key()),
    ).rejects.toMatchObject({ status: 422 });
    expect(c.stripe.intents.size).toBe(0);
  });

  it('refuses when the price changed since the customer looked, and charges nothing', async () => {
    const c = await billingSetup();
    await expect(
      c.billing.startCheckout(c.user, { domainId: c.domainId, sku: 'site', term: 'monthly', expectedPriceMinor: 999, consent: true }, c.key()),
    ).rejects.toMatchObject({ status: 409, extra: { currentPriceMinor: 1499 } });
    expect(c.stripe.intents.size).toBe(0);
  });

  it('keeps the agreed price even if the catalog price changes before the customer pays', async () => {
    const c = await billingSetup();
    const q = await c.billing.quote('t-zb', { domainId: c.domainId, sku: 'site', term: 'monthly' });
    const started = await c.billing.startCheckout(c.user, { domainId: c.domainId, sku: 'site', term: 'monthly', expectedPriceMinor: q.subtotalMinor, consent: true }, c.key());
    const plans = await c.catalogStore.listPlans();
    const site = plans.find((p) => p.sku === 'site' && p.term === 'monthly')!;
    await c.catalogStore.upsertPlan({ ...site, priceMinor: 9999, monthlyEquivalentMinor: 9999 });
    c.stripe.confirm(c.stripe.lastIntentId());
    const done = await c.billing.completeCheckout(c.user, started.charge.chargeId, c.stripe.lastIntentId());
    expect(done.charge.subtotalMinor).toBe(1499);
    expect(c.stripe.captured[0]!.amount).toBe(1499);
  });

  it('the same request sent twice creates one charge', async () => {
    const c = await billingSetup();
    const key = c.key();
    const input = { domainId: c.domainId, sku: 'site' as const, term: 'monthly' as const, expectedPriceMinor: 1499, consent: true };
    const a = await c.billing.startCheckout(c.user, input, key);
    const b = await c.billing.startCheckout(c.user, input, key);
    expect(b.replayed).toBe(true);
    expect(b.charge.chargeId).toBe(a.charge.chargeId);
    expect(c.stripe.intents.size).toBe(1);
  });

  it('a newer checkout cancels an older unfinished one for the same site', async () => {
    const c = await billingSetup();
    const input = { domainId: c.domainId, sku: 'site' as const, term: 'monthly' as const, expectedPriceMinor: 1499, consent: true };
    const first = await c.billing.startCheckout(c.user, input, c.key());
    const firstIntent = c.stripe.lastIntentId();
    await c.billing.startCheckout(c.user, input, c.key());
    expect(c.stripe.cancelled).toContain(firstIntent);
    c.stripe.confirm(firstIntent);
    await expect(c.billing.completeCheckout(c.user, first.charge.chargeId, firstIntent)).rejects.toMatchObject({ status: 409 });
    expect(await c.state()).toBe('none');
  });

  it('five simultaneous confirmations of one payment turn the plan on once and grant credits once', async () => {
    const c = await billingSetup();
    const q = await c.billing.quote('t-zb', { domainId: c.domainId, sku: 'site', term: 'monthly' });
    const started = await c.billing.startCheckout(c.user, { domainId: c.domainId, sku: 'site', term: 'monthly', expectedPriceMinor: q.subtotalMinor, consent: true }, c.key());
    const pi = c.stripe.lastIntentId();
    c.stripe.confirm(pi);
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => c.billing.completeCheckout(c.user, started.charge.chargeId, pi)));
    expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
    expect(await c.balance()).toBe(83);
    expect((await c.billing.getBilling('t-zb', c.domainId)).charges.filter((x) => x.status === 'PAID')).toHaveLength(1);
    expect(c.stripe.refunds).toHaveLength(0);
  });

  it('refuses a payment that belongs to another customer or does not match the charge', async () => {
    const c = await billingSetup();
    const q = await c.billing.quote('t-zb', { domainId: c.domainId, sku: 'site', term: 'monthly' });
    const started = await c.billing.startCheckout(c.user, { domainId: c.domainId, sku: 'site', term: 'monthly', expectedPriceMinor: q.subtotalMinor, consent: true }, c.key());
    c.stripe.confirm(c.stripe.lastIntentId());
    await expect(c.billing.completeCheckout(c.otherUser, started.charge.chargeId, c.stripe.lastIntentId())).rejects.toMatchObject({ status: 404 });
    await expect(c.billing.completeCheckout(c.user, started.charge.chargeId, 'pi_somebody_elses')).rejects.toMatchObject({ status: 403 });
    expect(await c.state()).toBe('none');
  });

  it('does not activate the plan if the card was never confirmed', async () => {
    const c = await billingSetup();
    const q = await c.billing.quote('t-zb', { domainId: c.domainId, sku: 'site', term: 'monthly' });
    const started = await c.billing.startCheckout(c.user, { domainId: c.domainId, sku: 'site', term: 'monthly', expectedPriceMinor: q.subtotalMinor, consent: true }, c.key());
    await expect(c.billing.completeCheckout(c.user, started.charge.chargeId, c.stripe.lastIntentId())).rejects.toMatchObject({ status: 402 });
    expect(await c.state()).toBe('none');
    expect(c.stripe.captured).toHaveLength(0);
  });

  it('a site that was free before charging keeps working until the plan is paid, then becomes a normal paid plan', async () => {
    const c = await billingSetup();
    await c.ents.upsertEntitlement({
      tenantId: 't-zb', domainId: c.domainId, planSku: 'site', planVersion: 1, term: 'monthly', status: 'active', source: 'legacy_free', bundleSku: null,
      periodStart: null, periodEnd: null, graceUntil: null, nextCreditRefreshAt: null, cancelAtPeriodEnd: false, exportUntil: null,
    });
    expect(await c.state()).toBe('legacy_free');
    const q = await c.billing.quote('t-zb', { domainId: c.domainId, sku: 'site', term: 'monthly' });
    expect(q.kind).toBe('PURCHASE');
    const started = await c.billing.startCheckout(c.user, { domainId: c.domainId, sku: 'site', term: 'monthly', expectedPriceMinor: q.subtotalMinor, consent: true }, c.key());
    expect(await c.state()).toBe('legacy_free'); // unpaid checkout changes nothing
    c.stripe.confirm(c.stripe.lastIntentId());
    await c.billing.completeCheckout(c.user, started.charge.chargeId, c.stripe.lastIntentId());
    expect(await c.state()).toBe('paid');
    expect((await c.entitlementService.getEffective('t-zb', c.domainId)).periodEnd).not.toBeNull();
  });

  it('a second payment for a site that is already paid is refunded and changes nothing', async () => {
    const c = await billingSetup();
    const q = await c.billing.quote('t-zb', { domainId: c.domainId, sku: 'site', term: 'monthly' });
    const started = await c.billing.startCheckout(c.user, { domainId: c.domainId, sku: 'site', term: 'monthly', expectedPriceMinor: q.subtotalMinor, consent: true }, c.key());
    c.stripe.confirm(c.stripe.lastIntentId());
    // Meanwhile another checkout for the same site finished first.
    await c.ents.upsertEntitlement({
      tenantId: 't-zb', domainId: c.domainId, planSku: 'site', planVersion: 1, term: 'monthly', status: 'active', source: 'purchase', bundleSku: null,
      periodStart: START, periodEnd: '2027-01-23T10:00:00.000Z', graceUntil: null, nextCreditRefreshAt: null, cancelAtPeriodEnd: false, exportUntil: null,
    });
    const done = await c.billing.completeCheckout(c.user, started.charge.chargeId, c.stripe.lastIntentId());
    expect(done.duplicate).toBe(true);
    expect(done.charge.status).toBe('REFUNDED');
    expect(c.stripe.refunds).toHaveLength(1);
    expect(await c.balance()).toBe(0);
  });
});

describe('Zalfie billing: payments with an unclear outcome', () => {
  it('a payment that fails before taking money leaves the plan off, then reconcile takes it and applies it', async () => {
    const c = await billingSetup();
    const q = await c.billing.quote('t-zb', { domainId: c.domainId, sku: 'site', term: 'monthly' });
    const started = await c.billing.startCheckout(c.user, { domainId: c.domainId, sku: 'site', term: 'monthly', expectedPriceMinor: q.subtotalMinor, consent: true }, c.key());
    const pi = c.stripe.lastIntentId();
    c.stripe.confirm(pi);
    c.stripe.failCapture = true;
    await expect(c.billing.completeCheckout(c.user, started.charge.chargeId, pi)).rejects.toMatchObject({ status: 502 });
    expect(await c.state()).toBe('none');
    expect((await c.charges.getChargeById(started.charge.chargeId))!.status).toBe('UNKNOWN');
    c.stripe.failCapture = false;
    c.advance(20 * 60 * 1000);
    const r = await c.billing.reconcile();
    expect(r.reconciled).toBe(1);
    expect(await c.state()).toBe('paid');
    expect(c.stripe.captured).toHaveLength(1);
    expect(await c.balance()).toBe(83);
  });

  it('money taken but the answer lost: the plan is turned on straight away and never charged twice', async () => {
    const c = await billingSetup();
    const q = await c.billing.quote('t-zb', { domainId: c.domainId, sku: 'site', term: 'monthly' });
    const started = await c.billing.startCheckout(c.user, { domainId: c.domainId, sku: 'site', term: 'monthly', expectedPriceMinor: q.subtotalMinor, consent: true }, c.key());
    const pi = c.stripe.lastIntentId();
    c.stripe.confirm(pi);
    c.stripe.failCaptureAfterTaking = true;
    const done = await c.billing.completeCheckout(c.user, started.charge.chargeId, pi);
    expect(done.charge.status).toBe('PAID');
    expect(await c.state()).toBe('paid');
    c.advance(DAY);
    await c.billing.reconcile();
    expect(c.stripe.captured).toHaveLength(1);
  });

  it('a payment confirmed at the provider but never reported by the browser is applied by reconcile', async () => {
    const c = await billingSetup();
    const q = await c.billing.quote('t-zb', { domainId: c.domainId, sku: 'site', term: 'monthly' });
    await c.billing.startCheckout(c.user, { domainId: c.domainId, sku: 'site', term: 'monthly', expectedPriceMinor: q.subtotalMinor, consent: true }, c.key());
    c.stripe.intents.get(c.stripe.lastIntentId())!.status = 'succeeded';
    c.advance(30 * 60 * 1000);
    expect((await c.billing.reconcile()).reconciled).toBe(1);
    expect(await c.state()).toBe('paid');
    c.advance(DAY);
    expect((await c.billing.reconcile()).reconciled).toBe(0); // nothing more to do
    expect(await c.balance()).toBe(83);
  });

  it('a checkout nobody finished is cancelled after a day, and the card hold is released', async () => {
    const c = await billingSetup();
    const q = await c.billing.quote('t-zb', { domainId: c.domainId, sku: 'site', term: 'monthly' });
    const started = await c.billing.startCheckout(c.user, { domainId: c.domainId, sku: 'site', term: 'monthly', expectedPriceMinor: q.subtotalMinor, consent: true }, c.key());
    const pi = c.stripe.lastIntentId();
    c.advance(2 * 60 * 60 * 1000);
    expect((await c.billing.reconcile()).voided).toBe(0); // too soon
    c.advance(DAY);
    expect((await c.billing.reconcile()).voided).toBe(1);
    expect((await c.charges.getChargeById(started.charge.chargeId))!.status).toBe('VOID');
    expect(c.stripe.cancelled).toContain(pi);
  });
});

describe('Zalfie billing: renewal, grace and lapse', () => {
  async function paidMonthly(opts: { savedCard?: boolean } = {}) {
    const c = await billingSetup(opts);
    await c.buy('site', 'monthly');
    return c;
  }

  it('renews a day before the period ends, once, from the saved card, with an invoice', async () => {
    const c = await paidMonthly();
    c.advance(30 * DAY + 20 * 60 * 60 * 1000); // 4h before 2027-01-23T10:00
    const a = await c.billing.runBilling();
    expect(a).toMatchObject({ renewed: 1, failed: 0, lapsed: 0 });
    const again = await c.billing.runBilling();
    expect(again.renewed).toBe(0);
    expect(c.stripe.offSession).toHaveLength(1);
    expect(c.stripe.offSession[0]!.amountMinor).toBe(1499);
    const e = await c.entitlementService.getEffective('t-zb', c.domainId);
    expect(e.state).toBe('paid');
    expect(e.periodEnd).toBe('2027-02-23T10:00:00.000Z');
    const view = await c.billing.getBilling('t-zb', c.domainId);
    expect(view.charges.filter((x) => x.kind === 'RENEWAL' && x.status === 'PAID')).toHaveLength(1);
    expect(view.charges.every((x) => x.invoiceNumber)).toBe(true);
  });

  it('two servers running the renewal at the same moment charge once', async () => {
    const c = await paidMonthly();
    c.advance(31 * DAY);
    await Promise.all([c.billing.runBilling(), c.billing.runBilling(), c.billing.runBilling()]);
    expect(c.stripe.captured.filter((x) => x.amount === 1499)).toHaveLength(2); // the purchase and exactly one renewal
    expect((await c.entitlementService.getEffective('t-zb', c.domainId)).periodEnd).toBe('2027-02-23T10:00:00.000Z');
  });

  it('a renewal run that stopped before charging is picked up and finished by the next run, and never cancelled', async () => {
    const c = await paidMonthly();
    c.advance(31 * DAY);
    const ent = (await c.ents.getEntitlementByDomain('t-zb', c.domainId))!;
    // The crashed run had created the charge and nothing else.
    await c.charges.createCharge({
      tenantId: 't-zb', domainId: c.domainId, kind: 'RENEWAL', planSku: 'site', planVersion: 1, term: 'monthly',
      planSnapshot: (await c.charges.listChargesForDomain('t-zb', c.domainId, 5))[0]!.planSnapshot,
      periodStart: ent.periodEnd!, periodEnd: '2027-02-23T10:00:00.000Z', subtotalMinor: 1499, currency: 'USD', prorationCreditMinor: 0,
      status: 'PENDING', paymentIntentId: null, failureReason: null, idempotencyKey: `renew:${ent.entitlementId}:2027-02-23T10:00:00.000Z`, consentAt: null,
    });
    expect((await c.billing.runBilling()).renewed).toBe(0); // may still be running on another server
    c.advance(20 * 60 * 1000);
    const r = await c.billing.runBilling(); // 20 minutes later it is clearly stuck: finish it
    expect(r.renewed).toBe(1);
    c.advance(2 * DAY);
    await c.billing.runBilling(); // reconcile must not undo it
    expect(await c.state()).toBe('paid');
    expect(c.stripe.offSession).toHaveLength(1);
  });

  it('a renewal that was authorised on the card but not yet taken when the run stopped is taken by reconcile', async () => {
    const c = await paidMonthly();
    c.advance(31 * DAY);
    c.stripe.failCapture = true;
    await c.billing.runBilling(); // authorised, capture fails and is confirmed not taken: left unknown
    expect(await c.state()).toBe('grace');
    c.stripe.failCapture = false;
    c.advance(20 * 60 * 1000);
    expect((await c.billing.reconcile()).reconciled).toBe(1);
    expect(await c.state()).toBe('paid');
    expect(c.stripe.captured.filter((x) => x.amount === 1499)).toHaveLength(2);
  });

  it('the next month\'s credits arrive when the new period starts, not before, and unused ones do not roll over', async () => {
    const c = await paidMonthly();
    c.advance(30 * DAY + 20 * 60 * 60 * 1000); // 4h before the period ends
    await c.billing.runBilling(); // renewed early
    expect(await c.balance()).toBe(83); // nothing extra yet
    c.advance(5 * 60 * 60 * 1000); // the new period has started; the old month's 40 have expired
    expect(await c.balance()).toBe(43); // only the included first build is left
    await c.creditJobs.run();
    expect(await c.balance()).toBe(83); // a fresh 40, not 40 + 40
  });

  it('a declined card puts the site in grace (still live), tells the customer once, retries daily, then takes the site offline', async () => {
    const c = await paidMonthly();
    c.stripe.declineWith = 'Your card was declined';
    c.advance(30 * DAY + 20 * 60 * 60 * 1000);
    expect((await c.billing.runBilling()).failed).toBe(1);
    expect(await c.state()).toBe('paid'); // 4h still left of the paid period
    c.advance(5 * 60 * 60 * 1000);
    await c.billing.runBilling(); // too soon to retry (the last try was 5h ago)
    expect(c.stripe.offSession).toHaveLength(1);
    c.advance(DAY);
    expect((await c.billing.runBilling()).failed).toBe(1);
    expect(await c.state()).toBe('grace');
    const e = await c.entitlementService.getEffective('t-zb', c.domainId);
    expect(e.access.siteLive).toBe(true);
    expect((await c.notifications()).filter((t) => t === 'Zalfie renewal payment failed')).toHaveLength(1);
    // Day by day through the 7 days.
    for (let i = 0; i < 5; i++) {
      c.advance(DAY);
      await c.billing.runBilling();
      expect(await c.state()).toBe('grace');
    }
    c.advance(2 * DAY);
    const last = await c.billing.runBilling();
    expect(last.lapsed).toBe(1);
    const gone = await c.entitlementService.getEffective('t-zb', c.domainId);
    expect(gone.state).toBe('lapsed');
    expect(gone.access).toMatchObject({ siteLive: false, canPublish: false, canGenerate: false });
    expect(gone.exportUntil).not.toBeNull();
    // 90 days from the end of grace (periodEnd + 7 days).
    expect(new Date(gone.exportUntil!).getTime()).toBe(new Date('2027-01-23T10:00:00.000Z').getTime() + 97 * DAY);
    expect(await c.notifications()).toContain('Your Zalfie site is offline');
  });

  it('a card that works again during grace brings the plan back with no gap', async () => {
    const c = await paidMonthly();
    c.stripe.declineWith = 'declined';
    c.advance(31 * DAY);
    await c.billing.runBilling();
    expect(await c.state()).toBe('grace');
    c.stripe.declineWith = null;
    c.advance(DAY);
    expect((await c.billing.runBilling()).renewed).toBe(1);
    const e = await c.entitlementService.getEffective('t-zb', c.domainId);
    expect(e.state).toBe('paid');
    expect(e.periodEnd).toBe('2027-02-23T10:00:00.000Z'); // continues from the old end date, no free or lost days
  });

  it('with no saved card the renewal fails at once and the customer is told', async () => {
    const c = await paidMonthly({ savedCard: false });
    c.advance(31 * DAY);
    const r = await c.billing.runBilling();
    expect(r.failed).toBe(1);
    expect(c.stripe.offSession).toHaveLength(0);
    expect(await c.state()).toBe('grace');
    expect(await c.notifications()).toContain('Zalfie renewal payment failed');
  });

  it('the customer can pay an overdue renewal themselves during grace', async () => {
    const c = await paidMonthly();
    c.stripe.declineWith = 'declined';
    c.advance(31 * DAY);
    await c.billing.runBilling();
    const q = await c.billing.quote('t-zb', { domainId: c.domainId, sku: 'site', term: 'monthly' });
    expect(q.kind).toBe('RENEWAL');
    expect(q.periodStart).toBe('2027-01-23T10:00:00.000Z');
    const started = await c.billing.startCheckout(c.user, { domainId: c.domainId, sku: 'site', term: 'monthly', expectedPriceMinor: q.subtotalMinor, consent: true }, c.key());
    c.stripe.confirm(c.stripe.lastIntentId());
    await c.billing.completeCheckout(c.user, started.charge.chargeId, c.stripe.lastIntentId());
    expect(await c.state()).toBe('paid');
    expect((await c.entitlementService.getEffective('t-zb', c.domainId)).periodEnd).toBe('2027-02-23T10:00:00.000Z');
  });

  it('after the site went offline, buying again brings it back and does not hand out the included first build twice', async () => {
    const c = await paidMonthly();
    c.stripe.declineWith = 'declined';
    c.advance(31 * DAY);
    await c.billing.runBilling();
    c.advance(8 * DAY);
    await c.billing.runBilling();
    expect(await c.state()).toBe('lapsed');
    c.stripe.declineWith = null;
    const before = await c.balance();
    await c.buy('site', 'monthly');
    expect(await c.state()).toBe('paid');
    // Only a new month of plan credits: 40. The first build was already given once for this site.
    expect((await c.balance()) - before).toBe(40);
  });

  it('a plan that was cancelled stops at the end of the paid period with no charge and no grace', async () => {
    const c = await paidMonthly();
    const e = await c.billing.cancel('t-zb', c.domainId);
    expect(e.cancelAtPeriodEnd).toBe(true);
    expect(e.state).toBe('paid');
    c.advance(31 * DAY);
    const r = await c.billing.runBilling();
    expect(r).toMatchObject({ renewed: 0, lapsed: 1 });
    expect(c.stripe.offSession).toHaveLength(0);
    expect(await c.state()).toBe('lapsed');
    await expect(c.billing.resume('t-zb', c.domainId)).rejects.toMatchObject({ status: 409 });
  });

  it('cancelling can be undone before the period ends, and then renewal carries on', async () => {
    const c = await paidMonthly();
    await c.billing.cancel('t-zb', c.domainId);
    const e = await c.billing.resume('t-zb', c.domainId);
    expect(e.cancelAtPeriodEnd).toBe(false);
    c.advance(31 * DAY);
    expect((await c.billing.runBilling()).renewed).toBe(1);
  });

  it('cannot cancel a site with no plan', async () => {
    const c = await billingSetup();
    await expect(c.billing.cancel('t-zb', c.domainId)).rejects.toMatchObject({ status: 409 });
  });
});

describe('Zalfie billing: changing plan', () => {
  it('an upgrade is charged now: the new price minus credit for the unused part, and only the extra credits are added', async () => {
    const c = await billingSetup({ sellBusiness: true });
    await c.buy('site', 'monthly'); // 2026-12-23 -> 2027-01-23 (31 days)
    c.advance(10 * DAY);
    const before = await c.balance();
    const q = await c.billing.quote('t-zb', { domainId: c.domainId, sku: 'business', term: 'monthly' });
    const credit = Math.floor((1499 * 21) / 31);
    expect(q).toMatchObject({ kind: 'CHANGE', prorationCreditMinor: credit, subtotalMinor: 2999 - credit, listPriceMinor: 2999 });
    const started = await c.billing.startCheckout(c.user, { domainId: c.domainId, sku: 'business', term: 'monthly', expectedPriceMinor: q.subtotalMinor, consent: true }, c.key());
    c.stripe.confirm(c.stripe.lastIntentId());
    await c.billing.completeCheckout(c.user, started.charge.chargeId, c.stripe.lastIntentId());
    expect(c.stripe.captured.at(-1)!.amount).toBe(2999 - credit);
    const e = await c.entitlementService.getEffective('t-zb', c.domainId);
    expect(e.plan).toMatchObject({ sku: 'business', term: 'monthly' });
    expect(e.state).toBe('paid');
    expect((await c.balance()) - before).toBe(120 - 40); // the extra 80 only
    const view = await c.billing.getBilling('t-zb', c.domainId);
    expect(view.charges[0]!.invoiceNumber).toMatch(/^INV-/);
    // The old plan's remaining time was paid for and credited, so the new term starts from now.
    expect(e.periodEnd).toBe('2027-02-02T10:00:00.000Z');
  });

  it('monthly to annual on the same plan is an immediate change with credit for the unused month', async () => {
    const c = await billingSetup();
    await c.buy('site', 'monthly');
    c.advance(15 * DAY);
    const q = await c.billing.quote('t-zb', { domainId: c.domainId, sku: 'site', term: 'annual' });
    expect(q.kind).toBe('CHANGE');
    expect(q.subtotalMinor).toBe(1199 * 12 - Math.floor((1499 * 16) / 31));
    expect(q.periodEnd).toBe('2028-01-07T10:00:00.000Z');
  });

  it('a lower plan is scheduled for the end of the term: nothing is charged now and the current plan keeps working', async () => {
    const c = await billingSetup({ sellBusiness: true });
    await c.buy('business', 'monthly');
    const q = await c.billing.quote('t-zb', { domainId: c.domainId, sku: 'site', term: 'monthly' });
    expect(q).toMatchObject({ kind: 'SCHEDULED_CHANGE', subtotalMinor: 0, effectiveAt: '2027-01-23T10:00:00.000Z' });
    await expect(
      c.billing.startCheckout(c.user, { domainId: c.domainId, sku: 'site', term: 'monthly', expectedPriceMinor: 0, consent: true }, c.key()),
    ).rejects.toMatchObject({ status: 409 });
    const e = await c.billing.scheduleChange('t-zb', { domainId: c.domainId, sku: 'site', term: 'monthly' });
    expect(e.plan?.sku).toBe('business');
    expect(e.pendingChange).toEqual({ sku: 'site', term: 'monthly' });
    expect(c.stripe.captured).toHaveLength(1); // only the original purchase

    // At renewal the lower plan is charged and takes over.
    c.advance(31 * DAY);
    await c.billing.runBilling();
    expect(c.stripe.offSession.at(-1)!.amountMinor).toBe(1499);
    const after = await c.entitlementService.getEffective('t-zb', c.domainId);
    expect(after.plan).toMatchObject({ sku: 'site', term: 'monthly' });
    expect(after.pendingChange).toBeNull();
  });

  it('a scheduled change can be withdrawn', async () => {
    const c = await billingSetup({ sellBusiness: true });
    await c.buy('business', 'monthly');
    await c.billing.scheduleChange('t-zb', { domainId: c.domainId, sku: 'site', term: 'monthly' });
    const e = await c.billing.clearScheduledChange('t-zb', c.domainId);
    expect(e.pendingChange).toBeNull();
    c.advance(31 * DAY);
    await c.billing.runBilling();
    expect(c.stripe.offSession.at(-1)!.amountMinor).toBe(2999);
  });

  it('an upgrade cannot be scheduled, and the same plan cannot be "changed" to', async () => {
    const c = await billingSetup({ sellBusiness: true });
    await c.buy('site', 'monthly');
    await expect(c.billing.scheduleChange('t-zb', { domainId: c.domainId, sku: 'business', term: 'monthly' })).rejects.toMatchObject({ status: 409 });
    await expect(c.billing.quote('t-zb', { domainId: c.domainId, sku: 'site', term: 'monthly' })).rejects.toMatchObject({ status: 409 });
  });
});

describe('Zalfie billing: refunds', () => {
  it('a refund gives the money back, ends the plan now, removes unused credits and issues a credit note', async () => {
    const c = await billingSetup();
    const { done } = await c.buy('site', 'monthly');
    expect(await c.balance()).toBe(83);
    const refunded = await c.billing.refund(done.charge.chargeId, 'Customer asked within 24 hours');
    expect(refunded.status).toBe('REFUNDED');
    expect(c.stripe.refunds).toHaveLength(1);
    const e = await c.entitlementService.getEffective('t-zb', c.domainId);
    expect(e.state).toBe('lapsed');
    expect(e.access.siteLive).toBe(false);
    expect(e.exportUntil).toBe(new Date(c.now().getTime() + 90 * DAY).toISOString());
    expect(await c.balance()).toBe(0);
    const pdf = await c.billing.invoicePdf('t-zb', done.charge.chargeId, 'CREDIT_NOTE');
    expect(pdf.filename).toMatch(/^CN-/);
    expect(await c.notifications()).toContain('Zalfie payment refunded');
  });

  it('refunding twice refunds once', async () => {
    const c = await billingSetup();
    const { done } = await c.buy('site', 'monthly');
    await Promise.all([c.billing.refund(done.charge.chargeId, 'first'), c.billing.refund(done.charge.chargeId, 'second')]);
    await c.billing.refund(done.charge.chargeId, 'third');
    expect(c.stripe.refunds).toHaveLength(1);
  });

  it('refuses to refund a payment that was never taken', async () => {
    const c = await billingSetup();
    const q = await c.billing.quote('t-zb', { domainId: c.domainId, sku: 'site', term: 'monthly' });
    const started = await c.billing.startCheckout(c.user, { domainId: c.domainId, sku: 'site', term: 'monthly', expectedPriceMinor: q.subtotalMinor, consent: true }, c.key());
    await expect(c.billing.refund(started.charge.chargeId, 'test')).rejects.toMatchObject({ status: 409 });
    await expect(c.billing.refund(randomUUID(), 'test')).rejects.toMatchObject({ status: 404 });
  });

  it('refunding an earlier payment does not end a plan that has since been renewed', async () => {
    const c = await billingSetup();
    const { done } = await c.buy('site', 'monthly');
    c.advance(31 * DAY);
    await c.billing.runBilling();
    await c.billing.refund(done.charge.chargeId, 'goodwill on the first month');
    expect(await c.state()).toBe('paid');
  });

  it('a refunded customer cannot spend credits that were removed', async () => {
    const c = await billingSetup();
    const { done } = await c.buy('site', 'monthly');
    await c.billing.refund(done.charge.chargeId, 'refund');
    const r = await c.credits.reserve({ tenantId: 't-zb', domainId: c.domainId, idempotencyKey: 'after-refund', action: 'standard_edit', units: 1, now: c.now() });
    expect(r.kind).toBe('insufficient');
  });

  it('a plan refund removes plan credits but keeps separately-purchased pack credits', async () => {
    const c = await billingSetup();
    const { done } = await c.buy('site', 'monthly');
    // A separately-paid credit pack for the same site.
    await c.credits.grant({ tenantId: 't-zb', domainId: c.domainId, kind: 'pack', units: 25, expiresAt: null, grantKey: 'pack-paid-1' });
    expect(await c.balance()).toBe(40 + 43 + 25);

    await c.billing.refund(done.charge.chargeId, 'refund the plan');
    // Plan + trial credits are gone; the paid pack survives.
    expect(await c.balance()).toBe(25);
    const r = await c.credits.reserve({ tenantId: 't-zb', domainId: c.domainId, idempotencyKey: 'pack-after-refund', action: 'standard_edit', units: 1, now: c.now() });
    expect(r.kind).not.toBe('insufficient');
  });

  it('a lost chargeback on the funding payment ends the plan and removes its credits', async () => {
    const c = await billingSetup();
    const { done } = await c.buy('site', 'monthly');
    expect(await c.state()).toBe('paid');
    await c.billing.chargebackLost(done.charge.chargeId);
    expect(await c.state()).toBe('lapsed');
    expect(await c.balance()).toBe(0);
  });

  it('a lost chargeback on an older payment does NOT end a plan a newer paid charge funds', async () => {
    const c = await billingSetup();
    const { done } = await c.buy('site', 'monthly');
    c.advance(31 * DAY);
    await c.billing.runBilling(); // renewal: a newer PAID charge now funds the plan
    await c.billing.chargebackLost(done.charge.chargeId);
    expect(await c.state()).toBe('paid');
  });
});

describe('Zalfie billing: finance list', () => {
  it('lists the newest payments with site and customer, newest first, and can filter by status', async () => {
    const c = await billingSetup();
    const { done } = await c.buy('site', 'monthly');
    c.advance(DAY);
    await c.billing.refund(done.charge.chargeId, 'test');
    const all = await c.billing.listForAdmin();
    expect(all[0]).toMatchObject({ chargeId: done.charge.chargeId, status: 'REFUNDED', domainName: 'bakery.com', customerEmail: 'owner@bakery.example', tenantId: 't-zb' });
    expect(all[0]!.invoiceNumber).toMatch(/^INV-/);
    expect(await c.billing.listForAdmin(10, 'PAID')).toHaveLength(0);
    expect(await c.billing.listForAdmin(10, 'REFUNDED')).toHaveLength(1);
  });
});

describe('Zalfie billing: bundles', () => {
  it('gives a site a plan at no charge, with its credits, and does not overwrite a paid plan', async () => {
    const c = await billingSetup();
    const e = await c.billing.activateBundle('t-zb', c.domainId, { bundleSku: 'starter-bundle', sku: 'site', term: 'monthly', months: 12 });
    expect(e.state).toBe('paid');
    expect(e.periodEnd).toBe('2027-12-23T10:00:00.000Z');
    expect(await c.balance()).toBe(83);
    expect(c.stripe.captured).toHaveLength(0);
    await expect(c.billing.activateBundle('t-zb', c.domainId, { bundleSku: 'x', sku: 'site', term: 'monthly' })).rejects.toMatchObject({ status: 409 });
    // Not billed: there is nothing to renew off a card.
    c.advance(366 * DAY);
    expect((await c.billing.runBilling()).renewed).toBe(0);
  });
});

describe('Zalfie billing: the public site follows the plan', () => {
  it('serves the site while paid or in grace, and shows the neutral page once the plan has ended', async () => {
    const c = await billingSetup();
    const page = { published: { headline: 'x' }, suspendedAt: null };
    const fakeStore = { getStarterPageByDomain: async () => page } as unknown as import('../src/store/types.js').Store;
    const domain = (await c.store.getDomain('t-zb', c.domainId))!;
    const provider = makePublishedSiteProvider(fakeStore, () => '<html>live</html>', async (d) =>
      (await c.entitlementService.getEffective(d.tenantId, d.domainId)).access.siteLive);
    expect(await provider(domain)).toEqual({ blocked: true }); // no plan
    await c.buy('site', 'monthly');
    expect(await provider(domain)).toEqual({ html: '<html>live</html>' });
    c.stripe.declineWith = 'declined';
    c.advance(31 * DAY);
    await c.billing.runBilling();
    expect(await provider(domain)).toEqual({ html: '<html>live</html>' }); // grace: still online
    c.advance(8 * DAY);
    await c.billing.runBilling();
    expect(await provider(domain)).toEqual({ blocked: true }); // offline, not deleted
    expect(page.published).toBeTruthy();
  });

  it('without a plan check the site is served as before', async () => {
    const fakeStore = { getStarterPageByDomain: async () => ({ published: { headline: 'x' }, suspendedAt: null }) } as unknown as import('../src/store/types.js').Store;
    const provider = makePublishedSiteProvider(fakeStore, () => '<html>old</html>');
    expect(await provider({ tenantId: 't', domainId: 'd', nameULabel: 'a.com' } as never)).toEqual({ html: '<html>old</html>' });
  });
});

