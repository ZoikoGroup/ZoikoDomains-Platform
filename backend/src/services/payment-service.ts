import Stripe from 'stripe';
import {
  formatMoneyMinor,
  type AuthUser,
  type OrderDto,
  type OrderTaxDto,
  type QuoteDto,
  type SavedCardDto,
  type TaxSummaryDto,
} from '@zoiko/shared';
import type { PaymentTaxRecord, Store } from '../store/types.js';
import { allocateDiscountByHeadroom, calculateStackedCouponsDiscount, normalizeCouponList } from '../domain/coupons.js';
import { maxDiscountMinor } from '../domain/margin-guard.js';
import type { TaxCalculation, TaxCustomer, TaxService } from './tax-service.js';

type NetLine = { reference: string; amountMinor: number };
type TaxResult = { subtotalMinor: number; taxMinor: number; calc: TaxCalculation | null; customer: TaxCustomer | null };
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

export interface StripePaymentSummary {
  status: string;
  currency: string;
  amountAuthorizedMinor: number;
  amountCapturedMinor: number;
  amountRefundedMinor: number;
}

export interface StripeWebhookEvent {
  id: string;
  type: string;
  paymentIntentId?: string;
  /** charge.refunded only: whole charge refunded. */
  refundedFully?: boolean;
  /** charge.dispute.* events: the chargeback as Stripe reports it. */
  dispute?: {
    id: string;
    amountMinor: number;
    currency: string;
    reason: string | null;
    status: string;
    evidenceDueBy: string | null;
  };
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
  capturePaymentIntent(id: string, amountToCaptureMinor?: number, idempotencyKey?: string): Promise<StripeIntentSnapshot>;
  cancelPaymentIntent(id: string): Promise<StripeIntentSnapshot>;
  retrieveReceipt?(paymentIntentId: string): Promise<StripeReceiptInfo | null>;
  constructWebhookEvent(rawBody: Buffer, signature: string, secret: string): StripeWebhookEvent;
  /** What Stripe actually holds for a payment: captured and refunded amounts (for cross-checks). */
  retrievePaymentSummary?(id: string): Promise<StripePaymentSummary>;
  /** Refund a captured PaymentIntent (whole amount when `amountMinor` is omitted). */
  refundPaymentIntent(id: string, amountMinor?: number, idempotencyKey?: string): Promise<void>;
  // Saved cards (optional so test doubles need not implement them).
  listCards?(customerId: string): Promise<Array<Omit<SavedCardDto, 'isDefault'>>>;
  /** SetupIntent to save a card for later off-session use, without charging it. */
  createSetupIntent?(customerId: string): Promise<{ id: string; clientSecret: string }>;
  /** The Stripe customer a card belongs to (null when detached / unknown). */
  getCardCustomer?(paymentMethodId: string): Promise<string | null>;
  detachCard?(paymentMethodId: string): Promise<void>;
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

  async listCards(customerId: string): Promise<Array<Omit<SavedCardDto, 'isDefault'>>> {
    const list = await this.client.customers.listPaymentMethods(customerId, { type: 'card', limit: 20 });
    return list.data
      .filter((pm) => pm.card)
      .map((pm) => ({
        paymentMethodId: pm.id,
        brand: pm.card!.brand,
        last4: pm.card!.last4,
        expMonth: pm.card!.exp_month,
        expYear: pm.card!.exp_year,
      }));
  }

  async createSetupIntent(customerId: string): Promise<{ id: string; clientSecret: string }> {
    const si = await this.client.setupIntents.create({
      customer: customerId,
      usage: 'off_session',
      automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
    });
    if (!si.client_secret) {
      throw new ProblemError(502, 'PAYMENT_SETUP_FAILED', 'Payment provider did not return a client secret');
    }
    return { id: si.id, clientSecret: si.client_secret };
  }

  async getCardCustomer(paymentMethodId: string): Promise<string | null> {
    try {
      const pm = await this.client.paymentMethods.retrieve(paymentMethodId);
      return typeof pm.customer === 'string' ? pm.customer : (pm.customer?.id ?? null);
    } catch {
      return null;
    }
  }

