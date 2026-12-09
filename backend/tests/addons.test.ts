import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AddonService } from '../src/services/addon-service.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import {
  PaymentService,
  type StripeGateway,
  type StripeIntentSnapshot,
  type StripeWebhookEvent,
} from '../src/services/payment-service.js';
import { calculateRetailMinor, PricingService } from '../src/services/pricing-service.js';
import { MemoryStore } from '../src/store/memory.js';

// Fake registrar wholesale 1299 + default 30% rule (EXACT) -> 1689 retail per year.
const DOMAIN_RETAIL = calculateRetailMinor(1299, { commissionBps: 3000, minMarginMinor: 0, roundingMode: 'EXACT' });
// WHOIS privacy is free by default. To exercise the paid add-on path (authorize, provision,
// capture) tests price it with priceAddon(): 500 wholesale + 100% commission = 1000 retail.
const PAID_PRIVACY = 1000;

class MockStripe implements StripeGateway {
  intents = new Map<string, StripeIntentSnapshot>();
  captured: Array<{ id: string; amount?: number }> = [];
  canceled: string[] = [];
  private seq = 1;
  async createCustomer(): Promise<string> {
    return `cus_${this.seq++}`;
  }
  async createPaymentIntent(input: {
    amountMinor: number;
    currency: string;
    metadata: Record<string, string>;
  }): Promise<{ id: string; clientSecret: string }> {
    const id = `pi_${this.seq++}`;
    this.intents.set(id, {
      id,
      status: 'requires_capture',
      amount: input.amountMinor,
      currency: input.currency.toLowerCase(),
      paymentMethodId: 'pm_1',
      metadata: input.metadata,
    });
    return { id, clientSecret: `${id}_secret` };
  }
  async retrievePaymentIntent(id: string): Promise<StripeIntentSnapshot> {
    return { ...this.intents.get(id)! };
  }
  async capturePaymentIntent(id: string, amount?: number): Promise<StripeIntentSnapshot> {
    const pi = this.intents.get(id)!;
    pi.status = 'succeeded';
    this.captured.push({ id, amount });
    return { ...pi };
  }
  async cancelPaymentIntent(id: string): Promise<StripeIntentSnapshot> {
    const pi = this.intents.get(id)!;
    pi.status = 'canceled';
    this.canceled.push(id);
    return { ...pi };
  }
  refunds: Array<{ id: string; amount?: number }> = [];
  async refundPaymentIntent(id: string, amount?: number): Promise<void> {
    this.refunds.push({ id, amount });
  }
  constructWebhookEvent(): StripeWebhookEvent {
    throw new Error('not used');
  }
}

async function harness() {
  const store = new MemoryStore();
  await store.ensureAccount({
    accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST',
  });
  const registrar = new FakeRegistrarAdapter();
  const stripe = new MockStripe();
  const paymentService = new PaymentService(store, stripe, { publishableKey: 'pk_test', webhookSecret: 'whsec' });
  const pricingService = new PricingService(store);
  const domainDnsService = new DomainDnsService(store, registrar);
  const addonService = new AddonService(store, domainDnsService);
  const domains = new DomainService(store, registrar, paymentService, pricingService, undefined, addonService);
  const auth = new AuthService(store, { exposeDevPreviewOtp: true });
  const app = buildApp(domains, auth, { paymentService, pricingService, domainDnsService, store, registrar });
  return { app, store, registrar, stripe, domainDnsService };
}

type H = Awaited<ReturnType<typeof harness>>;

