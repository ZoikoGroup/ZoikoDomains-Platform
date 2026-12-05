import { createHash } from 'node:crypto';
import {
  EXTENSIONS_CATALOG,
  findTldPolicy,
  formatMoneyMinor,
  type NotificationDto,
  type OrderDto,
  type OrderFulfillmentState,
  type OrderPaymentState,
  type QuoteDto,
} from '@zoiko/shared';
import { InvalidDomainNameError, normalizeDomainName, type NormalizedName } from '../domain/names.js';
import { RegistrarError, type AvailabilityResult, type RegistrarAdapter } from '../registrar/types.js';
import { OpenOperationConflict, type DomainRecord, type Operation, type Store } from '../store/types.js';
import { ProblemError } from './errors.js';
import type { EmailService } from './email-service.js';
import type { PaymentService } from './payment-service.js';
import { calculateRetailMinor, type PricingService } from './pricing-service.js';

export interface RegisterInput {
  tenantId: string;
  idempotencyKey: string;
  domainName: string;
  years: number;
  /** Total price the customer accepted, in minor units. */
  expectedPriceMinor: number;
  currency: string;
  autoRenew?: boolean;
}

export interface CreateQuoteInput {
  tenantId: string;
  userId: string;
  domainName: string;
  operation: 'REGISTER' | 'RENEW';
  years: number;
}

export interface CreateOrderInput {
  tenantId: string;
  userId: string;
  idempotencyKey: string;
  quoteId: string;
  acceptedTerms: boolean;
  autoRenew: boolean;
  paymentIntentId?: string;
  paymentMethodId?: string | null;
  deferPaymentSettlement?: boolean;
}

export interface BatchCheckoutInput {
  tenantId: string;
  userId: string;
  idempotencyKey: string;
  items: Array<{ quoteId: string; autoRenew: boolean }>;
  acceptedTerms: boolean;
  paymentIntentId?: string;
}

const RECONCILABLE: Operation['state'][] = ['SUBMITTING', 'UNKNOWN_OUTCOME'];
const STANDARD_QUOTE_TTL_MS = 15 * 60 * 1000;
const PREMIUM_QUOTE_TTL_MS = 5 * 60 * 1000;
const CONSENT_VERSION = 'v1.0-2026-12-03';

/**
 * Registration, quote, order, renewal & reconciliation orchestration
 * (ARCH REG-01..03, V42-R07..R10, INT21-R07/R08, Commercial Estate Doc 02/03).
 */
export class DomainService {
  constructor(
    private readonly store: Store,
    private readonly registrar: RegistrarAdapter,
    private readonly paymentService?: PaymentService,
    private readonly pricingService?: PricingService,
    private readonly emailService?: EmailService,
  ) {}

  listCatalog() {
    return EXTENSIONS_CATALOG.map((ext) => ({
      ...ext,
      sponsorId: this.registrar.sponsorId,
    }));
  }

  async checkAvailability(names: string[]): Promise<Array<AvailabilityResult & { displayName: string }>> {
    const normalized = names.map((n) => this.normalize(n));
    const rawResults = await this.callRegistrar(() =>
      this.registrar.checkAvailability(normalized.map((n) => n.aLabel)),
    );
    const results = this.pricingService
      ? await this.pricingService.applyMarkupToAvailability(rawResults)
      : rawResults;
    return results.map((r) => ({
      ...r,
      displayName: normalized.find((n) => n.aLabel === r.domainName)?.uLabel ?? r.domainName,
    }));
  }