  async detachCard(paymentMethodId: string): Promise<void> {
    await this.client.paymentMethods.detach(paymentMethodId);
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

  async capturePaymentIntent(id: string, amountToCaptureMinor?: number, idempotencyKey?: string): Promise<StripeIntentSnapshot> {
    const pi = await this.client.paymentIntents.capture(
      id,
      amountToCaptureMinor !== undefined ? { amount_to_capture: amountToCaptureMinor } : {},
      idempotencyKey ? { idempotencyKey } : undefined,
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

  async retrievePaymentSummary(id: string): Promise<StripePaymentSummary> {
    const pi = await this.client.paymentIntents.retrieve(id, { expand: ['latest_charge'] });
    const charge = pi.latest_charge && typeof pi.latest_charge === 'object' ? (pi.latest_charge as Stripe.Charge) : null;
    return {
      status: pi.status,
      currency: pi.currency,
      amountAuthorizedMinor: pi.amount,
      amountCapturedMinor: charge?.amount_captured ?? pi.amount_received ?? 0,
      amountRefundedMinor: charge?.amount_refunded ?? 0,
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
    let dispute: StripeWebhookEvent['dispute'];
    if (event.type.startsWith('charge.dispute.')) {
      const d = event.data.object as Stripe.Dispute;
      dispute = {
        id: d.id,
        amountMinor: d.amount,
        currency: d.currency,
        reason: d.reason ?? null,
        status: d.status,
        evidenceDueBy: d.evidence_details?.due_by ? new Date(d.evidence_details.due_by * 1000).toISOString() : null,
      };
    }
    return { id: event.id, type: event.type, paymentIntentId, refundedFully, ...(dispute ? { dispute } : {}) };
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
    private readonly opts: {
      publishableKey?: string;
      webhookSecret?: string;
      emailService?: EmailService;
      taxService?: TaxService;
      /** Admin address for chargeback alerts. */
      alertEmail?: string;
    } = {},
  ) {}

  private zalfieDisputes: { handle(paymentIntentId: string, dispute: NonNullable<StripeWebhookEvent['dispute']>): Promise<boolean> } | null = null;

  /** Hand disputes on Zalfie payments to the Zalfie handler. Set after construction because it needs this service. */
  setZalfieDisputeHandler(h: { handle(paymentIntentId: string, dispute: NonNullable<StripeWebhookEvent['dispute']>): Promise<boolean> }): void {
    this.zalfieDisputes = h;
  }

  /**
   * A chargeback was opened: keep the domain with us until it is settled (no auth code, no unlock),
   * record it, and tell the admin so evidence can be submitted before Stripe's deadline.
   */
  private async freezeDisputedDomain(order: OrderDto): Promise<void> {
    if (order.domainId) {
      try {
        await this.store.updateDomainSettings(order.tenantId, order.domainId, {
          registrarLock: true,
          transferLockUntil: new Date(Date.now() + 180 * 86_400_000).toISOString(),
        });
      } catch {
        // Domain may be gone; the alert below still goes out.
      }
    }
    const owner = await this.store.findOwnerEmailByTenant(order.tenantId).catch(() => null);
    if (owner) await this.store
      .createAuditLog({
        actorUserId: owner.userId,
        actorEmail: `stripe-webhook (customer ${owner.email})`,
        action: 'DISPUTE_OPENED',
        target: order.orderId,
        detail: { domainName: order.domainName, domainLocked: Boolean(order.domainId) },
      })
      .catch(() => undefined);
    if (this.opts.emailService && this.opts.alertEmail) {
      await this.opts.emailService
        .sendSystemAlert({
          to: this.opts.alertEmail,
          subject: `Chargeback opened: ${order.domainName}`,
          detail:
            `A customer disputed the payment for ${order.domainName} (order ${order.orderId}).` +
            (order.domainId ? ' The domain is now locked against transfer-out for 180 days.' : '') +
            ' Open Admin → Transfers/Orders, use Verify, then "Download evidence" and submit it in Stripe before the deadline.',
        })
        .catch(() => undefined);
    }
  }

  /** Billing details Stripe Tax needs, from the customer's profile. */
  private async taxCustomer(userId: string): Promise<TaxCustomer> {
    const u = await this.store.findUserById(userId);
    const state = u?.stateRegion?.trim();
    return {
      country: u?.country?.trim().toUpperCase() || null,
      postalCode: u?.postalCode?.trim() || null,
      // Stripe expects a subdivision code (e.g. "CA", "MH"); free-text names are left out.
      state: state && /^[A-Za-z0-9]{1,3}$/.test(state) ? state.toUpperCase() : null,
      city: u?.city?.trim() || null,
      line1: u?.addressLine1?.trim() || null,
      taxId: u?.accountType === 'business' ? (u.taxId ?? null) : null,
      // Admin-set exemption; only honoured together with a tax ID on a business account.
      exempt: Boolean(u?.taxExempt && u.accountType === 'business' && u.taxId),
    };
  }

  /**
   * Net amount per quote after coupons, exactly as checkout computes it: the discount is
   * capped at the margin floor and split by each quote's headroom.
   */
  private async netPerQuote(quotes: QuoteDto[], codes: string[], currency: string) {
    const originalTotalMinor = quotes.reduce((sum, q) => sum + q.totalMinor, 0);
    let perQuoteDiscount = quotes.map(() => 0);
    let discountMinor = 0;
    let couponCode: string | null = null;
    if (codes.length > 0) {
      const coupons = await Promise.all(codes.map((c) => this.store.getCouponByCode(c)));
      const headrooms = quotes.map((q) => maxDiscountMinor([q]));
      const calc = calculateStackedCouponsDiscount(
        coupons,
        originalTotalMinor,
        currency,
        undefined,
        headrooms.reduce((a, b) => a + b, 0),
      );
      discountMinor = calc.discountMinor;
      couponCode = calc.code;
      perQuoteDiscount = allocateDiscountByHeadroom(headrooms, calc.discountMinor);
    }
    const nets: NetLine[] = quotes.map((q, i) => ({
      reference: q.quoteId,
      amountMinor: Math.max(0, q.totalMinor - perQuoteDiscount[i]!),
    }));
    return { nets, discountMinor, couponCode };
  }

  private async taxFor(userId: string, currency: string, nets: NetLine[]): Promise<TaxResult> {
    const subtotalMinor = nets.reduce((s, n) => s + n.amountMinor, 0);
    if (!this.opts.taxService) return { subtotalMinor, taxMinor: 0, calc: null, customer: null };
    const customer = await this.taxCustomer(userId);
    const calc = await this.opts.taxService.calculate(currency, customer, nets);
    return { subtotalMinor, taxMinor: calc.taxMinor, calc, customer };
  }

  private summarize(currency: string, t: TaxResult): TaxSummaryDto {
    return {
      mode: this.opts.taxService?.mode ?? 'off',
      subtotalMinor: t.subtotalMinor,
      taxMinor: t.taxMinor,
      totalMinor: t.subtotalMinor + t.taxMinor,
      currency,
      lines: t.calc?.lines ?? [],
      reverseCharge: t.calc?.reverseCharge ?? false,
      customerTaxId: t.customer?.taxId ?? null,
    };
  }

  /** Keep the calculation with the authorization; orders, captures and refunds read it. */
  private async saveTax(paymentIntentId: string, tenantId: string, currency: string, nets: NetLine[], t: TaxResult) {
    if (!this.opts.taxService) return;
    await this.store.savePaymentTax({
      paymentIntentId,
      tenantId,
      calculationId: t.calc?.calculationId ?? null,
      currency,
      subtotalMinor: t.subtotalMinor,
      taxMinor: t.taxMinor,
      perQuote: Object.fromEntries(
        nets.map((n) => [n.reference, { netMinor: n.amountMinor, taxMinor: t.calc?.perLine[n.reference] ?? 0 }]),
      ),
      summary: { ...this.summarize(currency, t), customerCountry: t.customer?.country ?? null },
      transactionId: null,
    });
  }

  // ---------------------------------------------------------------- saved cards

  private cardsGateway() {
    const g = this.gateway;
    if (!g?.listCards || !g.createSetupIntent || !g.getCardCustomer || !g.detachCard) {
      throw new ProblemError(503, 'PAYMENTS_NOT_CONFIGURED', 'Card payments are not configured');
    }
    return g as Required<Pick<StripeGateway, 'listCards' | 'createSetupIntent' | 'getCardCustomer' | 'detachCard'>>;
  }

  /** The user's Stripe customer, created on first use. */
  private async ensureCustomer(user: AuthUser): Promise<string> {
    const stored = await this.store.findUserById(user.userId);
    if (stored?.stripeCustomerId) return stored.stripeCustomerId;
    const customerId = await this.gateway!.createCustomer({ email: user.email, name: user.displayName, tenantId: user.tenantId });
    if (stored) await this.store.updateUser(stored.userId, { stripeCustomerId: customerId });
    return customerId;
  }

  /**
   * Cards are always checked against the signed-in user's own Stripe customer, so one
   * account can never see, choose or remove another account's card (IDOR).
   */
  private async assertOwnCard(user: AuthUser, paymentMethodId: string): Promise<void> {
    const stored = await this.store.findUserById(user.userId);
    const owner = stored?.stripeCustomerId ? await this.cardsGateway().getCardCustomer(paymentMethodId) : null;
    if (!owner || owner !== stored?.stripeCustomerId) {
      throw new ProblemError(404, 'CARD_NOT_FOUND', 'Card not found');
    }
  }

  async listSavedCards(user: AuthUser): Promise<SavedCardDto[]> {
    const g = this.cardsGateway();
    const stored = await this.store.findUserById(user.userId);
    if (!stored?.stripeCustomerId) return [];
    const cards = await g.listCards(stored.stripeCustomerId);
    const chosen = await this.autoRenewCardFrom(user.tenantId, cards.map((c) => c.paymentMethodId));
    return cards.map((c) => ({ ...c, isDefault: c.paymentMethodId === chosen }));
  }

  async startAddCard(user: AuthUser): Promise<{ clientSecret: string }> {
    const g = this.cardsGateway();
    const { clientSecret } = await g.createSetupIntent(await this.ensureCustomer(user));
    return { clientSecret };
  }

  async setDefaultCard(user: AuthUser, paymentMethodId: string): Promise<void> {
    await this.assertOwnCard(user, paymentMethodId);
    await this.store.setDefaultPaymentMethod(user.tenantId, paymentMethodId);
  }

  async removeCard(user: AuthUser, paymentMethodId: string): Promise<void> {
    await this.assertOwnCard(user, paymentMethodId);
    await this.cardsGateway().detachCard(paymentMethodId);
    if ((await this.store.getDefaultPaymentMethod(user.tenantId)) === paymentMethodId) {
      await this.store.setDefaultPaymentMethod(user.tenantId, null);
    }
  }

  /** Chosen card if it is still saved, else the card of the last paid order, else any saved card. */
  private async autoRenewCardFrom(tenantId: string, saved: string[]): Promise<string | null> {
    if (saved.length === 0) return null;
    const chosen = await this.store.getDefaultPaymentMethod(tenantId);
    if (chosen && saved.includes(chosen)) return chosen;
    const recent = await this.store.findReusablePaymentMethod(tenantId);
    if (recent && saved.includes(recent)) return recent;
    return saved[0]!;
  }

  /** Card to use for an automatic renewal of this workspace's domains. */
  async autoRenewCard(tenantId: string, ownerUserId: string): Promise<string | null> {
    const g = this.gateway;
    const owner = await this.store.findUserById(ownerUserId);
    if (g?.listCards && owner?.stripeCustomerId) {
      const cards = await g.listCards(owner.stripeCustomerId);
      return this.autoRenewCardFrom(tenantId, cards.map((c) => c.paymentMethodId));
    }
    // Gateways without card listing (tests): fall back to the last paid order's card.
    return (await this.store.getDefaultPaymentMethod(tenantId)) ?? this.store.findReusablePaymentMethod(tenantId);
  }

  /** Tax preview for the checkout page (the same numbers the card authorization uses). */
  async previewTax(input: { user: AuthUser; quoteIds: string[]; couponCodes?: string[] }): Promise<TaxSummaryDto> {
    const quotes = await Promise.all(
      input.quoteIds.map(async (id) => {
        const q = await this.store.getQuote(input.user.tenantId, id);
        if (!q) throw new ProblemError(404, 'QUOTE_NOT_FOUND', 'One or more quotes were not found');
        return q;
      }),
    );
    const currency = quotes[0]?.currency.toUpperCase() ?? 'USD';
    if (quotes.some((q) => q.currency.toUpperCase() !== currency)) {
      throw new ProblemError(422, 'MIXED_CURRENCY_CHECKOUT', 'Domains in one checkout must share the same currency.');
    }
    const { nets } = await this.netPerQuote(quotes, normalizeCouponList(undefined, input.couponCodes), currency);
    return this.summarize(currency, await this.taxFor(input.user.userId, currency, nets));
  }

  /** One order's share of the authorization's tax, plus what its invoice needs. */
  orderTaxFrom(record: PaymentTaxRecord | null | undefined, quoteId: string): { taxMinor: number; tax: OrderTaxDto | null } {
    if (!record) return { taxMinor: 0, tax: null };
    return {
      taxMinor: record.perQuote[quoteId]?.taxMinor ?? 0,
      tax: {
        lines: record.summary.lines,
        reverseCharge: record.summary.reverseCharge,
        customerTaxId: record.summary.customerTaxId,
        customerCountry: record.summary.customerCountry,
        calculationId: record.calculationId,
      },
    };
  }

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
    subtotalMinor: number;
    taxMinor: number;
    tax: TaxSummaryDto;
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
    const normalizedCodes = normalizeCouponList(input.couponCode, input.couponCodes);
    const { nets, discountMinor, couponCode: appliedCouponCode } = await this.netPerQuote(quotes, normalizedCodes, currency);
    const tax = await this.taxFor(input.user.userId, currency, nets);
    const amountMinor = tax.subtotalMinor + tax.taxMinor;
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
        ...(tax.taxMinor > 0 ? { taxMinor: String(tax.taxMinor) } : {}),
        ...(tax.calc?.calculationId ? { taxCalculationId: tax.calc.calculationId } : {}),
      },
    });
    await this.saveTax(id, input.user.tenantId, currency, nets, tax);

    return {
      paymentIntentId: id,
      clientSecret,
      amountMinor,
      currency,
      discountMinor,
      couponCode: appliedCouponCode,
      subtotalMinor: tax.subtotalMinor,
      taxMinor: tax.taxMinor,
      tax: this.summarize(currency, tax),
    };
  }

