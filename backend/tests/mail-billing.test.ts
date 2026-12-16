import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { AuthUser } from '@zoiko/shared';
import { FakeMailHost } from '../src/mail/fake-host.js';
import { MailBillingService } from '../src/mail/mail-billing.js';
import { MailService } from '../src/mail/mail-service.js';
import { MemoryMailStore } from '../src/mail/store.js';
import {
  OffSessionPaymentError,
  PaymentService,
  type StripeGateway,
  type StripeIntentSnapshot,
} from '../src/services/payment-service.js';
import { MemoryStore } from '../src/store/memory.js';
import { InvoiceService } from '../src/services/invoice-service.js';

const DAY = 24 * 60 * 60 * 1000;
const PASSWORD = 'Str0ng!pass';

class FakeStripe implements StripeGateway {
  intents = new Map<string, StripeIntentSnapshot>();
  captured: Array<{ id: string; amount?: number }> = [];
  offSession: Array<{ amountMinor: number; idempotencyKey: string }> = [];
  declineWith: string | null = null;
  private seq = 1;
  async createCustomer() {
    return `cus_${this.seq++}`;
  }
  async createPaymentIntent(input: { amountMinor: number; currency: string; metadata: Record<string, string> }) {
    const id = `pi_${this.seq++}`;
    this.intents.set(id, {
      id,
      status: 'requires_payment_method',
      amount: input.amountMinor,
      currency: input.currency.toLowerCase(),
      paymentMethodId: null,
      metadata: input.metadata,
    });
    return { id, clientSecret: `${id}_secret` };
  }
  /** What the browser does when the customer confirms the card. */
  confirm(id: string) {
    const pi = this.intents.get(id)!;
    pi.status = 'requires_capture';
    pi.paymentMethodId = 'pm_card';
  }
  async createOffSessionAuthorization(input: {
    amountMinor: number;
    currency: string;
    paymentMethodId: string;
    metadata: Record<string, string>;
    idempotencyKey: string;
  }) {
    this.offSession.push(input);
    if (this.declineWith) throw new OffSessionPaymentError(this.declineWith, 'card_declined');
    const id = `pi_${this.seq++}`;
    const pi: StripeIntentSnapshot = {
      id,
      status: 'requires_capture',
      amount: input.amountMinor,
      currency: input.currency.toLowerCase(),
      paymentMethodId: input.paymentMethodId,
      metadata: input.metadata,
    };
    this.intents.set(id, pi);
    return { ...pi };
  }
  async retrievePaymentIntent(id: string) {
    return { ...this.intents.get(id)! };
  }
  async capturePaymentIntent(id: string, amount?: number) {
    const pi = this.intents.get(id)!;
    pi.status = 'succeeded';
    this.captured.push({ id, amount });
    return { ...pi };
  }
  async cancelPaymentIntent(id: string) {
    const pi = this.intents.get(id)!;
    pi.status = 'canceled';
    return { ...pi };
  }
  async refundPaymentIntent() {}
  constructWebhookEvent(): never {
    throw new Error('not used');
  }
}

async function setup() {
  let now = new Date('2027-01-10T00:00:00.000Z');
  const store = new MemoryStore();
  const stored = await store.createUser({
    tenantId: 't-mb',
    customerId: '77770001',
    email: 'owner@acme.example',
    passwordHash: 'x',
    displayName: 'Owner',
    emailVerified: true,
    onboardingCompleted: true,
  });
  await store.setDefaultPaymentMethod('t-mb', 'pm_card');
  const user = { userId: stored.userId, tenantId: 't-mb', email: stored.email, displayName: 'Owner' } as unknown as AuthUser;
  const domainId = randomUUID();
  store.domains.set(domainId, {
    domainId, tenantId: 't-mb', nameALabel: 'acme.com', nameULabel: 'acme.com', lifecycleState: 'ACTIVE',
    expiresAt: null, sponsorId: null, accountId: null, epoch: null, autoRenew: true, registrarLock: true,
    dnssecEnabled: false, privacyEnabled: false,
  });
  const stripe = new FakeStripe();
  const payments = new PaymentService(store, stripe);
  const mailStore = new MemoryMailStore();
  const host = new FakeMailHost();
  const mail = new MailService(mailStore, store, host);
  const invoices = new InvoiceService(store, { legalName: 'Zoiko Tech Inc.', address: null, taxIds: [] });
  const billing = new MailBillingService(mailStore, store, payments, host, { now: () => now, invoices });
  const advance = (ms: number) => {
    now = new Date(now.getTime() + ms);
  };
  return { store, stripe, mailStore, host, mail, billing, user, advance, getNow: () => now };
}