async function signUp(h: H, email: string, enable2fa = false) {
  const signup = await h.app.inject({
    method: 'POST',
    url: '/v1/auth/signup',
    payload: {
      account: { firstName: 'Test', lastName: 'User', email, password: 'StrongPassword1!' },
      profile: {
        accountType: 'business', companyName: 'Zoiko', country: 'US', phoneCountryCode: 'US', phoneDialCode: '+1',
        phoneNumber: '4155551234', addressLine1: '100 Market St', city: 'San Francisco', stateRegion: 'CA',
        postalCode: '94105', acceptedTerms: true,
      },
    },
  });
  const { devPreviewCode } = signup.json() as { devPreviewCode: string };
  const verify = await h.app.inject({
    method: 'POST', url: '/v1/auth/signup/verify-otp', payload: { email, code: devPreviewCode },
  });
  const raw = verify.headers['set-cookie'];
  const cookie = (Array.isArray(raw) ? raw[0]! : String(raw)).split(';')[0]!;
  const userId = (verify.json() as { user: { userId: string } }).user.userId;
  await h.app.inject({
    method: 'POST',
    url: '/v1/auth/signup/complete',
    headers: { cookie },
    payload: enable2fa ? { twoFactorEnabled: true, twoFactorMethod: 'authenticator' } : { twoFactorEnabled: false },
  });
  return { cookie, userId };
}

async function quote(h: H, cookie: string, payload: Record<string, unknown>) {
  const res = await h.app.inject({ method: 'POST', url: '/v1/quotes', headers: { cookie }, payload });
  return res;
}

async function authorize(h: H, cookie: string, quoteIds: string[]) {
  const res = await h.app.inject({
    method: 'POST', url: '/v1/payments/intent', headers: { cookie }, payload: { quoteIds, savePaymentMethod: false },
  });
  expect(res.statusCode).toBe(201);
  return res.json() as { paymentIntentId: string; amountMinor: number };
}

async function placeOrder(h: H, cookie: string, key: string, body: Record<string, unknown>) {
  return h.app.inject({
    method: 'POST',
    url: '/v1/orders',
    headers: { cookie, 'idempotency-key': `order-key-${key}` },
    payload: { acceptedTerms: true, autoRenew: false, ...body },
  });
}

async function priceAddon(h: H) {
  await h.store.updateAddonPricingRule(
    'whois_privacy',
    { wholesaleMinor: 500, commissionBps: 10000, minMarginMinor: 0, roundingMode: 'EXACT', active: true },
    'test',
  );
}

describe('add-on catalog', () => {
  it('offers only WHOIS privacy, retail price only', async () => {
    const h = await harness();
    const res = await h.app.inject({ method: 'GET', url: '/v1/catalog/addons' });
    const { addons } = res.json() as { addons: Array<Record<string, unknown>> };
    expect(addons.map((a) => a.addonKey)).toEqual(['whois_privacy']);
    expect(addons[0]!.retailMinor).toBe(0);
    expect(addons[0]).not.toHaveProperty('wholesaleMinor');
    expect(addons[0]).not.toHaveProperty('commissionBps');
  });

  it('rejects removed SSL add-ons and the old SSL endpoint', async () => {
    const h = await harness();
    const u = await signUp(h, 'nossl@zoiko.test');
    const q = await quote(h, u.cookie, { domainName: 'nossl.com', selectedAddons: ['ssl_essential'] });
    expect(q.statusCode).toBe(422);
    const domainId = '00000000-0000-4000-8000-000000000000';
    const ssl = await h.app.inject({ method: 'POST', url: `/v1/domains/${domainId}/ssl`, headers: { cookie: u.cookie }, payload: {} });
    expect(ssl.statusCode).toBe(404);
  });
});