  /**
   * Card authorization for a non-domain charge (e.g. Zoiko Mail). `reference` identifies the
   * charge; it is put in the intent's metadata and used as the tax line reference.
   */
  async createChargeIntent(input: {
    user: AuthUser;
    reference: string;
    subtotalMinor: number;
    currency: string;
    metadata: Record<string, string>;
  }): Promise<{ paymentIntentId: string; clientSecret: string; subtotalMinor: number; taxMinor: number; totalMinor: number; tax: TaxSummaryDto }> {
    if (!this.gateway) {
      throw new ProblemError(503, 'PAYMENTS_NOT_CONFIGURED', 'Card payments are not configured');
    }
    const currency = input.currency.toUpperCase();
    const nets: NetLine[] = [{ reference: input.reference, amountMinor: input.subtotalMinor }];
    const tax = await this.taxFor(input.user.userId, currency, nets);
    const totalMinor = tax.subtotalMinor + tax.taxMinor;
    if (totalMinor <= 0) throw new ProblemError(422, 'INVALID_PAYMENT_AMOUNT', 'Payment amount must be greater than zero');
    const customerId = await this.ensureCustomer(input.user);
    const { id, clientSecret } = await this.gateway.createPaymentIntent({
      amountMinor: totalMinor,
      currency,
      customerId,
      // Saved for renewals: recurring charges reuse this card off-session.
      savePaymentMethod: true,
      metadata: {
        ...input.metadata,
        tenantId: input.user.tenantId,
        userId: input.user.userId,
        chargeRef: input.reference,
        ...(tax.taxMinor > 0 ? { taxMinor: String(tax.taxMinor) } : {}),
      },
    });
    await this.saveTax(id, input.user.tenantId, currency, nets, tax);
    return {
      paymentIntentId: id,
      clientSecret,
      subtotalMinor: tax.subtotalMinor,
      taxMinor: tax.taxMinor,
      totalMinor,
      tax: this.summarize(currency, tax),
    };
  }

