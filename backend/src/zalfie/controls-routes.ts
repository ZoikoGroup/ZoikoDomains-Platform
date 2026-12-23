// Admin API for the Zalfie controls: free-preview pause, abuse flags and blocks, second-approver requests,
// credit costs, chargebacks and Finance reports.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthUser } from '@zoiko/shared';
import { z } from 'zod';
import type { ZalfieCatalogStore } from './store.js';
import type { ZalfieControls } from './controls.js';
import type { ZalfieControlsStore } from './controls-store.js';
import type { ZalfieReports } from './reports.js';

export const CreditCostSchema = z.object({
  action: z.string().trim().regex(/^[a-z][a-z_]{1,39}$/, 'Use lower-case letters and underscores'),
  units: z.number().int().min(1).max(10000),
  description: z.string().trim().max(300).default(''),
  status: z.enum(['draft', 'approved', 'retired']),
});

export interface ZalfieControlRouteDeps {
  controls: ZalfieControls;
  controlsStore: ZalfieControlsStore;
  costs: Pick<ZalfieCatalogStore, 'listCreditCosts' | 'upsertCreditCost'>;
  reports?: ZalfieReports;
  /** Throws unless the caller is a signed-in admin holding the permission. */
  requireAdmin(req: FastifyRequest, permission: 'pricing' | 'billing.manage' | 'fraud.manage'): Promise<AuthUser>;
  audit(admin: AuthUser, action: string, target: string, detail: Record<string, unknown>): Promise<void>;
}

const idParam = z.string().uuid();

