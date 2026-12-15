import {
  MAIL_PAST_DUE_GRACE_DAYS,
  MAIL_SUSPENDED_DAYS,
  type AuthUser,
  type MailBillingDto,
  type MailBillingInterval,
  type MailChargeDto,
  type MailQuoteDto,
  type MailQuoteRequest,
  type TaxSummaryDto,
} from '@zoiko/shared';
import { ProblemError } from '../services/errors.js';
import type { InvoiceService, MailChargeForInvoice } from '../services/invoice-service.js';
import type { PaymentService } from '../services/payment-service.js';
import type { Store } from '../store/types.js';
import type { MailHostAdapter } from './host.js';
import type { MailChargeRecord, MailStore, MailSubscriptionRecord } from './store.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Retry a failed renewal at most once a day. */
const RETRY_EVERY_MS = DAY_MS;
/** Card networks will not take less than this; small prorations are rounded up to it. */
const MIN_CHARGE_MINOR = 50;

export function addInterval(fromIso: string, interval: MailBillingInterval): string {
  const d = new Date(fromIso);
  if (interval === 'MONTH') d.setUTCMonth(d.getUTCMonth() + 1);
  else d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d.toISOString();
}

function subtractInterval(fromIso: string, interval: MailBillingInterval): string {
  const d = new Date(fromIso);
  if (interval === 'MONTH') d.setUTCMonth(d.getUTCMonth() - 1);
  else d.setUTCFullYear(d.getUTCFullYear() - 1);
  return d.toISOString();
}

export interface MailBillingRunSummary {
  renewed: number;
  failed: number;
  suspended: number;
  deleted: number;
  canceled: number;
  errors: number;
}

interface Logger {
  error: (msg: string) => void;
}

/**
 * Zoiko Mail recurring billing. Customers buy seats (mailboxes) per month or year; the lifecycle
 * job renews them with the saved card. A failed renewal keeps mail working for 7 days, then
 * mailboxes are suspended (mail kept) for 30 days, then deleted.
 */
export class MailBillingService {
  constructor(
    private readonly mail: MailStore,
    private readonly store: Store,
    private readonly payments: PaymentService,
    private readonly host: MailHostAdapter,
    private readonly opts: { now?: () => Date; logger?: Logger; invoices?: InvoiceService } = {},
  ) {}

  private readonly pendingPurchases: Promise<unknown>[] = [];

  private now(): Date {
    return this.opts.now ? this.opts.now() : new Date();
  }

  // ---------------------------------------------------------------- customer side

  /** Price of what the customer is asking for, without charging. */
  async quote(tenantId: string, input: MailQuoteRequest): Promise<MailQuoteDto> {
    const plan = await this.mail.getPlan(input.planCode);
    const sub = await this.mail.getLiveSubscription(tenantId);
    const keepsOwnPlan = sub?.planCode === input.planCode;
    if (!plan || (!plan.active && !keepsOwnPlan)) {
      throw new ProblemError(422, 'MAIL_PLAN_UNKNOWN', 'That email plan is not available');
    }
    const unitPriceMinor = input.interval === 'MONTH' ? plan.priceMonthMinor : plan.priceYearMinor;
    const nowIso = this.now().toISOString();
    const used = (await this.mail.listMailboxes(tenantId)).length;
    if (input.seats < used) {
      throw new ProblemError(409, 'MAIL_SEATS_IN_USE', `You have ${used} mailboxes, so choose at least ${used}.`);
    }
    const base = { planCode: plan.code, interval: input.interval, unitPriceMinor, currency: plan.currency };

    if (!sub) {
      return {
        ...base,
        kind: 'PURCHASE',
        seats: input.seats,
        seatsCharged: input.seats,
        subtotalMinor: unitPriceMinor * input.seats,
        periodEnd: addInterval(nowIso, input.interval),
      };
    }
    if (sub.planCode !== plan.code || sub.interval !== input.interval) {
      throw new ProblemError(
        409,
        'MAIL_PLAN_CHANGE_UNSUPPORTED',
        'Changing plan or billing period is not available yet. Contact support to switch.',
      );
    }
    if (sub.status === 'PAST_DUE' || sub.status === 'SUSPENDED') {
      // Paying an overdue renewal. While past due mail kept working, so the period continues;
      // after suspension the new period starts now.
      const fromIso =
        sub.status === 'SUSPENDED' || addInterval(sub.currentPeriodEnd, sub.interval) <= nowIso ? nowIso : sub.currentPeriodEnd;
      return {
        ...base,
        kind: 'RENEWAL',
        seats: input.seats,
        seatsCharged: input.seats,
        subtotalMinor: unitPriceMinor * input.seats,
        periodEnd: addInterval(fromIso, sub.interval),
      };
    }
    if (input.seats <= sub.seats) {
      throw new ProblemError(
        409,
        'MAIL_NO_CHARGE_NEEDED',
        'You already have that many mailboxes. To reduce, change your seats; it takes effect at renewal.',
      );
    }
    // Adding seats mid-period: pay only for the rest of the current period.
    const added = input.seats - sub.seats;
    const start = new Date(subtractInterval(sub.currentPeriodEnd, sub.interval)).getTime();
    const end = new Date(sub.currentPeriodEnd).getTime();
    const fraction = Math.min(1, Math.max(0, (end - this.now().getTime()) / (end - start)));
    return {
      ...base,
      kind: 'SEATS_ADD',
      seats: input.seats,
      seatsCharged: added,
      subtotalMinor: Math.max(MIN_CHARGE_MINOR, Math.ceil(unitPriceMinor * added * fraction)),
      periodEnd: sub.currentPeriodEnd,
    };
  }

