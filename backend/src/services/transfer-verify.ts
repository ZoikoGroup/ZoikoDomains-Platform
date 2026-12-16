// Cross-check one inbound transfer against the three sources of truth: our records, the
// registrar (Openprovider) and Stripe. Pure, so every rule is unit-tested. Admin-only.
import type { RegistrarDomain } from '../registrar/types.js';
import type { StripePaymentSummary } from './payment-service.js';

export type CheckResult = 'PASS' | 'FAIL' | 'WARN' | 'UNKNOWN';

export interface TransferCheck {
  id: string;
  label: string;
  result: CheckResult;
  detail: string;
}

export type TransferVerdict =
  /** Everything agrees. */
  | 'CONSISTENT'
  /** Still in progress at the registrar; nothing to fix yet. */
  | 'IN_PROGRESS'
  /** Sources disagree: money or a domain has slipped. Needs action. */
  | 'MISMATCH'
  /** A source could not be reached; re-run. */
  | 'INCOMPLETE';

export interface TransferVerifyInput {
  domainName: string;
  /** Our order: what we believe happened to the money and the domain. */
  order: {
    paymentState: string;
    fulfillmentState: string;
    totalMinor: number;
    taxMinor: number;
    currency: string;
    stripePaymentIntentId: string | null;
  };
  /** Our operation state for the transfer (null if never submitted). */
  operationState: string | null;
  /** Domain is linked to the customer's account in our records. */
  domainInAccount: boolean;
  /** Live registrar read; undefined when the registrar could not be reached. */
  registrar: RegistrarDomain | null | undefined;
  /** Live Stripe read; null when there is no payment, undefined when Stripe could not be reached. */
  stripe: StripePaymentSummary | null | undefined;
  /** Sum (incl. tax) of every order on the same Stripe payment that we marked REFUNDED. */
  refundedOnSamePaymentMinor: number;
}

export interface TransferVerifyResult {
  verdict: TransferVerdict;
  /** One plain sentence for the admin: what is true, and what to do. */
  summary: string;
  checks: TransferCheck[];
  /** Safe one-click fixes the panel may offer. */
  actions: Array<'COMPLETE_REFUND' | 'RECHECK'>;
}

const money = (minor: number, currency: string) => `${(minor / 100).toFixed(2)} ${currency.toUpperCase()}`;

