// Shared set-up for the Zalfie tests that run the website builder with credits and free previews switched on.
import { removeStarterSampleBlocks, type AuthUser } from '@zoiko/shared';
import { buildApp } from '../../src/app.js';
import { FakeRegistrarAdapter } from '../../src/registrar/fake.js';
import { AuthService } from '../../src/services/auth-service.js';
import { DomainDnsService } from '../../src/services/domain-dns-service.js';
import { DomainService } from '../../src/services/domain-service.js';
import { ForwardingService } from '../../src/services/forwarding-service.js';
import { StarterPageGenerator, type WebsiteAiLimits } from '../../src/services/starter-page-generator.js';
import { StarterPageService } from '../../src/services/starter-page-service.js';
import type { AiTextProvider, AiTextResult } from '../../src/services/website-ai-provider.js';
import { MemoryStore } from '../../src/store/memory.js';
import { InvoiceService } from '../../src/services/invoice-service.js';
import { PaymentService } from '../../src/services/payment-service.js';
import { ZalfieBillingService } from '../../src/zalfie/billing.js';
import { MemoryZalfieChargeStore } from '../../src/zalfie/billing-store.js';
import { ZalfieCreditJobs } from '../../src/zalfie/credit-jobs.js';
import { ZalfieCatalogService } from '../../src/zalfie/catalog.js';
import { FakeStripe } from './fake-stripe.js';
import { MemoryZalfieCreditStore } from '../../src/zalfie/credit-store.js';
import { MemoryZalfieEntitlementStore, type ZalfieEntitlementInput } from '../../src/zalfie/entitlement-store.js';
import { ZalfieEntitlementService } from '../../src/zalfie/entitlements.js';
import { ZalfieMetering, type ZalfieTrialRules } from '../../src/zalfie/metering.js';
import { ZalfieControls, type ZalfieControlsOptions } from '../../src/zalfie/controls.js';
import { MemoryZalfieControlsStore } from '../../src/zalfie/controls-store.js';
import { ZalfieDisputes } from '../../src/zalfie/disputes.js';
import { ZalfieReports } from '../../src/zalfie/reports.js';
import { CreditCostSchema } from '../../src/zalfie/controls-routes.js';
import { SavePlanSchema } from '../../src/zalfie/routes.js';
import { seedZalfieNonProd } from '../../src/zalfie/seed.js';
import { MemoryZalfieCatalogStore } from '../../src/zalfie/store.js';

export const DAY = 24 * 60 * 60 * 1000;
const good = {
  headline: 'Fresh bread, baked daily',
  tagline: 'Small batches, local flour.',
  description: 'We bake sourdough and pastries every morning in Leeds, using flour from nearby mills.',
  ctaLabel: 'Order today',
  accentColor: '#9a3412',
  sections: [
    { title: 'Our bread', body: 'Slow-fermented sourdough and seeded loaves.', icon: 'heart' },
    { title: 'Opening hours', body: 'Open every morning from 7am.', icon: 'clock' },
    { title: 'Find us', body: 'Visit the bakery on the high street.', icon: 'map' },
  ],
};
export const reply = (o: Record<string, unknown> = {}, tokens = { inputTokens: 1000, outputTokens: 2000 }): AiTextResult => ({
  text: JSON.stringify({ ...good, ...o }), ...tokens,
});
export const input = { category: 'business' as const, siteTitle: 'Fresh Bakes', description: 'A bakery in Leeds', colorPreference: '' };
const LIMITS: WebsiteAiLimits = { dailyLimit: 50, monthlyCapUsd: 25, priceInPerMtokUsd: 0.15, priceOutPerMtokUsd: 0.6, maxConcurrent: 20 };

