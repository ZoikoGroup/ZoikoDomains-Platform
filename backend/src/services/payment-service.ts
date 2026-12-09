import Stripe from 'stripe';
import { formatMoneyMinor, type AuthUser } from '@zoiko/shared';
import type { Store } from '../store/types.js';
import { calculateStackedCouponsDiscount, normalizeCouponList } from '../domain/coupons.js';
import type { EmailService } from './email-service.js';
import { ProblemError } from './errors.js';

export interface StripeIntentSnapshot {
  id: string;
  status: string;
  amount: number;
  currency: string;
  paymentMethodId: string | null;
  metadata: Record<string, string>;
}

export interface StripeWebhookEvent {
  id: string;
  type: string;
  paymentIntentId?: string;
  /** charge.refunded only: whole charge refunded. */
  refundedFully?: boolean;
}

export interface StripeReceiptInfo {
  receiptNumber: string | null;
  receiptUrl: string | null;
  chargeId: string | null;
  paymentIntentId: string;
  cardBrand: string | null;
  cardLast4: string | null;
}

export interface StripeGateway {
  createCustomer(input: { email: string; name: string; tenantId: string }): Promise<string>;
  createPaymentIntent(input: {
    amountMinor: number;
    currency: string;
    customerId: string;
    savePaymentMethod: boolean;
    metadata: Record<string, string>;
  }): Promise<{ id: string; clientSecret: string }>;
  /**
   * Authorize (not capture) a saved card without the customer present, e.g. for auto-renewal.
   * Must throw OffSessionPaymentError when the card is declined or needs authentication.
   */
  createOffSessionAuthorization?(input: {
    amountMinor: number;
    currency: string;
    customerId: string;
    paymentMethodId: string;
    metadata: Record<string, string>;
    idempotencyKey: string;
  }): Promise<StripeIntentSnapshot>;
  retrievePaymentIntent(id: string): Promise<StripeIntentSnapshot>;
  capturePaymentIntent(id: string, amountToCaptureMinor?: number): Promise<StripeIntentSnapshot>;
  cancelPaymentIntent(id: string): Promise<StripeIntentSnapshot>;
  retrieveReceipt?(paymentIntentId: string): Promise<StripeReceiptInfo | null>;
  constructWebhookEvent(rawBody: Buffer, signature: string, secret: string): StripeWebhookEvent;
  /** Refund a captured PaymentIntent (whole amount when `amountMinor` is omitted). */
  refundPaymentIntent(id: string, amountMinor?: number, idempotencyKey?: string): Promise<void>;
}

/** A saved card could not be charged without the customer (declined, SCA required, detached...). */
export class OffSessionPaymentError extends Error {
  constructor(
    message: string,
    readonly code: string | null,
  ) {
    super(message);
  }
}

export class RealStripeGateway implements StripeGateway {
  private readonly client: Stripe;

  constructor(secretKey: string) {
    this.client = new Stripe(secretKey);
  }

  async createCustomer(input: { email: string; name: string; tenantId: string }): Promise<string> {
    const customer = await this.client.customers.create({
      email: input.email,
      name: input.name,
      metadata: { tenantId: input.tenantId },
    });
    return customer.id;
  }

  async createPaymentIntent(input: {
    amountMinor: number;
    currency: string;
    customerId: string;
    savePaymentMethod: boolean;
    metadata: Record<string, string>;
  }): Promise<{ id: string; clientSecret: string }> {
    const intent = await this.client.paymentIntents.create({
      amount: input.amountMinor,
      currency: input.currency.toLowerCase(),
      customer: input.customerId,
      capture_method: 'manual',
      automatic_payment_methods: { enabled: true },
      setup_future_usage: input.savePaymentMethod ? 'off_session' : undefined,
      metadata: input.metadata,
    });
    if (!intent.client_secret) {
      throw new ProblemError(502, 'PAYMENT_SETUP_FAILED', 'Payment provider did not return a client secret');
    }
    return { id: intent.id, clientSecret: intent.client_secret };
  }

