import { describe, expect, it } from 'vitest';
import type { AuthUser, SavedCardDto } from '@zoiko/shared';
import { PaymentService, type StripeGateway, type StripeIntentSnapshot } from '../src/services/payment-service.js';
import { MemoryStore } from '../src/store/memory.js';

/** Stripe stand-in with customers and their cards. */
class CardStripe implements StripeGateway {
  cards = new Map<string, { customer: string | null; card: Omit<SavedCardDto, 'isDefault'> }>();
  private seq = 1;
  async createCustomer() {
    return `cus_${this.seq++}`;
  }
  addCard(customer: string, last4: string) {
    const id = `pm_card${this.seq++}abcdef`;
    this.cards.set(id, { customer, card: { paymentMethodId: id, brand: 'visa', last4, expMonth: 12, expYear: 2030 } });
    return id;
  }
  async listCards(customerId: string) {
    return [...this.cards.values()].filter((c) => c.customer === customerId).map((c) => c.card);
  }
  async createSetupIntent() {
    return { id: 'seti_1', clientSecret: 'seti_1_secret' };
  }
  async getCardCustomer(id: string) {
    return this.cards.get(id)?.customer ?? null;
  }
  async detachCard(id: string) {
    const c = this.cards.get(id);
    if (c) c.customer = null;
  }
  async createPaymentIntent(): Promise<{ id: string; clientSecret: string }> {
    throw new Error('unused');
  }
  async retrievePaymentIntent(): Promise<StripeIntentSnapshot> {
    throw new Error('unused');
  }
  async capturePaymentIntent(): Promise<StripeIntentSnapshot> {
    throw new Error('unused');
  }
  async cancelPaymentIntent(): Promise<StripeIntentSnapshot> {
    throw new Error('unused');
  }
  constructWebhookEvent(): never {
    throw new Error('unused');
  }
  async refundPaymentIntent() {}
}

async function user(store: MemoryStore, tag: string): Promise<AuthUser> {
  const u = await store.createUser({
    tenantId: `t-${tag}`,
    customerId: `cust-${tag}`,
    email: `${tag}@example.com`,
    passwordHash: 'x',
    displayName: tag,
    emailVerified: true,
    onboardingCompleted: true,
  });
  return u as AuthUser;
}

describe('saved cards', () => {
  it('lists, picks the auto-renew card, and removes cards', async () => {
    const store = new MemoryStore();
    const stripe = new CardStripe();
    const payments = new PaymentService(store, stripe);
    const alice = await user(store, 'alice');

    expect(await payments.listSavedCards(alice)).toEqual([]);
    await payments.startAddCard(alice); // creates the Stripe customer
    const cus = (await store.findUserById(alice.userId))!.stripeCustomerId!;
    const a = stripe.addCard(cus, '4242');
    const b = stripe.addCard(cus, '1111');

    // With no choice made, one saved card is used for auto-renew.
    let cards = await payments.listSavedCards(alice);
    expect(cards.filter((c) => c.isDefault)).toHaveLength(1);

    await payments.setDefaultCard(alice, b);
    cards = await payments.listSavedCards(alice);
    expect(cards.find((c) => c.isDefault)?.paymentMethodId).toBe(b);
    expect(await payments.autoRenewCard(alice.tenantId, alice.userId)).toBe(b);

    await payments.removeCard(alice, b);
    expect(await store.getDefaultPaymentMethod(alice.tenantId)).toBeNull();
    expect(await payments.autoRenewCard(alice.tenantId, alice.userId)).toBe(a);
  });

  it("never lets one account choose or remove another account's card", async () => {
    const store = new MemoryStore();
    const stripe = new CardStripe();
    const payments = new PaymentService(store, stripe);
    const alice = await user(store, 'alice2');
    const mallory = await user(store, 'mallory');
    await payments.startAddCard(alice);
    await payments.startAddCard(mallory);
    const alicesCard = stripe.addCard((await store.findUserById(alice.userId))!.stripeCustomerId!, '4242');

    await expect(payments.setDefaultCard(mallory, alicesCard)).rejects.toMatchObject({ code: 'CARD_NOT_FOUND' });
    await expect(payments.removeCard(mallory, alicesCard)).rejects.toMatchObject({ code: 'CARD_NOT_FOUND' });
    expect(stripe.cards.get(alicesCard)?.customer).not.toBeNull();
  });
});
