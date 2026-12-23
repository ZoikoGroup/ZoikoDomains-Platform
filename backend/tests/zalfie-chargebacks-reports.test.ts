// Stage 7: chargebacks through the Stripe webhook, the customer emails, and the Finance report.
import { describe, expect, it } from 'vitest';
import { DAY, trialHarness } from './helpers/zalfie-harness.js';

type H = Awaited<ReturnType<typeof trialHarness>>;
type Owner = Awaited<ReturnType<H['owner']>>;

async function setup() {
  const h = await trialHarness({ billing: true, controls: true });
  const a = await h.owner('buyer@example.com');
  await h.store.setDefaultPaymentMethod(a.tenantId, 'pm_card'); // renewals need a saved card
  return { h, a };
}

async function buy(h: H, a: Owner, key = 'buy-key-1') {
  const q = await h.billing!.quote(a.tenantId, { domainId: a.domainId, sku: 'site', term: 'monthly' });
  const started = await h.billing!.startCheckout(a.actor, { domainId: a.domainId, sku: 'site', term: 'monthly', expectedPriceMinor: q.subtotalMinor, consent: true }, key);
  const intent = h.stripe.lastIntentId();
  h.stripe.confirm(intent);
  await h.billing!.completeCheckout(a.actor, started.charge.chargeId, intent);
  return { chargeId: started.charge.chargeId, intent };
}

const dispute = (id: string, status: string, over: Record<string, unknown> = {}) => ({
  id, amountMinor: 1499, currency: 'usd', reason: 'fraudulent', status, evidenceDueBy: '2027-01-10T00:00:00.000Z', ...over,
});
const webhook = (h: H, eventId: string, type: string, intent: string, d: ReturnType<typeof dispute>) => {
  h.stripe.nextWebhook = { id: eventId, type, paymentIntentId: intent, dispute: d };
  return h.payments.handleWebhook(Buffer.from('{}'), 'sig');
};