  async createOffSessionAuthorization(input: {
    amountMinor: number;
    currency: string;
    customerId: string;
    paymentMethodId: string;
    metadata: Record<string, string>;
    idempotencyKey: string;
  }): Promise<StripeIntentSnapshot> {
    try {
      const pi = await this.client.paymentIntents.create(
        {
          amount: input.amountMinor,
          currency: input.currency.toLowerCase(),
          customer: input.customerId,
          payment_method: input.paymentMethodId,
          off_session: true,
          confirm: true,
          capture_method: 'manual',
          metadata: input.metadata,
        },
        { idempotencyKey: input.idempotencyKey },
      );
      return toSnapshot(pi);
    } catch (err) {
      if (err instanceof Stripe.errors.StripeCardError || err instanceof Stripe.errors.StripeInvalidRequestError) {
        const pi = (err.raw as { payment_intent?: { id?: string } } | undefined)?.payment_intent;
        if (pi?.id) {
          await this.client.paymentIntents.cancel(pi.id).catch(() => undefined);
        }
        throw new OffSessionPaymentError(err.message, err.code ?? null);
      }
      throw err;
    }
  }

  async retrievePaymentIntent(id: string): Promise<StripeIntentSnapshot> {
    const pi = await this.client.paymentIntents.retrieve(id);
    return toSnapshot(pi);
  }

  async capturePaymentIntent(id: string, amountToCaptureMinor?: number): Promise<StripeIntentSnapshot> {
    const pi = await this.client.paymentIntents.capture(
      id,
      amountToCaptureMinor !== undefined ? { amount_to_capture: amountToCaptureMinor } : {},
    );
    return toSnapshot(pi);
  }

  async cancelPaymentIntent(id: string): Promise<StripeIntentSnapshot> {
    const pi = await this.client.paymentIntents.cancel(id);
    return toSnapshot(pi);
  }

  async retrieveReceipt(paymentIntentId: string): Promise<StripeReceiptInfo | null> {
    const pi = await this.client.paymentIntents.retrieve(paymentIntentId, {
      expand: ['latest_charge'],
    });
    const charge =
      pi.latest_charge && typeof pi.latest_charge === 'object'
        ? (pi.latest_charge as Stripe.Charge)
        : null;
    if (!charge) {
      return {
        receiptNumber: null,
        receiptUrl: null,
        chargeId: null,
        paymentIntentId: pi.id,
        cardBrand: null,
        cardLast4: null,
      };
    }
    const card = charge.payment_method_details?.card;
    return {
      receiptNumber: charge.receipt_number ?? null,
      receiptUrl: charge.receipt_url ?? null,
      chargeId: charge.id,
      paymentIntentId: pi.id,
      cardBrand: card?.brand ?? null,
      cardLast4: card?.last4 ?? null,
    };
  }

  async refundPaymentIntent(id: string, amountMinor?: number, idempotencyKey?: string): Promise<void> {
    await this.client.refunds.create(
      { payment_intent: id, ...(amountMinor ? { amount: amountMinor } : {}) },
      idempotencyKey ? { idempotencyKey } : undefined,
    );
  }

  constructWebhookEvent(rawBody: Buffer, signature: string, secret: string): StripeWebhookEvent {
    const event = this.client.webhooks.constructEvent(rawBody, signature, secret);
    let paymentIntentId: string | undefined;
    const obj = event.data.object as { id?: string; payment_intent?: string | { id?: string } };
    if (event.type.startsWith('payment_intent.') && obj.id) {
      paymentIntentId = obj.id;
    } else if (typeof obj.payment_intent === 'string') {
      paymentIntentId = obj.payment_intent;
    } else if (obj.payment_intent && typeof obj.payment_intent === 'object' && obj.payment_intent.id) {
      paymentIntentId = obj.payment_intent.id;
    }
    // charge.refunded: `refunded` is true only when the whole charge was refunded.
    const refundedFully =
      event.type === 'charge.refunded' ? Boolean((event.data.object as { refunded?: boolean }).refunded) : undefined;
    return { id: event.id, type: event.type, paymentIntentId, refundedFully };
  }
}

function toSnapshot(pi: Stripe.PaymentIntent): StripeIntentSnapshot {
  const pm =
    typeof pi.payment_method === 'string'
      ? pi.payment_method
      : pi.payment_method?.id ?? null;
  return {
    id: pi.id,
    status: pi.status,
    amount: pi.amount,
    currency: pi.currency,
    paymentMethodId: pm,
    metadata: pi.metadata ?? {},
  };
}

export class PaymentService {
  constructor(
    private readonly store: Store,
    private readonly gateway: StripeGateway | null,
    private readonly opts: { publishableKey?: string; webhookSecret?: string; emailService?: EmailService } = {},
  ) {}