export function registerZalfieControlRoutes(app: FastifyInstance, deps: ZalfieControlRouteDeps): void {
  const { controls, controlsStore } = deps;

  // ---- free-preview safety switch ----
  app.get('/v1/admin/zalfie/controls', async (req) => {
    await deps.requireAdmin(req, 'pricing');
    return { trials: await controls.getState(), approvalRequired: controls.requiresApproval() };
  });

  app.put('/v1/admin/zalfie/controls/pause', async (req) => {
    const admin = await deps.requireAdmin(req, 'pricing');
    const body = z.object({ paused: z.boolean(), reason: z.string().trim().max(300).optional() }).parse(req.body ?? {});
    const trials = await controls.setPaused(body.paused, admin.email, body.reason ?? null);
    await deps.audit(admin, body.paused ? 'ZALFIE_TRIALS_PAUSED' : 'ZALFIE_TRIALS_RESUMED', 'free-previews', { reason: body.reason ?? null });
    return { trials };
  });

  app.put('/v1/admin/zalfie/controls/daily-limit', async (req) => {
    const admin = await deps.requireAdmin(req, 'pricing');
    const body = z.object({ limitUsd: z.number().positive().max(100000) }).parse(req.body ?? {});
    const trials = await controls.setDailyLimitMicros(Math.round(body.limitUsd * 1_000_000), admin.email);
    await deps.audit(admin, 'ZALFIE_TRIAL_LIMIT_SET', 'free-previews', { limitUsd: body.limitUsd });
    return { trials };
  });

  // ---- abuse flags and blocks ----
  app.get<{ Querystring: { status?: string } }>('/v1/admin/zalfie/flags', async (req) => {
    await deps.requireAdmin(req, 'fraud.manage');
    const q = z.object({ status: z.enum(['open', 'reviewed', 'dismissed']).optional() }).parse(req.query);
    return { flags: await controls.listFlags(q.status) };
  });

  app.post<{ Params: { id: string } }>('/v1/admin/zalfie/flags/:id/review', async (req) => {
    const admin = await deps.requireAdmin(req, 'fraud.manage');
    const id = idParam.parse(req.params.id);
    const body = z.object({ status: z.enum(['reviewed', 'dismissed']) }).parse(req.body ?? {});
    const flag = await controls.reviewFlag(id, body.status, admin.email);
    await deps.audit(admin, 'ZALFIE_FLAG_REVIEWED', id, { status: body.status, kind: flag.kind });
    return { flag };
  });

  app.get('/v1/admin/zalfie/blocks', async (req) => {
    await deps.requireAdmin(req, 'fraud.manage');
    return { blocks: await controls.listBlocks() };
  });

  app.post('/v1/admin/zalfie/blocks', async (req) => {
    const admin = await deps.requireAdmin(req, 'fraud.manage');
    const body = z.object({ kind: z.enum(['ip_hash', 'domain']), value: z.string().trim().min(1).max(255), reason: z.string().trim().min(3).max(300) }).parse(req.body ?? {});
    const out = await controls.addBlock(body.kind, body.value, body.reason, admin.email);
    if (out.created) await deps.audit(admin, 'ZALFIE_BLOCK_ADDED', `${body.kind}:${out.block.value}`, { reason: body.reason });
    return out;
  });

  app.delete<{ Params: { id: string } }>('/v1/admin/zalfie/blocks/:id', async (req) => {
    const admin = await deps.requireAdmin(req, 'fraud.manage');
    const id = idParam.parse(req.params.id);
    await controls.removeBlock(id);
    await deps.audit(admin, 'ZALFIE_BLOCK_REMOVED', id, {});
    return { removed: true };
  });

  // ---- credit costs ----
  app.get('/v1/admin/zalfie/credit-costs', async (req) => {
    await deps.requireAdmin(req, 'pricing');
    return { costs: await deps.costs.listCreditCosts(), approvalRequired: controls.requiresApproval() };
  });

  app.put('/v1/admin/zalfie/credit-costs', async (req, reply) => {
    const admin = await deps.requireAdmin(req, 'pricing');
    const body = CreditCostSchema.parse(req.body ?? {});
    if (controls.requiresApproval()) {
      const request = await controls.submitChange('credit_cost', `Set the credit cost of "${body.action}" to ${body.units} (${body.status})`, body, admin.email);
      await deps.audit(admin, 'ZALFIE_CREDIT_COST_REQUESTED', body.action, { requestId: request.requestId, units: body.units });
      reply.code(202);
      return { pendingApproval: request };
    }
    const cost = await deps.costs.upsertCreditCost({ ...body, updatedBy: admin.email });
    await deps.audit(admin, 'ZALFIE_CREDIT_COST_SAVED', body.action, { units: body.units, status: body.status });
    return { cost };
  });

  // ---- second approver ----
  app.get<{ Querystring: { status?: string } }>('/v1/admin/zalfie/approvals', async (req) => {
    await deps.requireAdmin(req, 'pricing');
    const q = z.object({ status: z.enum(['pending', 'approved', 'rejected']).optional() }).parse(req.query);
    return { requests: await controls.listChanges(q.status) };
  });

  app.post<{ Params: { id: string } }>('/v1/admin/zalfie/approvals/:id/approve', async (req) => {
    const admin = await deps.requireAdmin(req, 'pricing');
    const id = idParam.parse(req.params.id);
    const request = await controls.approveChange(id, admin.email);
    await deps.audit(admin, 'ZALFIE_CHANGE_APPROVED', id, { kind: request.kind, summary: request.summary, requestedBy: request.requestedBy });
    return { request };
  });

  app.post<{ Params: { id: string } }>('/v1/admin/zalfie/approvals/:id/reject', async (req) => {
    const admin = await deps.requireAdmin(req, 'pricing');
    const id = idParam.parse(req.params.id);
    const body = z.object({ note: z.string().trim().max(300).optional() }).parse(req.body ?? {});
    const request = await controls.rejectChange(id, admin.email, body.note ?? null);
    await deps.audit(admin, 'ZALFIE_CHANGE_REJECTED', id, { kind: request.kind, summary: request.summary, note: body.note ?? null });
    return { request };
  });

  // ---- Finance: chargebacks and reports ----
  app.get('/v1/admin/zalfie/disputes', async (req) => {
    await deps.requireAdmin(req, 'billing.manage');
    return { disputes: await controlsStore.listDisputes(100) };
  });

  if (deps.reports) {
    const reports = deps.reports;
    app.get<{ Querystring: { months?: string } }>('/v1/admin/zalfie/reports', async (req) => {
      await deps.requireAdmin(req, 'billing.manage');
      const q = z.object({ months: z.coerce.number().int().min(1).max(24).default(6) }).parse(req.query);
      return { report: await reports.build(q.months) };
    });

    app.get<{ Querystring: { months?: string } }>('/v1/admin/zalfie/reports.csv', async (req, reply) => {
      const admin = await deps.requireAdmin(req, 'billing.manage');
      const q = z.object({ months: z.coerce.number().int().min(1).max(24).default(6) }).parse(req.query);
      await deps.audit(admin, 'ZALFIE_REPORT_EXPORTED', 'payments.csv', { months: q.months });
      reply.header('Content-Type', 'text/csv; charset=utf-8');
      reply.header('Content-Disposition', 'attachment; filename="zalfie-payments.csv"');
      reply.header('Cache-Control', 'no-store');
      return reports.csv(q.months);
    });
  }
}
