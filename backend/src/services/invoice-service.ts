import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { InvoiceDto, InvoiceKind, InvoiceSnapshot, OrderDto } from '@zoiko/shared';
import type { Store } from '../store/types.js';
import { ProblemError } from './errors.js';
import { taxForPartialMinor } from './tax-service.js';

/** What the invoice service needs to know about a Zoiko Mail charge. */
export interface MailChargeForInvoice {
  chargeId: string;
  tenantId: string;
  kind: 'PURCHASE' | 'SEATS_ADD' | 'RENEWAL';
  planName: string;
  interval: 'MONTH' | 'YEAR';
  seatsCharged: number;
  periodEnd: string;
  subtotalMinor: number;
  taxMinor: number;
  currency: string;
  status: string;
  paymentIntentId: string | null;
}

/** What the invoice service needs to know about a Zalfie (website builder) charge. */
export interface ZalfieChargeForInvoice {
  chargeId: string;
  tenantId: string;
  kind: 'PURCHASE' | 'RENEWAL' | 'CHANGE';
  planName: string;
  term: 'monthly' | 'annual';
  domainName: string;
  periodEnd: string;
  subtotalMinor: number;
  taxMinor: number;
  prorationCreditMinor: number;
  currency: string;
  status: string;
  paymentIntentId: string | null;
}

export interface InvoiceSeller {
  legalName: string;
  address: string | null;
  taxIds: string[];
}

const OPERATION_LABEL: Record<NonNullable<OrderDto['orderType']>, string> = {
  REGISTER: 'Domain registration',
  RENEW: 'Domain renewal',
  TRANSFER: 'Domain transfer (includes 1 year)',
  ADDON: 'Domain services',
  RESTORE: 'Domain restore (registry redemption)',
};

/** Orders that have been paid (a refunded order was paid first). */
function isInvoiceable(order: OrderDto): boolean {
  return order.paymentState === 'CAPTURED' || order.paymentState === 'REFUNDED';
}

export function orderReference(order: Pick<OrderDto, 'orderId'>): string {
  return `ZD-${order.orderId.replace(/-/g, '').slice(0, 10).toUpperCase()}`;
}

/** Split `total` over `weights` proportionally, without losing cents. */
function scale(amounts: number[], fromTotal: number, toTotal: number): number[] {
  if (fromTotal <= 0) return amounts.map(() => 0);
  const out = amounts.map((a) => Math.floor((a * toTotal) / fromTotal));
  let rest = toTotal - out.reduce((s, n) => s + n, 0);
  for (let i = 0; rest > 0 && out.length > 0; i = (i + 1) % out.length, rest--) out[i]! += 1;
  return out;
}

/**
 * Numbered tax invoices (INV-YYYY-NNNNNN) for paid orders and credit notes (CN-...) for
 * refunds. The content is frozen when issued, so later profile or price changes never alter
 * an invoice that was already sent.
 */
export class InvoiceService {
  constructor(
    private readonly store: Store,
    private readonly seller: InvoiceSeller,
  ) {}

  private async buyerFor(order: OrderDto): Promise<InvoiceSnapshot['buyer']> {
    return this.buyerForTenant(order.tenantId, order.tax?.customerCountry ?? null, order.tax?.customerTaxId ?? null);
  }

  /** Buyer details from the workspace owner's profile; the tax country / ID used for the sale win. */
  private async buyerForTenant(
    tenantId: string,
    saleCountry: string | null,
    saleTaxId: string | null,
  ): Promise<InvoiceSnapshot['buyer']> {
    const owner = await this.store.findOwnerEmailByTenant(tenantId);
    const u = owner ? await this.store.findUserById(owner.userId) : null;
    const cityLine = [u?.city, u?.stateRegion, u?.postalCode].filter(Boolean).join(', ');
    return {
      name: u?.displayName ?? owner?.displayName ?? 'Customer',
      companyName: u?.accountType === 'business' ? (u.companyName ?? null) : null,
      email: u?.email ?? owner?.email ?? '',
      addressLines: [u?.addressLine1, cityLine].filter((x): x is string => Boolean(x)),
      country: saleCountry ?? u?.country ?? null,
      // The tax ID used for the sale wins over the current profile value.
      taxId: saleTaxId ?? (u?.accountType === 'business' ? (u.taxId ?? null) : null),
    };
  }