  isConfigured(): boolean {
    return this.gateway !== null;
  }

  getPublicConfig(): { configured: boolean; publishableKey: string | null } {
    return {
      configured: Boolean(this.gateway && this.opts.publishableKey),
      publishableKey: this.opts.publishableKey || null,
    };
  }

  async createAuthorizedIntent(input: {
    user: AuthUser;
    quoteIds: string[];
    savePaymentMethod: boolean;
    couponCode?: string;
    couponCodes?: string[];
  }): Promise<{
    paymentIntentId: string;
    clientSecret: string;
    amountMinor: number;
    currency: string;
    discountMinor?: number;
    couponCode?: string | null;
  }> {
    if (!this.gateway) {
      throw new ProblemError(
        503,
        'PAYMENTS_NOT_CONFIGURED',
        'Stripe payment keys are not configured yet. Add STRIPE_SECRET_KEY and NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY to .env.',
      );
    }

    const quotes = await Promise.all(
      input.quoteIds.map(async (id) => {
        const q = await this.store.getQuote(input.user.tenantId, id);
        if (!q) throw new ProblemError(404, 'QUOTE_NOT_FOUND', 'One or more quotes were not found');
        if (q.consumedAt) {
          throw new ProblemError(409, 'QUOTE_CONSUMED', `${q.displayName} quote was already submitted`);
        }
        if (new Date(q.expiresAt).getTime() <= Date.now()) {
          throw new ProblemError(409, 'QUOTE_EXPIRED', `Price hold expired for ${q.displayName}. Please refresh your quote.`);
        }
        return q;
      }),
    );

    const currencies = new Set(quotes.map((q) => q.currency.toUpperCase()));
    if (currencies.size > 1) {
      throw new ProblemError(
        422,
        'MIXED_CURRENCY_CHECKOUT',
        'Domains in one checkout must share the same currency. Please check out different currencies separately.',
      );
    }

    const currency = quotes[0]!.currency.toUpperCase();
    const originalTotalMinor = quotes.reduce((sum, q) => sum + q.totalMinor, 0);
    let amountMinor = originalTotalMinor;
    let discountMinor = 0;
    let appliedCouponCode: string | null = null;
    const normalizedCodes = normalizeCouponList(input.couponCode, input.couponCodes);
    if (normalizedCodes.length > 0) {
      const coupons = await Promise.all(normalizedCodes.map((c) => this.store.getCouponByCode(c)));
      const calc = calculateStackedCouponsDiscount(coupons, originalTotalMinor, currency);
      amountMinor = calc.finalTotalMinor;
      discountMinor = calc.discountMinor;
      appliedCouponCode = calc.code;
    }
    if (amountMinor <= 0) {
      throw new ProblemError(422, 'INVALID_PAYMENT_AMOUNT', 'Payment amount must be greater than zero');
    }

    const storedUser = await this.store.findUserById(input.user.userId);
    let customerId = storedUser?.stripeCustomerId ?? null;
    if (!customerId) {
      customerId = await this.gateway.createCustomer({
        email: input.user.email,
        name: input.user.displayName,
        tenantId: input.user.tenantId,
      });
      if (storedUser) {
        await this.store.updateUser(storedUser.userId, { stripeCustomerId: customerId });
      }
    }

    const { id, clientSecret } = await this.gateway.createPaymentIntent({
      amountMinor,
      currency,
      customerId,
      savePaymentMethod: input.savePaymentMethod,
      metadata: {
        tenantId: input.user.tenantId,
        userId: input.user.userId,
        quoteIds: quotes.map((q) => q.quoteId).join(','),
        domains: quotes.map((q) => q.domainName).join(',').slice(0, 450),
        ...(appliedCouponCode ? { couponCode: appliedCouponCode, discountMinor: String(discountMinor) } : {}),
      },
    });

    return {
      paymentIntentId: id,
      clientSecret,
      amountMinor,
      currency,
      discountMinor,
      couponCode: appliedCouponCode,
    };
  }