/** Buy seats the way the browser does: checkout, confirm card, complete. */
async function buy(ctx: Awaited<ReturnType<typeof setup>>, seats: number, interval: 'MONTH' | 'YEAR' = 'MONTH') {
  const start = await ctx.billing.startCheckout(ctx.user, { planCode: 'business', seats, interval });
  ctx.stripe.confirm(ctx.stripe.intents.get([...ctx.stripe.intents.keys()].at(-1)!)!.id);
  return ctx.billing.completeCheckout(ctx.user, start.charge.chargeId);
}

async function addMailboxes(ctx: Awaited<ReturnType<typeof setup>>, names: string[]) {
  const d = await ctx.mail.enableDomain({ tenantId: 't-mb', userId: ctx.user.userId }, 'acme.com');
  for (const n of names) {
    await ctx.mail.createMailbox({ tenantId: 't-mb', userId: ctx.user.userId }, {
      mailDomainId: d.mailDomainId, localPart: n, displayName: n, password: PASSWORD,
    });
  }
}

describe('mail billing: buying', () => {
  it('charges the full period for a first purchase and grants the seats', async () => {
    const ctx = await setup();
    const quote = await ctx.billing.quote('t-mb', { planCode: 'business', seats: 3, interval: 'MONTH' });
    expect(quote).toMatchObject({ kind: 'PURCHASE', seats: 3, subtotalMinor: 597, periodEnd: '2027-02-10T00:00:00.000Z' });

    const paid = await buy(ctx, 3);
    expect(paid).toMatchObject({ status: 'PAID', kind: 'PURCHASE', totalMinor: 597 });
    expect(ctx.stripe.captured).toEqual([{ id: expect.any(String), amount: 597 }]);
    // Completing again changes nothing.
    expect((await ctx.billing.completeCheckout(ctx.user, paid.chargeId)).status).toBe('PAID');
    expect(ctx.stripe.captured).toHaveLength(1);

    const view = await ctx.billing.billing('t-mb');
    expect(view.subscription).toMatchObject({ seats: 3, status: 'ACTIVE', currentPeriodEnd: '2027-02-10T00:00:00.000Z' });
    await addMailboxes(ctx, ['ada', 'bob', 'cy']);
    expect(view.charges).toHaveLength(1);
  });

  it('will not complete a charge whose card was not confirmed, or another workspace’s charge', async () => {
    const ctx = await setup();
    const start = await ctx.billing.startCheckout(ctx.user, { planCode: 'business', seats: 1, interval: 'MONTH' });
    await expect(ctx.billing.completeCheckout(ctx.user, start.charge.chargeId)).rejects.toMatchObject({ code: 'PAYMENT_NOT_AUTHORIZED' });
    const other = { ...ctx.user, tenantId: 't-other' } as AuthUser;
    await expect(ctx.billing.completeCheckout(other, start.charge.chargeId)).rejects.toMatchObject({ code: 'MAIL_CHARGE_NOT_FOUND' });
  });

  it('prorates seats added mid-period and keeps the renewal date', async () => {
    const ctx = await setup();
    await buy(ctx, 2, 'YEAR');
    ctx.advance(182 * DAY); // about half the year left
    const q = await ctx.billing.quote('t-mb', { planCode: 'business', seats: 4, interval: 'YEAR' });
    expect(q.kind).toBe('SEATS_ADD');
    expect(q.seatsCharged).toBe(2);
    expect(q.subtotalMinor).toBeGreaterThan(1900);
    expect(q.subtotalMinor).toBeLessThan(2100); // ~half of 2 x $19.90
    expect(q.periodEnd).toBe('2028-01-10T00:00:00.000Z');
    await expect(ctx.billing.quote('t-mb', { planCode: 'business', seats: 2, interval: 'YEAR' })).rejects.toMatchObject({
      code: 'MAIL_NO_CHARGE_NEEDED',
    });
    await expect(ctx.billing.quote('t-mb', { planCode: 'business', seats: 3, interval: 'MONTH' })).rejects.toMatchObject({
      code: 'MAIL_PLAN_CHANGE_UNSUPPORTED',
    });
  });
});