  private async invoiceContent(order: OrderDto) {
    const discount = order.discountMinor ?? 0;
    const domainRetail = order.totalMinor + discount - order.addonsTotalMinor;
    const lines: InvoiceSnapshot['lines'] = [];
    if (order.orderType !== 'ADDON' && domainRetail > 0) {
      lines.push({
        description: `${order.domainName} - ${OPERATION_LABEL[order.orderType ?? 'REGISTER']}`,
        detail: `${order.years} ${order.years === 1 ? 'year' : 'years'}`,
        amountMinor: domainRetail,
      });
    }
    // Only add-ons actually delivered are invoiced (undelivered ones were not charged).
    const addons = await this.store.listOrderAddons(order.tenantId, order.orderId);
    for (const a of addons.filter((x) => x.status === 'ACTIVE' || x.status === 'PENDING_VALIDATION')) {
      lines.push({ description: `${a.displayName} - ${order.domainName}`, detail: null, amountMinor: a.retailMinor });
    }
    if (addons.length === 0 && order.addonsTotalMinor > 0) {
      lines.push({ description: `Add-on services - ${order.domainName}`, detail: null, amountMinor: order.addonsTotalMinor });
    }
    if (discount > 0) {
      lines.push({ description: `Discount${order.couponCode ? ` (${order.couponCode})` : ''}`, detail: null, amountMinor: -discount });
    }
    const subtotalMinor = Math.max(0, lines.reduce((s, l) => s + l.amountMinor, 0));
    const taxMinor = taxForPartialMinor(order.totalMinor, order.taxMinor ?? 0, subtotalMinor);
    const rawTax = (order.tax?.lines ?? []).filter((l) => l.amountMinor > 0);
    const scaled = scale(rawTax.map((l) => l.amountMinor), rawTax.reduce((s, l) => s + l.amountMinor, 0), taxMinor);
    const taxLines =
      rawTax.length > 0
        ? rawTax.map((l, i) => ({
            label: `${l.displayName} ${Number(l.percentage)}%${l.state ? ` (${l.state})` : ''}`,
            amountMinor: scaled[i]!,
          }))
        : order.tax
          ? [{ label: order.tax.reverseCharge ? 'VAT 0% (reverse charge)' : 'Tax', amountMinor: taxMinor }]
          : [];
    return { lines, subtotalMinor, taxMinor, taxLines };
  }

  /** Issue (or return) the invoice for a paid order, and the credit note once refunded. */
  async ensureForOrder(order: OrderDto): Promise<{ invoice: InvoiceDto | null; creditNote: InvoiceDto | null }> {
    if (!isInvoiceable(order)) return { invoice: null, creditNote: null };
    let invoice = await this.store.getInvoice(order.tenantId, order.orderId, 'INVOICE');
    if (!invoice) {
      const content = await this.invoiceContent(order);
      invoice = await this.store.issueInvoice({
        tenantId: order.tenantId,
        orderId: order.orderId,
        kind: 'INVOICE',
        currency: order.currency,
        subtotalMinor: content.subtotalMinor,
        taxMinor: content.taxMinor,
        totalMinor: content.subtotalMinor + content.taxMinor,
        snapshot: {
          seller: this.seller,
          buyer: await this.buyerFor(order),
          lines: content.lines,
          taxLines: content.taxLines,
          reverseCharge: Boolean(order.tax?.reverseCharge),
          orderReference: orderReference(order),
          paymentReference: order.stripePaymentIntentId ?? null,
          creditsInvoiceNumber: null,
        },
      });
    }
    let creditNote: InvoiceDto | null = null;
    if (order.paymentState === 'REFUNDED') {
      creditNote =
        (await this.store.getInvoice(order.tenantId, order.orderId, 'CREDIT_NOTE')) ??
        (await this.store.issueInvoice({
          tenantId: order.tenantId,
          orderId: order.orderId,
          kind: 'CREDIT_NOTE',
          currency: invoice.currency,
          subtotalMinor: invoice.subtotalMinor,
          taxMinor: invoice.taxMinor,
          totalMinor: invoice.totalMinor,
          snapshot: { ...invoice.snapshot, creditsInvoiceNumber: invoice.number },
        }));
    }
    return { invoice, creditNote };
  }

  /** Background: issue invoices / credit notes that are due. Returns how many were issued. */
  async issueDue(limit = 500): Promise<number> {
    const orders = (await this.store.listAllOrders(limit)).filter(isInvoiceable);
    const issued = await this.store.listInvoicesForOrders(orders.map((o) => o.orderId));
    const has = new Set(issued.filter((i) => i.orderId).map((i) => `${i.orderId}:${i.kind}`));
    let n = 0;
    for (const o of orders) {
      const needsInvoice = !has.has(`${o.orderId}:INVOICE`);
      const needsCredit = o.paymentState === 'REFUNDED' && !has.has(`${o.orderId}:CREDIT_NOTE`);
      if (!needsInvoice && !needsCredit) continue;
      await this.ensureForOrder(o);
      n += (needsInvoice ? 1 : 0) + (needsCredit ? 1 : 0);
    }
    return n;
  }

