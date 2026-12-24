// A stand-in for the card provider, for billing tests. Behaves like the real one where it matters:
// an intent must be confirmed by the "browser" before it can be captured, and a capture is final.
import { OffSessionPaymentError, type StripeGateway, type StripeIntentSnapshot, type StripeWebhookEvent } from '../../src/services/payment-service.js';

export class FakeStripe implements StripeGateway {
  intents = new Map<string, StripeIntentSnapshot>();
  captured: Array<{ id: string; amount?: number }> = [];
  refunds: Array<{ id: string; key?: string }> = [];
  cancelled: string[] = [];
  offSession: Array<{ amountMinor: number; idempotencyKey: string }> = [];
  /** Decline off-session (renewal) charges with this message. */
  declineWith: string | null = null;
  /** Make a capture throw before the money moves. */
  failCapture = false;
  /** Make a capture take the money and then throw (the answer was lost on the way back). */
  failCaptureAfterTaking = false;
  private seq = 1;

  async createCustomer() {
    return `cus_${this.seq++}`;
  }
  async createPaymentIntent(input: { amountMinor: number; currency: string; metadata: Record<string, string> }) {
    const id = `pi_${this.seq++}`;
    this.intents.set(id, {
      id, status: 'requires_payment_method', amount: input.amountMinor, currency: input.currency.toLowerCase(),
      paymentMethodId: null, metadata: input.metadata,
    });
    return { id, clientSecret: `${id}_secret` };
  }
  /** What the browser does when the customer confirms the card. */
  confirm(id: string) {
    const pi = this.intents.get(id)!;
    pi.status = 'requires_capture';
    pi.paymentMethodId = 'pm_card';
  }
  lastIntentId() {
    return [...this.intents.keys()].at(-1)!;
  }
  async createOffSessionAuthorization(input: {
    amountMinor: number; currency: string; paymentMethodId: string; metadata: Record<string, string>; idempotencyKey: string;
  }) {
    this.offSession.push(input);
    if (this.declineWith) throw new OffSessionPaymentError(this.declineWith, 'card_declined');
    const id = `pi_${this.seq++}`;
    const pi: StripeIntentSnapshot = {
      id, status: 'requires_capture', amount: input.amountMinor, currency: input.currency.toLowerCase(),
      paymentMethodId: input.paymentMethodId, metadata: input.metadata,
    };
    this.intents.set(id, pi);
    return { ...pi };
  }
  async retrievePaymentIntent(id: string) {
    return { ...this.intents.get(id)! };
  }
  async capturePaymentIntent(id: string, amount?: number) {
    const pi = this.intents.get(id)!;
    if (this.failCapture) throw new Error('provider timeout');
    pi.status = 'succeeded';
    this.captured.push({ id, amount });
    if (this.failCaptureAfterTaking) throw new Error('connection reset');
    return { ...pi };
  }
  async cancelPaymentIntent(id: string) {
    const pi = this.intents.get(id)!;
    pi.status = 'canceled';
    this.cancelled.push(id);
    return { ...pi };
  }
  async refundPaymentIntent(id: string, _amount?: number, key?: string) {
    // The provider ignores a repeated refund with the same key.
    if (key && this.refunds.some((r) => r.key === key)) return;
    this.refunds.push({ id, key });
  }
  /** The event the next webhook call will deliver. Without one, the signature is treated as invalid. */
  nextWebhook: StripeWebhookEvent | null = null;
  constructWebhookEvent(): StripeWebhookEvent {
    if (this.nextWebhook) return this.nextWebhook;
    throw new Error('not used');
  }
}