  async createQuote(input: CreateQuoteInput): Promise<QuoteDto> {
    const name = this.normalize(input.domainName);
    const policy = findTldPolicy(name.aLabel);
    const tld = policy?.tld ?? `.${name.aLabel.split('.').slice(1).join('.')}`;
    const minYears = policy?.minYears ?? 1;

    if (input.years < minYears || input.years > 10) {
      throw new ProblemError(
        422,
        'INVALID_TERM',
        `${tld} requires at least ${minYears} ${minYears === 1 ? 'year' : 'years'} (max 10)`,
      );
    }

    if (input.operation === 'RENEW') {
      const owned = (await this.store.listDomains(input.tenantId)).find(
        (d) => d.nameALabel === name.aLabel,
      );
      if (!owned) {
        throw new ProblemError(404, 'DOMAIN_NOT_FOUND', `${name.uLabel} is not in this workspace`);
      }
      const [avail] = await this.callRegistrar(() => this.registrar.checkAvailability([name.aLabel]));
      const wholesaleUnitMinor =
        avail?.renewalPrice?.amountMinor ??
        avail?.purchasePrice?.amountMinor ??
        policy?.renewalMinor;
      const currency = avail?.renewalPrice?.currency ?? avail?.purchasePrice?.currency ?? 'USD';
      if (wholesaleUnitMinor === undefined) {
        throw new ProblemError(422, 'PRICE_UNAVAILABLE', `No active renewal price for ${name.uLabel}`);
      }
      const rule = this.pricingService ? await this.pricingService.resolveRuleForDomain(name.aLabel) : null;
      const unitPriceMinor = rule ? calculateRetailMinor(wholesaleUnitMinor, rule) : wholesaleUnitMinor;
      const commissionBps = rule ? rule.commissionBps : null;
      const totalMinor = unitPriceMinor * input.years;
      const expiresAt = new Date(Date.now() + STANDARD_QUOTE_TTL_MS).toISOString();
      const quoteHash = hashRequest({
        tenantId: input.tenantId,
        domain: name.aLabel,
        op: 'RENEW',
        years: input.years,
        totalMinor,
        currency,
      });

      return this.store.createQuote({
        tenantId: input.tenantId,
        userId: input.userId,
        domainALabel: name.aLabel,
        domainULabel: name.uLabel,
        tld,
        operation: 'RENEW',
        years: input.years,
        unitPriceMinor,
        renewalMinor: unitPriceMinor,
        totalMinor,
        wholesaleUnitMinor: this.pricingService ? wholesaleUnitMinor : null,
        commissionBps,
        currency,
        premium: Boolean(avail?.premium),
        sponsorId: owned.sponsorId ?? this.registrar.sponsorId,
        quoteHash,
        expiresAt,
      });
    }

    const [quote] = await this.callRegistrar(() => this.registrar.checkAvailability([name.aLabel]));
    if (!quote?.available) {
      throw new ProblemError(409, 'NOT_AVAILABLE', `${name.uLabel} is not available for registration`);
    }
    const wholesaleUnitMinor = quote.purchasePrice?.amountMinor;
    const currency = quote.purchasePrice?.currency ?? 'USD';
    if (wholesaleUnitMinor === undefined) {
      throw new ProblemError(422, 'PRICE_UNAVAILABLE', `Pricing is unavailable for ${name.uLabel}`);
    }
    const wholesaleRenewalMinor = quote.renewalPrice?.amountMinor ?? policy?.renewalMinor ?? wholesaleUnitMinor;
    const rule = this.pricingService ? await this.pricingService.resolveRuleForDomain(name.aLabel) : null;
    const unitPriceMinor = rule ? calculateRetailMinor(wholesaleUnitMinor, rule) : wholesaleUnitMinor;
    const renewalMinor = rule ? calculateRetailMinor(wholesaleRenewalMinor, rule) : wholesaleRenewalMinor;
    const commissionBps = rule ? rule.commissionBps : null;
    const totalMinor = unitPriceMinor * input.years;
    const ttlMs = quote.premium ? PREMIUM_QUOTE_TTL_MS : STANDARD_QUOTE_TTL_MS;
    const expiresAt = new Date(Date.now() + ttlMs).toISOString();
    const quoteHash = hashRequest({
      tenantId: input.tenantId,
      domain: name.aLabel,
      op: 'REGISTER',
      years: input.years,
      totalMinor,
      currency,
    });

    return this.store.createQuote({
      tenantId: input.tenantId,
      userId: input.userId,
      domainALabel: name.aLabel,
      domainULabel: name.uLabel,
      tld,
      operation: 'REGISTER',
      years: input.years,
      unitPriceMinor,
      renewalMinor,
      totalMinor,
      wholesaleUnitMinor: this.pricingService ? wholesaleUnitMinor : null,
      commissionBps,
      currency,
      premium: quote.premium,
      sponsorId: this.registrar.sponsorId,
      quoteHash,
      expiresAt,
    });
  }

  async getQuote(tenantId: string, quoteId: string): Promise<QuoteDto> {
    const q = await this.store.getQuote(tenantId, quoteId);
    if (!q) throw new ProblemError(404, 'QUOTE_NOT_FOUND', 'Quote not found');
    return q;
  }