export function verifyTransfer(input: TransferVerifyInput): TransferVerifyResult {
  const checks: TransferCheck[] = [];
  const actions = new Set<'COMPLETE_REFUND' | 'RECHECK'>();
  const due = input.order.totalMinor + input.order.taxMinor;
  const cur = input.order.currency;
  const op = input.operationState;
  const delivered = op === 'CONFIRMED';
  const failed = op === 'REJECTED' || op === 'CANCELED';
  const pending = !delivered && !failed;

  // 1. Registrar: does the domain really sit in our registrar account, active?
  const reg = input.registrar;
  if (reg === undefined) {
    checks.push({ id: 'registrar', label: 'Registrar (Openprovider)', result: 'UNKNOWN', detail: 'Registrar could not be reached. Re-run the check.' });
  } else {
    const active = reg?.status === 'ACTIVE';
    const regPending = reg?.status === 'PENDING';
    const raw = reg?.rawStatus ? ` (${reg.rawStatus})` : '';
    if (delivered) {
      checks.push(
        active
          ? { id: 'registrar', label: 'Registrar (Openprovider)', result: 'PASS', detail: `Domain is active in our registrar account${raw}.` }
          : { id: 'registrar', label: 'Registrar (Openprovider)', result: 'FAIL', detail: `We show it as transferred, but the registrar ${reg ? `has it as ${reg.status}${raw}` : 'does not hold it'}.` },
      );
    } else if (failed) {
      checks.push(
        active
          ? { id: 'registrar', label: 'Registrar (Openprovider)', result: 'FAIL', detail: `We show the transfer as failed, but the domain IS active in our registrar account${raw}. It was delivered.` }
          : { id: 'registrar', label: 'Registrar (Openprovider)', result: 'PASS', detail: `Registrar confirms the domain is not with us${reg ? ` (${reg.status}${raw})` : ''}.` },
      );
    } else {
      checks.push(
        active
          ? { id: 'registrar', label: 'Registrar (Openprovider)', result: 'WARN', detail: `Registrar already has it active${raw}; our status has not caught up. Re-check to complete it.` }
          : regPending
            ? { id: 'registrar', label: 'Registrar (Openprovider)', result: 'PASS', detail: `Transfer still pending at the registrar${raw}.` }
            : { id: 'registrar', label: 'Registrar (Openprovider)', result: 'WARN', detail: `Registrar has no pending transfer${reg ? ` (${reg.status}${raw})` : ''}. Re-check to settle it.` },
      );
      actions.add('RECHECK');
    }
  }

  // 2. Our account: is the domain linked to the customer exactly when it was delivered?
  if (delivered && !input.domainInAccount) {
    checks.push({ id: 'account', label: 'Customer account', result: 'FAIL', detail: 'Transfer completed but the domain is not in the customer account.' });
  } else if (!delivered && input.domainInAccount) {
    checks.push({ id: 'account', label: 'Customer account', result: 'FAIL', detail: 'Domain is in the customer account although the transfer did not complete.' });
  } else {
    checks.push({ id: 'account', label: 'Customer account', result: 'PASS', detail: delivered ? 'Domain is in the customer account.' : 'Domain is not in the customer account (correct for an incomplete transfer).' });
  }

  // 3. Our payment record matches the outcome.
  const ps = input.order.paymentState;
  const expectPay = delivered || pending ? ['CAPTURED', 'AUTHORIZED'] : ['REFUNDED', 'VOIDED'];
  checks.push(
    expectPay.includes(ps)
      ? { id: 'order', label: 'Our payment record', result: 'PASS', detail: `Order is ${ps}, as expected for a ${delivered ? 'completed' : failed ? 'failed' : 'pending'} transfer.` }
      : { id: 'order', label: 'Our payment record', result: delivered && ps === 'REFUNDED' ? 'FAIL' : 'FAIL', detail: delivered && ps === 'REFUNDED'
          ? 'Domain was delivered but the order is marked REFUNDED: the customer has the domain and their money back.'
          : `Order is ${ps}, which does not fit a ${delivered ? 'completed' : failed ? 'failed' : 'pending'} transfer.` },
  );

  // 4. Stripe: what really moved.
  const st = input.stripe;
  if (!input.order.stripePaymentIntentId) {
    checks.push({ id: 'stripe', label: 'Stripe payment', result: 'PASS', detail: 'No card payment on this order.' });
  } else if (st === undefined || st === null) {
    checks.push({ id: 'stripe', label: 'Stripe payment', result: 'UNKNOWN', detail: 'Stripe could not be reached. Re-run the check.' });
  } else {
    const captured = st.amountCapturedMinor;
    const refunded = st.amountRefundedMinor;
    if (ps === 'CAPTURED') {
      checks.push(
        captured >= due
          ? { id: 'stripe', label: 'Stripe payment', result: 'PASS', detail: `Stripe captured ${money(captured, st.currency)} (this order ${money(due, cur)}).` }
          : { id: 'stripe', label: 'Stripe payment', result: 'FAIL', detail: `Order says charged ${money(due, cur)} but Stripe captured only ${money(captured, st.currency)}.` },
      );
    } else if (ps === 'REFUNDED') {
      // Shared payments: Stripe's refunded total must cover every order we marked refunded on it.
      if (refunded >= input.refundedOnSamePaymentMinor && refunded > 0) {
        checks.push({ id: 'stripe', label: 'Stripe refund', result: 'PASS', detail: `Stripe refunded ${money(refunded, st.currency)} on this payment.` });
      } else {
        checks.push({
          id: 'stripe',
          label: 'Stripe refund',
          result: 'FAIL',
          detail: `Order is marked REFUNDED but Stripe has refunded only ${money(refunded, st.currency)} of ${money(input.refundedOnSamePaymentMinor, cur)} expected. The refund did not reach Stripe.`,
        });
        actions.add('COMPLETE_REFUND');
      }
    } else if (ps === 'VOIDED') {
      checks.push(
        captured - refunded <= 0 || st.status === 'canceled'
          ? { id: 'stripe', label: 'Stripe payment', result: 'PASS', detail: 'Nothing kept at Stripe for this order (hold released).' }
          : { id: 'stripe', label: 'Stripe payment', result: 'WARN', detail: `Order is VOIDED but Stripe still holds ${money(captured - refunded, st.currency)} on this payment (may belong to other domains in the same checkout).` },
      );
    } else {
      checks.push({ id: 'stripe', label: 'Stripe payment', result: 'PASS', detail: `Stripe status ${st.status}.` });
    }
  }

  const fail = checks.some((c) => c.result === 'FAIL');
  const unknown = checks.some((c) => c.result === 'UNKNOWN');
  const verdict: TransferVerdict = fail ? 'MISMATCH' : unknown ? 'INCOMPLETE' : pending ? 'IN_PROGRESS' : 'CONSISTENT';
  const summary =
    verdict === 'MISMATCH'
      ? `Mismatch: ${checks.filter((c) => c.result === 'FAIL').map((c) => c.detail).join(' ')}`
      : verdict === 'INCOMPLETE'
        ? 'Could not reach every source. Re-run the check before acting.'
        : verdict === 'IN_PROGRESS'
          ? 'Transfer is still in progress and the records agree. No action needed.'
          : delivered
            ? 'Verified: the domain is with us, in the customer account, and paid. Do not refund.'
            : 'Verified: the transfer failed and the customer has been refunded (or was not charged).';
  return { verdict, summary, checks, actions: [...actions] };
}

/** True when a refund would give back money for a domain the customer actually received. */
export function refundWouldBeForDeliveredDomain(operationState: string | null, registrar: RegistrarDomain | null | undefined): boolean {
  return operationState === 'CONFIRMED' || registrar?.status === 'ACTIVE';
}