  /** Create the charge and a card authorization for the customer to confirm in the browser. */
  async startCheckout(
    user: AuthUser,
    input: MailQuoteRequest,
  ): Promise<{ charge: MailChargeDto; clientSecret: string; tax: TaxSummaryDto }> {
    const q = await this.quote(user.tenantId, input);
    const charge = await this.mail.createCharge({
      tenantId: user.tenantId,
      kind: q.kind,
      planCode: q.planCode,
      interval: q.interval,
      seats: q.seats,
      seatsCharged: q.seatsCharged,
      periodEnd: q.periodEnd,
      subtotalMinor: q.subtotalMinor,
      taxMinor: 0,
      currency: q.currency,
      status: 'PENDING',
      paymentIntentId: null,
      failureReason: null,
    });
    try {
      const intent = await this.payments.createChargeIntent({
        user,
        reference: charge.chargeId,
        subtotalMinor: q.subtotalMinor,
        currency: q.currency,
        metadata: { source: 'zoiko_mail', mailChargeKind: q.kind, seats: String(q.seats) },
      });
      const updated = await this.mail.updateCharge(charge.chargeId, {
        paymentIntentId: intent.paymentIntentId,
        taxMinor: intent.taxMinor,
      });
      return { charge: chargeDto(updated!), clientSecret: intent.clientSecret, tax: intent.tax };
    } catch (err) {
      await this.mail.updateCharge(charge.chargeId, { status: 'VOID', failureReason: 'Could not start payment' });
      throw err;
    }
  }

  /**
   * Buy email in the same checkout as domains: charge the card the customer just used for the
   * domain payment (saved for off-session use). Fails cleanly (nothing charged) if the bank wants
   * the customer present; they can then finish on the Email page.
   */
  async purchaseWithCheckoutCard(user: AuthUser, input: MailQuoteRequest, paymentIntentId: string): Promise<MailChargeDto> {
    const q = await this.quote(user.tenantId, input);
    const paymentMethodId = await this.payments.paymentMethodOf(paymentIntentId, user.tenantId);
    const charge = await this.mail.createCharge({
      tenantId: user.tenantId,
      kind: q.kind,
      planCode: q.planCode,
      interval: q.interval,
      seats: q.seats,
      seatsCharged: q.seatsCharged,
      periodEnd: q.periodEnd,
      subtotalMinor: q.subtotalMinor,
      taxMinor: 0,
      currency: q.currency,
      status: 'PENDING',
      paymentIntentId: null,
      failureReason: null,
    });
    const auth = await this.payments.authorizeOffSession({
      tenantId: user.tenantId,
      userId: user.userId,
      quoteIds: [charge.chargeId],
      amountMinor: q.subtotalMinor,
      currency: q.currency,
      paymentMethodId,
      idempotencyKey: `mail-cart:${charge.chargeId}`,
      source: 'zoiko_mail_checkout',
    });
    if (!auth.ok) {
      await this.mail.updateCharge(charge.chargeId, { status: 'FAILED', failureReason: auth.reason.slice(0, 300) });
      throw new ProblemError(
        402,
        'MAIL_CARD_NOT_CHARGED',
        'Your domain order is complete, but email could not be charged to this card. Finish buying email on the Email page.',
      );
    }
    const tax = await this.payments.chargeTax(auth.paymentIntentId);
    const taxMinor = tax?.taxMinor ?? 0;
    await this.mail.updateCharge(charge.chargeId, { paymentIntentId: auth.paymentIntentId, taxMinor });
    await this.payments.captureIntent(auth.paymentIntentId, q.subtotalMinor + taxMinor);
    const paid = await this.applyPaid({ ...charge, paymentIntentId: auth.paymentIntentId, taxMinor }, user.userId);
    return chargeDto(paid);
  }