export async function signUp(app: ReturnType<typeof buildApp>, email: string) {
  const signup = await app.inject({
    method: 'POST', url: '/v1/auth/signup',
    payload: {
      account: { firstName: 'F', lastName: 'U', email, password: 'StrongPassword1!' },
      profile: {
        accountType: 'personal', country: 'US', phoneCountryCode: 'US', phoneDialCode: '+1', phoneNumber: '4155551234',
        addressLine1: '100 Market St', city: 'San Francisco', stateRegion: 'CA', postalCode: '94105', acceptedTerms: true,
      },
    },
  });
  const { devPreviewCode } = signup.json() as { devPreviewCode: string };
  const verify = await app.inject({ method: 'POST', url: '/v1/auth/signup/verify-otp', payload: { email, code: devPreviewCode } });
  const setCookie = verify.headers['set-cookie'];
  const cookie = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(';')[0]!;
  await app.inject({ method: 'POST', url: '/v1/auth/signup/complete', headers: { cookie }, payload: { twoFactorEnabled: false } });
  return cookie;
}

export async function trialHarness(opts: {
  provider?: AiTextProvider | null;
  trials?: Partial<ZalfieTrialRules>;
  limits?: Partial<WebsiteAiLimits>;
  publishGate?: boolean;
  /** Also build paid-plan billing (with a fake card provider) and register its routes. */
  billing?: boolean;
  /** Build the admin controls (pause, flags, blocks, approvals, disputes, reports). `paid` turns on the second-approver rule. */
  controls?: { paid?: boolean; purgeAfterDays?: number; jobCostAlertMicros?: number } | boolean;
} = {}) {
  let now = new Date('2026-12-23T10:00:00Z');
  const store = new MemoryStore();
  await store.ensureAccount({ accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST' });
  const registrar = new FakeRegistrarAdapter();
  const dns = new DomainDnsService(store, registrar, undefined, { forwardingIpv4: '203.0.113.10' });
  const domains = new DomainService(store, registrar);
  const forwarding = new ForwardingService(store, dns, { forwardingIpv4: '203.0.113.10', appUrl: 'https://app.zoiko.test' });
  const pages = new StarterPageService(store, forwarding);
  const catalog = new MemoryZalfieCatalogStore();
  await seedZalfieNonProd(catalog, 'test');
  const ents = new MemoryZalfieEntitlementStore();
  const credits = new MemoryZalfieCreditStore();
  const entitlements = new ZalfieEntitlementService(ents, store, { now: () => now });
  const logs: string[] = [];
  const catalogService = new ZalfieCatalogService(catalog, opts.billing || (typeof opts.controls === 'object' && opts.controls.paid) ? { paidEnabled: true } : {});
  const alerts: Array<{ subject: string; text: string }> = [];
  const notices: Array<{ tenantId: string; heading: string; summary: string }> = [];
  const controlsStore = new MemoryZalfieControlsStore(() => now);
  const cfg = typeof opts.controls === 'object' ? opts.controls : {};
  const controlsOpts: ZalfieControlsOptions = {
    now: () => now, log: (m) => logs.push(m), alert: async (subject, text) => { alerts.push({ subject, text }); }, paidEnabled: Boolean(cfg.paid),
    appliers: {
      plan: async (payload, approver) => { await catalogService.savePlan(approver, SavePlanSchema.parse(payload)); },
      credit_cost: async (payload, approver) => { await catalog.upsertCreditCost({ ...CreditCostSchema.parse(payload), updatedBy: approver }); },
    },
    purge: cfg.purgeAfterDays === undefined ? undefined : {
      retentionDays: cfg.purgeAfterDays, trials: ents,
      deleteDraft: async (tenantId, domainId) => { await store.deleteStarterPage(tenantId, domainId); },
    },
  };
  const controls = opts.controls ? new ZalfieControls(controlsStore, credits, controlsOpts) : undefined;
  const meter = new ZalfieMetering(entitlements, credits, catalog, {
    enabled: true, trials: { enabled: true, ...opts.trials }, now: () => now, log: (m) => logs.push(m), controls,
    jobCostAlertMicros: cfg.jobCostAlertMicros,
  });
  const provider = opts.provider === undefined ? (async () => reply()) : opts.provider;
  const generator = new StarterPageGenerator(store, pages, provider, { ...LIMITS, ...opts.limits }, { now: () => now, meter });
  const stripe = new FakeStripe();
  const payments = new PaymentService(store, stripe, { webhookSecret: 'whsec_test' });
  const charges = new MemoryZalfieChargeStore(() => now);
  const billing = opts.billing
    ? new ZalfieBillingService(
        {
          catalog: catalogService, entitlementService: entitlements, entitlements: ents, charges, credits,
          creditJobs: new ZalfieCreditJobs(credits, ents, catalog, { now: () => now }), costs: catalog,
          payments, store, notices: { send: async (tenantId, heading, summary) => { notices.push({ tenantId, heading, summary }); } }, invoices: new InvoiceService(store, { legalName: 'Zoiko Tech Inc.', address: null, taxIds: [] }),
        },
        { now: () => now },
      )
    : undefined;
  const app = buildApp(domains, new AuthService(store, { exposeDevPreviewOtp: true }), {
    store, registrar, forwardingService: forwarding, domainDnsService: dns, starterPageService: pages, starterPageGenerator: generator,
    zalfieCatalog: catalogService, zalfieEntitlements: entitlements, zalfieMeter: meter, zalfieBilling: billing,
    zalfiePublishGate: opts.publishGate === false ? undefined : entitlements,
    zalfieControls: controls ? { controls, store: controlsStore, costs: catalog, reports: new ZalfieReports(charges, ents, credits, { now: () => now }) } : undefined,
  });
  if (controls && billing) payments.setZalfieDisputeHandler(new ZalfieDisputes(charges, controlsStore, billing, controls, async (subject, text) => { alerts.push({ subject, text }); }));
  let n = 0;
  const owner = async (email: string, domain = `shop-${++n}.com`) => {
    const cookie = await signUp(app, email);
    const u = (await store.findUserByEmail(email))!;
    const actor = { userId: u.userId, tenantId: u.tenantId, email, displayName: 'Owner' } as AuthUser;
    const { operation } = await domains.register({ tenantId: u.tenantId, idempotencyKey: `seed:${domain}`, domainName: domain, years: 1, expectedPriceMinor: 1299, currency: 'USD' });
    return { actor, cookie, domainId: operation.domainId!, tenantId: u.tenantId, domain };
  };
  /** Another site for a customer who is already signed up. */
  const addDomain = async (o: { tenantId: string }, domain: string) => {
    const { operation } = await domains.register({ tenantId: o.tenantId, idempotencyKey: `seed:${domain}`, domainName: domain, years: 1, expectedPriceMinor: 1299, currency: 'USD' });
    return operation.domainId!;
  };
  const paid = (o: { tenantId: string; domainId: string }, over: Partial<ZalfieEntitlementInput> = {}) =>
    ents.upsertEntitlement({
      tenantId: o.tenantId, domainId: o.domainId, planSku: 'site', planVersion: 1, term: 'annual', status: 'active', source: 'purchase', bundleSku: null,
      periodStart: now.toISOString(), periodEnd: new Date(now.getTime() + 365 * DAY).toISOString(), graceUntil: null,
      nextCreditRefreshAt: null, cancelAtPeriodEnd: false, exportUntil: null, ...over,
    });
  const balance = async (o: { tenantId: string; domainId: string }) => (await credits.getBalance(o.tenantId, o.domainId, now)).total;
  const ok = (k: number, max = 43) => ({ ...input, idempotencyKey: `request-key-${k}`, confirmedMaxUnits: max });
  const edit = (k: number, instruction = 'Make the headline shorter') => ({ ...input, instruction, idempotencyKey: `request-key-${k}`, confirmedMaxUnits: 1 });
  return {
    app, store, pages, generator, meter, billing, payments, controls, controlsStore, alerts, catalogStore: catalog, notices, stripe, charges, owner, addDomain, paid, balance, ok, edit, ents, entitlements, credits, logs,
    advance: (ms: number) => { now = new Date(now.getTime() + ms); },
  };
}

/** A new page starts with sample blocks that block publishing; a customer removes or replaces them first. */
export async function clearSamples(h: { pages: StarterPageService }, who: { actor: AuthUser; tenantId: string; domainId: string }) {
  const page = await h.pages.get(who.tenantId, who.domainId);
  if (!page) return;
  await h.pages.saveDraft(who.actor, who.domainId, { ...page.draft, sections: removeStarterSampleBlocks(page.draft.sections) });
}