describe('mail billing: buying seats at the mail provider', () => {
  it('buys the paid seats at the provider once payment is confirmed, and only the new ones later', async () => {
    const ctx = await setup();
    await buy(ctx, 2, 'YEAR');
    await ctx.billing.settled();
    expect(ctx.host.seatPurchases).toEqual([2]);
    // Completing the same charge again buys nothing more.
    const again = await ctx.billing.billing('t-mb');
    await ctx.billing.completeCheckout(ctx.user, again.charges[0]!.chargeId);
    await ctx.billing.settled();
    expect(ctx.host.seatPurchases).toEqual([2]);

    ctx.advance(30 * DAY);
    const start = await ctx.billing.startCheckout(ctx.user, { planCode: 'business', seats: 3, interval: 'YEAR' });
    ctx.stripe.confirm([...ctx.stripe.intents.keys()].at(-1)!);
    await ctx.billing.completeCheckout(ctx.user, start.charge.chargeId);
    await ctx.billing.settled();
    expect(ctx.host.seatPurchases).toEqual([2, 1]);
  });

  it('buys nothing when unpaid, and a renewal buys nothing (the provider renews its own)', async () => {
    const ctx = await setup();
    await ctx.billing.startCheckout(ctx.user, { planCode: 'business', seats: 1, interval: 'MONTH' });
    await ctx.billing.settled();
    expect(ctx.host.seatPurchases).toEqual([]);
    await buy(ctx, 1);
    ctx.advance(32 * DAY);
    await ctx.billing.runBilling();
    await ctx.billing.settled();
    expect(ctx.host.seatPurchases).toEqual([1]);
  });

  it('a provider failure does not undo the payment', async () => {
    const ctx = await setup();
    ctx.host.purchaseSeats = async () => {
      throw new Error('provider down');
    };
    const paid = await buy(ctx, 1);
    await ctx.billing.settled();
    expect(paid.status).toBe('PAID');
  });
});