  /** After the card is confirmed: capture and apply the seats. Safe to call twice. */
  async completeCheckout(user: AuthUser, chargeId: string): Promise<MailChargeDto> {
    const charge = await this.mail.getCharge(user.tenantId, chargeId);
    if (!charge) throw new ProblemError(404, 'MAIL_CHARGE_NOT_FOUND', 'Payment not found');
    if (charge.status === 'PAID') return chargeDto(charge);
    if (charge.status !== 'PENDING' || !charge.paymentIntentId) {
      throw new ProblemError(409, 'MAIL_CHARGE_CLOSED', 'This payment can no longer be completed. Please start again.');
    }
    const total = charge.subtotalMinor + charge.taxMinor;
    const verified = await this.payments.verifyChargeIntent({
      paymentIntentId: charge.paymentIntentId,
      tenantId: user.tenantId,
      reference: charge.chargeId,
      expectedTotalMinor: total,
      currency: charge.currency,
    });
    if (verified.status === 'requires_capture') await this.payments.captureIntent(charge.paymentIntentId, total);
    const paid = await this.applyPaid(charge, user.userId);
    return chargeDto(paid);
  }

  /**
   * Reduce seats from the next renewal (never below mailboxes in use), or undo a reduction.
   * Cancel / resume at period end.
   */
  async updateSubscription(
    user: AuthUser,
    input: { seats?: number; cancelAtPeriodEnd?: boolean },
  ): Promise<MailBillingDto> {
    const sub = await this.mail.getLiveSubscription(user.tenantId);
    if (!sub) throw new ProblemError(404, 'MAIL_NO_PLAN', 'You do not have an email plan yet.');
    const patch: Partial<MailSubscriptionRecord> = {};
    if (input.seats !== undefined) {
      if (input.seats > sub.seats) {
        throw new ProblemError(409, 'MAIL_SEATS_NEED_PAYMENT', 'Adding mailboxes needs a payment. Use checkout to add them.');
      }
      const used = (await this.mail.listMailboxes(user.tenantId)).length;
      if (input.seats < used) {
        throw new ProblemError(409, 'MAIL_SEATS_IN_USE', `You have ${used} mailboxes. Delete some before reducing to ${input.seats}.`);
      }
      patch.pendingSeats = input.seats === sub.seats ? null : input.seats;
    }
    if (input.cancelAtPeriodEnd !== undefined) patch.cancelAtPeriodEnd = input.cancelAtPeriodEnd;
    await this.mail.updateSubscription(sub.subscriptionId, patch);
    await this.mail.recordEvent({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: 'SUBSCRIPTION_CHANGED',
      target: sub.planCode,
      detail: { ...input },
    });
    return this.billing(user.tenantId);
  }

  async billing(tenantId: string): Promise<MailBillingDto> {
    const [sub, charges, boxes] = await Promise.all([
      this.mail.getLiveSubscription(tenantId),
      this.mail.listCharges(tenantId, 50),
      this.mail.listMailboxes(tenantId),
    ]);
    const plus = (iso: string | null, days: number) => (iso ? new Date(new Date(iso).getTime() + days * DAY_MS).toISOString() : null);
    const invoiceNumbers = new Map(
      (this.opts.invoices ? await this.store.listInvoicesForMailCharges(charges.map((c) => c.chargeId)) : [])
        .filter((i) => i.kind === 'INVOICE')
        .map((i) => [i.mailChargeId!, i.number]),
    );
    return {
      subscription: sub
        ? {
            subscriptionId: sub.subscriptionId,
            planCode: sub.planCode,
            seats: sub.seats,
            interval: sub.interval,
            status: sub.status,
            currentPeriodEnd: sub.currentPeriodEnd,
            cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
            pendingSeats: sub.pendingSeats,
            pastDueSince: sub.pastDueSince,
            suspendedAt: sub.suspendedAt,
            suspendOn: sub.status === 'PAST_DUE' ? plus(sub.pastDueSince, MAIL_PAST_DUE_GRACE_DAYS) : null,
            deleteOn:
              sub.status === 'SUSPENDED'
                ? plus(sub.suspendedAt, MAIL_SUSPENDED_DAYS)
                : sub.status === 'PAST_DUE'
                  ? plus(sub.pastDueSince, MAIL_PAST_DUE_GRACE_DAYS + MAIL_SUSPENDED_DAYS)
                  : null,
          }
        : null,
      seatsUsed: boxes.length,
      charges: charges
        .filter((c) => c.status !== 'VOID')
        .map((c) => ({ ...chargeDto(c), invoiceNumber: invoiceNumbers.get(c.chargeId) ?? null })),
    };
  }