  async createOrderFromQuote(
    input: CreateOrderInput,
  ): Promise<{ order: OrderDto; operation: Operation; replayed: boolean }> {
    if (!input.acceptedTerms) {
      throw new ProblemError(422, 'CONSENT_REQUIRED', 'Accept registration terms before placing an order');
    }

    const priorOrder = await this.store.findOrderByKey(input.tenantId, input.idempotencyKey);
    if (priorOrder) {
      if (priorOrder.quoteId !== input.quoteId) {
        throw new ProblemError(409, 'IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was used for a different order');
      }
      const op = priorOrder.operationId
        ? await this.getOperation(input.tenantId, priorOrder.operationId)
        : undefined;
      if (!op) throw new ProblemError(409, 'ORDER_INCOMPLETE', 'Order operation unavailable');
      return { order: priorOrder, operation: op, replayed: true };
    }

    const quote = await this.store.getQuote(input.tenantId, input.quoteId);
    if (!quote) throw new ProblemError(404, 'QUOTE_NOT_FOUND', 'Quote not found');
    if (quote.consumedAt) {
      throw new ProblemError(409, 'QUOTE_CONSUMED', 'This quote has already been submitted');
    }
    if (new Date(quote.expiresAt).getTime() <= Date.now()) {
      throw new ProblemError(409, 'QUOTE_EXPIRED', 'Quote expired. Create a fresh quote to confirm current pricing.');
    }

    let verifiedMethodId = input.paymentMethodId ?? null;
    if (!input.deferPaymentSettlement && this.paymentService?.isConfigured()) {
      const verified = await this.paymentService.verifyAuthorizedIntent({
        paymentIntentId: input.paymentIntentId,
        tenantId: input.tenantId,
        requiredQuoteIds: [quote.quoteId],
        expectedTotalMinor: quote.totalMinor,
        expectedCurrency: quote.currency,
      });
      verifiedMethodId = verified?.paymentMethodId ?? null;
    }

    const consumed = await this.store.consumeQuote(input.tenantId, quote.quoteId);
    if (!consumed) {
      throw new ProblemError(409, 'QUOTE_EXPIRED', 'Quote could not be claimed; request a new quote.');
    }

    const wholesaleTotalMinor =
      quote.wholesaleUnitMinor !== null && quote.wholesaleUnitMinor !== undefined
        ? quote.wholesaleUnitMinor * quote.years
        : null;

    const { order } = await this.store.createOrder({
      tenantId: input.tenantId,
      userId: input.userId,
      quoteId: quote.quoteId,
      idempotencyKey: input.idempotencyKey,
      domainName: quote.domainName,
      years: quote.years,
      totalMinor: quote.totalMinor,
      wholesaleTotalMinor,
      commissionBps: quote.commissionBps ?? null,
      currency: quote.currency,
      autoRenew: input.autoRenew,
      paymentState: 'AUTHORIZED',
      fulfillmentState: 'PENDING',
      stripePaymentIntentId: input.paymentIntentId ?? null,
      stripePaymentMethodId: verifiedMethodId,
      consentVersion: CONSENT_VERSION,
    });

    const registrarExpectedMinor = wholesaleTotalMinor ?? quote.totalMinor;
    const opKey = `order:${order.orderId}`;
    let operation: Operation;
    try {
      if (quote.operation === 'RENEW') {
        const domain = (await this.store.listDomains(input.tenantId)).find(
          (d) => d.nameALabel === quote.domainName,
        );
        if (!domain) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain no longer owned');
        operation = (
          await this.renewDomain({
            tenantId: input.tenantId,
            domainId: domain.domainId,
            idempotencyKey: opKey,
            years: quote.years,
            expectedPriceMinor: registrarExpectedMinor,
            currency: quote.currency,
          })
        ).operation;
      } else {
        operation = (
          await this.register({
            tenantId: input.tenantId,
            idempotencyKey: opKey,
            domainName: quote.domainName,
            years: quote.years,
            expectedPriceMinor: registrarExpectedMinor,
            currency: quote.currency,
            autoRenew: input.autoRenew,
          })
        ).operation;
      }
    } catch (err) {
      if (!input.deferPaymentSettlement && input.paymentIntentId && this.paymentService?.isConfigured()) {
        await this.paymentService.cancelIntent(input.paymentIntentId);
      }
      await this.store.updateOrder(input.tenantId, order.orderId, {
        paymentState: 'VOIDED',
        fulfillmentState: 'FAILED',
      });
      throw err;
    }

    let mapped = mapOperationToOrderStates(operation.state);
    if (!input.deferPaymentSettlement && input.paymentIntentId && this.paymentService?.isConfigured()) {
      if (operation.state === 'CONFIRMED') {
        await this.paymentService.captureIntent(input.paymentIntentId, quote.totalMinor);
        mapped = { paymentState: 'CAPTURED', fulfillmentState: 'CONFIRMED' };
      } else if (operation.state === 'REJECTED') {
        await this.paymentService.cancelIntent(input.paymentIntentId);
        mapped = { paymentState: 'VOIDED', fulfillmentState: 'FAILED' };
      }
    }

    const updatedOrder =
      (await this.store.updateOrder(input.tenantId, order.orderId, {
        paymentState: mapped.paymentState,
        fulfillmentState: mapped.fulfillmentState,
        operationId: operation.operationId,
        domainId: operation.domainId,
      })) ?? order;

    await this.recordOrderNotification(input.tenantId, updatedOrder, operation);
    return { order: updatedOrder, operation, replayed: false };
  }