describe('mail billing: renewals', () => {
  it('renews with the saved card and applies a scheduled seat reduction', async () => {
    const ctx = await setup();
    await buy(ctx, 3);
    await addMailboxes(ctx, ['ada']);
    await ctx.billing.updateSubscription(ctx.user, { seats: 2 });
    await expect(ctx.billing.updateSubscription(ctx.user, { seats: 0 })).rejects.toMatchObject({ code: 'MAIL_SEATS_IN_USE' });

    expect((await ctx.billing.runBilling()).renewed).toBe(0); // not due yet
    ctx.advance(32 * DAY);
    const r = await ctx.billing.runBilling();
    expect(r).toMatchObject({ renewed: 1, failed: 0 });
    expect(ctx.stripe.offSession[0]).toMatchObject({ amountMinor: 398 }); // 2 seats x $1.99
    const view = await ctx.billing.billing('t-mb');
    expect(view.subscription).toMatchObject({ seats: 2, pendingSeats: null, status: 'ACTIVE', currentPeriodEnd: '2027-03-10T00:00:00.000Z' });
  });

  it('runs the failed-payment sequence: past due, suspended after 7 days, deleted after 30 more', async () => {
    const ctx = await setup();
    await buy(ctx, 2);
    await addMailboxes(ctx, ['ada', 'bob']);
    ctx.stripe.declineWith = 'Your card was declined.';
    ctx.advance(32 * DAY);

    expect(await ctx.billing.runBilling()).toMatchObject({ failed: 1 });
    let view = await ctx.billing.billing('t-mb');
    expect(view.subscription).toMatchObject({ status: 'PAST_DUE' });
    expect(view.subscription?.suspendOn).toBe(new Date(ctx.getNow().getTime() + 7 * DAY).toISOString());
    expect((await ctx.store.listNotifications('t-mb')).some((n) => n.title === 'Email renewal payment failed')).toBe(true);
    // Mail keeps working while past due; no retry within 24 hours.
    expect((await ctx.mail.listMailboxes('t-mb')).every((m) => m.status === 'ACTIVE')).toBe(true);
    await ctx.billing.runBilling();
    expect(ctx.stripe.offSession).toHaveLength(1);

    ctx.advance(7 * DAY);
    expect(await ctx.billing.runBilling()).toMatchObject({ suspended: 1 });
    expect((await ctx.mail.listMailboxes('t-mb')).every((m) => m.status === 'SUSPENDED')).toBe(true);
    expect([...ctx.host.mailboxes.values()].every((m) => m.suspended)).toBe(true);

    ctx.advance(30 * DAY);
    expect(await ctx.billing.runBilling()).toMatchObject({ deleted: 1 });
    expect(await ctx.mail.listMailboxes('t-mb')).toEqual([]);
    expect(ctx.host.mailboxes.size).toBe(0);
    expect((await ctx.billing.billing('t-mb')).subscription).toBeNull();
  });

  it('lifts the suspension when the customer pays', async () => {
    const ctx = await setup();
    await buy(ctx, 1);
    await addMailboxes(ctx, ['ada']);
    ctx.stripe.declineWith = 'declined';
    ctx.advance(32 * DAY);
    await ctx.billing.runBilling();
    ctx.advance(8 * DAY);
    await ctx.billing.runBilling();
    expect((await ctx.billing.billing('t-mb')).subscription?.status).toBe('SUSPENDED');

    ctx.stripe.declineWith = null;
    const paid = await buy(ctx, 1);
    expect(paid.kind).toBe('RENEWAL');
    expect((await ctx.billing.billing('t-mb')).subscription).toMatchObject({ status: 'ACTIVE', pastDueSince: null, suspendedAt: null });
    expect((await ctx.mail.listMailboxes('t-mb'))[0]?.status).toBe('ACTIVE');
    expect([...ctx.host.mailboxes.values()][0]?.suspended).toBe(false);
  });

  it('a cancellation ends on the renewal date: no charge, mailboxes deleted', async () => {
    const ctx = await setup();
    await buy(ctx, 2);
    await addMailboxes(ctx, ['ada']);
    await ctx.billing.updateSubscription(ctx.user, { cancelAtPeriodEnd: true });
    ctx.advance(10 * DAY);
    expect(await ctx.billing.runBilling()).toMatchObject({ canceled: 0 }); // still paid until the renewal date
    expect(await ctx.mailStore.listMailboxes('t-mb')).toHaveLength(1);
    ctx.advance(22 * DAY);
    expect(await ctx.billing.runBilling()).toMatchObject({ canceled: 1, renewed: 0 });
    expect(ctx.stripe.offSession).toHaveLength(0);
    expect(await ctx.mailStore.listMailboxes('t-mb')).toHaveLength(0);
    expect(ctx.host.mailboxes.size).toBe(0);
    expect((await ctx.billing.billing('t-mb')).subscription).toBeNull();
  });
});

