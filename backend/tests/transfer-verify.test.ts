import { describe, expect, it } from 'vitest';
import { refundWouldBeForDeliveredDomain, verifyTransfer, type TransferVerifyInput } from '../src/services/transfer-verify.js';

const base = (over: Partial<TransferVerifyInput> = {}): TransferVerifyInput => ({
  domainName: 'acme.com',
  order: { paymentState: 'CAPTURED', fulfillmentState: 'CONFIRMED', totalMinor: 1000, taxMinor: 0, currency: 'USD', stripePaymentIntentId: 'pi_1' },
  operationState: 'CONFIRMED',
  domainInAccount: true,
  registrar: { domainName: 'acme.com', status: 'ACTIVE' },
  stripe: { status: 'succeeded', currency: 'usd', amountAuthorizedMinor: 1000, amountCapturedMinor: 1000, amountRefundedMinor: 0 },
  refundedOnSamePaymentMinor: 0,
  ...over,
});

describe('verifyTransfer: cross-check our records, the registrar and Stripe', () => {
  it('completed, active at the registrar, in the account and charged: consistent, do not refund', () => {
    const r = verifyTransfer(base());
    expect(r.verdict).toBe('CONSISTENT');
    expect(r.summary).toMatch(/Do not refund/);
    expect(r.checks.every((c) => c.result === 'PASS')).toBe(true);
  });

  it('customer claims it failed but the registrar has it active: mismatch', () => {
    const r = verifyTransfer(base({ operationState: 'REJECTED', domainInAccount: false, order: { ...base().order, paymentState: 'REFUNDED' }, refundedOnSamePaymentMinor: 1000, stripe: { ...base().stripe!, amountRefundedMinor: 1000 } }));
    expect(r.verdict).toBe('MISMATCH');
    expect(r.checks.find((c) => c.id === 'registrar')!.result).toBe('FAIL');
  });

  it('delivered but refunded: flagged (customer has domain and money)', () => {
    const r = verifyTransfer(base({ order: { ...base().order, paymentState: 'REFUNDED' }, refundedOnSamePaymentMinor: 1000, stripe: { ...base().stripe!, amountRefundedMinor: 1000 } }));
    expect(r.verdict).toBe('MISMATCH');
    expect(r.checks.find((c) => c.id === 'order')!.detail).toMatch(/domain and their money back/);
  });

  it('failed and refunded at Stripe: consistent', () => {
    const r = verifyTransfer(base({
      operationState: 'REJECTED', domainInAccount: false, registrar: null,
      order: { ...base().order, paymentState: 'REFUNDED', fulfillmentState: 'FAILED' },
      stripe: { ...base().stripe!, amountRefundedMinor: 1000 }, refundedOnSamePaymentMinor: 1000,
    }));
    expect(r.verdict).toBe('CONSISTENT');
  });

  it('marked refunded but Stripe never refunded: mismatch with a safe completion action', () => {
    const r = verifyTransfer(base({
      operationState: 'REJECTED', domainInAccount: false, registrar: null,
      order: { ...base().order, paymentState: 'REFUNDED', fulfillmentState: 'FAILED' },
      refundedOnSamePaymentMinor: 1000,
    }));
    expect(r.verdict).toBe('MISMATCH');
    expect(r.actions).toContain('COMPLETE_REFUND');
  });

  it('charged amount does not match Stripe: mismatch', () => {
    const r = verifyTransfer(base({ stripe: { ...base().stripe!, amountCapturedMinor: 500 } }));
    expect(r.verdict).toBe('MISMATCH');
  });

  it('pending and pending at the registrar: in progress, recheck offered', () => {
    const r = verifyTransfer(base({ operationState: 'PENDING_EXTERNAL', domainInAccount: false, registrar: { domainName: 'acme.com', status: 'PENDING' } }));
    expect(r.verdict).toBe('IN_PROGRESS');
    expect(r.actions).toContain('RECHECK');
  });

  it('a source that cannot be reached makes the result incomplete, never a pass', () => {
    expect(verifyTransfer(base({ registrar: undefined })).verdict).toBe('INCOMPLETE');
    expect(verifyTransfer(base({ stripe: undefined })).verdict).toBe('INCOMPLETE');
  });

  it('refund guard: delivered means the operation completed or the registrar has it active', () => {
    expect(refundWouldBeForDeliveredDomain('CONFIRMED', null)).toBe(true);
    expect(refundWouldBeForDeliveredDomain('REJECTED', { domainName: 'a.com', status: 'ACTIVE' })).toBe(true);
    expect(refundWouldBeForDeliveredDomain('REJECTED', null)).toBe(false);
  });
});