describe('chargebacks', () => {
  it('an opened dispute is recorded, flagged and sent to Finance, and the plan stays on', async () => {
    const { h, a } = await setup();
    const { chargeId, intent } = await buy(h, a);
    expect(await webhook(h, 'evt_1', 'charge.dispute.created', intent, dispute('dp_1', 'needs_response'))).toEqual({ received: true });

    const d = await h.controlsStore.getDispute('dp_1');
    expect(d).toMatchObject({ chargeId, tenantId: a.tenantId, amountMinor: 1499, status: 'needs_response', outcome: null });
    const flags = (await h.controls!.listFlags('open')).filter((f) => f.kind === 'dispute');
    expect(flags).toHaveLength(1);
    expect(flags[0]!.detail).toMatchObject({ disputeId: 'dp_1', chargeId });
    expect(h.alerts.filter((x) => /disputed/.test(x.subject))).toHaveLength(1);
    expect(h.alerts.at(-1)!.text).toMatch(/Evidence is due by 2027-01-10/);
    expect((await h.entitlements.getEffective(a.tenantId, a.domainId)).state).toBe('paid');
    expect((await h.charges.getChargeById(chargeId))!.status).toBe('PAID');
  });

  it('Stripe sending the same event twice, or an update to the same dispute, alerts once', async () => {
    const { h, a } = await setup();
    const { intent } = await buy(h, a);
    await webhook(h, 'evt_1', 'charge.dispute.created', intent, dispute('dp_1', 'needs_response'));
    expect(await webhook(h, 'evt_1', 'charge.dispute.created', intent, dispute('dp_1', 'needs_response'))).toMatchObject({ duplicate: true });
    await webhook(h, 'evt_2', 'charge.dispute.updated', intent, dispute('dp_1', 'under_review'));
    expect((await h.controlsStore.getDispute('dp_1'))!.status).toBe('under_review');
    expect(h.alerts.filter((x) => /disputed/.test(x.subject))).toHaveLength(1);
    expect((await h.controls!.listFlags()).filter((f) => f.kind === 'dispute')).toHaveLength(1);
  });

  it('a lost dispute ends the plan like a refund: credits removed, credit note issued, customer told', async () => {
    const { h, a } = await setup();
    const { chargeId, intent } = await buy(h, a);
    expect(await h.balance(a)).toBeGreaterThan(0);
    await webhook(h, 'evt_1', 'charge.dispute.created', intent, dispute('dp_1', 'needs_response'));
    await webhook(h, 'evt_2', 'charge.dispute.closed', intent, dispute('dp_1', 'lost'));

    expect((await h.charges.getChargeById(chargeId))!.status).toBe('CHARGEBACK');
    const eff = await h.entitlements.getEffective(a.tenantId, a.domainId);
    expect(eff.state).toBe('lapsed');
    expect(eff.canExport).toBe(true); // can still take their site
    expect(await h.balance(a)).toBe(0);
    expect(await h.controlsStore.getDispute('dp_1')).toMatchObject({ outcome: 'lost', status: 'lost' });
    expect(await h.store.getZalfieChargeInvoice(a.tenantId, chargeId, 'CREDIT_NOTE')).not.toBeNull();
    expect(h.notices.some((n) => /reversed/.test(n.heading))).toBe(true);
    expect(h.alerts.some((x) => /dispute lost/.test(x.subject))).toBe(true);
    // The same loss delivered again changes nothing more.
    await webhook(h, 'evt_3', 'charge.dispute.funds_withdrawn', intent, dispute('dp_1', 'lost'));
    expect(h.notices.filter((n) => /reversed/.test(n.heading))).toHaveLength(1);
  });

  it('a won dispute changes nothing about the customer\'s plan', async () => {
    const { h, a } = await setup();
    const { chargeId, intent } = await buy(h, a);
    await webhook(h, 'evt_1', 'charge.dispute.created', intent, dispute('dp_1', 'needs_response'));
    await webhook(h, 'evt_2', 'charge.dispute.closed', intent, dispute('dp_1', 'won'));
    expect((await h.charges.getChargeById(chargeId))!.status).toBe('PAID');
    expect((await h.entitlements.getEffective(a.tenantId, a.domainId)).state).toBe('paid');
    expect(await h.controlsStore.getDispute('dp_1')).toMatchObject({ outcome: 'won' });
  });

  it('a lost dispute on an old payment does not end a plan that was renewed since', async () => {
    const { h, a } = await setup();
    const first = await buy(h, a);
    h.advance(31 * DAY);
    const renewed = await h.billing!.runBilling();
    expect(renewed.renewed).toBeGreaterThanOrEqual(1);
    await webhook(h, 'evt_1', 'charge.dispute.closed', first.intent, dispute('dp_old', 'lost'));
    expect((await h.charges.getChargeById(first.chargeId))!.status).toBe('CHARGEBACK');
    expect((await h.entitlements.getEffective(a.tenantId, a.domainId)).state).toBe('paid');
  });

  it('a payment that was already refunded and then disputed is only recorded', async () => {
    const { h, a } = await setup();
    const { chargeId, intent } = await buy(h, a);
    await h.billing!.refund(chargeId, 'asked for it');
    await webhook(h, 'evt_1', 'charge.dispute.closed', intent, dispute('dp_1', 'lost'));
    expect((await h.charges.getChargeById(chargeId))!.status).toBe('REFUNDED');
    expect(await h.controlsStore.getDispute('dp_1')).toMatchObject({ outcome: 'lost' });
  });

  it('a dispute for a payment that is not ours is ignored without error', async () => {
    const { h } = await setup();
    expect(await webhook(h, 'evt_9', 'charge.dispute.created', 'pi_unknown', dispute('dp_x', 'needs_response'))).toEqual({ received: true });
    expect(await h.controlsStore.getDispute('dp_x')).toBeNull();
  });
});

describe('customer emails', () => {
  it('receipt, failed renewal, plan offline and refund all reach the account owner', async () => {
    const { h, a } = await setup();
    const { chargeId } = await buy(h, a);
    expect(h.notices.some((n) => n.tenantId === a.tenantId && /active/.test(n.heading))).toBe(true);

    h.stripe.declineWith = 'Your card was declined';
    h.advance(31 * DAY + 1000);
    await h.billing!.runBilling();
    expect(h.notices.some((n) => /renewal payment failed/.test(n.heading))).toBe(true);

    h.advance(8 * DAY);
    await h.billing!.runBilling();
    expect(h.notices.some((n) => /offline|ended|stopped/i.test(n.heading + n.summary))).toBe(true);

    const b = await h.owner('second@example.com');
    const second = await buy(h, b, 'buy-key-2');
    await h.billing!.refund(second.chargeId, 'asked for it');
    expect(h.notices.some((n) => n.tenantId === b.tenantId && /refunded/.test(n.heading))).toBe(true);
    expect(chargeId).toBeDefined();
  });

  it('an email that cannot be sent never undoes the payment', async () => {
    const { h, a } = await setup();
    // Swap in a broken mailer by wrapping the harness list.
    const original = h.notices.push.bind(h.notices);
    h.notices.push = ((...x: never[]) => { original(...x); throw new Error('smtp down'); }) as never;
    const { chargeId } = await buy(h, a);
    expect((await h.charges.getChargeById(chargeId))!.status).toBe('PAID');
    expect((await h.entitlements.getEffective(a.tenantId, a.domainId)).state).toBe('paid');
  });
});