describe('mail billing: unused provider subscriptions', () => {
  const at = (ctx: Awaited<ReturnType<typeof setup>>, days: number) => new Date(ctx.getNow().getTime() + days * DAY).toISOString();
  const withRelease = (ctx: Awaited<ReturnType<typeof setup>>) =>
    new MailBillingService(ctx.mailStore, ctx.store, new PaymentService(ctx.store, ctx.stripe), ctx.host, {
      now: () => ctx.getNow(),
      releaseUnusedSeats: true,
    });

  it('keeps what customers paid for, and cancels extras only just before they renew', async () => {
    const ctx = await setup();
    await buy(ctx, 2); // 2 paid, 0 used -> 2 unused are paid for
    ctx.host.unusedSeats.push(
      { id: 'a', renewAt: at(ctx, 1) },
      { id: 'b', renewAt: at(ctx, 1.5) },
      { id: 'c', renewAt: at(ctx, 1.8) },
      { id: 'd', renewAt: at(ctx, 20) },
    );
    const billing = withRelease(ctx);
    // 4 unused, 2 paid for -> 2 extra; the two renewing soonest go, the far one waits.
    expect((await billing.runBilling()).released).toBe(2);
    expect(ctx.host.releasedSeats).toEqual(['a', 'b']);
    expect(ctx.host.unusedSeats.map((x) => x.id)).toEqual(['c', 'd']);
    expect((await billing.runBilling()).released).toBe(0);
  });

  it('never releases when turned off (dev copies of the provider account)', async () => {
    const ctx = await setup();
    ctx.host.unusedSeats.push({ id: 'a', renewAt: at(ctx, 1) });
    expect((await ctx.billing.runBilling()).released ?? 0).toBe(0);
    expect(ctx.host.releasedSeats).toEqual([]);
  });
});

describe('mail billing: emails to the owner', () => {
  it('emails the owner when the plan starts (with auto-renew info) and when a cancelled plan ends', async () => {
    const ctx = await setup();
    const sent: { to: string; heading: string; summary: string }[] = [];
    const email = { sendMailPlanNoticeEmail: async (m: { to: string; heading: string; summary: string }) => void sent.push(m) };
    const billing = new MailBillingService(ctx.mailStore, ctx.store, new PaymentService(ctx.store, ctx.stripe), ctx.host, {
      now: () => ctx.getNow(),
      email,
    });
    const start = await billing.startCheckout(ctx.user, { planCode: 'business', seats: 1, interval: 'MONTH' });
    ctx.stripe.confirm([...ctx.stripe.intents.keys()].at(-1)!);
    await billing.completeCheckout(ctx.user, start.charge.chargeId);
    expect(sent[0]).toMatchObject({ to: 'owner@acme.example', heading: 'Email plan active' });
    expect(sent[0]!.summary).toMatch(/renews automatically/);

    await billing.updateSubscription(ctx.user, { cancelAtPeriodEnd: true });
    ctx.advance(32 * DAY);
    await billing.runBilling();
    expect(sent.map((m) => m.heading)).toContain('Email plan ended');
  });
});