  async checkoutBatch(input: BatchCheckoutInput): Promise<{
    orders: OrderDto[];
    operations: Operation[];
  }> {
    if (!input.acceptedTerms) {
      throw new ProblemError(422, 'CONSENT_REQUIRED', 'Accept registration terms before placing an order');
    }

    const quotes = await Promise.all(
      input.items.map(async (item) => {
        const q = await this.store.getQuote(input.tenantId, item.quoteId);
        if (!q) throw new ProblemError(404, 'QUOTE_NOT_FOUND', 'One or more quotes were not found');
        if (q.consumedAt) {
          throw new ProblemError(409, 'QUOTE_CONSUMED', `${q.displayName} quote has already been submitted`);
        }
        if (new Date(q.expiresAt).getTime() <= Date.now()) {
          throw new ProblemError(409, 'QUOTE_EXPIRED', `Price hold expired for ${q.displayName}. Request a fresh quote.`);
        }
        return { quote: q, autoRenew: item.autoRenew };
      }),
    );

    const totalMinor = quotes.reduce((sum, x) => sum + x.quote.totalMinor, 0);
    const currency = quotes[0]!.quote.currency;
    if (quotes.some((x) => x.quote.currency !== currency)) {
      throw new ProblemError(422, 'MIXED_CURRENCY_CHECKOUT', 'Items in one checkout must share the same currency');
    }

    let verifiedMethodId: string | null = null;
    if (this.paymentService?.isConfigured()) {
      const verified = await this.paymentService.verifyAuthorizedIntent({
        paymentIntentId: input.paymentIntentId,
        tenantId: input.tenantId,
        requiredQuoteIds: quotes.map((x) => x.quote.quoteId),
        expectedTotalMinor: totalMinor,
        expectedCurrency: currency,
      });
      verifiedMethodId = verified?.paymentMethodId ?? null;
    }

    const orders: OrderDto[] = [];
    const operations: Operation[] = [];

    for (let i = 0; i < quotes.length; i++) {
      const { quote, autoRenew } = quotes[i]!;
      const itemKey = `${input.idempotencyKey}:${i}`;
      try {
        const res = await this.createOrderFromQuote({
          tenantId: input.tenantId,
          userId: input.userId,
          idempotencyKey: itemKey,
          quoteId: quote.quoteId,
          acceptedTerms: true,
          autoRenew,
          paymentIntentId: input.paymentIntentId,
          paymentMethodId: verifiedMethodId,
          deferPaymentSettlement: true,
        });
        orders.push(res.order);
        operations.push(res.operation);
      } catch (err) {
        const persisted = await this.store.findOrderByKey(input.tenantId, itemKey);
        if (persisted) {
          orders.push(persisted);
        } else {
          // If quote was claimed before register threw, no order row exists; cancel hold only if nothing else confirmed.
          if (quotes.length === 1) {
            if (this.paymentService?.isConfigured() && input.paymentIntentId) {
              await this.paymentService.cancelIntent(input.paymentIntentId);
            }
            throw err;
          }
        }
      }
    }

    const confirmedIds = new Set(
      operations.filter((op) => op.state === 'CONFIRMED').map((op) => op.operationId),
    );
    const hasPendingUnknown = operations.some(
      (op) => op.state === 'UNKNOWN_OUTCOME' || op.state === 'SUBMITTING' || op.state === 'REVIEW_REQUIRED',
    );
    const confirmedTotal = orders
      .filter((o) => o.operationId && confirmedIds.has(o.operationId))
      .reduce((sum, o) => sum + o.totalMinor, 0);

    if (this.paymentService?.isConfigured() && input.paymentIntentId && !hasPendingUnknown) {
      if (confirmedTotal > 0) {
        await this.paymentService.captureIntent(input.paymentIntentId, confirmedTotal);
      } else {
        await this.paymentService.cancelIntent(input.paymentIntentId);
      }

      for (let i = 0; i < orders.length; i++) {
        const ord = orders[i]!;
        const isConfirmed = Boolean(ord.operationId && confirmedIds.has(ord.operationId));
        const nextPaymentState: OrderPaymentState = isConfirmed ? 'CAPTURED' : 'VOIDED';
        if (ord.paymentState !== nextPaymentState) {
          const updated = await this.store.updateOrder(input.tenantId, ord.orderId, {
            paymentState: nextPaymentState,
          });
          if (updated) orders[i] = updated;
        }
      }
    }

    if (orders.length === 0) {
      throw new ProblemError(409, 'NOT_AVAILABLE', 'None of the selected domains could be registered');
    }

    return { orders, operations };
  }