  /**
   * Issue (or return) the invoice for a paid Zoiko Mail charge. Tax comes from the calculation
   * stored with the card authorization, so the invoice matches what was charged.
   */
  async ensureForMailCharge(charge: MailChargeForInvoice): Promise<InvoiceDto | null> {
    if (charge.status !== 'PAID') return null;
    const existing = await this.store.getMailChargeInvoice(charge.tenantId, charge.chargeId, 'INVOICE');
    if (existing) return existing;
    const taxRecord = charge.paymentIntentId ? await this.store.getPaymentTax(charge.paymentIntentId) : null;
    const summary = taxRecord?.summary ?? null;
    const until = new Date(charge.periodEnd).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    const period = charge.interval === 'MONTH' ? 'monthly' : 'yearly';
    const boxes = (n: number) => `${n} mailbox${n === 1 ? '' : 'es'}`;
    const line =
      charge.kind === 'SEATS_ADD'
        ? { description: `${charge.planName} - ${boxes(charge.seatsCharged)} added`, detail: `Prorated, service until ${until}` }
        : {
            description: `${charge.planName} - ${boxes(charge.seatsCharged)}, ${period}${charge.kind === 'RENEWAL' ? ' (renewal)' : ''}`,
            detail: `Service until ${until}`,
          };
    const rawTax = (summary?.lines ?? []).filter((l) => l.amountMinor > 0);
    const taxLines =
      rawTax.length > 0
        ? rawTax.map((l) => ({
            label: `${l.displayName} ${Number(l.percentage)}%${l.state ? ` (${l.state})` : ''}`,
            amountMinor: l.amountMinor,
          }))
        : summary
          ? [{ label: summary.reverseCharge ? 'VAT 0% (reverse charge)' : 'Tax', amountMinor: charge.taxMinor }]
          : [];
    return this.store.issueInvoice({
      tenantId: charge.tenantId,
      orderId: null,
      mailChargeId: charge.chargeId,
      kind: 'INVOICE',
      currency: charge.currency,
      subtotalMinor: charge.subtotalMinor,
      taxMinor: charge.taxMinor,
      totalMinor: charge.subtotalMinor + charge.taxMinor,
      snapshot: {
        seller: this.seller,
        buyer: await this.buyerForTenant(charge.tenantId, summary?.customerCountry ?? null, summary?.customerTaxId ?? null),
        lines: [{ ...line, amountMinor: charge.subtotalMinor }],
        taxLines,
        reverseCharge: Boolean(summary?.reverseCharge),
        orderReference: `ZM-${charge.chargeId.replace(/-/g, '').slice(0, 10).toUpperCase()}`,
        paymentReference: charge.paymentIntentId,
        creditsInvoiceNumber: null,
      },
    });
  }