  async verifyAuthorizedIntent(input: {
    paymentIntentId?: string;
    tenantId: string;
    requiredQuoteIds: string[];
    expectedTotalMinor: number;
    expectedCurrency: string;
  }): Promise<{ paymentMethodId: string | null } | null> {
    if (!this.gateway) {
      return null;
    }
    if (!input.paymentIntentId) {
      throw new ProblemError(402, 'PAYMENT_REQUIRED', 'Complete card authorization before placing your order.');
    }

    const pi = await this.gateway.retrievePaymentIntent(input.paymentIntentId);
    if (pi.metadata.tenantId !== input.tenantId) {
      throw new ProblemError(403, 'PAYMENT_MISMATCH', 'Payment authorization does not match this account.');
    }
    if (pi.status !== 'requires_capture') {
      throw new ProblemError(
        402,
        'PAYMENT_NOT_AUTHORIZED',
        `Payment is not ready (status: ${pi.status}). Please confirm your card again.`,
      );
    }
    if (pi.currency.toUpperCase() !== input.expectedCurrency.toUpperCase() || pi.amount < input.expectedTotalMinor) {
      throw new ProblemError(409, 'PAYMENT_AMOUNT_MISMATCH', 'Authorized amount does not match the current order total.');
    }

    const authorizedQuotes = new Set((pi.metadata.quoteIds ?? '').split(',').filter(Boolean));
    for (const qId of input.requiredQuoteIds) {
      if (!authorizedQuotes.has(qId)) {
        throw new ProblemError(409, 'PAYMENT_QUOTE_MISMATCH', 'Payment authorization does not cover all selected domains.');
      }
    }

    return { paymentMethodId: pi.paymentMethodId };
  }

  /**
   * Authorize the customer's saved card for quotes without them present (auto-renewal).
   * The returned intent is in `requires_capture` and carries the same metadata as a
   * checkout intent, so createOrderFromQuote verifies and captures it the normal way.
   */
  async authorizeOffSession(input: {
    tenantId: string;
    userId: string;
    quoteIds: string[];
    amountMinor: number;
    currency: string;
    paymentMethodId: string;
    idempotencyKey: string;
  }): Promise<{ ok: true; paymentIntentId: string } | { ok: false; reason: string; code: string | null }> {
    if (!this.gateway?.createOffSessionAuthorization) {
      return { ok: false, reason: 'Card payments are not configured', code: 'payments_not_configured' };
    }
    const user = await this.store.findUserById(input.userId);
    if (!user?.stripeCustomerId) {
      return { ok: false, reason: 'No saved billing profile for this account', code: 'no_customer' };
    }
    try {
      const pi = await this.gateway.createOffSessionAuthorization({
        amountMinor: input.amountMinor,
        currency: input.currency,
        customerId: user.stripeCustomerId,
        paymentMethodId: input.paymentMethodId,
        idempotencyKey: input.idempotencyKey,
        metadata: {
          tenantId: input.tenantId,
          userId: input.userId,
          quoteIds: input.quoteIds.join(','),
          source: 'auto_renew',
        },
      });
      if (pi.status !== 'requires_capture') {
        await this.cancelIntent(pi.id);
        return { ok: false, reason: `Card authorization not completed (status: ${pi.status})`, code: pi.status };
      }
      return { ok: true, paymentIntentId: pi.id };
    } catch (err) {
      if (err instanceof OffSessionPaymentError) {
        return { ok: false, reason: err.message, code: err.code };
      }
      throw err;
    }
  }

  async captureIntent(paymentIntentId: string, amountMinor: number): Promise<void> {
    if (!this.gateway) return;
    await this.gateway.capturePaymentIntent(paymentIntentId, amountMinor);
  }

  /** Refund a captured payment (e.g. an inbound transfer that failed after it was charged). */
  /** `idempotencyKey` (e.g. `refund:<orderId>`) makes Stripe ignore a repeated refund of the same order. */
  async refundIntent(paymentIntentId: string, amountMinor?: number, idempotencyKey?: string): Promise<void> {
    if (!this.gateway) return;
    await this.gateway.refundPaymentIntent(paymentIntentId, amountMinor, idempotencyKey);
  }

  async cancelIntent(paymentIntentId: string): Promise<void> {
    if (!this.gateway) return;
    try {
      await this.gateway.cancelPaymentIntent(paymentIntentId);
    } catch {
      // Ignore if already canceled/released upstream
    }
  }

  async getOrderReceipt(paymentIntentId?: string | null): Promise<StripeReceiptInfo | null> {
    if (!this.gateway?.retrieveReceipt || !paymentIntentId) return null;
    try {
      return await this.gateway.retrieveReceipt(paymentIntentId);
    } catch {
      return null;
    }
  }