  async listOrders(tenantId: string): Promise<OrderDto[]> {
    return this.store.listOrders(tenantId);
  }

  async getOrder(tenantId: string, orderId: string): Promise<OrderDto> {
    const order = await this.store.getOrder(tenantId, orderId);
    if (!order) throw new ProblemError(404, 'NOT_FOUND', 'Order not found');
    return order;
  }

  async register(input: RegisterInput): Promise<{ operation: Operation; replayed: boolean }> {
    const name = this.normalize(input.domainName);
    const requestHash = hashRequest({
      action: 'register', name: name.aLabel, years: input.years,
      price: input.expectedPriceMinor, currency: input.currency,
    });

    // 1. Idempotency: the same key returns the same operation; a different body is a conflict.
    const prior = await this.store.findOperationByKey(input.tenantId, input.idempotencyKey);
    if (prior) return { operation: this.checkReplay(prior, requestHash), replayed: true };

    // 2. Re-check availability and price right before the irreversible action (FIN-01).
    const [quote] = await this.callRegistrar(() => this.registrar.checkAvailability([name.aLabel]));
    if (!quote?.available) {
      throw new ProblemError(409, 'NOT_AVAILABLE', `${name.uLabel} is not available for registration`);
    }
    const currentTotal = quote.purchasePrice ? quote.purchasePrice.amountMinor * input.years : undefined;
    if (
      currentTotal === undefined ||
      quote.purchasePrice?.currency !== input.currency ||
      currentTotal !== input.expectedPriceMinor
    ) {
      throw new ProblemError(409, 'REQUOTE_REQUIRED', 'The price has changed. Get a new quote and confirm again.', {
        currentPriceMinor: currentTotal,
        currency: quote.purchasePrice?.currency,
      });
    }

    // 3. Persist the intent BEFORE calling the registrar, pinned to this account (route binding).
    let created: { op: Operation; created: boolean };
    try {
      created = await this.store.createOperation({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        requestHash,
        action: 'register',
        nameALabel: name.aLabel,
        accountId: this.registrar.accountId,
        state: 'SUBMITTING',
        years: input.years,
        priceMinor: input.expectedPriceMinor,
        currency: input.currency,
      });
    } catch (err) {
      if (err instanceof OpenOperationConflict) {
        throw new ProblemError(409, 'OPERATION_IN_PROGRESS', 'A registration for this name is already in progress');
      }
      throw err;
    }
    // Lost a race with a concurrent request using the same key.
    if (!created.created) return { operation: this.checkReplay(created.op, requestHash), replayed: true };
    const op = created.op;

    // 4. Call the registrar and classify the outcome.
    try {
      const result = await this.registrar.register({
        domainName: name.aLabel,
        years: input.years,
        expectedPrice: { amountMinor: input.expectedPriceMinor, currency: input.currency },
        autoRenew: input.autoRenew,
      });
      const confirmed = await this.store.confirmRegistration(
        {
          operationId: op.operationId, tenantId: input.tenantId, nameALabel: name.aLabel,
          nameULabel: name.uLabel, accountId: this.registrar.accountId, sponsorId: this.registrar.sponsorId,
          externalRef: result.externalRef, expiresAt: result.expiresAt, source: 'register_response',
          autoRenew: input.autoRenew,
        },
        op.version,
      );
      return { operation: confirmed, replayed: false };
    } catch (err) {
      if (err instanceof RegistrarError && err.kind === 'REJECTED') {
        const rejected = await this.store.updateOperation(op.operationId, op.version, {
          state: 'REJECTED', reason: err.message,
        });
        return { operation: rejected, replayed: false };
      }
      // Ambiguous registrar error, or our own crash/DB failure after the registrar call:
      // the domain may exist. Never retry blindly; mark for reconciliation.
      const reason = err instanceof RegistrarError ? err.message : 'Local failure after registrar call';
      const unknown = await this.store
        .updateOperation(op.operationId, op.version, { state: 'UNKNOWN_OUTCOME', reason })
        .catch(() => op);
      return { operation: unknown, replayed: false };
    }
  }

