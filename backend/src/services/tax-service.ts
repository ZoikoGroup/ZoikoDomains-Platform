import Stripe from 'stripe';
import { taxIdRuleForCountry, type TaxLineDto, type TaxSummaryDto } from '@zoiko/shared';
import { ProblemError } from './errors.js';

/**
 * Tax (VAT / GST / sales tax) through Stripe Tax.
 *
 * Prices are tax-exclusive: tax is calculated on the final, discounted amount of each line
 * and added on top. Stripe decides whether tax applies from the customer's billing address,
 * our registrations (Stripe Dashboard > Tax > Registrations) and the customer's tax ID:
 * e.g. a UK customer pays 20% VAT, an Indian customer 18% GST, an EU business with a VAT
 * number gets reverse charge (0%, "customer accounts for VAT"), a country where we are not
 * registered gets 0% (not_collecting).
 */

export interface TaxCustomer {
  country: string | null;
  postalCode?: string | null;
  state?: string | null;
  city?: string | null;
  line1?: string | null;
  /** Normalized VAT / GST / business tax ID, business accounts only. */
  taxId?: string | null;
  /** Admin-approved tax exemption (the customer is not charged tax). */
  exempt?: boolean;
}

export interface TaxLineInput {
  /** Unique per calculation; we use the quote ID. */
  reference: string;
  amountMinor: number;
}

export interface TaxCalculation {
  calculationId: string | null;
  taxMinor: number;
  perLine: Record<string, number>;
  lines: TaxLineDto[];
  reverseCharge: boolean;
}

export interface TaxGateway {
  calculate(input: {
    currency: string;
    customer: TaxCustomer;
    lines: TaxLineInput[];
    taxCode: string;
  }): Promise<TaxCalculation>;
  /** Record the sale for tax reporting (idempotent on `reference`). */
  recordTransaction(calculationId: string, reference: string): Promise<string>;
  /** Reverse part (or all) of a recorded sale; `grossMinor` is the tax-inclusive amount. */
  reverseTransaction(transactionId: string, grossMinor: number, reference: string): Promise<void>;
}

const TAX_TYPE_LABELS: Record<string, string> = {
  vat: 'VAT', gst: 'GST', igst: 'IGST', hst: 'HST', pst: 'PST', qst: 'QST', rst: 'RST', jct: 'JCT',
  sales_tax: 'Sales tax', service_tax: 'Service tax', communications_tax: 'Communications tax',
};

export function taxTypeLabel(type: string | null | undefined): string {
  return (type && TAX_TYPE_LABELS[type]) || 'Tax';
}

export class StripeTaxGateway implements TaxGateway {
  private readonly client: Stripe;

  constructor(secretKey: string) {
    this.client = new Stripe(secretKey);
  }