  /** True when a webhook signing secret is set (admin/status visibility). */
  isWebhookConfigured(): boolean {
    return Boolean(this.gateway && this.opts.webhookSecret);
  }

  async handleWebhook(rawBody: Buffer, signature: string): Promise<{ received: boolean; duplicate?: boolean }> {
    if (!this.gateway || !this.opts.webhookSecret) {
      throw new ProblemError(503, 'WEBHOOK_NOT_CONFIGURED', 'Stripe webhook secret is not configured');
    }

    let event: StripeWebhookEvent;
    try {
      event = this.gateway.constructWebhookEvent(rawBody, signature, this.opts.webhookSecret);
    } catch {
      throw new ProblemError(400, 'INVALID_WEBHOOK_SIGNATURE', 'Invalid Stripe webhook signature');
    }

    const isNew = await this.store.recordStripeWebhookEvent(event.id, event.type);
    if (!isNew) {
      return { received: true, duplicate: true };
    }

    try {
      await this.applyWebhookEvent(event);
    } catch (err) {
      // Not handled: forget the event so Stripe's automatic retry is processed, not skipped.
      await this.store.forgetStripeWebhookEvent(event.id).catch(() => undefined);
      throw err;
    }
    return { received: true };
  }

  private async applyWebhookEvent(event: StripeWebhookEvent): Promise<void> {
    if (event.paymentIntentId) {
      const orders = await this.store.findOrdersByPaymentIntent(event.paymentIntentId);
      for (const order of orders) {
        if (event.type === 'payment_intent.succeeded' && order.paymentState === 'AUTHORIZED') {
          await this.store.updateOrder(order.tenantId, order.orderId, { paymentState: 'CAPTURED', expectPaymentState: 'AUTHORIZED' });
        } else if (event.type === 'payment_intent.canceled' && order.paymentState === 'AUTHORIZED') {
          await this.store.updateOrder(order.tenantId, order.orderId, { paymentState: 'VOIDED', expectPaymentState: 'AUTHORIZED' });
        } else if (event.type === 'payment_intent.payment_failed' && order.paymentState === 'AUTHORIZED') {
          const failed = await this.store.updateOrder(order.tenantId, order.orderId, {
            paymentState: 'FAILED',
            expectPaymentState: 'AUTHORIZED',
          });
          if (failed && this.opts.emailService) {
            try {
              const owner = await this.store.findOwnerEmailByTenant(order.tenantId);
              if (owner) {
                await this.opts.emailService.sendPaymentVoidedEmail({
                  userId: owner.userId,
                  to: owner.email,
                  name: owner.displayName,
                  domainName: order.domainName,
                  reason: 'Payment authorization failed at the card issuer.',
                });
              }
            } catch {
              // Non-blocking
            }
          }
        } else if (event.type === 'charge.refunded' && event.refundedFully && order.paymentState === 'CAPTURED') {
          // Refund issued (by us or from the Stripe dashboard): keep our records truthful.
          const refunded = await this.store.updateOrder(order.tenantId, order.orderId, {
            paymentState: 'REFUNDED',
            expectPaymentState: 'CAPTURED',
          });
          if (refunded) await this.store.createNotification({
            tenantId: order.tenantId,
            category: 'billing',
            title: `Payment refunded: ${order.domainName}`,
            detail: 'The payment for this order was refunded to your card. It can take 5-10 business days to appear.',
            targetRoute: `/billing/orders/${order.orderId}`,
            actionRequired: false,
          });
          if (this.opts.emailService) {
            try {
              const owner = await this.store.findOwnerEmailByTenant(order.tenantId);
              if (owner) {
                await this.opts.emailService.sendRefundIssuedEmail({
                  userId: owner.userId,
                  to: owner.email,
                  name: owner.displayName,
                  domainName: order.domainName,
                  totalFormatted: formatMoneyMinor(order.totalMinor, order.currency),
                  orderId: order.orderId,
                });
              }
            } catch {
              // Non-blocking
            }
          }
        } else if (event.type === 'charge.dispute.created') {
          await this.store.createNotification({
            tenantId: order.tenantId,
            category: 'billing',
            title: `Payment dispute opened: ${order.domainName}`,
            detail: 'A payment dispute was reported. Domain registrations are final and non-refundable.',
            targetRoute: `/billing/orders/${order.orderId}`,
            actionRequired: true,
          });
        }
      }
    }

  }
}
