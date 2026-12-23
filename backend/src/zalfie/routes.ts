import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthUser } from '@zoiko/shared';
import { z } from 'zod';
import type { ZalfieBillingService } from './billing.js';
import type { ZalfieCatalogService } from './catalog.js';
import type { ZalfieEntitlementService } from './entitlements.js';
import type { GenerationMeter } from './metering.js';
import type { ZalfieControls } from './controls.js';
import { ZALFIE_SKUS } from './store.js';

export interface ZalfieRouteDeps {
  catalog: ZalfieCatalogService;
  /** Per-domain access rules. Account routes are only registered when this is present. */
  entitlements?: ZalfieEntitlementService;
  requireSession?(req: FastifyRequest): Promise<AuthUser>;
  /** Credit quotes. The quote route is only registered when this and requireSession are present. */
  meter?: GenerationMeter;
  /** True when the domain already has a website draft (so the next AI request is an edit, not a full build). */
  hasDraft?(tenantId: string, domainId: string): Promise<boolean>;
  /** Paid plans: checkout, renewal, plan changes and refunds. Registered when this and requireSession are present. */
  billing?: ZalfieBillingService;
  /** Reads and checks the Idempotency-Key header of a payment request. */
  requireIdempotencyKey?(req: FastifyRequest): string;
  /** Finance permission, for refunds. */
  requireBillingAdmin?(req: FastifyRequest): Promise<AuthUser>;
  requireAdmin(req: FastifyRequest): Promise<AuthUser>;
  /** When set and sales are live, making a plan approved or active waits for a second admin. */
  controls?: ZalfieControls;
  audit(admin: AuthUser, action: string, target: string, detail: Record<string, unknown>): Promise<void>;
}

const marketSchema = z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/);
const currencySchema = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/);

export const SavePlanSchema = z.object({
  sku: z.enum(ZALFIE_SKUS),
  version: z.number().int().min(1),
  market: marketSchema.default('US'),
  currency: currencySchema.default('USD'),
  term: z.enum(['none', 'monthly', 'annual']),
  priceMinor: z.number().int().min(0),
  monthlyEquivalentMinor: z.number().int().min(0),
  taxClass: z.string().trim().min(1).max(60).default('digital_service'),
  releaseGate: z.enum(['R2', 'R3', 'R4', 'R5']),
  unitsPerMonth: z.number().int().min(0),
  setupGenerations: z.number().int().min(0),
  siteLimit: z.number().int().min(0),
  hostingQuota: z.record(z.string(), z.unknown()).default({}),
  features: z.array(z.string().trim().min(1).max(200)).max(40).default([]),
  status: z.enum(['draft', 'approved', 'active', 'retired']),
  effectiveFrom: z.string().datetime().nullable().default(null),
  effectiveTo: z.string().datetime().nullable().default(null),
});