  async calculate(input: {
    currency: string;
    customer: TaxCustomer;
    lines: TaxLineInput[];
    taxCode: string;
  }): Promise<TaxCalculation> {
    const c = input.customer;
    const rule = c.taxId ? taxIdRuleForCountry(c.country) : null;
    let calc: Stripe.Tax.Calculation;
    try {
      calc = await this.client.tax.calculations.create({
        currency: input.currency.toLowerCase(),
        line_items: input.lines.map((l) => ({
          amount: l.amountMinor,
          reference: l.reference,
          tax_code: input.taxCode,
          tax_behavior: 'exclusive',
        })),
        customer_details: {
          address: {
            country: c.country ?? '',
            ...(c.postalCode ? { postal_code: c.postalCode } : {}),
            ...(c.state ? { state: c.state } : {}),
            ...(c.city ? { city: c.city } : {}),
            ...(c.line1 ? { line1: c.line1 } : {}),
          },
          address_source: 'billing',
          ...(c.exempt ? { tax_exempt: 'exempt' as const } : {}),
          ...(c.taxId && rule
            ? { tax_ids: [{ type: rule.type as Stripe.Tax.CalculationCreateParams.CustomerDetails.TaxId.Type, value: c.taxId }] }
            : {}),
        },
        expand: ['line_items'],
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Tax calculation failed';
      // Stripe rejects addresses it cannot place (e.g. a missing US ZIP). Tell the customer.
      if ((err as { type?: string }).type === 'StripeInvalidRequestError') {
        throw new ProblemError(422, 'TAX_ADDRESS_INVALID', `We could not calculate tax for your billing address: ${msg}. Update it in Account settings.`);
      }
      throw new ProblemError(502, 'TAX_UNAVAILABLE', 'Tax could not be calculated right now. Please try again.');
    }
    const perLine: Record<string, number> = {};
    for (const li of calc.line_items?.data ?? []) perLine[li.reference] = li.amount_tax;
    const lines: TaxLineDto[] = calc.tax_breakdown.map((b) => ({
      displayName: taxTypeLabel(b.tax_rate_details.tax_type),
      percentage: b.tax_rate_details.percentage_decimal,
      country: b.tax_rate_details.country,
      state: b.tax_rate_details.state,
      amountMinor: b.amount,
      taxableAmountMinor: b.taxable_amount,
      taxabilityReason: b.taxability_reason,
    }));
    return {
      calculationId: calc.id ?? null,
      taxMinor: calc.tax_amount_exclusive,
      perLine,
      lines,
      reverseCharge: lines.some((l) => l.taxabilityReason === 'reverse_charge'),
    };
  }

  async recordTransaction(calculationId: string, reference: string): Promise<string> {
    const tx = await this.client.tax.transactions.createFromCalculation(
      { calculation: calculationId, reference },
      { idempotencyKey: `tax-tx:${reference}` },
    );
    return tx.id;
  }

  async reverseTransaction(transactionId: string, grossMinor: number, reference: string): Promise<void> {
    await this.client.tax.transactions.createReversal(
      { mode: 'partial', original_transaction: transactionId, reference, flat_amount: -Math.abs(grossMinor) },
      { idempotencyKey: `tax-rev:${reference}` },
    );
  }
}

/** Split `taxMinor` across lines in proportion to their amounts (largest remainder). */
export function splitTaxByAmount(lines: TaxLineInput[], taxMinor: number): Record<string, number> {
  const total = lines.reduce((s, l) => s + l.amountMinor, 0);
  const out: Record<string, number> = {};
  if (total <= 0 || taxMinor <= 0) {
    for (const l of lines) out[l.reference] = 0;
    return out;
  }
  let given = 0;
  const rema = lines.map((l) => {
    const exact = (taxMinor * l.amountMinor) / total;
    const floor = Math.floor(exact);
    out[l.reference] = floor;
    given += floor;
    return { ref: l.reference, frac: exact - floor };
  });
  rema.sort((a, b) => b.frac - a.frac);
  for (let i = 0; given < taxMinor; i = (i + 1) % rema.length, given++) out[rema[i]!.ref]! += 1;
  return out;
}

/**
 * Tax for a partial charge of an order: the order's tax scaled to the part actually charged
 * (e.g. an add-on could not be delivered). Exact when the whole order is charged.
 */
export function taxForPartialMinor(orderNetMinor: number, orderTaxMinor: number, chargedNetMinor: number): number {
  if (orderTaxMinor <= 0 || orderNetMinor <= 0 || chargedNetMinor <= 0) return 0;
  if (chargedNetMinor >= orderNetMinor) return orderTaxMinor;
  return Math.round((orderTaxMinor * chargedNetMinor) / orderNetMinor);
}

export class TaxService {
  constructor(
    private readonly gateway: TaxGateway | null,
    private readonly opts: { taxCode?: string } = {},
  ) {}

  get mode(): TaxSummaryDto['mode'] {
    return this.gateway ? 'stripe' : 'off';
  }

  async calculate(currency: string, customer: TaxCustomer, lines: TaxLineInput[]): Promise<TaxCalculation> {
    const empty: TaxCalculation = {
      calculationId: null,
      taxMinor: 0,
      perLine: Object.fromEntries(lines.map((l) => [l.reference, 0])),
      lines: [],
      reverseCharge: false,
    };
    if (!this.gateway || lines.every((l) => l.amountMinor <= 0)) return empty;
    if (!customer.country) {
      throw new ProblemError(422, 'BILLING_ADDRESS_REQUIRED', 'Add your billing country in Account settings so tax can be calculated.');
    }
    const payable = lines.filter((l) => l.amountMinor > 0);
    const calc = await this.gateway.calculate({
      currency,
      customer,
      lines: payable,
      // txcd_10000000: general electronically supplied services (domain names, hosting).
      taxCode: this.opts.taxCode ?? 'txcd_10000000',
    });
    // Stripe returns tax per line; fall back to a proportional split if it does not.
    const perLine = payable.every((l) => calc.perLine[l.reference] !== undefined)
      ? calc.perLine
      : splitTaxByAmount(payable, calc.taxMinor);
    for (const l of lines) perLine[l.reference] ??= 0;
    return { ...calc, perLine };
  }

  async recordSale(calculationId: string, reference: string): Promise<string | null> {
    if (!this.gateway) return null;
    return this.gateway.recordTransaction(calculationId, reference);
  }

  async reverseSale(transactionId: string, grossMinor: number, reference: string): Promise<void> {
    if (!this.gateway || grossMinor <= 0) return;
    await this.gateway.reverseTransaction(transactionId, grossMinor, reference);
  }
}