  /**
   * Invoice for a paid Zalfie charge (and a credit note once it is refunded). A charge that cost nothing
   * (for example a plan change fully covered by credit) gets no invoice.
   */
  async ensureForZalfieCharge(charge: ZalfieChargeForInvoice, kind: InvoiceKind = 'INVOICE'): Promise<InvoiceDto | null> {
    const moneyBack = charge.status === 'REFUNDED' || charge.status === 'CHARGEBACK';
    if (charge.status !== 'PAID' && !moneyBack) return null;
    if (charge.subtotalMinor + charge.taxMinor <= 0) return null;
    let invoice = await this.store.getZalfieChargeInvoice(charge.tenantId, charge.chargeId, 'INVOICE');
    if (!invoice) {
      const taxRecord = charge.paymentIntentId ? await this.store.getPaymentTax(charge.paymentIntentId) : null;
      const summary = taxRecord?.summary ?? null;
      const until = new Date(charge.periodEnd).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
      const rawTax = (summary?.lines ?? []).filter((l) => l.amountMinor > 0);
      const taxLines =
        rawTax.length > 0
          ? rawTax.map((l) => ({
              label: `${l.displayName} ${Number(l.percentage)}%${l.state ? ` (${l.state})` : ''}`,
              amountMinor: l.amountMinor,
            }))
          : summary
            ? [{ label: summary.reverseCharge ? 'VAT 0% (reverse charge)' : 'Tax', amountMinor: charge.taxMinor }]
            : [];
      const label =
        charge.kind === 'CHANGE' ? 'plan change' : charge.kind === 'RENEWAL' ? `${charge.term}, renewal` : charge.term;
      const lines = [
        {
          description: `${charge.planName} - ${label}`,
          detail: `${charge.domainName} - service until ${until}`,
          amountMinor: charge.subtotalMinor + charge.prorationCreditMinor,
        },
        ...(charge.prorationCreditMinor > 0
          ? [{ description: 'Credit for the unused part of your previous plan', detail: null, amountMinor: -charge.prorationCreditMinor }]
          : []),
      ];
      invoice = await this.store.issueInvoice({
        tenantId: charge.tenantId,
        orderId: null,
        zalfieChargeId: charge.chargeId,
        kind: 'INVOICE',
        currency: charge.currency,
        subtotalMinor: charge.subtotalMinor,
        taxMinor: charge.taxMinor,
        totalMinor: charge.subtotalMinor + charge.taxMinor,
        snapshot: {
          seller: this.seller,
          buyer: await this.buyerForTenant(charge.tenantId, summary?.customerCountry ?? null, summary?.customerTaxId ?? null),
          lines,
          taxLines,
          reverseCharge: Boolean(summary?.reverseCharge),
          orderReference: `ZF-${charge.chargeId.replace(/-/g, '').slice(0, 10).toUpperCase()}`,
          paymentReference: charge.paymentIntentId,
          creditsInvoiceNumber: null,
        },
      });
    }
    if (kind === 'INVOICE' && !moneyBack) return invoice;
    if (!moneyBack) return null;
    if (kind === 'INVOICE') return invoice;
    return (
      (await this.store.getZalfieChargeInvoice(charge.tenantId, charge.chargeId, 'CREDIT_NOTE')) ??
      this.store.issueInvoice({
        tenantId: charge.tenantId,
        orderId: null,
        zalfieChargeId: charge.chargeId,
        kind: 'CREDIT_NOTE',
        currency: invoice.currency,
        subtotalMinor: invoice.subtotalMinor,
        taxMinor: invoice.taxMinor,
        totalMinor: invoice.totalMinor,
        snapshot: { ...invoice.snapshot, creditsInvoiceNumber: invoice.number },
      })
    );
  }

  async pdfForZalfieCharge(charge: ZalfieChargeForInvoice, kind: InvoiceKind = 'INVOICE'): Promise<{ filename: string; bytes: Uint8Array }> {
    const doc = await this.ensureForZalfieCharge(charge, kind);
    if (!doc) {
      throw new ProblemError(
        404,
        'INVOICE_NOT_AVAILABLE',
        kind === 'INVOICE' ? 'An invoice is issued once the payment succeeds.' : 'This payment has not been refunded.',
      );
    }
    return { filename: `${doc.number}.pdf`, bytes: await renderInvoicePdf(doc) };
  }

  async pdfForMailCharge(charge: MailChargeForInvoice): Promise<{ filename: string; bytes: Uint8Array }> {
    const invoice = await this.ensureForMailCharge(charge);
    if (!invoice) throw new ProblemError(404, 'INVOICE_NOT_AVAILABLE', 'An invoice is issued once the payment succeeds.');
    return { filename: `${invoice.number}.pdf`, bytes: await renderInvoicePdf(invoice) };
  }

  async pdfFor(order: OrderDto, kind: InvoiceKind): Promise<{ filename: string; bytes: Uint8Array }> {
    const { invoice, creditNote } = await this.ensureForOrder(order);
    const doc = kind === 'INVOICE' ? invoice : creditNote;
    if (!doc) {
      throw new ProblemError(
        404,
        'INVOICE_NOT_AVAILABLE',
        kind === 'INVOICE' ? 'An invoice is issued once the order is paid.' : 'This order has not been refunded.',
      );
    }
    return { filename: `${doc.number}.pdf`, bytes: await renderInvoicePdf(doc) };
  }
}

// ------------------------------------------------------------------------- PDF

/** Standard PDF fonts only cover Latin-1; anything else is replaced so rendering never fails. */
function pdfSafe(text: string): string {
  return text.replace(/[^\x20-\x7E -ÿ–—‘’“”•…€]/g, '?');
}