  async renewDomain(input: {
    tenantId: string;
    domainId: string;
    idempotencyKey: string;
    years: number;
    expectedPriceMinor: number;
    currency: string;
  }): Promise<{ operation: Operation; replayed: boolean }> {
    const domain = await this.store.getDomain(input.tenantId, input.domainId);
    if (!domain) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');

    const requestHash = hashRequest({
      action: 'renew',
      domainId: domain.domainId,
      name: domain.nameALabel,
      years: input.years,
      price: input.expectedPriceMinor,
      currency: input.currency,
    });

    const prior = await this.store.findOperationByKey(input.tenantId, input.idempotencyKey);
    if (prior) return { operation: this.checkReplay(prior, requestHash), replayed: true };

    const created = await this.store.createOperation({
      tenantId: input.tenantId,
      idempotencyKey: input.idempotencyKey,
      requestHash,
      action: 'renew',
      nameALabel: domain.nameALabel,
      domainId: domain.domainId,
      accountId: this.registrar.accountId,
      state: 'SUBMITTING',
      years: input.years,
      priceMinor: input.expectedPriceMinor,
      currency: input.currency,
    });
    if (!created.created) return { operation: this.checkReplay(created.op, requestHash), replayed: true };
    const op = created.op;

    try {
      const result = await this.registrar.renew({
        domainName: domain.nameALabel,
        years: input.years,
        expectedPrice: { amountMinor: input.expectedPriceMinor, currency: input.currency },
      });
      const confirmed = await this.store.confirmRenewal(
        {
          operationId: op.operationId,
          domainId: domain.domainId,
          externalRef: result.externalRef,
          expiresAt: result.expiresAt,
        },
        op.version,
      );
      return { operation: confirmed, replayed: false };
    } catch (err) {
      if (err instanceof RegistrarError && err.kind === 'REJECTED') {
        const rejected = await this.store.updateOperation(op.operationId, op.version, {
          state: 'REJECTED',
          reason: err.message,
        });
        return { operation: rejected, replayed: false };
      }
      const reason = err instanceof RegistrarError ? err.message : 'Local failure after renewal call';
      const unknown = await this.store
        .updateOperation(op.operationId, op.version, { state: 'UNKNOWN_OUTCOME', reason })
        .catch(() => op);
      return { operation: unknown, replayed: false };
    }
  }

  async getOperation(tenantId: string, operationId: string): Promise<Operation> {
    const op = await this.store.getOperation(tenantId, operationId);
    if (!op) throw new ProblemError(404, 'NOT_FOUND', 'Operation not found');
    return op;
  }

  listOperations(tenantId: string): Promise<Operation[]> {
    return this.store.listOperations(tenantId);
  }