describe('checkout with optional add-ons', () => {
  it('works unchanged when no add-ons are selected', async () => {
    const h = await harness();
    const u = await signUp(h, 'plain@zoiko.test');
    const q = (await quote(h, u.cookie, { domainName: 'plain-buy.com' })).json().quote;
    expect(q.addons).toEqual([]);
    expect(q.totalMinor).toBe(DOMAIN_RETAIL);

    const pi = await authorize(h, u.cookie, [q.quoteId]);
    expect(pi.amountMinor).toBe(DOMAIN_RETAIL);
    const res = await placeOrder(h, u.cookie, 'plain-1', { quoteId: q.quoteId, paymentIntentId: pi.paymentIntentId });
    expect(res.statusCode).toBe(201);
    expect(res.json().addons).toEqual([]);
    expect(h.stripe.captured).toEqual([{ id: pi.paymentIntentId, amount: DOMAIN_RETAIL }]);
  });

  it('turns on free WHOIS privacy at checkout without changing the price', async () => {
    const h = await harness();
    const u = await signUp(h, 'addons@zoiko.test');
    const q = (await quote(h, u.cookie, { domainName: 'private-buy.com', selectedAddons: ['whois_privacy'] })).json().quote;
    expect(q.addonsTotalMinor).toBe(0);
    expect(q.totalMinor).toBe(DOMAIN_RETAIL);

    const pi = await authorize(h, u.cookie, [q.quoteId]);
    const res = await placeOrder(h, u.cookie, 'addon-1', {
      quoteId: q.quoteId, paymentIntentId: pi.paymentIntentId, selectedAddons: ['whois_privacy'],
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as { order: { domainId: string }; addons: Array<{ addonKey: string; status: string }> };
    expect(body.addons).toMatchObject([{ addonKey: 'whois_privacy', status: 'ACTIVE' }]);
    expect(h.stripe.captured).toEqual([{ id: pi.paymentIntentId, amount: DOMAIN_RETAIL }]);

    const bundle = (
      await h.app.inject({ method: 'GET', url: `/v1/domains/${body.order.domainId}/management`, headers: { cookie: u.cookie } })
    ).json();
    expect(bundle.domain.privacyEnabled).toBe(true);
    expect(bundle).not.toHaveProperty('sslCerts');
    expect(bundle.addons).toHaveLength(1);
    expect(JSON.stringify(bundle).toLowerCase()).not.toContain('openprovider');
  });

  it('authorizes and captures domain + a priced add-on', async () => {
    const h = await harness();
    await priceAddon(h);
    const u = await signUp(h, 'paid@zoiko.test');
    const q = (await quote(h, u.cookie, { domainName: 'paid-addon.com', selectedAddons: ['whois_privacy'] })).json().quote;
    expect(q.totalMinor).toBe(DOMAIN_RETAIL + PAID_PRIVACY);
    const pi = await authorize(h, u.cookie, [q.quoteId]);
    expect(pi.amountMinor).toBe(DOMAIN_RETAIL + PAID_PRIVACY);
    const res = await placeOrder(h, u.cookie, 'paid-1', {
      quoteId: q.quoteId, paymentIntentId: pi.paymentIntentId, selectedAddons: ['whois_privacy'],
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().order.addonsTotalMinor).toBe(PAID_PRIVACY);
    expect(h.stripe.captured).toEqual([{ id: pi.paymentIntentId, amount: DOMAIN_RETAIL + PAID_PRIVACY }]);
  });

  it('charges nothing for an add-on that could not be provisioned', async () => {
    const h = await harness();
    await priceAddon(h);
    vi.spyOn(h.domainDnsService, 'updateSettingsWithLog').mockRejectedValueOnce(new Error('Registrar refused privacy'));
    const u = await signUp(h, 'fail@zoiko.test');
    const q = (await quote(h, u.cookie, { domainName: 'privacy-fail.com', selectedAddons: ['whois_privacy'] })).json().quote;
    const pi = await authorize(h, u.cookie, [q.quoteId]);
    const res = await placeOrder(h, u.cookie, 'fail-1', {
      quoteId: q.quoteId, paymentIntentId: pi.paymentIntentId, selectedAddons: ['whois_privacy'],
    });
    expect(res.statusCode).toBe(201);
    const addon = res.json().addons[0];
    expect(addon.status).toBe('FAILED');
    expect(addon.failureReason).toContain('not charged');
    expect(h.stripe.captured).toEqual([{ id: pi.paymentIntentId, amount: DOMAIN_RETAIL }]);
  });

  it('re-prices when add-ons are toggled and rejects a stale selection', async () => {
    const h = await harness();
    await priceAddon(h);
    const u = await signUp(h, 'toggle@zoiko.test');
    const q = (await quote(h, u.cookie, { domainName: 'toggle-me.com' })).json().quote;

    const put = await h.app.inject({
      method: 'PUT', url: `/v1/quotes/${q.quoteId}/addons`, headers: { cookie: u.cookie },
      payload: { selectedAddons: ['whois_privacy'] },
    });
    expect(put.statusCode).toBe(200);
    expect(put.json().quote.totalMinor).toBe(DOMAIN_RETAIL + PAID_PRIVACY);

    const dup = await h.app.inject({
      method: 'PUT', url: `/v1/quotes/${q.quoteId}/addons`, headers: { cookie: u.cookie },
      payload: { selectedAddons: ['whois_privacy', 'whois_privacy'] },
    });
    expect(dup.statusCode).toBe(422);

    const pi = await authorize(h, u.cookie, [q.quoteId]);
    const stale = await placeOrder(h, u.cookie, 'toggle-1', {
      quoteId: q.quoteId, paymentIntentId: pi.paymentIntentId, selectedAddons: [],
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().title).toBe('ADDON_SELECTION_MISMATCH');
    expect(h.stripe.captured).toHaveLength(0);
  });

  it('captures the sum of domains and delivered add-ons in a multi-domain checkout', async () => {
    const h = await harness();
    await priceAddon(h);
    const u = await signUp(h, 'batch@zoiko.test');
    const a = (await quote(h, u.cookie, { domainName: 'batch-one.com', selectedAddons: ['whois_privacy'] })).json().quote;
    const b = (await quote(h, u.cookie, { domainName: 'batch-two.com' })).json().quote;
    const pi = await authorize(h, u.cookie, [a.quoteId, b.quoteId]);
    expect(pi.amountMinor).toBe(2 * DOMAIN_RETAIL + PAID_PRIVACY);

    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/orders/checkout',
      headers: { cookie: u.cookie, 'idempotency-key': 'batch-key-0001' },
      payload: {
        acceptedTerms: true,
        paymentIntentId: pi.paymentIntentId,
        items: [
          { quoteId: a.quoteId, autoRenew: false, selectedAddons: ['whois_privacy'] },
          { quoteId: b.quoteId, autoRenew: false },
        ],
      },
    });
    expect(res.statusCode).toBe(201);
    expect(h.stripe.captured).toEqual([{ id: pi.paymentIntentId, amount: 2 * DOMAIN_RETAIL + PAID_PRIVACY }]);
  });
});

describe('admin add-on commission', () => {
  it('lets only 2FA admins change add-on pricing, audits it, and re-prices new quotes', async () => {
    const h = await harness();
    const customer = await signUp(h, 'cust@zoiko.test', true);
    const admin = await signUp(h, 'admin@zoiko.test', true);
    await h.store.updateUser(admin.userId, { role: 'admin', totpSecret: 'JBSWY3DPEHPK3PXPJBSWY3DP' });

    const denied = await h.app.inject({
      method: 'PUT', url: '/v1/admin/addon-pricing/whois_privacy', headers: { cookie: customer.cookie },
      payload: { commissionBps: 0, minMarginMinor: 0, roundingMode: 'EXACT', active: true },
    });
    expect(denied.statusCode).toBe(403);

    const removed = await h.app.inject({
      method: 'PUT', url: '/v1/admin/addon-pricing/ssl_essential', headers: { cookie: admin.cookie },
      payload: { commissionBps: 0, minMarginMinor: 0, roundingMode: 'EXACT', active: true },
    });
    expect(removed.statusCode).toBe(422);

    const list = await h.app.inject({ method: 'GET', url: '/v1/admin/addon-pricing', headers: { cookie: admin.cookie } });
    expect(list.json().rules).toHaveLength(1);
    expect(list.json().rules[0]).toMatchObject({ addonKey: 'whois_privacy', retailMinor: 0, marginMinor: 0 });

    const put = await h.app.inject({
      method: 'PUT', url: '/v1/admin/addon-pricing/whois_privacy', headers: { cookie: admin.cookie },
      payload: { wholesaleMinor: 300, commissionBps: 10000, minMarginMinor: 0, roundingMode: 'EXACT', active: true },
    });
    expect(put.statusCode).toBe(200);
    expect(put.json().rule).toMatchObject({ wholesaleMinor: 300, retailMinor: 600, marginMinor: 300 });
    const audit = await h.store.listAuditLogs(10);
    expect(audit[0]).toMatchObject({ action: 'ADDON_PRICING_UPDATED', target: 'whois_privacy', actorUserId: admin.userId });

    const q = (await quote(h, customer.cookie, { domainName: 'repriced.com', selectedAddons: ['whois_privacy'] })).json().quote;
    expect(q.addonsTotalMinor).toBe(600);

    // Deactivated add-ons cannot be bought and leave the catalog.
    await h.app.inject({
      method: 'PUT', url: '/v1/admin/addon-pricing/whois_privacy', headers: { cookie: admin.cookie },
      payload: { commissionBps: 0, minMarginMinor: 0, roundingMode: 'EXACT', active: false },
    });
    const off = await quote(h, customer.cookie, { domainName: 'noprivacy.com', selectedAddons: ['whois_privacy'] });
    expect(off.statusCode).toBe(422);
    const catalog = (await h.app.inject({ method: 'GET', url: '/v1/catalog/addons' })).json().addons;
    expect(catalog).toEqual([]);
  });
});

describe('post-purchase add-on management', () => {
  async function ownedDomain(h: H, cookie: string, name: string) {
    const q = (await quote(h, cookie, { domainName: name })).json().quote;
    const pi = await authorize(h, cookie, [q.quoteId]);
    const res = await placeOrder(h, cookie, `own-${name}`, { quoteId: q.quoteId, paymentIntentId: pi.paymentIntentId });
    return res.json().order.domainId as string;
  }

  it('buys a priced add-on later for an owned domain, isolated per customer', async () => {
    const h = await harness();
    const u = await signUp(h, 'later@zoiko.test');
    const domainId = await ownedDomain(h, u.cookie, 'later-buy.com');

    // Free add-ons are toggled in the portal, not bought.
    const onlyFree = await quote(h, u.cookie, { domainName: 'later-buy.com', operation: 'ADDON', selectedAddons: ['whois_privacy'] });
    expect(onlyFree.statusCode).toBe(422);

    await priceAddon(h);
    const notMine = await quote(h, u.cookie, { domainName: 'someone-else.com', operation: 'ADDON', selectedAddons: ['whois_privacy'] });
    expect(notMine.statusCode).toBe(404);

    const q = (await quote(h, u.cookie, { domainName: 'later-buy.com', operation: 'ADDON', selectedAddons: ['whois_privacy'] })).json().quote;
    expect(q.operation).toBe('ADDON');
    expect(q.totalMinor).toBe(PAID_PRIVACY);
    const pi = await authorize(h, u.cookie, [q.quoteId]);
    const res = await placeOrder(h, u.cookie, 'later-1', { quoteId: q.quoteId, paymentIntentId: pi.paymentIntentId });
    expect(res.statusCode).toBe(201);
    expect(res.json().operation).toBeNull();
    expect(res.json().order.fulfillmentState).toBe('CONFIRMED');
    expect(h.stripe.captured.at(-1)).toEqual({ id: pi.paymentIntentId, amount: PAID_PRIVACY });

    const addons = (await h.app.inject({ method: 'GET', url: `/v1/domains/${domainId}/addons`, headers: { cookie: u.cookie } })).json().addons;
    expect(addons).toMatchObject([{ addonKey: 'whois_privacy', status: 'ACTIVE' }]);

    const other = await signUp(h, 'other@zoiko.test');
    const idorList = await h.app.inject({ method: 'GET', url: `/v1/domains/${domainId}/addons`, headers: { cookie: other.cookie } });
    expect(idorList.statusCode).toBe(404);
  });

  it('toggles WHOIS privacy from the portal', async () => {
    const h = await harness();
    const u = await signUp(h, 'privacy@zoiko.test');
    const domainId = await ownedDomain(h, u.cookie, 'private-me.com');
    const res = await h.app.inject({
      method: 'PATCH', url: `/v1/domains/${domainId}/settings`, headers: { cookie: u.cookie },
      payload: { privacyEnabled: true },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().domain.privacyEnabled).toBe(true);
  });
});

describe('WHOIS privacy availability by domain ending', () => {
  it('reports which domains cannot use privacy', async () => {
    const h = await harness();
    const res = await h.app.inject({ method: 'GET', url: '/v1/catalog/addon-availability?domains=shop.us,shop.com' });
    expect(res.statusCode).toBe(200);
    const [us, com] = res.json().availability;
    expect(us).toMatchObject({ domainName: 'shop.us', tld: 'us' });
    expect(us.unavailable).toEqual([
      { addonKey: 'whois_privacy', reason: expect.stringContaining('not available for .us domains') },
    ]);
    expect(com.unavailable).toEqual([]);

    const bad = await h.app.inject({ method: 'GET', url: '/v1/catalog/addon-availability?domains=' });
    expect(bad.statusCode).toBe(422);
  });

  it('refuses privacy on a quote for a blocked ending but still sells the domain', async () => {
    const h = await harness();
    const u = await signUp(h, 'usbuyer@zoiko.test');
    const blocked = await quote(h, u.cookie, { domainName: 'my-shop.us', selectedAddons: ['whois_privacy'] });
    expect(blocked.statusCode).toBe(422);
    expect(blocked.json().title).toBe('ADDON_NOT_SUPPORTED_FOR_TLD');
    expect(blocked.json().detail).toContain('.us');

    const plain = await quote(h, u.cookie, { domainName: 'my-shop.us' });
    expect(plain.statusCode).toBe(201);
    const toggle = await h.app.inject({
      method: 'PUT', url: `/v1/quotes/${plain.json().quote.quoteId}/addons`, headers: { cookie: u.cookie },
      payload: { selectedAddons: ['whois_privacy'] },
    });
    expect(toggle.statusCode).toBe(422);
  });

  it('disables the privacy toggle for an owned domain on a blocked ending', async () => {
    const h = await harness();
    const u = await signUp(h, 'usowner@zoiko.test');
    const q = (await quote(h, u.cookie, { domainName: 'owned-shop.us' })).json().quote;
    // .us without nexus answers is refused at checkout.
    const blocked = await placeOrder(h, u.cookie, 'us-own-blocked', { quoteId: q.quoteId, paymentIntentId: 'pi_none' });
    expect(JSON.stringify(blocked.json())).toContain('REGISTRY_DATA_REQUIRED');
    const saved = await h.app.inject({
      method: 'PUT', url: `/v1/quotes/${q.quoteId}/registry-data`, headers: { cookie: u.cookie },
      payload: { usNexusCategory: 'C21', usPurpose: 'P1' },
    });
    expect(saved.statusCode).toBe(200);
    const pi = await authorize(h, u.cookie, [q.quoteId]);
    const domainId = (await placeOrder(h, u.cookie, 'us-own', { quoteId: q.quoteId, paymentIntentId: pi.paymentIntentId }))
      .json().order.domainId as string;

    const bundle = (await h.app.inject({ method: 'GET', url: `/v1/domains/${domainId}/management`, headers: { cookie: u.cookie } })).json();
    expect(bundle.privacyAllowed).toBe(false);
    expect(bundle.privacyUnavailableReason).toContain('.us');

    const res = await h.app.inject({
      method: 'PATCH', url: `/v1/domains/${domainId}/settings`, headers: { cookie: u.cookie },
      payload: { privacyEnabled: true },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().title).toBe('PRIVACY_NOT_SUPPORTED_FOR_TLD');
  });
});