describe('mail billing: domain expiry', () => {
  const setExpiry = (ctx: Awaited<ReturnType<typeof setup>>, iso: string) => {
    for (const d of ctx.store.domains.values()) if (d.nameALabel === 'acme.com') d.expiresAt = iso;
  };

  it('warns once before expiry and once when expired', async () => {
    const ctx = await setup();
    await buy(ctx, 1);
    await addMailboxes(ctx, ['ada']);
    setExpiry(ctx, new Date(ctx.getNow().getTime() + 10 * DAY).toISOString());
    await ctx.billing.runBilling();
    await ctx.billing.runBilling();
    const events = (await ctx.mailStore.listEvents('t-mb', 50)).filter((e) => e.action === 'DOMAIN_EXPIRY_NOTICE');
    expect(events.map((e) => e.target)).toEqual([expect.stringMatching(/^acme\.com:expiring:/)]);
    ctx.advance(11 * DAY);
    await ctx.billing.runBilling();
    await ctx.billing.runBilling();
    const after = (await ctx.mailStore.listEvents('t-mb', 50)).filter((e) => e.action === 'DOMAIN_EXPIRY_NOTICE');
    expect(after).toHaveLength(2);
    expect(await ctx.mailStore.listMailboxes('t-mb')).toHaveLength(1); // not deleted yet
  });

  it('domain expired on the email renewal date: holds without charging, renews normally once the domain is renewed', async () => {
    const ctx = await setup();
    await buy(ctx, 1);
    await addMailboxes(ctx, ['ada']);
    setExpiry(ctx, new Date(ctx.getNow().getTime() + 10 * DAY).toISOString());
    ctx.advance(32 * DAY); // email renewal due; domain expired 22 days ago
    expect(await ctx.billing.runBilling()).toMatchObject({ renewed: 0, failed: 0 });
    expect(ctx.stripe.offSession).toHaveLength(0);
    ctx.advance(3 * DAY);
    await ctx.billing.runBilling();
    expect(ctx.stripe.offSession).toHaveLength(0); // still held, still not charged
    // Customer renews the domain: the email renewal goes through, mailbox kept.
    setExpiry(ctx, new Date(ctx.getNow().getTime() + 365 * DAY).toISOString());
    expect(await ctx.billing.runBilling()).toMatchObject({ renewed: 1 });
    expect(ctx.stripe.offSession).toHaveLength(1);
    expect(await ctx.mailStore.listMailboxes('t-mb')).toHaveLength(1);
  });

  it('domain still expired after the 7-day hold: its mailboxes are deleted, nothing charged for them', async () => {
    const ctx = await setup();
    await buy(ctx, 1);
    await addMailboxes(ctx, ['ada']);
    setExpiry(ctx, new Date(ctx.getNow().getTime() + 10 * DAY).toISOString());
    ctx.advance(32 * DAY);
    await ctx.billing.runBilling(); // held
    ctx.advance(8 * DAY);
    await ctx.billing.runBilling();
    expect(await ctx.mailStore.listMailboxes('t-mb')).toHaveLength(0);
    expect(ctx.host.mailboxes.size).toBe(0);
    expect(ctx.stripe.offSession).toHaveLength(0); // no mailboxes left -> plan ends, no charge
  });

  it('deletes mailboxes on a lost domain at the next renewal, and charges for what is left', async () => {
    const ctx = await setup();
    await buy(ctx, 1);
    await addMailboxes(ctx, ['ada']);
    setExpiry(ctx, new Date(ctx.getNow().getTime() - 45 * DAY).toISOString());
    ctx.advance(32 * DAY);
    await ctx.billing.runBilling();
    expect(await ctx.mailStore.listMailboxes('t-mb')).toHaveLength(0);
    expect(ctx.host.mailboxes.size).toBe(0);
  });
});

describe('mail billing: invoices', () => {
  it('issues a numbered invoice for each paid charge, shared with domain numbering, with a PDF', async () => {
    const ctx = await setup();
    const first = await buy(ctx, 3);
    let view = await ctx.billing.billing('t-mb');
    const inv1 = view.charges[0]?.invoiceNumber;
    expect(inv1).toMatch(/^INV-\d{4}-000001$/);

    const { filename, bytes } = await ctx.billing.invoicePdf('t-mb', first.chargeId);
    expect(filename).toBe(`${inv1}.pdf`);
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-');
    const stored = await ctx.store.getMailChargeInvoice('t-mb', first.chargeId, 'INVOICE');
    expect(stored).toMatchObject({ orderId: null, mailChargeId: first.chargeId, totalMinor: 597 });
    expect(stored?.snapshot.lines[0]?.description).toBe('Business Email - 3 mailboxes, monthly');
    expect(stored?.snapshot.lines[0]?.detail).toBe('Service until 10 Feb 2027');

    // Renewal gets the next number; the same charge never gets two invoices.
    ctx.advance(32 * DAY);
    await ctx.billing.runBilling();
    view = await ctx.billing.billing('t-mb');
    expect(view.charges.map((c) => c.invoiceNumber)).toEqual([expect.stringMatching(/-000002$/), inv1]);
    await ctx.billing.invoicePdf('t-mb', first.chargeId);
    expect((await ctx.store.listInvoicesForMailCharges([first.chargeId])).length).toBe(1);
  });

  it('gives no invoice for unpaid charges or other workspaces', async () => {
    const ctx = await setup();
    const start = await ctx.billing.startCheckout(ctx.user, { planCode: 'business', seats: 1, interval: 'MONTH' });
    await expect(ctx.billing.invoicePdf('t-mb', start.charge.chargeId)).rejects.toMatchObject({ code: 'INVOICE_NOT_AVAILABLE' });
    await expect(ctx.billing.invoicePdf('t-other', start.charge.chargeId)).rejects.toMatchObject({ code: 'MAIL_CHARGE_NOT_FOUND' });
  });
});