  /** Resolve an UNKNOWN_OUTCOME by reading the pinned registrar account (V42-R10). */
  async reconcile(tenantId: string, operationId: string): Promise<Operation> {
    const op = await this.getOperation(tenantId, operationId);
    if (!RECONCILABLE.includes(op.state)) return op;

    // Route pinning: only the account the request was sent to can answer what happened.
    if (op.accountId !== this.registrar.accountId) {
      return this.store.updateOperation(op.operationId, op.version, {
        state: 'REVIEW_REQUIRED',
        reason: `Operation was sent via ${op.accountId}; current adapter is ${this.registrar.accountId}`,
      });
    }

    const found = await this.callRegistrar(() => this.registrar.getDomain(op.nameALabel));
    let resolved: Operation;
    if (op.action === 'renew' && op.domainId) {
      resolved = found
        ? await this.store.confirmRenewal(
            {
              operationId: op.operationId,
              domainId: op.domainId,
              externalRef: op.externalRef ?? `domain:${op.nameALabel}`,
              expiresAt: found.expiresAt,
            },
            op.version,
          )
        : await this.store.updateOperation(op.operationId, op.version, {
            state: 'REJECTED',
            reason: 'Verified no effect: registrar account does not hold the domain',
          });
    } else if (found) {
      const name = normalizeDomainName(op.nameALabel);
      resolved = await this.store.confirmRegistration(
        {
          operationId: op.operationId, tenantId, nameALabel: name.aLabel, nameULabel: name.uLabel,
          accountId: this.registrar.accountId, sponsorId: this.registrar.sponsorId,
          externalRef: op.externalRef ?? `domain:${op.nameALabel}`, expiresAt: found.expiresAt,
          source: 'reconciliation_read',
        },
        op.version,
      );
    } else {
      resolved = await this.store.updateOperation(op.operationId, op.version, {
        state: 'REJECTED', reason: 'Verified no effect: registrar account does not hold the domain',
      });
    }

    const linkedOrder = await this.store.findOrderByOperation(tenantId, resolved.operationId);
    if (linkedOrder) {
      let mapped = mapOperationToOrderStates(resolved.state);
      if (linkedOrder.stripePaymentIntentId && this.paymentService?.isConfigured()) {
        if (resolved.state === 'CONFIRMED') {
          await this.paymentService.captureIntent(linkedOrder.stripePaymentIntentId, linkedOrder.totalMinor);
          mapped = { paymentState: 'CAPTURED', fulfillmentState: 'CONFIRMED' };
        } else if (resolved.state === 'REJECTED') {
          await this.paymentService.cancelIntent(linkedOrder.stripePaymentIntentId);
          mapped = { paymentState: 'VOIDED', fulfillmentState: 'FAILED' };
        }
      }
      const updatedOrder = await this.store.updateOrder(tenantId, linkedOrder.orderId, {
        paymentState: mapped.paymentState,
        fulfillmentState: mapped.fulfillmentState,
        domainId: resolved.domainId,
      });
      if (updatedOrder) {
        await this.recordOrderNotification(tenantId, updatedOrder, resolved);
      }
    }

    return resolved;
  }

  listDomains(tenantId: string): Promise<DomainRecord[]> {
    return this.store.listDomains(tenantId);
  }

  async getDomain(tenantId: string, domainId: string): Promise<DomainRecord> {
    const domain = await this.store.getDomain(tenantId, domainId);
    if (!domain) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');
    return domain;
  }

  async updateDomainSettings(
    tenantId: string,
    domainId: string,
    patch: {
      autoRenew?: boolean;
      registrarLock?: boolean;
      dnssecEnabled?: boolean;
      privacyEnabled?: boolean;
    },
  ): Promise<DomainRecord> {
    const updated = await this.store.updateDomainSettings(tenantId, domainId, patch);
    if (!updated) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');

    if (patch.registrarLock !== undefined) {
      await this.store.createNotification({
        tenantId,
        category: 'security',
        title: `Registrar lock ${patch.registrarLock ? 'enabled' : 'disabled'}: ${updated.nameULabel}`,
        detail: `Registrar transfer lock was updated for ${updated.nameULabel}.`,
        targetRoute: `/domains/${updated.domainId}`,
        actionRequired: !patch.registrarLock,
      });
    } else if (patch.autoRenew !== undefined) {
      await this.store.createNotification({
        tenantId,
        category: 'renewal',
        title: `Auto-renew ${patch.autoRenew ? 'enabled' : 'disabled'}: ${updated.nameULabel}`,
        detail: `Automatic renewal preference updated for ${updated.nameULabel}.`,
        targetRoute: `/domains/${updated.domainId}`,
        actionRequired: false,
      });
    }

    return updated;
  }

  listNotifications(tenantId: string): Promise<NotificationDto[]> {
    return this.store.listNotifications(tenantId);
  }

  async markNotificationRead(tenantId: string, notificationId: string): Promise<NotificationDto> {
    const updated = await this.store.markNotificationRead(tenantId, notificationId);
    if (!updated) throw new ProblemError(404, 'NOT_FOUND', 'Notification not found');
    return updated;
  }

  markAllNotificationsRead(tenantId: string): Promise<void> {
    return this.store.markAllNotificationsRead(tenantId);
  }

  listRegistrarDomains() {
    return this.callRegistrar(() => this.registrar.listDomains());
  }

