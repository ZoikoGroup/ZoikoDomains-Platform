// Stage 5 through the real HTTP app: sign in, buy a plan, publish, download the invoice.
import { describe, expect, it } from 'vitest';
import { clearSamples, trialHarness } from './helpers/zalfie-harness.js';

async function setup() {
  const h = await trialHarness({ billing: true });
  const a = await h.owner('buyer@example.com');
  const post = (url: string, payload: unknown, who = a, headers: Record<string, string> = {}) =>
    h.app.inject({ method: 'POST', url, headers: { cookie: who.cookie, ...headers }, payload: payload as object });
  const get = (url: string, who = a) => h.app.inject({ method: 'GET', url, headers: { cookie: who.cookie } });
  return { h, a, post, get };
}
const body = (domainId: string, over: Record<string, unknown> = {}) => ({ domainId, sku: 'site', term: 'monthly', ...over });

describe('Zalfie billing routes', () => {
  it('buy a plan end to end, then publish and download the invoice', async () => {
    const { h, a, post, get } = await setup();
    const quote = await post('/v1/zalfie/billing/quote', body(a.domainId));
    expect(quote.statusCode).toBe(200);
    expect(quote.json().quote).toMatchObject({ kind: 'PURCHASE', subtotalMinor: 1499, domainIncluded: false });

    const checkout = await post('/v1/zalfie/billing/checkout', body(a.domainId, { expectedPriceMinor: 1499, consent: true }), a, { 'idempotency-key': 'buy-site-key-1' });
    expect(checkout.statusCode).toBe(200);
    const { charge, clientSecret } = checkout.json();
    expect(clientSecret).toMatch(/_secret$/);
    expect(charge.status).toBe('PENDING');

    h.stripe.confirm(h.stripe.lastIntentId());
    const done = await post(`/v1/zalfie/billing/checkout/${charge.chargeId}/complete`, { paymentIntentId: h.stripe.lastIntentId() });
    expect(done.statusCode).toBe(200);
    expect(done.json().charge.status).toBe('PAID');

    const account = await get(`/v1/zalfie/account?domainId=${a.domainId}`);
    expect(account.json().entitlement.state).toBe('paid');

    await h.generator.generate(a.actor, a.domainId, h.ok(1)); // the included first build
    await clearSamples(h, a);
    const publish = await post(`/v1/domains/${a.domainId}/starter-page/publish`, { acceptRules: true });
    expect(publish.statusCode).toBe(200);

    const view = await get(`/v1/zalfie/billing?domainId=${a.domainId}`);
    const row = view.json().charges[0];
    expect(row.invoiceNumber).toMatch(/^INV-/);
    const pdf = await get(`/v1/zalfie/billing/charges/${charge.chargeId}/invoice.pdf`);
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.rawPayload.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('checkout needs an Idempotency-Key and the customer\'s agreement', async () => {
    const { a, post } = await setup();
    const noKey = await post('/v1/zalfie/billing/checkout', body(a.domainId, { expectedPriceMinor: 1499, consent: true }));
    expect(noKey.statusCode).toBe(400);
    const noConsent = await post('/v1/zalfie/billing/checkout', body(a.domainId, { expectedPriceMinor: 1499, consent: false }), a, { 'idempotency-key': 'buy-site-key-2' });
    expect(noConsent.statusCode).toBe(422);
  });

  it('a stale price is refused with the current one', async () => {
    const { a, post } = await setup();
    const r = await post('/v1/zalfie/billing/checkout', body(a.domainId, { expectedPriceMinor: 1, consent: true }), a, { 'idempotency-key': 'buy-site-key-3' });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ title: 'ZALFIE_PRICE_CHANGED', currentPriceMinor: 1499 });
  });

  it('every billing route needs a signed-in customer', async () => {
    const { h, a } = await setup();
    for (const [method, url] of [
      ['GET', `/v1/zalfie/billing?domainId=${a.domainId}`],
      ['POST', '/v1/zalfie/billing/quote'],
      ['POST', '/v1/zalfie/billing/checkout'],
      ['POST', '/v1/zalfie/billing/cancel'],
      ['POST', '/v1/zalfie/billing/resume'],
      ['POST', '/v1/zalfie/billing/change'],
    ] as const) {
      const r = await h.app.inject({ method, url, payload: {} });
      expect(r.statusCode, `${method} ${url}`).toBe(401);
    }
  });

  it('another customer cannot see, pay or download someone else\'s charge', async () => {
    const { h, a, post, get } = await setup();
    const b = await h.owner('intruder@example.com');
    const checkout = await post('/v1/zalfie/billing/checkout', body(a.domainId, { expectedPriceMinor: 1499, consent: true }), a, { 'idempotency-key': 'buy-site-key-4' });
    const { charge } = checkout.json();
    expect((await get(`/v1/zalfie/billing?domainId=${a.domainId}`, b)).statusCode).toBe(404);
    expect((await post('/v1/zalfie/billing/quote', body(a.domainId), b)).statusCode).toBe(404);
    h.stripe.confirm(h.stripe.lastIntentId());
    expect((await post(`/v1/zalfie/billing/checkout/${charge.chargeId}/complete`, { paymentIntentId: h.stripe.lastIntentId() }, b)).statusCode).toBe(404);
    expect((await get(`/v1/zalfie/billing/charges/${charge.chargeId}/invoice.pdf`, b)).statusCode).toBe(404);
  });

  it('cancel and resume through the API', async () => {
    const { h, a, post } = await setup();
    const q = await post('/v1/zalfie/billing/checkout', body(a.domainId, { expectedPriceMinor: 1499, consent: true }), a, { 'idempotency-key': 'buy-site-key-5' });
    h.stripe.confirm(h.stripe.lastIntentId());
    await post(`/v1/zalfie/billing/checkout/${q.json().charge.chargeId}/complete`, { paymentIntentId: h.stripe.lastIntentId() });
    const cancel = await post('/v1/zalfie/billing/cancel', { domainId: a.domainId });
    expect(cancel.json().entitlement).toMatchObject({ state: 'paid', cancelAtPeriodEnd: true });
    const resume = await post('/v1/zalfie/billing/resume', { domainId: a.domainId });
    expect(resume.json().entitlement.cancelAtPeriodEnd).toBe(false);
  });

  it('refunds are for finance only, never for the customer', async () => {
    const { a, post, get } = await setup();
    const a_get = (url: string) => get(url, a);
    const r = await post('/v1/admin/zalfie/charges/00000000-0000-4000-8000-000000000000/refund', { reason: 'please' });
    expect([401, 403]).toContain(r.statusCode);
    const list = await a_get('/v1/admin/zalfie/charges');
    expect([401, 403]).toContain(list.statusCode);
  });
});

