// Stage 7 through the real HTTP app: who may do what, the second-approver flow, pause, flags, blocks, reports.
import { describe, expect, it } from 'vitest';
import { signUp, trialHarness } from './helpers/zalfie-harness.js';

type H = Awaited<ReturnType<typeof trialHarness>>;

async function admin(h: H, email: string, role: 'super_admin' | 'support' | 'finance') {
  const cookie = await signUp(h.app, email);
  const u = (await h.store.findUserByEmail(email))!;
  await h.store.updateUser(u.userId, { role: 'admin' });
  await h.store.setAdminRole(u.userId, role);
  return { cookie, email };
}
const call = (h: H, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, who: { cookie: string }, payload?: unknown) =>
  h.app.inject({ method, url, headers: { cookie: who.cookie }, ...(payload === undefined ? {} : { payload: payload as object }) });

const ADMIN_ROUTES: Array<['GET' | 'POST' | 'PUT' | 'DELETE', string]> = [
  ['GET', '/v1/admin/zalfie/controls'],
  ['PUT', '/v1/admin/zalfie/controls/pause'],
  ['PUT', '/v1/admin/zalfie/controls/daily-limit'],
  ['GET', '/v1/admin/zalfie/flags'],
  ['POST', '/v1/admin/zalfie/flags/00000000-0000-4000-8000-000000000000/review'],
  ['GET', '/v1/admin/zalfie/blocks'],
  ['POST', '/v1/admin/zalfie/blocks'],
  ['DELETE', '/v1/admin/zalfie/blocks/00000000-0000-4000-8000-000000000000'],
  ['GET', '/v1/admin/zalfie/credit-costs'],
  ['PUT', '/v1/admin/zalfie/credit-costs'],
  ['GET', '/v1/admin/zalfie/approvals'],
  ['POST', '/v1/admin/zalfie/approvals/00000000-0000-4000-8000-000000000000/approve'],
  ['POST', '/v1/admin/zalfie/approvals/00000000-0000-4000-8000-000000000000/reject'],
  ['GET', '/v1/admin/zalfie/disputes'],
  ['GET', '/v1/admin/zalfie/reports'],
  ['GET', '/v1/admin/zalfie/reports.csv'],
];

describe('Zalfie control routes: access', () => {
  it('need a sign-in, and a customer is refused', async () => {
    const h = await trialHarness({ controls: true });
    const customer = await h.owner('cust@example.com');
    for (const [method, url] of ADMIN_ROUTES) {
      expect((await h.app.inject({ method, url, payload: {} })).statusCode, `${method} ${url} signed out`).toBe(401);
      expect((await call(h, method, url, customer, {})).statusCode, `${method} ${url} customer`).toBe(403);
    }
  });

  it('each role gets only its own part', async () => {
    const h = await trialHarness({ controls: true });
    const support = await admin(h, 'support@zoiko.test', 'support');
    const finance = await admin(h, 'finance@zoiko.test', 'finance');
    // Support handles abuse (flags and blocks) but not prices, the pause or money.
    expect((await call(h, 'GET', '/v1/admin/zalfie/flags', support)).statusCode).toBe(200);
    expect((await call(h, 'GET', '/v1/admin/zalfie/blocks', support)).statusCode).toBe(200);
    for (const url of ['/v1/admin/zalfie/controls', '/v1/admin/zalfie/credit-costs', '/v1/admin/zalfie/approvals', '/v1/admin/zalfie/reports', '/v1/admin/zalfie/disputes']) {
      expect((await call(h, 'GET', url, support)).statusCode, url).toBe(403);
    }
    // Finance holds the pricing permission too, so Finance and a super admin can check each other's changes.
    expect((await call(h, 'GET', '/v1/admin/zalfie/reports', finance)).statusCode).toBe(200);
    expect((await call(h, 'GET', '/v1/admin/zalfie/disputes', finance)).statusCode).toBe(200);
    expect((await call(h, 'GET', '/v1/admin/zalfie/approvals', finance)).statusCode).toBe(200);
  });
});