function money(minor: number, currency: string): string {
  const sign = minor < 0 ? '-' : '';
  const v = Math.abs(minor) / 100;
  return `${sign}${currency} ${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export async function renderInvoicePdf(inv: InvoiceDto): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const isCredit = inv.kind === 'CREDIT_NOTE';
  pdf.setTitle(`${isCredit ? 'Credit note' : 'Invoice'} ${inv.number}`);
  pdf.setAuthor(inv.snapshot.seller.legalName);
  const page = pdf.addPage([595.28, 841.89]); // A4
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.09, 0.09, 0.09);
  const muted = rgb(0.45, 0.45, 0.45);
  const W = page.getWidth();
  const L = 50;
  const R = W - 50;
  let y = 790;

  const text = (p: PDFPage, s: string, x: number, yy: number, f: PDFFont = font, size = 10, color = ink) =>
    p.drawText(pdfSafe(s), { x, y: yy, size, font: f, color });
  const right = (s: string, yy: number, f: PDFFont = font, size = 10, color = ink) =>
    text(page, s, R - f.widthOfTextAtSize(pdfSafe(s), size), yy, f, size, color);

  const s = inv.snapshot;
  text(page, s.seller.legalName, L, y, bold, 16);
  right(isCredit ? 'CREDIT NOTE' : 'TAX INVOICE', y, bold, 16);
  y -= 16;
  for (const line of [s.seller.address, ...s.seller.taxIds].filter((x): x is string => Boolean(x))) {
    text(page, line, L, y, font, 9, muted);
    y -= 12;
  }

  y -= 14;
  const issued = new Date(inv.issuedAt).toISOString().slice(0, 10);
  const meta: Array<[string, string]> = [
    [isCredit ? 'Credit note no.' : 'Invoice no.', inv.number],
    ['Date of issue', issued],
    ['Order', s.orderReference],
    ...(s.creditsInvoiceNumber ? ([['Credits invoice', s.creditsInvoiceNumber]] as Array<[string, string]>) : []),
    ...(s.paymentReference ? ([['Payment ref.', s.paymentReference]] as Array<[string, string]>) : []),
    ['Currency', inv.currency],
  ];
  const metaTop = y;
  for (const [k, v] of meta) {
    text(page, k, 330, y, font, 9, muted);
    text(page, v, 420, y, bold, 9);
    y -= 13;
  }

  let by = metaTop;
  text(page, 'BILL TO', L, by, bold, 9, muted);
  by -= 13;
  const buyerLines = [
    s.buyer.companyName,
    s.buyer.name,
    ...s.buyer.addressLines,
    s.buyer.country,
    s.buyer.email,
    s.buyer.taxId ? `Tax ID: ${s.buyer.taxId}` : null,
  ].filter((x): x is string => Boolean(x));
  for (const line of buyerLines) {
    text(page, line, L, by, line === s.buyer.companyName ? bold : font, 9.5);
    by -= 12.5;
  }
  y = Math.min(y, by) - 22;

  // Line items
  page.drawRectangle({ x: L, y: y - 6, width: R - L, height: 20, color: rgb(0.96, 0.96, 0.96) });
  text(page, 'Description', L + 8, y, bold, 9);
  right('Amount', y, bold, 9);
  y -= 24;
  for (const l of s.lines) {
    text(page, l.description, L + 8, y, font, 10);
    right(money(l.amountMinor, inv.currency), y);
    if (l.detail) {
      y -= 12;
      text(page, l.detail, L + 8, y, font, 8.5, muted);
    }
    y -= 18;
  }
  page.drawLine({ start: { x: 320, y: y + 8 }, end: { x: R, y: y + 8 }, thickness: 0.5, color: muted });

  const totalRow = (label: string, value: string, f: PDFFont = font, size = 10) => {
    text(page, label, 330, y, f, size);
    right(value, y, f, size);
    y -= 16;
  };
  totalRow('Subtotal', money(inv.subtotalMinor, inv.currency));
  for (const t of s.taxLines) totalRow(t.label, money(t.amountMinor, inv.currency));
  y -= 2;
  totalRow(isCredit ? 'Total credited' : 'Total paid', money(inv.totalMinor, inv.currency), bold, 12);

  y -= 16;
  const notes = [
    s.reverseCharge ? 'Reverse charge: the customer accounts for VAT/GST on this supply.' : null,
    isCredit
      ? `This credit note cancels invoice ${s.creditsInvoiceNumber}. The amount was refunded to the original payment method.`
      : 'Paid by card. Thank you for your business.',
  ].filter((x): x is string => Boolean(x));
  for (const n of notes) {
    text(page, n, L, y, font, 9, muted);
    y -= 13;
  }

  text(page, `${s.seller.legalName} - ${inv.number}`, L, 40, font, 8, muted);
  return pdf.save();
}