  /** Check a non-domain charge's authorization belongs to this workspace and covers the amount. */
  async verifyChargeIntent(input: {
    paymentIntentId: string;
    tenantId: string;
    reference: string;
    expectedTotalMinor: number;
    currency: string;
  }): Promise<{ paymentMethodId: string | null; status: string }> {
    if (!this.gateway) throw new ProblemError(503, 'PAYMENTS_NOT_CONFIGURED', 'Card payments are not configured');
    const pi = await this.gateway.retrievePaymentIntent(input.paymentIntentId);
    if (pi.metadata.tenantId !== input.tenantId || pi.metadata.chargeRef !== input.reference) {
      throw new ProblemError(403, 'PAYMENT_MISMATCH', 'Payment authorization does not match this charge.');
    }
    if (pi.status !== 'requires_capture' && pi.status !== 'succeeded') {
      throw new ProblemError(402, 'PAYMENT_NOT_AUTHORIZED', `Payment is not ready (status: ${pi.status}). Please confirm your card again.`);
    }
    if (pi.currency.toUpperCase() !== input.currency.toUpperCase() || pi.amount < input.expectedTotalMinor) {
      throw new ProblemError(409, 'PAYMENT_AMOUNT_MISMATCH', 'Authorized amount does not match the charge.');
    }
    return { paymentMethodId: pi.paymentMethodId, status: pi.status };
  }