describe('Zalfie control routes: pause, flags, blocks', () => {
  it('pause and the daily limit show up in the controls and are audited', async () => {
    const h = await trialHarness({ controls: true });
    const boss = await admin(h, 'boss@zoiko.test', 'super_admin');
    expect((await call(h, 'GET', '/v1/admin/zalfie/controls', boss)).json()).toMatchObject({ trials: { paused: false, dailyLimitMicros: 20_000_000 }, approvalRequired: false });
    const paused = await call(h, 'PUT', '/v1/admin/zalfie/controls/pause', boss, { paused: true, reason: 'unusual traffic' });
    expect(paused.json().trials).toMatchObject({ paused: true, auto: false, reason: 'unusual traffic', pausedBy: 'boss@zoiko.test' });
    const limit = await call(h, 'PUT', '/v1/admin/zalfie/controls/daily-limit', boss, { limitUsd: 5 });
    expect(limit.json().trials.dailyLimitMicros).toBe(5_000_000);
    expect((await call(h, 'PUT', '/v1/admin/zalfie/controls/daily-limit', boss, { limitUsd: -1 })).statusCode).toBe(422);
    expect((await call(h, 'PUT', '/v1/admin/zalfie/controls/pause', boss, { paused: 'yes' })).statusCode).toBe(422);
    // A customer on a new domain now gets a clear message.
    const c = await h.owner('new@example.com');
    const r = await call(h, 'POST', '/v1/zalfie/quote', c, { domainId: c.domainId, instruction: '' });
    expect(r.json().quote ?? r.json()).toMatchObject({ trialsPaused: true, canGenerate: false });
  });

  it('flags can be listed, reviewed and dismissed; blocks added and removed', async () => {
    const h = await trialHarness({ controls: true });
    const support = await admin(h, 'support@zoiko.test', 'support');
    await h.controls!.flag('job_cost', 'domain x', { vendorCostMicros: 999999 }, 'j1');
    const list = (await call(h, 'GET', '/v1/admin/zalfie/flags?status=open', support)).json().flags;
    expect(list).toHaveLength(1);
    const reviewed = await call(h, 'POST', `/v1/admin/zalfie/flags/${list[0].flagId}/review`, support, { status: 'dismissed' });
    expect(reviewed.json().flag).toMatchObject({ status: 'dismissed', reviewedBy: 'support@zoiko.test' });
    expect((await call(h, 'GET', '/v1/admin/zalfie/flags?status=open', support)).json().flags).toHaveLength(0);
    expect((await call(h, 'POST', `/v1/admin/zalfie/flags/00000000-0000-4000-8000-000000000000/review`, support, { status: 'dismissed' })).statusCode).toBe(404);
    expect((await call(h, 'POST', `/v1/admin/zalfie/flags/${list[0].flagId}/review`, support, { status: 'open' })).statusCode).toBe(422);

    const added = await call(h, 'POST', '/v1/admin/zalfie/blocks', support, { kind: 'domain', value: 'Bad-Site.com', reason: 'phishing' });
    expect(added.json()).toMatchObject({ created: true, block: { kind: 'domain', value: 'bad-site.com', createdBy: 'support@zoiko.test' } });
    expect((await call(h, 'POST', '/v1/admin/zalfie/blocks', support, { kind: 'domain', value: 'bad-site.com', reason: 'again' })).json().created).toBe(false);
    expect((await call(h, 'POST', '/v1/admin/zalfie/blocks', support, { kind: 'domain', value: '', reason: 'x' })).statusCode).toBe(422);
    const id = added.json().block.blockId;
    expect((await call(h, 'GET', '/v1/admin/zalfie/blocks', support)).json().blocks).toHaveLength(1);
    expect((await call(h, 'DELETE', `/v1/admin/zalfie/blocks/${id}`, support)).json()).toEqual({ removed: true });
    expect((await call(h, 'DELETE', `/v1/admin/zalfie/blocks/${id}`, support)).statusCode).toBe(404);
  });
});

