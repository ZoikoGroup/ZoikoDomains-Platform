// Not part of the backend build or typecheck (see tsconfig exclude): it imports frontend files. vitest runs it.
// The words the customer sees (frontend/src/features/zalfie/status.ts), tested without a browser.
import { describe, expect, it } from 'vitest';
import {
  checkoutErrorMessage, consentText, describeCredits, describeStatus, isPlanError, isQuoteChanged, needsConfirmation, planChoices,
} from '../../frontend/src/features/zalfie/status.js';
import type { ZalfieBillingQuote, ZalfieCatalogDto, ZalfieCreditQuote, ZalfieEntitlementView } from '../../frontend/src/lib/zalfie-types.js';

const NOW = new Date('2026-12-23T10:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const iso = (days: number) => new Date(NOW.getTime() + days * DAY).toISOString();
const view = (o: Partial<ZalfieEntitlementView>): ZalfieEntitlementView => ({
  domainId: 'd', state: 'none',
  access: { canStartTrial: true, canGenerate: true, canPublish: false, canUseCustomDomain: false, siteLive: false },
  plan: null, endsAt: null, nextCreditRefreshAt: null, cancelAtPeriodEnd: false, exportUntil: null, canExport: false, trial: null, periodEnd: null, pendingChange: null,
  ...o,
});
const paid = { sku: 'site' as const, version: 1, term: 'monthly' as const };

describe('plan status banner', () => {
  it('says nothing for sites that were free before charging, or that have not started', () => {
    expect(describeStatus(view({ state: 'legacy_free' }), NOW, true)).toBeNull();
    expect(describeStatus(view({ state: 'none' }), NOW, true)).toBeNull();
  });

  it('free preview: days left, private, and a way to choose a plan only when plans are on sale', () => {
    const e = view({ state: 'trial', trial: { trialId: 't', startedAt: iso(-10), expiresAt: iso(20), refinementsUsed: 1 } });
    const s = describeStatus(e, NOW, true)!;
    expect(s.title).toBe('Free preview');
    expect(s.message).toContain('20 more days');
    expect(s.message).toContain('not live');
    expect(s.actions).toEqual(['choose_plan']);
    expect(describeStatus(e, NOW, false)!.actions).toEqual([]);
  });

  it('uses the singular for the last day', () => {
    const e = view({ state: 'trial', trial: { trialId: 't', startedAt: iso(-29), expiresAt: iso(0.5), refinementsUsed: 0 } });
    expect(describeStatus(e, NOW, true)!.message).toContain('1 more day.');
  });

  it('ended preview: draft is saved', () => {
    const s = describeStatus(view({ state: 'trial_expired' }), NOW, true)!;
    expect(s.tone).toBe('warn');
    expect(s.message).toContain('draft is saved');
  });

  it('paid: renewal date; cancelled: stays online until then and can be undone; downgrade: names the new plan', () => {
    const base = { state: 'paid' as const, plan: paid, periodEnd: '2027-01-23T10:00:00.000Z' };
    expect(describeStatus(view(base), NOW, true)).toMatchObject({ tone: 'ok', message: 'Renews on 23 Jan 2027.' });
    const cancelled = describeStatus(view({ ...base, cancelAtPeriodEnd: true }), NOW, true)!;
    expect(cancelled.message).toContain('23 Jan 2027');
    expect(cancelled.actions).toContain('resume');
    const down = describeStatus(view({ ...base, pendingChange: { sku: 'business', term: 'annual' } }), NOW, true)!;
    expect(down.message).toContain('Zalfie Business (annual)');
  });

  it('grace: still online, days left to pay, pay-now action', () => {
    const s = describeStatus(view({ state: 'grace', plan: paid, endsAt: iso(5) }), NOW, true)!;
    expect(s.tone).toBe('bad');
    expect(s.message).toContain('still online');
    expect(s.message).toContain('5 days');
    expect(s.actions[0]).toBe('pay_now');
  });

  it('offline: nothing deleted, export deadline shown only while it lasts', () => {
    const s = describeStatus(view({ state: 'lapsed', plan: paid, exportUntil: iso(40) }), NOW, true)!;
    expect(s.message).toContain('Nothing has been deleted');
    expect(s.message).toContain('export');
    expect(s.actions).toEqual(['choose_plan', 'export']);
    const late = describeStatus(view({ state: 'lapsed', plan: paid, exportUntil: iso(-1) }), NOW, true)!;
    expect(late.actions).toEqual(['choose_plan']);
    expect(late.message).not.toContain('export your site');
  });
});

describe('credit messages', () => {
  const q = (o: Partial<ZalfieCreditQuote>): ZalfieCreditQuote => ({
    metered: true, state: 'paid', action: 'standard_edit', maxUnits: 1, canGenerate: true,
    balance: { trial: 0, plan: 40, pack: 0, total: 40, nextExpiryAt: null }, ...o,
  });

  it('shows the cost and balance, and nothing for customers who are not charged', () => {
    expect(describeCredits(q({}))).toBe('This change uses up to 1 credit. 40 credits left.');
    expect(describeCredits(q({ action: 'full_generation', maxUnits: 43 }))).toContain('Building your site uses up to 43 credits');
    expect(describeCredits(q({ metered: false }))).toBeNull();
    expect(describeCredits(q({ startsTrial: true, trialsPaused: true, canGenerate: false }))).toMatch(/Free previews are paused/);
  });

  it('tells a new customer that building starts the free preview', () => {
    const text = describeCredits(q({ action: 'full_generation', maxUnits: 43, startsTrial: true, balance: null }))!;
    expect(text).toContain('starts your free 30-day preview');
  });

  it('asks before a big action but not before a small tweak', () => {
    expect(needsConfirmation(q({ maxUnits: 43, action: 'full_generation' }))).toBe(true);
    expect(needsConfirmation(q({ maxUnits: 1 }))).toBe(false);
    expect(needsConfirmation(q({ maxUnits: 43, metered: false }))).toBe(false);
  });
});

describe('error handling helpers', () => {
  it('knows which errors mean "choose a plan" and which mean "price moved"', () => {
    for (const c of ['ZALFIE_PUBLISH_NOT_ALLOWED', 'INSUFFICIENT_CREDITS', 'ZALFIE_TRIAL_LIMIT', 'ZALFIE_ACCESS_DENIED']) expect(isPlanError(c)).toBe(true);
    expect(isPlanError('DRAFT_CHANGED')).toBe(false);
    expect(isPlanError(null)).toBe(false);
    expect(isQuoteChanged('QUOTE_CHANGED')).toBe(true);
    expect(isQuoteChanged('INSUFFICIENT_CREDITS')).toBe(false);
  });

  it('turns payment errors into sentences, and keeps other messages', () => {
    expect(checkoutErrorMessage('ZALFIE_PAYMENT_UNCONFIRMED', 'x')).toContain('will not be charged twice');
    expect(checkoutErrorMessage('ZALFIE_PRICE_CHANGED', 'x')).toContain('price changed');
    expect(checkoutErrorMessage('SOMETHING_ELSE', 'Your card was declined')).toBe('Your card was declined');
  });
});

describe('plan cards and consent text', () => {
  const plan = (sku: string, term: string, price: number, purchasable: boolean) => ({
    planId: `${sku}-${term}`, sku, version: 1, term, currency: 'USD', priceMinor: price, monthlyEquivalentMinor: term === 'annual' ? price / 12 : price,
    unitsPerMonth: 40, setupGenerations: 1, siteLimit: 1, features: ['1 published site'], annualSavingsPercent: term === 'annual' ? 20 : null, purchasable, comingSoon: !purchasable,
  });
  const catalog = {
    market: 'US', currency: 'USD', paidEnabled: true,
    plans: [plan('preview', 'none', 0, false), plan('site', 'monthly', 1499, true), plan('site', 'annual', 14388, true), plan('business', 'monthly', 2999, false), plan('app', 'monthly', 0, false)],
  } as unknown as ZalfieCatalogDto;

  it('one card per plan, no preview or applications placeholder, coming-soon marked', () => {
    const cards = planChoices(catalog);
    expect(cards.map((c) => c.sku)).toEqual(['site', 'business']);
    expect(cards[0]).toMatchObject({ purchasable: true, comingSoon: false });
    expect(cards[0]!.monthly!.priceMinor).toBe(1499);
    expect(cards[0]!.annual!.priceMinor).toBe(14388);
    expect(cards[1]).toMatchObject({ purchasable: false, comingSoon: true, annual: null });
  });

  it('consent text states the price now, the renewal price, auto-renewal and how to stop', () => {
    const q = {
      kind: 'PURCHASE', plan: { sku: 'site', version: 1, term: 'annual', priceMinor: 14388, unitsPerMonth: 40, setupGenerations: 1 }, term: 'annual',
      subtotalMinor: 14388, listPriceMinor: 14388, prorationCreditMinor: 0, currency: 'USD', periodStart: iso(0), periodEnd: iso(365),
      renewalPriceMinor: 14388, includedSetupGenerations: 1, effectiveAt: null, domainIncluded: false,
    } as ZalfieBillingQuote;
    const t = consentText(q);
    expect(t).toContain('USD 143.88');
    expect(t).toContain('renews automatically each year');
    expect(t).toContain('cancel any time');
    expect(consentText({ ...q, kind: 'CHANGE', subtotalMinor: 5000 })).toContain('switch to Zalfie Site');
  });
});