  /**
   * The card used for one of this workspace's payments (e.g. the domain checkout just completed),
   * so a follow-up charge can reuse it without asking again.
   */
  async paymentMethodOf(paymentIntentId: string, tenantId: string): Promise<string> {
    if (!this.gateway) throw new ProblemError(503, 'PAYMENTS_NOT_CONFIGURED', 'Card payments are not configured');
    const pi = await this.gateway.retrievePaymentIntent(paymentIntentId);
    if (pi.metadata.tenantId !== tenantId) {
      throw new ProblemError(403, 'PAYMENT_MISMATCH', 'Payment does not belong to this account.');
    }
    if (!pi.paymentMethodId || !['requires_capture', 'succeeded', 'processing'].includes(pi.status)) {
      throw new ProblemError(409, 'PAYMENT_METHOD_UNAVAILABLE', 'That card payment is not complete.');
    }
    return pi.paymentMethodId;
  }

  /** What the payment provider says about one of this workspace's payments. For reconciling an unclear outcome. */
  async chargeIntentStatus(
    paymentIntentId: string,
    tenantId: string,
  ): Promise<{ status: string; amountMinor: number; currency: string; chargeRef: string | null }> {
    if (!this.gateway) throw new ProblemError(503, 'PAYMENTS_NOT_CONFIGURED', 'Card payments are not configured');
    const pi = await this.gateway.retrievePaymentIntent(paymentIntentId);
    if (pi.metadata.tenantId !== tenantId) throw new ProblemError(403, 'PAYMENT_MISMATCH', 'Payment does not belong to this account.');
    return { status: pi.status, amountMinor: pi.amount, currency: pi.currency, chargeRef: pi.metadata.chargeRef ?? null };
  }