/** Zalfie catalog API. Public read-only prices, plus finance-only plan management. */
export function registerZalfieRoutes(app: FastifyInstance, deps: ZalfieRouteDeps): void {
  const { catalog } = deps;

  // Public and read-only. Every price the website shows comes from here.
  app.get<{ Querystring: { market?: string; currency?: string } }>('/v1/zalfie/catalog', async (req, reply) => {
    const market = req.query.market ? marketSchema.parse(req.query.market) : undefined;
    const currency = req.query.currency ? currencySchema.parse(req.query.currency) : undefined;
    reply.header('Cache-Control', 'public, max-age=60');
    return catalog.getCatalog(market, currency);
  });

  // The signed-in customer's own access on one of their domains. Read-only.
  if (deps.entitlements && deps.requireSession) {
    const entitlements = deps.entitlements;
    const requireSession = deps.requireSession;
    app.get<{ Querystring: { domainId?: string } }>('/v1/zalfie/account', async (req, reply) => {
      const user = await requireSession(req);
      const domainId = z.string().uuid('Invalid domain id').parse(req.query.domainId);
      reply.header('Cache-Control', 'no-store');
      return { entitlement: await entitlements.getEffective(user.tenantId, domainId) };
    });
  }

  // "This will use up to N credits": shown to the customer before any AI action. Read-only: nothing is charged.
  if (deps.meter && deps.requireSession && deps.hasDraft) {
    const { meter, requireSession, hasDraft } = deps;
    const QuoteSchema = z.object({ domainId: z.string().uuid('Invalid domain id'), instruction: z.string().trim().max(300).default('') });
    app.post('/v1/zalfie/quote', async (req, reply) => {
      const user = await requireSession(req);
      const body = QuoteSchema.parse(req.body ?? {});
      const revising = body.instruction !== '' && (await hasDraft(user.tenantId, body.domainId));
      reply.header('Cache-Control', 'no-store');
      return { quote: await meter.quote(user.tenantId, body.domainId, revising) };
    });
  }

  if (deps.billing && deps.requireSession && deps.requireIdempotencyKey) {
    const { billing, requireSession, requireIdempotencyKey } = deps;
    const domainId = z.string().uuid('Invalid domain id');
    const term = z.enum(['monthly', 'annual']);
    const QuoteSchema = z.object({ domainId, sku: z.enum(ZALFIE_SKUS), term });
    const CheckoutSchema = QuoteSchema.extend({ expectedPriceMinor: z.number().int().min(0), consent: z.boolean() });
    const DomainOnly = z.object({ domainId });
    const noStore = (reply: { header(k: string, v: string): unknown }) => reply.header('Cache-Control', 'no-store');

    app.get<{ Querystring: { domainId?: string } }>('/v1/zalfie/billing', async (req, reply) => {
      const user = await requireSession(req);
      noStore(reply);
      return billing.getBilling(user.tenantId, domainId.parse(req.query.domainId));
    });

    // Exactly what a purchase or change would do and cost. Nothing is charged.
    app.post('/v1/zalfie/billing/quote', async (req, reply) => {
      const user = await requireSession(req);
      noStore(reply);
      return { quote: await billing.quote(user.tenantId, QuoteSchema.parse(req.body ?? {})) };
    });

    app.post('/v1/zalfie/billing/checkout', async (req, reply) => {
      const user = await requireSession(req);
      const key = requireIdempotencyKey(req);
      noStore(reply);
      return billing.startCheckout(user, CheckoutSchema.parse(req.body ?? {}), key);
    });

    app.post<{ Params: { id: string } }>('/v1/zalfie/billing/checkout/:id/complete', async (req, reply) => {
      const user = await requireSession(req);
      const body = z.object({ paymentIntentId: z.string().trim().min(3).max(200) }).parse(req.body ?? {});
      noStore(reply);
      return billing.completeCheckout(user, z.string().uuid().parse(req.params.id), body.paymentIntentId);
    });

    app.post('/v1/zalfie/billing/cancel', async (req) => {
      const user = await requireSession(req);
      return { entitlement: await billing.cancel(user.tenantId, DomainOnly.parse(req.body ?? {}).domainId) };
    });
    app.post('/v1/zalfie/billing/resume', async (req) => {
      const user = await requireSession(req);
      return { entitlement: await billing.resume(user.tenantId, DomainOnly.parse(req.body ?? {}).domainId) };
    });
    // A lower plan, from the end of the current term. Nothing is charged now.
    app.post('/v1/zalfie/billing/change', async (req) => {
      const user = await requireSession(req);
      return { entitlement: await billing.scheduleChange(user.tenantId, QuoteSchema.parse(req.body ?? {})) };
    });
    app.post('/v1/zalfie/billing/change/clear', async (req) => {
      const user = await requireSession(req);
      return { entitlement: await billing.clearScheduledChange(user.tenantId, DomainOnly.parse(req.body ?? {}).domainId) };
    });

    app.get<{ Params: { id: string }; Querystring: { kind?: string } }>('/v1/zalfie/billing/charges/:id/invoice.pdf', async (req, reply) => {
      const user = await requireSession(req);
      const kind = req.query.kind === 'credit-note' ? 'CREDIT_NOTE' : 'INVOICE';
      const pdf = await billing.invoicePdf(user.tenantId, z.string().uuid().parse(req.params.id), kind);
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="${pdf.filename}"`)
        .header('Cache-Control', 'private, no-store')
        .send(Buffer.from(pdf.bytes));
    });

    if (deps.requireBillingAdmin) {
      const requireBillingAdmin = deps.requireBillingAdmin;
      // Finance: recent payments across customers, to find the one to refund.
      app.get<{ Querystring: { status?: string; limit?: string } }>('/v1/admin/zalfie/charges', async (req) => {
        await requireBillingAdmin(req);
        const q = z
          .object({
            status: z.enum(['PENDING', 'PAID', 'FAILED', 'UNKNOWN', 'VOID', 'REFUNDED', 'CHARGEBACK']).optional(),
            limit: z.coerce.number().int().min(1).max(200).default(100),
          })
          .parse(req.query);
        return { charges: await billing.listForAdmin(q.limit, q.status) };
      });
      // Finance: refund a payment in full. Ends the plan, removes unused credits. A bank chargeback is handled from the Stripe webhook.
      app.post<{ Params: { id: string } }>('/v1/admin/zalfie/charges/:id/refund', async (req) => {
        const admin = await requireBillingAdmin(req);
        const id = z.string().uuid().parse(req.params.id);
        const body = z.object({ reason: z.string().trim().min(3).max(300) }).parse(req.body ?? {});
        const charge = await billing.refund(id, body.reason);
        await deps.audit(admin, 'ZALFIE_CHARGE_REFUNDED', id, { reason: body.reason });
        return { charge };
      });
    }
  }

  // Admin (pricing permission): all plans including drafts, change history, create/update.
  app.get('/v1/admin/zalfie/plans', async (req) => {
    await deps.requireAdmin(req);
    return { plans: await catalog.listPlansForAdmin() };
  });

  app.get<{ Params: { id: string } }>('/v1/admin/zalfie/plans/:id/history', async (req) => {
    await deps.requireAdmin(req);
    const id = z.string().uuid().parse(req.params.id);
    return { history: await catalog.listPlanHistory(id) };
  });

  app.put('/v1/admin/zalfie/plans', async (req, reply) => {
    const admin = await deps.requireAdmin(req);
    const body = SavePlanSchema.parse(req.body ?? {});
    if (deps.controls?.requiresApproval() && (body.status === 'approved' || body.status === 'active')) {
      // Putting a price on sale needs a second admin. Drafts can still be saved directly.
      const label = `${body.sku}:v${body.version}:${body.term}`;
      const request = await deps.controls.submitChange('plan', `Make plan ${label} ${body.status} at ${body.priceMinor / 100} ${body.currency}`, body, admin.email);
      await deps.audit(admin, 'ZALFIE_PLAN_CHANGE_REQUESTED', label, { requestId: request.requestId, status: body.status, priceMinor: body.priceMinor });
      reply.code(202);
      return { pendingApproval: request };
    }
    const plan = await catalog.savePlan(admin.email, body);
    await deps.audit(admin, 'ZALFIE_PLAN_SAVED', `${plan.sku}:v${plan.version}:${plan.term}`, {
      planId: plan.planId,
      status: plan.status,
      priceMinor: plan.priceMinor,
    });
    return { plan };
  });
}
