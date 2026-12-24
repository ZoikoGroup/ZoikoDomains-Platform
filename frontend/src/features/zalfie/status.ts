// What the customer is told about their Zalfie plan, in plain words. Pure functions: no React, no network, so every
// state can be tested. The screens only display what these return.
import type {
  ZalfieBillingQuote,
  ZalfieCatalogDto,
  ZalfieCreditQuote,
  ZalfieEntitlementView,
  ZalfiePlanDto,
  ZalfieSku,
} from '../../lib/zalfie-types';

const DAY_MS = 24 * 60 * 60 * 1000;

export function money(minor: number, currency = 'USD'): string {
  return `${currency} ${(minor / 100).toFixed(2)}`;
}

export function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** Whole days from `now` to `iso`, rounded up, never below 0. */
export function daysLeft(iso: string, now: Date): number {
  return Math.max(0, Math.ceil((new Date(iso).getTime() - now.getTime()) / DAY_MS));
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const PLAN_NAME: Record<ZalfieSku, string> = {
  preview: 'Zalfie Preview',
  site: 'Zalfie Site',
  business: 'Zalfie Business',
  commerce: 'Zalfie Commerce',
  agency: 'Zalfie Agency',
  app: 'Zalfie Applications',
};

export type StatusTone = 'info' | 'ok' | 'warn' | 'bad';
export type StatusAction = 'choose_plan' | 'pay_now' | 'resume' | 'manage' | 'export';

export interface StatusView {
  tone: StatusTone;
  title: string;
  message: string;
  actions: StatusAction[];
}

/**
 * The banner for one site. Returns null when there is nothing to say: sites that were free before charging, and sites
 * that have not started anything yet.
 */
export function describeStatus(e: ZalfieEntitlementView, now: Date, salesOpen: boolean): StatusView | null {
  const plan = e.plan ? PLAN_NAME[e.plan.sku] : 'your plan';
  switch (e.state) {
    case 'legacy_free':
    case 'none':
      return null;
    case 'trial': {
      const days = e.trial ? daysLeft(e.trial.expiresAt, now) : 0;
      return {
        tone: 'info',
        title: 'Free preview',
        message: `Your private preview is free for ${plural(days, 'more day')}. It is not live on the internet. Choose a plan when you are ready to publish.${
          e.trial ? ` Changes used: ${e.trial.refinementsUsed}.` : ''
        }`,
        actions: salesOpen ? ['choose_plan'] : [],
      };
    }
    case 'trial_expired':
      return {
        tone: 'warn',
        title: 'Your free preview has ended',
        message: 'Your draft is saved. Choose a plan to keep editing and to publish this site.',
        actions: salesOpen ? ['choose_plan'] : [],
      };
    case 'paid': {
      const end = e.periodEnd ? shortDate(e.periodEnd) : null;
      if (e.cancelAtPeriodEnd) {
        return {
          tone: 'warn',
          title: `${plan} is set to end`,
          message: `Your site stays online until ${end ?? 'the end of the period'}, then goes offline. You can change your mind before then.`,
          actions: ['resume', 'manage'],
        };
      }
      if (e.pendingChange) {
        return {
          tone: 'info',
          title: `${plan} is active`,
          message: `You are moving to ${PLAN_NAME[e.pendingChange.sku]} (${e.pendingChange.term}) on ${end ?? 'your renewal date'}.`,
          actions: ['manage'],
        };
      }
      return {
        tone: 'ok',
        title: `${plan} is active`,
        message: end ? `Renews on ${end}.` : 'Your plan is active.',
        actions: ['manage'],
      };
    }
    case 'grace': {
      const days = e.endsAt ? daysLeft(e.endsAt, now) : 0;
      return {
        tone: 'bad',
        title: 'Your renewal payment did not go through',
        message: `Your site is still online. Pay within ${plural(days, 'day')} or it will go offline.`,
        actions: ['pay_now', 'manage'],
      };
    }
    case 'lapsed': {
      const exportLeft = e.exportUntil ? daysLeft(e.exportUntil, now) : 0;
      return {
        tone: 'bad',
        title: 'Your site is offline',
        message:
          `Your plan has ended, so visitors see a "Website unavailable" page. Nothing has been deleted.` +
          (e.exportUntil && exportLeft > 0 ? ` You can export your site until ${shortDate(e.exportUntil)}.` : ''),
        actions: [...(salesOpen ? (['choose_plan'] as StatusAction[]) : []), ...(e.exportUntil && exportLeft > 0 ? (['export'] as StatusAction[]) : [])],
      };
    }
  }
}

/** The line shown beside an AI action: what it costs and what is left. */
export function describeCredits(q: ZalfieCreditQuote): string | null {
  if (!q.metered) return null;
  const what = q.action === 'full_generation' ? 'Building your site' : 'This change';
  const left = q.balance ? ` ${plural(q.balance.total, 'credit')} left.` : '';
  if (q.startsTrial && q.trialsPaused) return 'Free previews are paused for a short while. Please try again later, or choose a plan to start now.';
  if (q.startsTrial) return `${what} uses up to ${plural(q.maxUnits, 'credit')}. This starts your free 30-day preview.${left}`.replace(' left.', '.');
  return `${what} uses up to ${plural(q.maxUnits, 'credit')}.${left}`;
}

/** Big actions ask first. A one-credit tweak shows its cost beside the box and just runs. */
export const CONFIRM_ABOVE_CREDITS = 5;
export function needsConfirmation(q: ZalfieCreditQuote): boolean {
  return q.metered && q.maxUnits > CONFIRM_ABOVE_CREDITS;
}

/** Errors that mean "choose or fix a plan" rather than "try again". */
const PLAN_ERRORS = new Set([
  'ZALFIE_PUBLISH_NOT_ALLOWED',
  'INSUFFICIENT_CREDITS',
  'ZALFIE_ACCESS_DENIED',
  'ZALFIE_TRIAL_LIMIT',
  'ZALFIE_TRIAL_BUDGET_REACHED',
  'ZALFIE_TRIAL_RATE_LIMITED',
]);
export function isPlanError(code: string | null | undefined): boolean {
  return Boolean(code && PLAN_ERRORS.has(code));
}
/** The credit price moved between quote and run: ask again with the new number. */
export function isQuoteChanged(code: string | null | undefined): boolean {
  return code === 'QUOTE_CHANGED' || code === 'QUOTE_REQUIRED';
}

export interface PlanChoice {
  sku: ZalfieSku;
  name: string;
  monthly: ZalfiePlanDto | null;
  annual: ZalfiePlanDto | null;
  features: string[];
  unitsPerMonth: number;
  setupGenerations: number;
  /** At least one term can be bought now. */
  purchasable: boolean;
  comingSoon: boolean;
}

/** One card per plan for the pricing screens. The free preview is not a plan to buy, so it is left out. */
export function planChoices(c: ZalfieCatalogDto): PlanChoice[] {
  const by = new Map<ZalfieSku, ZalfiePlanDto[]>();
  for (const p of c.plans) {
    if (p.sku === 'preview' || p.sku === 'app') continue;
    by.set(p.sku, [...(by.get(p.sku) ?? []), p]);
  }
  return [...by.entries()].map(([sku, plans]) => {
    const monthly = plans.find((p) => p.term === 'monthly') ?? null;
    const annual = plans.find((p) => p.term === 'annual') ?? null;
    const any = monthly ?? annual!;
    return {
      sku,
      name: PLAN_NAME[sku],
      monthly,
      annual,
      features: any.features,
      unitsPerMonth: any.unitsPerMonth,
      setupGenerations: any.setupGenerations,
      purchasable: Boolean(monthly?.purchasable || annual?.purchasable),
      comingSoon: !(monthly?.purchasable || annual?.purchasable),
    };
  });
}

/** What the customer is agreeing to, in words, shown beside the consent tick. */
export function consentText(q: ZalfieBillingQuote): string {
  const plan = PLAN_NAME[q.plan.sku];
  const term = q.term === 'annual' ? 'year' : 'month';
  if (q.kind === 'CHANGE') {
    return `I agree to pay ${money(q.subtotalMinor, q.currency)} now to switch to ${plan}. It then renews each ${term} at ${money(q.renewalPriceMinor, q.currency)} (the price then in force) until I cancel.`;
  }
  return `I agree to pay ${money(q.subtotalMinor, q.currency)} now for ${plan}. It renews automatically each ${term} at ${money(q.renewalPriceMinor, q.currency)} (the price then in force) until I cancel. I can cancel any time and the site stays online until the end of the period.`;
}

/** Checkout failure to a sentence the customer can act on. */
export function checkoutErrorMessage(code: string | null | undefined, fallback: string): string {
  switch (code) {
    case 'ZALFIE_PAYMENT_UNCONFIRMED':
      return 'We could not confirm your payment yet. You will not be charged twice. We are checking, and your plan will turn on as soon as it is confirmed.';
    case 'ZALFIE_PRICE_CHANGED':
      return 'The price changed while you were looking. Please review the new price and try again.';
    case 'ZALFIE_CONSENT_REQUIRED':
      return 'Please tick the box to agree to the plan terms.';
    case 'ZALFIE_CHARGE_CLOSED':
      return 'This payment was cancelled. Please start again.';
    default:
      return fallback;
  }
}