  // ---------------------------------------------------------------- lifecycle job

  /** Renew due subscriptions and move unpaid ones through the failed-payment sequence. */
  async runBilling(): Promise<MailBillingRunSummary> {
    const summary: MailBillingRunSummary = { renewed: 0, failed: 0, suspended: 0, deleted: 0, canceled: 0, errors: 0 };
    const now = this.now();
    const nowIso = now.toISOString();
    for (const sub of await this.mail.listSubscriptionsNeedingBilling(nowIso)) {
      try {
        if (sub.status === 'SUSPENDED') {
          const since = sub.suspendedAt ? new Date(sub.suspendedAt).getTime() : now.getTime();
          if (now.getTime() - since >= MAIL_SUSPENDED_DAYS * DAY_MS) {
            await this.deleteAllMailboxes(sub.tenantId);
            await this.mail.updateSubscription(sub.subscriptionId, { status: 'CANCELED' });
            await this.notify(sub.tenantId, 'Email mailboxes deleted', 'Your email plan ended and its mailboxes were deleted.');
            summary.deleted += 1;
          }
          continue;
        }
        if (sub.status === 'ACTIVE' && sub.currentPeriodEnd > nowIso) continue;
        if (sub.cancelAtPeriodEnd) {
          await this.suspend(sub, 'Your email plan was cancelled. Mailboxes are suspended and will be deleted in 30 days.');
          summary.canceled += 1;
          continue;
        }
        if (sub.status === 'PAST_DUE') {
          const since = sub.pastDueSince ? new Date(sub.pastDueSince).getTime() : now.getTime();
          if (now.getTime() - since >= MAIL_PAST_DUE_GRACE_DAYS * DAY_MS) {
            await this.suspend(
              sub,
              `Your email renewal is unpaid. Mailboxes are suspended and will be deleted after ${MAIL_SUSPENDED_DAYS} days.`,
            );
            summary.suspended += 1;
            continue;
          }
          const last = sub.lastRenewalAttemptAt ? new Date(sub.lastRenewalAttemptAt).getTime() : 0;
          if (now.getTime() - last < RETRY_EVERY_MS) continue;
        }
        if (await this.renew(sub)) summary.renewed += 1;
        else summary.failed += 1;
      } catch (err) {
        summary.errors += 1;
        this.opts.logger?.error(`[mail-billing] ${sub.subscriptionId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return summary;
  }

  /** Charge the saved card for the next period. Returns false (and marks past due) on failure. */
  private async renew(sub: MailSubscriptionRecord): Promise<boolean> {
    const nowIso = this.now().toISOString();
    const plan = await this.mail.getPlan(sub.planCode);
    if (!plan) throw new Error(`plan ${sub.planCode} missing`);
    const used = (await this.mail.listMailboxes(sub.tenantId)).length;
    const seats = Math.max(sub.pendingSeats ?? sub.seats, used);
    if (seats === 0) {
      await this.mail.updateSubscription(sub.subscriptionId, { status: 'CANCELED' });
      return true;
    }
    const unit = sub.interval === 'MONTH' ? plan.priceMonthMinor : plan.priceYearMinor;
    const nextEnd = addInterval(sub.currentPeriodEnd, sub.interval);
    const charge = await this.mail.createCharge({
      tenantId: sub.tenantId,
      kind: 'RENEWAL',
      planCode: plan.code,
      interval: sub.interval,
      seats,
      seatsCharged: seats,
      periodEnd: nextEnd > nowIso ? nextEnd : addInterval(nowIso, sub.interval),
      subtotalMinor: unit * seats,
      taxMinor: 0,
      currency: plan.currency,
      status: 'PENDING',
      paymentIntentId: null,
      failureReason: null,
    });

    const fail = async (reason: string) => {
      await this.mail.updateCharge(charge.chargeId, { status: 'FAILED', failureReason: reason.slice(0, 300) });
      const first = sub.status !== 'PAST_DUE';
      await this.mail.updateSubscription(sub.subscriptionId, {
        status: 'PAST_DUE',
        pastDueSince: sub.pastDueSince ?? nowIso,
        lastRenewalAttemptAt: nowIso,
      });
      if (first) {
        await this.notify(
          sub.tenantId,
          'Email renewal payment failed',
          `We could not charge your card for email. Update your card within ${MAIL_PAST_DUE_GRACE_DAYS} days to keep your mailboxes working.`,
          true,
        );
      }
      return false;
    };

    const owner = await this.store.findOwnerEmailByTenant(sub.tenantId);
    if (!owner) return fail('No account owner to charge');
    const card = await this.payments.autoRenewCard(sub.tenantId, owner.userId);
    if (!card) return fail('No saved card');
    const auth = await this.payments.authorizeOffSession({
      tenantId: sub.tenantId,
      userId: owner.userId,
      quoteIds: [charge.chargeId],
      amountMinor: charge.subtotalMinor,
      currency: charge.currency,
      paymentMethodId: card,
      idempotencyKey: `mail-renew:${sub.subscriptionId}:${sub.currentPeriodEnd}:${nowIso.slice(0, 10)}`,
      source: 'zoiko_mail_renewal',
    });
    if (!auth.ok) return fail(auth.reason);
    const tax = await this.payments.chargeTax(auth.paymentIntentId);
    const taxMinor = tax?.taxMinor ?? 0;
    await this.mail.updateCharge(charge.chargeId, { paymentIntentId: auth.paymentIntentId, taxMinor });
    await this.payments.captureIntent(auth.paymentIntentId, charge.subtotalMinor + taxMinor);
    await this.applyPaid({ ...charge, paymentIntentId: auth.paymentIntentId, taxMinor }, null);
    return true;
  }

  /** Mark paid and give the workspace its seats; lifts a billing suspension. */
  private async applyPaid(charge: MailChargeRecord, actorUserId: string | null): Promise<MailChargeRecord> {
    const paid = (await this.mail.updateCharge(charge.chargeId, { status: 'PAID', paidAt: this.now().toISOString() }))!;
    const sub = await this.mail.getLiveSubscription(charge.tenantId);
    const wasBlocked = sub?.status === 'PAST_DUE' || sub?.status === 'SUSPENDED';
    if (!sub) {
      await this.mail.saveSubscription({
        tenantId: charge.tenantId,
        planCode: charge.planCode,
        seats: charge.seats,
        interval: charge.interval,
        status: 'ACTIVE',
        currentPeriodEnd: charge.periodEnd,
        cancelAtPeriodEnd: false,
        pastDueSince: null,
        suspendedAt: null,
        pendingSeats: null,
        lastRenewalAttemptAt: null,
      });
    } else {
      await this.mail.updateSubscription(sub.subscriptionId, {
        seats: charge.seats,
        currentPeriodEnd: charge.periodEnd,
        status: 'ACTIVE',
        pastDueSince: null,
        suspendedAt: null,
        lastRenewalAttemptAt: null,
        // Paying a renewal means the customer wants to continue: clear a scheduled reduction or cancellation.
        ...(charge.kind === 'RENEWAL' ? { pendingSeats: null, cancelAtPeriodEnd: false } : {}),
      });
    }
    if (wasBlocked) await this.restoreMailboxes(charge.tenantId);
    // Buy the newly paid seats at the mail provider now, not when a user is created.
    const newSeats = charge.kind === 'RENEWAL' ? 0 : charge.seats - (sub?.seats ?? 0);
    if (newSeats > 0) this.purchaseProviderSeats(charge.tenantId, newSeats, actorUserId);
    // Invoice failures must not undo a payment; the PDF route issues it on demand later.
    await this.issueInvoice(paid).catch((err) =>
      this.opts.logger?.error(`[mail-billing] invoice for ${paid.chargeId}: ${err instanceof Error ? err.message : String(err)}`),
    );
    await this.mail.recordEvent({
      tenantId: charge.tenantId,
      actorUserId,
      action: 'CHARGE_PAID',
      target: charge.planCode,
      detail: { kind: charge.kind, seats: charge.seats, totalMinor: charge.subtotalMinor + charge.taxMinor },
    });
    return paid;
  }

  /** In the background: a slow or failing provider must never fail a confirmed payment. */
  private purchaseProviderSeats(tenantId: string, count: number, actorUserId: string | null) {
    if (!this.host.purchaseSeats) return;
    const done = this.host
      .purchaseSeats(count)
      .then(() => this.mail.recordEvent({ tenantId, actorUserId, action: 'PROVIDER_SEATS_PURCHASED', target: String(count), detail: { count } }))
      .catch((err: unknown) => {
        // Creating a user still buys one as a fallback, so nobody is left without a mailbox.
        this.opts.logger?.error(`[mail-billing] buying ${count} provider seat(s) for ${tenantId}: ${err instanceof Error ? err.message : String(err)}`);
      });
    this.pendingPurchases.push(done);
  }

  /** For tests and shutdown: wait for background provider purchases. */
  async settled(): Promise<void> {
    await Promise.all(this.pendingPurchases.splice(0));
  }

  private async invoiceInput(charge: MailChargeRecord): Promise<MailChargeForInvoice> {
    const plan = await this.mail.getPlan(charge.planCode);
    return { ...charge, planName: plan?.name ?? charge.planCode };
  }

  private async issueInvoice(charge: MailChargeRecord) {
    if (!this.opts.invoices) return null;
    return this.opts.invoices.ensureForMailCharge(await this.invoiceInput(charge));
  }

  /** PDF invoice for one of the workspace's paid charges. */
  async invoicePdf(tenantId: string, chargeId: string): Promise<{ filename: string; bytes: Uint8Array }> {
    if (!this.opts.invoices) throw new ProblemError(503, 'INVOICES_UNAVAILABLE', 'Invoices are not configured');
    const charge = await this.mail.getCharge(tenantId, chargeId);
    if (!charge) throw new ProblemError(404, 'MAIL_CHARGE_NOT_FOUND', 'Payment not found');
    return this.opts.invoices.pdfForMailCharge(await this.invoiceInput(charge));
  }

  private async suspend(sub: MailSubscriptionRecord, message: string): Promise<void> {
    for (const box of await this.mail.listMailboxes(sub.tenantId)) {
      if (box.status !== 'ACTIVE') continue;
      if (box.providerRef) await this.host.setSuspended(box.providerRef, true);
      await this.mail.updateMailbox(sub.tenantId, box.mailboxId, { status: 'SUSPENDED', suspendedByBilling: true });
    }
    await this.mail.updateSubscription(sub.subscriptionId, { status: 'SUSPENDED', suspendedAt: this.now().toISOString() });
    await this.notify(sub.tenantId, 'Email mailboxes suspended', message, true);
  }

  private async restoreMailboxes(tenantId: string): Promise<void> {
    for (const box of await this.mail.listMailboxes(tenantId)) {
      if (!box.suspendedByBilling) continue;
      if (box.providerRef) await this.host.setSuspended(box.providerRef, false);
      await this.mail.updateMailbox(tenantId, box.mailboxId, { status: 'ACTIVE', suspendedByBilling: false });
    }
  }

  private async deleteAllMailboxes(tenantId: string): Promise<void> {
    for (const box of await this.mail.listMailboxes(tenantId)) {
      if (box.providerRef) await this.host.deleteMailbox(box.providerRef);
      await this.mail.deleteMailbox(tenantId, box.mailboxId);
    }
  }

  private async notify(tenantId: string, title: string, detail: string, actionRequired = false): Promise<void> {
    await this.store
      .createNotification({ tenantId, category: 'billing', title, detail, targetRoute: '/email', actionRequired })
      .catch(() => undefined);
  }
}

function chargeDto(c: MailChargeRecord): MailChargeDto {
  return {
    chargeId: c.chargeId,
    kind: c.kind,
    planCode: c.planCode,
    interval: c.interval,
    seats: c.seats,
    seatsCharged: c.seatsCharged,
    periodEnd: c.periodEnd,
    subtotalMinor: c.subtotalMinor,
    taxMinor: c.taxMinor,
    totalMinor: c.subtotalMinor + c.taxMinor,
    currency: c.currency,
    status: c.status,
    failureReason: c.failureReason,
    createdAt: c.createdAt,
    paidAt: c.paidAt,
  };
}