describe('mail billing: bought in the domain checkout', () => {
  async function domainPayment(ctx: Awaited<ReturnType<typeof setup>>, tenantId = 't-mb') {
    // The domain checkout creates the Stripe customer before taking the payment.
    await ctx.store.updateUser(ctx.user.userId, { stripeCustomerId: 'cus_checkout' });
    const { id } = await ctx.stripe.createPaymentIntent({ amountMinor: 1737, currency: 'USD', metadata: { tenantId } });
    ctx.stripe.confirm(id);
    return id;
  }

  it('charges email to the card used for the domain, with its own invoice', async () => {
    const ctx = await setup();
    const pi = await domainPayment(ctx);
    const charge = await ctx.billing.purchaseWithCheckoutCard(ctx.user, { planCode: 'business', seats: 2, interval: 'YEAR' }, pi);
    expect(charge).toMatchObject({ status: 'PAID', kind: 'PURCHASE', totalMinor: 3980 });
    expect(ctx.stripe.offSession[0]).toMatchObject({ paymentMethodId: 'pm_card', amountMinor: 3980 });
    const view = await ctx.billing.billing('t-mb');
    expect(view.subscription).toMatchObject({ seats: 2, interval: 'YEAR', status: 'ACTIVE' });
    expect(view.charges[0]?.invoiceNumber).toMatch(/^INV-/);
  });

  it('charges nothing and says so when the card needs the customer', async () => {
    const ctx = await setup();
    const pi = await domainPayment(ctx);
    ctx.stripe.declineWith = 'This card requires authentication.';
    await expect(
      ctx.billing.purchaseWithCheckoutCard(ctx.user, { planCode: 'business', seats: 1, interval: 'MONTH' }, pi),
    ).rejects.toMatchObject({ code: 'MAIL_CARD_NOT_CHARGED' });
    const view = await ctx.billing.billing('t-mb');
    expect(view.subscription).toBeNull();
    expect(view.charges[0]).toMatchObject({ status: 'FAILED' });
  });

  it('refuses another workspace’s payment', async () => {
    const ctx = await setup();
    const pi = await domainPayment(ctx, 't-other');
    await expect(
      ctx.billing.purchaseWithCheckoutCard(ctx.user, { planCode: 'business', seats: 1, interval: 'MONTH' }, pi),
    ).rejects.toMatchObject({ code: 'PAYMENT_MISMATCH' });
  });
});