  private async recordOrderNotification(tenantId: string, order: OrderDto, op: Operation): Promise<void> {
    if (op.state === 'CONFIRMED') {
      await this.store.createNotification({
        tenantId,
        category: op.action === 'renew' ? 'renewal' : 'registration',
        title:
          op.action === 'renew'
            ? `Domain renewed: ${op.nameALabel}`
            : `Domain registered: ${op.nameALabel}`,
        detail:
          op.action === 'renew'
            ? `Renewal confirmed for ${op.years} ${op.years === 1 ? 'year' : 'years'}. All sales are final and non-refundable.`
            : `Registration confirmed. All domain purchases are final and non-refundable.`,
        targetRoute: op.domainId ? `/domains/${op.domainId}` : `/billing/orders/${order.orderId}`,
        actionRequired: false,
      });
    } else if (op.state === 'UNKNOWN_OUTCOME' || op.state === 'SUBMITTING') {
      await this.store.createNotification({
        tenantId,
        category: 'billing',
        title: `Confirmation pending: ${op.nameALabel}`,
        detail: 'Registrar confirmation is pending reconciliation. Do not submit a duplicate order.',
        targetRoute: `/billing/orders/${order.orderId}`,
        actionRequired: true,
      });
    } else if (op.state === 'REJECTED') {
      await this.store.createNotification({
        tenantId,
        category: 'billing',
        title: `Order not completed: ${op.nameALabel}`,
        detail: op.reason ?? 'This domain could not be registered, so your card was not charged.',
        targetRoute: `/billing/orders/${order.orderId}`,
        actionRequired: true,
      });
    }

    if (this.emailService && (op.state === 'CONFIRMED' || op.state === 'REJECTED')) {
      try {
        const owner = await this.store.findOwnerEmailByTenant(tenantId);
        if (owner) {
          if (op.state === 'CONFIRMED') {
            const totalFormatted = formatMoneyMinor(order.totalMinor, order.currency);
            if (op.action === 'renew') {
              await this.emailService.sendRenewalReceiptEmail({
                userId: owner.userId,
                to: owner.email,
                name: owner.displayName,
                domainName: op.nameALabel,
                years: op.years,
                totalFormatted,
                orderId: order.orderId,
                paymentStatus: 'CAPTURED',
              });
            } else {
              await this.emailService.sendOrderReceiptEmail({
                userId: owner.userId,
                to: owner.email,
                name: owner.displayName,
                domainName: op.nameALabel,
                years: op.years,
                totalFormatted,
                orderId: order.orderId,
                paymentStatus: 'CAPTURED',
              });
              const domain = op.domainId ? await this.store.getDomain(tenantId, op.domainId) : null;
              await this.emailService.sendDomainRegisteredEmail({
                userId: owner.userId,
                to: owner.email,
                name: owner.displayName,
                domainName: op.nameALabel,
                expiresAt: domain?.expiresAt ?? null,
                domainId: op.domainId ?? order.orderId,
              });
            }
          } else if (op.state === 'REJECTED') {
            await this.emailService.sendPaymentVoidedEmail({
              userId: owner.userId,
              to: owner.email,
              name: owner.displayName,
              domainName: op.nameALabel,
              reason: op.reason ?? 'Domain registration was rejected; authorization hold released.',
            });
          }
        }
      } catch {
        // Non-blocking: never fail domain order lifecycle on email error.
      }
    }
  }

  private normalize(input: string): NormalizedName {
    try {
      return normalizeDomainName(input);
    } catch (err) {
      if (err instanceof InvalidDomainNameError) throw new ProblemError(422, 'INVALID_DOMAIN_NAME', err.message);
      throw err;
    }
  }

  private checkReplay(prior: Operation, requestHash: string): Operation {
    if (prior.requestHash !== requestHash) {
      throw new ProblemError(409, 'IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was used with a different request');
    }
    return prior;
  }

  /** Read-only registrar calls: surface failures as a safe 503 without supplier internals. */
  private async callRegistrar<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof RegistrarError) {
        throw new ProblemError(503, 'CAPABILITY_UNAVAILABLE', 'The registrar could not complete the request');
      }
      throw err;
    }
  }
}

function mapOperationToOrderStates(opState: Operation['state']): {
  paymentState: OrderPaymentState;
  fulfillmentState: OrderFulfillmentState;
} {
  if (opState === 'CONFIRMED') return { paymentState: 'CAPTURED', fulfillmentState: 'CONFIRMED' };
  if (opState === 'REJECTED' || opState === 'CANCELED') {
    return { paymentState: 'VOIDED', fulfillmentState: 'FAILED' };
  }
  if (opState === 'UNKNOWN_OUTCOME' || opState === 'SUBMITTING' || opState === 'REVIEW_REQUIRED') {
    return { paymentState: 'AUTHORIZED', fulfillmentState: 'UNKNOWN' };
  }
  return { paymentState: 'AUTHORIZED', fulfillmentState: 'PENDING' };
}

function hashRequest(body: Record<string, unknown>): string {
  const canonical = JSON.stringify(Object.keys(body).sort().map((k) => [k, body[k]]));
  return createHash('sha256').update(canonical).digest('hex');
}
