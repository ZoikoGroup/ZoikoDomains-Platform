import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { InvoiceService } from '../src/services/invoice-service.js';
import { MemoryStore } from '../src/store/memory.js';

const SELLER = { legalName: 'Zoiko Tech Inc.', address: '1 Example St, London', taxIds: ['GB VAT: GB123456789'] };

async function paidOrder(store: MemoryStore, key: string, opts: { tax?: boolean } = {}) {
  const { order } = await store.createOrder({
    tenantId: 't-inv',
    userId: 'u-inv',
    quoteId: `q-${key}`,
    idempotencyKey: key,
    domainName: `${key}.com`,
    years: 2,
    totalMinor: 1800, // $20.00 for 2 years, minus the $2.00 coupon
    addonsTotalMinor: 0,
    couponCode: 'SAVE2',
    discountMinor: 200,
    taxMinor: opts.tax ? 360 : 0,
    tax: opts.tax
      ? {
          lines: [{ displayName: 'VAT', percentage: '20', country: 'GB', state: null, amountMinor: 360, taxableAmountMinor: 1800, taxabilityReason: 'standard_rated' }],
          reverseCharge: false,
          customerTaxId: 'GB987654321',
          customerCountry: 'GB',
          calculationId: 'taxcalc_1',
        }
      : null,
    currency: 'USD',
    autoRenew: false,
    paymentState: 'CAPTURED',
    fulfillmentState: 'CONFIRMED',
    consentVersion: 'v1',
  });
  return order;
}

async function setup() {
  const store = new MemoryStore();
  await store.createUser({
    tenantId: 't-inv',
    customerId: '66660001',
    email: 'billing@acme.example',
    passwordHash: 'x',
    displayName: 'Ada Buyer',
    emailVerified: true,
    onboardingCompleted: true,
  });
  return { store, invoices: new InvoiceService(store, SELLER) };
}

describe('invoices', () => {
  it('issues gap-free numbered invoices once per order, with tax and buyer tax ID', async () => {
    const { store, invoices } = await setup();
    const a = await paidOrder(store, 'inv-a', { tax: true });
    const b = await paidOrder(store, 'inv-b');

    const first = (await invoices.ensureForOrder(a)).invoice!;
    const again = (await invoices.ensureForOrder(a)).invoice!;
    const second = (await invoices.ensureForOrder(b)).invoice!;
    const year = new Date().getUTCFullYear();
    expect(first.number).toBe(`INV-${year}-000001`);
    expect(again.number).toBe(first.number);
    expect(second.number).toBe(`INV-${year}-000002`);

    expect(first.subtotalMinor).toBe(1800);
    expect(first.taxMinor).toBe(360);
    expect(first.totalMinor).toBe(2160);
    expect(first.snapshot.lines.map((l) => l.amountMinor)).toEqual([2000, -200]);
    expect(first.snapshot.taxLines).toEqual([{ label: 'VAT 20%', amountMinor: 360 }]);
    expect(first.snapshot.buyer.taxId).toBe('GB987654321');
    expect(first.snapshot.seller.taxIds).toEqual(['GB VAT: GB123456789']);
  });

  it('issues a credit note when an order is refunded, and nothing for unpaid orders', async () => {
    const { store, invoices } = await setup();
    const order = await paidOrder(store, 'inv-refund', { tax: true });
    await invoices.ensureForOrder(order);
    const refunded = (await store.updateOrder(order.tenantId, order.orderId, { paymentState: 'REFUNDED' }))!;
    const { invoice, creditNote } = await invoices.ensureForOrder(refunded);
    expect(creditNote!.number).toMatch(/^CN-\d{4}-000001$/);
    expect(creditNote!.snapshot.creditsInvoiceNumber).toBe(invoice!.number);
    expect(creditNote!.totalMinor).toBe(invoice!.totalMinor);

    const unpaid = (await store.updateOrder(order.tenantId, (await paidOrder(store, 'inv-void')).orderId, { paymentState: 'VOIDED' }))!;
    expect(await invoices.ensureForOrder(unpaid)).toEqual({ invoice: null, creditNote: null });
  });

  it('renders a real PDF, even with non-Latin names', async () => {
    const { store, invoices } = await setup();
    await store.updateUser((await store.findOwnerEmailByTenant('t-inv'))!.userId, { displayName: 'राहुल 王' });
    const order = await paidOrder(store, 'inv-pdf', { tax: true });
    const { filename, bytes } = await invoices.pdfFor(order, 'INVOICE');
    expect(filename).toMatch(/^INV-\d{4}-\d{6}\.pdf$/);
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-');
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    await expect(invoices.pdfFor(order, 'CREDIT_NOTE')).rejects.toMatchObject({ code: 'INVOICE_NOT_AVAILABLE' });
  });

  it('background run issues what is due', async () => {
    const { store, invoices } = await setup();
    await paidOrder(store, 'inv-bg-1');
    await paidOrder(store, 'inv-bg-2');
    expect(await invoices.issueDue()).toBe(2);
    expect(await invoices.issueDue()).toBe(0);
  });
});