  /** Tax recorded with an authorization (subtotal + tax), if any. */
  async chargeTax(paymentIntentId: string): Promise<{ subtotalMinor: number; taxMinor: number } | null> {
    const rec = await this.store.getPaymentTax(paymentIntentId);
    return rec ? { subtotalMinor: rec.subtotalMinor, taxMinor: rec.taxMinor } : null;
  }

  async verifyAuthorizedIntent(input: {
    paymentIntentId?: string;
    tenantId: string;
    requiredQuoteIds: string[];
    expectedTotalMinor: number;
    expectedCurrency: string;
  }): Promise<{ paymentMethodId: string | null; taxRecord: PaymentTaxRecord | null } | null> {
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
    // expectedTotalMinor is before tax; the authorization must also cover these quotes' tax.
    const taxRecord = await this.store.getPaymentTax(pi.id);
    const expectedTaxMinor = input.requiredQuoteIds.reduce((s, q) => s + (taxRecord?.perQuote[q]?.taxMinor ?? 0), 0);
    if (
      pi.currency.toUpperCase() !== input.expectedCurrency.toUpperCase() ||
      pi.amount < input.expectedTotalMinor + expectedTaxMinor
    ) {
      throw new ProblemError(409, 'PAYMENT_AMOUNT_MISMATCH', 'Authorized amount does not match the current order total.');
    }

    const authorizedQuotes = new Set((pi.metadata.quoteIds ?? '').split(',').filter(Boolean));
    for (const qId of input.requiredQuoteIds) {
      if (!authorizedQuotes.has(qId)) {
        throw new ProblemError(409, 'PAYMENT_QUOTE_MISMATCH', 'Payment authorization does not cover all selected domains.');
      }
    }

    return { paymentMethodId: pi.paymentMethodId, taxRecord };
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
    /** Metadata `source` (default auto_renew); also stored as chargeRef for non-domain charges. */
    source?: string;
  }): Promise<{ ok: true; paymentIntentId: string } | { ok: false; reason: string; code: string | null }> {
    if (!this.gateway?.createOffSessionAuthorization) {
      return { ok: false, reason: 'Card payments are not configured', code: 'payments_not_configured' };
    }
    const user = await this.store.findUserById(input.userId);
    if (!user?.stripeCustomerId) {
      return { ok: false, reason: 'No saved billing profile for this account', code: 'no_customer' };
    }
    // Auto-renewals are taxed like any other sale, at the customer's current address.
    const nets: NetLine[] = input.quoteIds.map((q, i) => ({ reference: q, amountMinor: i === 0 ? input.amountMinor : 0 }));
    let tax: TaxResult;
    try {
      tax = await this.taxFor(input.userId, input.currency, nets);
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : 'Tax could not be calculated', code: 'tax_failed' };
    }
    try {
      const pi = await this.gateway.createOffSessionAuthorization({
        amountMinor: input.amountMinor + tax.taxMinor,
        currency: input.currency,
        customerId: user.stripeCustomerId,
        paymentMethodId: input.paymentMethodId,
        idempotencyKey: input.idempotencyKey,
        metadata: {
          tenantId: input.tenantId,
          userId: input.userId,
          quoteIds: input.quoteIds.join(','),
          source: input.source ?? 'auto_renew',
          ...(input.source ? { chargeRef: input.quoteIds[0] ?? '' } : {}),
        },
      });
      if (pi.status !== 'requires_capture') {
        await this.cancelIntent(pi.id);
        return { ok: false, reason: `Card authorization not completed (status: ${pi.status})`, code: pi.status };
      }
      await this.saveTax(pi.id, input.tenantId, input.currency, nets, tax);
      return { ok: true, paymentIntentId: pi.id };
    } catch (err) {
      if (err instanceof OffSessionPaymentError) {
        return { ok: false, reason: err.message, code: err.code };
      }
      throw err;
    }
  }

  /**
   * Capture `amountMinor` (tax included), then record the sale with Stripe Tax. Pass an
   * `idempotencyKey` (e.g. `capture:<paymentIntentId>`) so two settlers racing on the same
   * authorization dedupe at Stripe instead of the loser throwing an "unexpected state" error.
   */
  async captureIntent(paymentIntentId: string, amountMinor: number, idempotencyKey?: string): Promise<void> {
    if (!this.gateway) return;
    await this.gateway.capturePaymentIntent(paymentIntentId, amountMinor, idempotencyKey);
    await this.recordTaxSale(paymentIntentId, amountMinor);
  }

  /**
   * Tax reporting is bookkeeping: a failure here must not fail a captured order. It is logged
   * and can be replayed from payment_taxes rows whose transaction_id is still null.
   */
  private async recordTaxSale(paymentIntentId: string, capturedMinor: number): Promise<void> {
    const tax = this.opts.taxService;
    if (!tax) return;
    try {
      const rec = await this.store.getPaymentTax(paymentIntentId);
      if (!rec?.calculationId || rec.transactionId) return;
      const txId = await tax.recordSale(rec.calculationId, paymentIntentId);
      if (!txId) return;
      await this.store.setPaymentTaxTransaction(paymentIntentId, txId);
      // Part of the order was not delivered (so not charged): report only what was sold.
      const uncharged = rec.subtotalMinor + rec.taxMinor - capturedMinor;
      if (uncharged > 0) await tax.reverseSale(txId, uncharged, `${paymentIntentId}:undelivered`);
    } catch (err) {
      console.error(`[tax] could not record sale for ${paymentIntentId}:`, err instanceof Error ? err.message : err);
    }
  }

  /** Live Stripe amounts for a payment, or null when payments are off or the gateway cannot tell. */
  async paymentSummary(paymentIntentId: string): Promise<StripePaymentSummary | null> {
    if (!this.gateway?.retrievePaymentSummary) return null;
    return this.gateway.retrievePaymentSummary(paymentIntentId);
  }

  /** Refund a captured payment (e.g. an inbound transfer that failed after it was charged). */
  /** `idempotencyKey` (e.g. `refund:<orderId>`) makes Stripe ignore a repeated refund of the same order. */
  async refundIntent(paymentIntentId: string, amountMinor?: number, idempotencyKey?: string): Promise<void> {
    if (!this.gateway) return;
    await this.gateway.refundPaymentIntent(paymentIntentId, amountMinor, idempotencyKey);
    const tax = this.opts.taxService;
    if (!tax) return;
    try {
      const rec = await this.store.getPaymentTax(paymentIntentId);
      if (!rec?.transactionId) return;
      const gross = amountMinor ?? rec.subtotalMinor + rec.taxMinor;
      await tax.reverseSale(rec.transactionId, gross, idempotencyKey ?? `${paymentIntentId}:refund`);
    } catch (err) {
      console.error(`[tax] could not reverse sale for ${paymentIntentId}:`, err instanceof Error ? err.message : err);
    }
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
      // A payment for Zalfie (not a domain order) has its own dispute handling.
      if (event.dispute && orders.length === 0 && this.zalfieDisputes) {
        await this.zalfieDisputes.handle(event.paymentIntentId, event.dispute);
        return;
      }
      if (event.dispute && orders[0]) {
        // Keep every chargeback (opened, updated, won or lost) so the admin panel can list and track it.
        await this.store.upsertPaymentDispute({
          disputeId: event.dispute.id,
          tenantId: orders[0].tenantId,
          orderId: orders[0].orderId,
          paymentIntentId: event.paymentIntentId,
          amountMinor: event.dispute.amountMinor,
          currency: event.dispute.currency,
          reason: event.dispute.reason,
          status: event.dispute.status,
          evidenceDueBy: event.dispute.evidenceDueBy,
        });
      }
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
            refundedMinor: order.totalMinor + (order.taxMinor ?? 0),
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
                  totalFormatted: formatMoneyMinor(order.totalMinor + (order.taxMinor ?? 0), order.currency),
                  orderId: order.orderId,
                });
              }
            } catch {
              // Non-blocking
            }
          }
        } else if (event.type === 'charge.dispute.created') {
          await this.freezeDisputedDomain(order);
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