describe('Zalfie site export', () => {
  const exportUrl = (id: string) => `/v1/domains/${id}/starter-page/export`;

  it('is refused without a plan, then downloads the site once a plan is bought', async () => {
    const { h, a, post, get } = await setup();
    await h.generator.generate(a.actor, a.domainId, h.ok(1)); // a free-preview draft
    const before = await get(exportUrl(a.domainId));
    expect(before.statusCode).toBe(403);
    expect(before.json()).toMatchObject({ title: 'ZALFIE_EXPORT_NOT_ALLOWED', state: 'trial' });

    const checkout = await post('/v1/zalfie/billing/checkout', body(a.domainId, { expectedPriceMinor: 1499, consent: true }), a, { 'idempotency-key': 'export-key-1' });
    h.stripe.confirm(h.stripe.lastIntentId());
    await post(`/v1/zalfie/billing/checkout/${checkout.json().charge.chargeId}/complete`, { paymentIntentId: h.stripe.lastIntentId() });
    const ok = await get(exportUrl(a.domainId));
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['content-type']).toContain('text/html');
    expect(String(ok.headers['content-disposition'])).toContain('attachment; filename="shop-');
    expect(ok.body).toContain('Fresh bread, baked daily');
  });

  it('stays open for the export period after a plan ends, then closes', async () => {
    const { h, a, post, get } = await setup();
    await h.generator.generate(a.actor, a.domainId, h.ok(1));
    const checkout = await post('/v1/zalfie/billing/checkout', body(a.domainId, { expectedPriceMinor: 1499, consent: true }), a, { 'idempotency-key': 'export-key-2' });
    h.stripe.confirm(h.stripe.lastIntentId());
    await post(`/v1/zalfie/billing/checkout/${checkout.json().charge.chargeId}/complete`, { paymentIntentId: h.stripe.lastIntentId() });
    await h.billing!.refund(checkout.json().charge.chargeId, 'test');
    expect((await get(exportUrl(a.domainId))).statusCode).toBe(200); // ended, but inside the export period
    h.advance(91 * 24 * 60 * 60 * 1000);
    expect((await get(exportUrl(a.domainId))).statusCode).toBe(403);
  });

  it('is not available for another customer\'s site', async () => {
    const { h, a } = await setup();
    const b = await h.owner('other-exporter@example.com');
    const r = await h.app.inject({ method: 'GET', url: exportUrl(a.domainId), headers: { cookie: b.cookie } });
    expect([403, 404]).toContain(r.statusCode);
  });
});