describe('mail billing: cancel one mailbox', () => {
  const actor = (ctx: Awaited<ReturnType<typeof setup>>) => ({ tenantId: 't-mb', userId: ctx.user.userId });
  const box = async (ctx: Awaited<ReturnType<typeof setup>>, name: string) =>
    (await ctx.mailStore.listMailboxes('t-mb')).find((b) => b.localPart === name)!;

  it('cancels only that mailbox at renewal: others untouched, it is never charged', async () => {
    const ctx = await setup();
    await buy(ctx, 3);
    await addMailboxes(ctx, ['ada', 'bob', 'cy']);
    const bob = await box(ctx, 'bob');
    const dto = await ctx.mail.setMailboxCancelAtRenewal(actor(ctx), bob.mailboxId, true);
    expect(dto.cancelAtRenewal).toBe(true);
    // Repeating it does not take a second seat away.
    await ctx.mail.setMailboxCancelAtRenewal(actor(ctx), bob.mailboxId, true);
    expect((await ctx.billing.billing('t-mb')).subscription).toMatchObject({ seats: 3, pendingSeats: 2 });
    expect((await box(ctx, 'ada')).cancelAtRenewal).toBeFalsy();
    expect((await box(ctx, 'bob')).status).toBe('ACTIVE'); // works until renewal

    ctx.advance(32 * DAY);
    await ctx.billing.runBilling();
    expect(ctx.stripe.offSession[0]).toMatchObject({ amountMinor: 398 }); // 2 seats
    expect((await ctx.mailStore.listMailboxes('t-mb')).map((b) => b.localPart).sort()).toEqual(['ada', 'cy']);
    expect(ctx.host.mailboxes.has(bob.providerRef!)).toBe(false);
  });

  it('undo restores the seat; undo is refused when the renewal has no room', async () => {
    const ctx = await setup();
    await buy(ctx, 2);
    await addMailboxes(ctx, ['ada', 'bob']);
    const ada = await box(ctx, 'ada');
    await ctx.mail.setMailboxCancelAtRenewal(actor(ctx), ada.mailboxId, true);
    await ctx.mail.setMailboxCancelAtRenewal(actor(ctx), ada.mailboxId, false);
    expect((await ctx.billing.billing('t-mb')).subscription).toMatchObject({ seats: 2, pendingSeats: null });

    await ctx.mail.setMailboxCancelAtRenewal(actor(ctx), ada.mailboxId, true);
    await ctx.billing.updateSubscription(ctx.user, { seats: 2 }); // seat given back to the renewal count
    await expect(ctx.mail.setMailboxCancelAtRenewal(actor(ctx), ada.mailboxId, false)).rejects.toMatchObject({ code: 'MAIL_SEATS_NEED_PAYMENT' });
  });

  it('delete and stop paying: renewal drops a seat and no replacement seat is bought', async () => {
    const ctx = await setup();
    await buy(ctx, 2);
    await ctx.billing.settled();
    await addMailboxes(ctx, ['ada', 'bob']);
    const before = ctx.host.seatPurchases.length;
    await ctx.mail.deleteMailbox(actor(ctx), (await box(ctx, 'bob')).mailboxId, 'STOP_PAYING');
    expect(ctx.host.seatPurchases.length).toBe(before);
    expect((await ctx.billing.billing('t-mb')).subscription).toMatchObject({ seats: 2, pendingSeats: 1 });
    ctx.advance(32 * DAY);
    await ctx.billing.runBilling();
    expect(ctx.stripe.offSession[0]).toMatchObject({ amountMinor: 199 });
  });

  it('delete keeping the slot still renews every seat; deleting a cancelled mailbox never drops two seats', async () => {
    const ctx = await setup();
    await buy(ctx, 3);
    await addMailboxes(ctx, ['ada', 'bob', 'cy']);
    await ctx.mail.deleteMailbox(actor(ctx), (await box(ctx, 'ada')).mailboxId, 'KEEP_SLOT');
    expect((await ctx.billing.billing('t-mb')).subscription).toMatchObject({ pendingSeats: null });
    const bob = await box(ctx, 'bob');
    await ctx.mail.setMailboxCancelAtRenewal(actor(ctx), bob.mailboxId, true);
    await ctx.mail.deleteMailbox(actor(ctx), bob.mailboxId, 'STOP_PAYING');
    expect((await ctx.billing.billing('t-mb')).subscription).toMatchObject({ pendingSeats: 2 });
  });

  it('cancelled mailboxes do not block lowering the renewal count', async () => {
    const ctx = await setup();
    await buy(ctx, 2);
    await addMailboxes(ctx, ['ada', 'bob']);
    await ctx.mail.setMailboxCancelAtRenewal(actor(ctx), (await box(ctx, 'ada')).mailboxId, true);
    await ctx.mail.setMailboxCancelAtRenewal(actor(ctx), (await box(ctx, 'bob')).mailboxId, true);
    expect((await ctx.billing.billing('t-mb')).subscription).toMatchObject({ pendingSeats: 0 });
    ctx.advance(32 * DAY);
    await ctx.billing.runBilling();
    expect(ctx.stripe.offSession).toHaveLength(0);
    expect(await ctx.mailStore.listMailboxes('t-mb')).toHaveLength(0);
  });
});
