import Stripe from 'stripe';
import type { AuthUser } from '@zoiko/shared';
import type { Store } from '../store/types.js';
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
  retrievePaymentIntent(id: string): Promise<StripeIntentSnapshot>;
  capturePaymentIntent(id: string, amountToCaptureMinor?: number): Promise<StripeIntentSnapshot>;
  cancelPaymentIntent(id: string): Promise<StripeIntentSnapshot>;
  retrieveReceipt?(paymentIntentId: string): Promise<StripeReceiptInfo | null>;
  constructWebhookEvent(rawBody: Buffer, signature: string, secret: string): StripeWebhookEvent;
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
    return { id: event.id, type: event.type, paymentIntentId };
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
  }): Promise<{
    paymentIntentId: string;
    clientSecret: string;
    amountMinor: number;
    currency: string;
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
    const amountMinor = quotes.reduce((sum, q) => sum + q.totalMinor, 0);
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
      },
    });

    return {
      paymentIntentId: id,
      clientSecret,
      amountMinor,
      currency,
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

  async captureIntent(paymentIntentId: string, amountMinor: number): Promise<void> {
    if (!this.gateway) return;
    await this.gateway.capturePaymentIntent(paymentIntentId, amountMinor);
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

    if (event.paymentIntentId) {
      const orders = await this.store.findOrdersByPaymentIntent(event.paymentIntentId);
      for (const order of orders) {
        if (event.type === 'payment_intent.succeeded' && order.paymentState === 'AUTHORIZED') {
          await this.store.updateOrder(order.tenantId, order.orderId, { paymentState: 'CAPTURED' });
        } else if (event.type === 'payment_intent.canceled' && order.paymentState === 'AUTHORIZED') {
          await this.store.updateOrder(order.tenantId, order.orderId, { paymentState: 'VOIDED' });
        } else if (event.type === 'payment_intent.payment_failed' && order.paymentState === 'AUTHORIZED') {
          await this.store.updateOrder(order.tenantId, order.orderId, { paymentState: 'FAILED' });
          if (this.opts.emailService) {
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

    return { received: true };
  }
}