describe('Zalfie control routes: second approver', () => {
  it('before sales are live a credit cost saves directly', async () => {
    const h = await trialHarness({ controls: true });
    const boss = await admin(h, 'boss@zoiko.test', 'super_admin');
    const r = await call(h, 'PUT', '/v1/admin/zalfie/credit-costs', boss, { action: 'standard_edit', units: 2, description: 'Edit', status: 'approved' });
    expect(r.statusCode).toBe(200);
    expect(r.json().cost).toMatchObject({ action: 'standard_edit', units: 2, updatedBy: 'boss@zoiko.test' });
  });

  it('once sales are live a credit cost and an activated plan wait for a different admin', async () => {
    const h = await trialHarness({ controls: { paid: true } });
    const one = await admin(h, 'one@zoiko.test', 'super_admin');
    const two = await admin(h, 'two@zoiko.test', 'super_admin');

    const cost = await call(h, 'PUT', '/v1/admin/zalfie/credit-costs', one, { action: 'standard_edit', units: 2, description: 'Edit', status: 'approved' });
    expect(cost.statusCode).toBe(202);
    const costReq = cost.json().pendingApproval;
    expect((await call(h, 'GET', '/v1/admin/zalfie/credit-costs', one)).json().costs.find((c: { action: string }) => c.action === 'standard_edit').units).toBe(1);

    const plan = {
      sku: 'site', version: 901, term: 'monthly', priceMinor: 2499, monthlyEquivalentMinor: 2499, releaseGate: 'R2', unitsPerMonth: 50, setupGenerations: 1, siteLimit: 1, status: 'active',
    };
    const planRes = await call(h, 'PUT', '/v1/admin/zalfie/plans', one, plan);
    expect(planRes.statusCode).toBe(202);
    const planReq = planRes.json().pendingApproval;
    // A draft is not live, so it saves straight away.
    expect((await call(h, 'PUT', '/v1/admin/zalfie/plans', one, { ...plan, version: 902, status: 'draft' })).statusCode).toBe(200);

    const pending = (await call(h, 'GET', '/v1/admin/zalfie/approvals?status=pending', two)).json().requests;
    expect(pending.map((r: { requestId: string }) => r.requestId).sort()).toEqual([costReq.requestId, planReq.requestId].sort());

    const self = await call(h, 'POST', `/v1/admin/zalfie/approvals/${costReq.requestId}/approve`, one);
    expect(self.statusCode).toBe(403);
    expect(self.json().title).toBe('ZALFIE_SELF_APPROVAL');

    expect((await call(h, 'POST', `/v1/admin/zalfie/approvals/${costReq.requestId}/approve`, two)).json().request).toMatchObject({ status: 'approved', decidedBy: 'two@zoiko.test' });
    expect((await call(h, 'POST', `/v1/admin/zalfie/approvals/${planReq.requestId}/approve`, two)).statusCode).toBe(200);
    expect((await call(h, 'GET', '/v1/admin/zalfie/credit-costs', one)).json().costs.find((c: { action: string }) => c.action === 'standard_edit')).toMatchObject({ units: 2, updatedBy: 'two@zoiko.test' });
    const plans = (await call(h, 'GET', '/v1/admin/zalfie/plans', one)).json().plans;
    expect(plans.find((p: { version: number }) => p.version === 901)).toMatchObject({ status: 'active', approvedBy: 'two@zoiko.test' });
    expect((await call(h, 'POST', `/v1/admin/zalfie/approvals/${planReq.requestId}/approve`, two)).statusCode).toBe(409);

    const another = await call(h, 'PUT', '/v1/admin/zalfie/credit-costs', one, { action: 'full_generation', units: 99, description: '', status: 'approved' });
    const rej = await call(h, 'POST', `/v1/admin/zalfie/approvals/${another.json().pendingApproval.requestId}/reject`, two, { note: 'far too high' });
    expect(rej.json().request).toMatchObject({ status: 'rejected', decisionNote: 'far too high' });
  });

  it('rejects a credit cost that is not sensible', async () => {
    const h = await trialHarness({ controls: true });
    const boss = await admin(h, 'boss@zoiko.test', 'super_admin');
    for (const bad of [{ units: 0 }, { units: -3 }, { units: 1.5 }, { units: 100000 }, { action: 'Bad Name' }, { status: 'live' }]) {
      const r = await call(h, 'PUT', '/v1/admin/zalfie/credit-costs', boss, { action: 'standard_edit', units: 2, description: '', status: 'approved', ...bad });
      expect(r.statusCode, JSON.stringify(bad)).toBe(422);
    }
  });
});

describe('Zalfie control routes: reports', () => {
  it('serves the report and a CSV download', async () => {
    const h = await trialHarness({ controls: true });
    const finance = await admin(h, 'finance@zoiko.test', 'finance');
    const rep = await call(h, 'GET', '/v1/admin/zalfie/reports?months=3', finance);
    expect(rep.statusCode).toBe(200);
    expect(rep.json().report.months).toHaveLength(3);
    const csv = await call(h, 'GET', '/v1/admin/zalfie/reports.csv?months=3', finance);
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toContain('zalfie-payments.csv');
    expect(csv.body.startsWith('date,charge_id')).toBe(true);
    expect((await call(h, 'GET', '/v1/admin/zalfie/reports?months=99', finance)).statusCode).toBe(422);
  });
});