describe('Finance report', () => {
  it('adds up revenue, refunds, chargebacks, site states and conversion', async () => {
    const { h, a } = await setup();
    const b = await h.owner('b@example.com');
    const c = await h.owner('c@example.com');
    await h.generator.generate(a.actor, a.domainId, h.ok(1)); // a preview that converts
    await buy(h, a, 'k-a');
    const second = await buy(h, b, 'k-b');
    const third = await buy(h, c, 'k-c');
    await h.billing!.refund(second.chargeId, 'asked');
    await webhook(h, 'evt_1', 'charge.dispute.closed', third.intent, dispute('dp_1', 'lost'));
    const d = await h.owner('d@example.com');
    await h.generator.generate(d.actor, d.domainId, h.ok(2)); // a preview still running

    const report = await new (await import('../src/zalfie/reports.js')).ZalfieReports(h.charges, h.ents, h.credits, { now: () => new Date('2026-12-23T10:00:00Z') }).build(3);
    expect(report.months.map((m) => m.month)).toEqual(['2026-10', '2026-11', '2026-12']);
    const dec = report.months.find((m) => m.month === '2026-12')!;
    expect(dec).toMatchObject({ revenueMinor: 3 * 1499, refundedMinor: 2 * 1499, netMinor: 1499, payments: 3 });
    expect(dec.aiSpendMicros).toBeGreaterThan(0);
    expect(report.byPlan).toEqual([{ planSku: 'site', term: 'monthly', revenueMinor: 3 * 1499, refundedMinor: 2 * 1499, payments: 3 }]);
    expect(report.refunds).toEqual({ count: 2, amountMinor: 2 * 1499, chargebacks: 1 });
    expect(report.sites).toMatchObject({ active: 1, trialsRunning: 1 });
    expect(report.conversion).toMatchObject({ trialsStarted: 2, converted: 1, rate: 0.5 });
    expect(report.totals.netMinor).toBe(1499);
    expect(report.totals.aiSpendPercentOfRevenue).toBeGreaterThan(0);
    expect(report.currencies).toEqual(['USD']);
  });

  it('an empty report is all zeros and never divides by zero', async () => {
    const h = await trialHarness({ controls: true });
    const { ZalfieReports } = await import('../src/zalfie/reports.js');
    const r = await new ZalfieReports(h.charges, h.ents, h.credits).build(6);
    expect(r.months).toHaveLength(6);
    expect(r.totals).toEqual({ revenueMinor: 0, refundedMinor: 0, netMinor: 0, aiSpendMicros: 0, aiSpendPercentOfRevenue: null });
    expect(r.conversion.rate).toBeNull();
  });

  it('the CSV has a header and one line per payment, and cannot run a formula in a spreadsheet', async () => {
    const { h, a } = await setup();
    await buy(h, a);
    const { ZalfieReports } = await import('../src/zalfie/reports.js');
    const csv = await new ZalfieReports(h.charges, h.ents, h.credits, { now: () => new Date('2026-12-23T10:00:00Z') }).csv(3);
    const lines = csv.trim().split('\r\n');
    expect(lines[0]).toBe('date,charge_id,tenant_id,domain_id,plan,term,kind,status,net_amount,tax,currency,period_end');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(',site,monthly,PURCHASE,PAID,14.99,0.00,');
    // A tenant id that starts like a formula is neutralised.
    const evil = await h.charges.createCharge({
      tenantId: '=HYPERLINK("http://evil")', domainId: a.domainId, kind: 'PURCHASE', planSku: 'site', planVersion: 1, term: 'monthly',
      planSnapshot: {} as never, periodStart: '2026-12-01T00:00:00Z', periodEnd: '2027-01-01T00:00:00Z', subtotalMinor: 100, currency: 'USD',
      prorationCreditMinor: 0, status: 'PAID', paymentIntentId: null, failureReason: null, idempotencyKey: 'evil', consentAt: null,
    });
    expect(evil.created).toBe(true);
    const csv2 = await new ZalfieReports(h.charges, h.ents, h.credits, { now: () => new Date('2026-12-23T10:00:00Z') }).csv(3);
    expect(csv2).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(csv2).not.toMatch(/,=HYPERLINK/);
  });
});
