import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { MemoryStore } from '../src/store/memory.js';

async function createCustomer(app: ReturnType<typeof buildApp>, email: string) {
  const signup = await app.inject({
    method: 'POST',
    url: '/v1/auth/signup',
    payload: {
      account: { firstName: 'F', lastName: 'U', email, password: 'StrongPassword1!' },
      profile: {
        accountType: 'personal',
        country: 'US',
        phoneCountryCode: 'US',
        phoneDialCode: '+1',
        phoneNumber: '4155551234',
        addressLine1: '100 Market St',
        city: 'San Francisco',
        stateRegion: 'CA',
        postalCode: '94105',
        acceptedTerms: true,
      },
    },
  });
  const { devPreviewCode } = signup.json() as { devPreviewCode: string };
  const verify = await app.inject({
    method: 'POST',
    url: '/v1/auth/signup/verify-otp',
    payload: { email, code: devPreviewCode },
  });
  const setCookie = verify.headers['set-cookie'];
  const cookie = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(';')[0]!;
  await app.inject({
    method: 'POST',
    url: '/v1/auth/signup/complete',
    headers: { cookie },
    payload: { twoFactorEnabled: false },
  });
  return cookie;
}

import { LifecycleJobs, LifecycleJobScheduler } from '../src/services/lifecycle-jobs.js';

const DAY = 24 * 60 * 60 * 1000;
const silent = { info: () => undefined, warn: () => undefined, error: () => undefined };

async function harness() {
  const store = new MemoryStore();
  await store.ensureAccount({ accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST' });
  const registrar = new FakeRegistrarAdapter();
  const domains = new DomainService(store, registrar);
  const jobs = new LifecycleJobs(store, registrar, domains, undefined, undefined, {}, silent);
  const scheduler = new LifecycleJobScheduler(jobs, 60_000, async (fn) => { await fn(); return true; }, silent);
  const auth = new AuthService(store, { exposeDevPreviewOtp: true });
  const app = buildApp(domains, auth, { store, registrar, lifecycle: { current: { jobs, scheduler } } });
  const ownerCookie = await createCustomer(app, 'owner@example.com');
  const owner = (await store.findUserByEmail('owner@example.com'))!;
  const adminCookie = await createCustomer(app, 'jobs-admin@example.com');
  const admin = (await store.findUserByEmail('jobs-admin@example.com'))!;
  await store.updateUser(admin.userId, { role: 'admin', twoFactorEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXPJBSWY3DP' } as never);
  const supportCookie = await createCustomer(app, 'jobs-support@example.com');
  const support = (await store.findUserByEmail('jobs-support@example.com'))!;
  await store.updateUser(support.userId, { role: 'admin', twoFactorEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXPJBSWY3DP' } as never);
  await store.setAdminRole(support.userId, 'support');

  const { operation } = await domains.register({
    tenantId: owner.tenantId, idempotencyKey: 'seed:jobs.com', domainName: 'jobs.com', years: 1, expectedPriceMinor: 1299, currency: 'USD',
  });
  const expiresAt = new Date(Date.now() + 5 * DAY).toISOString();
  await store.updateDomainSettings(owner.tenantId, operation.domainId!, { expiresAt, autoRenew: true });
  return { domains, app, store, jobs, scheduler, owner, ownerCookie, adminCookie, supportCookie, domainId: operation.domainId! };
}

describe('Background jobs admin', () => {
  it('saves run history, lists failed renewals, and keeps idle passes out of the history', async () => {
    const h = await harness();
    await h.jobs.execute('scheduled'); // no card/payments: the renewal fails and is recorded
    await h.jobs.execute('scheduled'); // inside the 24h back-off: nothing new, and idle passes are throttled
    const res = await h.app.inject({ method: 'GET', url: '/v1/admin/jobs', headers: { cookie: h.adminCookie } });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.canRun).toBe(true);
    expect(body.runs).toHaveLength(2);
    expect(body.runs[body.runs.length - 1].status).toBe('OK');
    expect(body.failedRenewals).toEqual([
      expect.objectContaining({ domainName: 'jobs.com', lastOutcome: 'NO_PAYMENT_METHOD', attempts: 1, gaveUp: false, customerEmail: 'owner@example.com' }),
    ]);
    await h.app.close();
  });

  it('only super admins can run jobs; support can view the history', async () => {
    const h = await harness();
    const view = await h.app.inject({ method: 'GET', url: '/v1/admin/jobs', headers: { cookie: h.supportCookie } });
    expect(view.statusCode).toBe(200);
    expect(view.json().canRun).toBe(false);
    expect((await h.app.inject({ method: 'POST', url: '/v1/admin/jobs/run', headers: { cookie: h.supportCookie }, payload: {} })).statusCode).toBe(403);
    expect((await h.app.inject({ method: 'GET', url: '/v1/admin/jobs', headers: { cookie: h.ownerCookie } })).statusCode).toBe(403);
    expect((await h.app.inject({ method: 'POST', url: `/v1/admin/jobs/renewals/${h.domainId}/retry`, headers: { cookie: h.supportCookie }, payload: { tenantId: h.owner.tenantId, reason: 'try' } })).statusCode).toBe(403);
    await h.app.close();
  });

  it('runs one step on demand, records it as manual, and audit-logs it', async () => {
    const h = await harness();
    const bad = await h.app.inject({ method: 'POST', url: '/v1/admin/jobs/run', headers: { cookie: h.adminCookie }, payload: { steps: ['nope'] } });
    expect(bad.statusCode).toBe(422);
    const ok = await h.app.inject({ method: 'POST', url: '/v1/admin/jobs/run', headers: { cookie: h.adminCookie }, payload: { steps: ['auto-renew'] } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().summary.autoRenew).toMatchObject({ NO_PAYMENT_METHOD: 1 });
    const runs = await h.store.listJobRuns(10);
    expect(runs[0]).toMatchObject({ trigger: 'manual', steps: ['auto-renew'], startedBy: 'jobs-admin@example.com' });
    await h.app.close();
  });

  it('refuses a manual run while a pass is already running', async () => {
    const h = await harness();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const first = h.scheduler.runExclusive(() => gate);
    const res = await h.app.inject({ method: 'POST', url: '/v1/admin/jobs/run', headers: { cookie: h.adminCookie }, payload: {} });
    expect(res.statusCode).toBe(409);
    expect(res.json().title).toBe('JOBS_BUSY');
    release();
    await first;
    await h.app.close();
  });

  it('retry ignores the give-up limit and needs a reason', async () => {
    const h = await harness();
    const jobs = new LifecycleJobs(h.store, new FakeRegistrarAdapter(), new DomainService(h.store, new FakeRegistrarAdapter()), undefined, undefined, { maxAutoRenewAttempts: 1 }, silent);
    await jobs.runOnce();
    expect((await jobs.runOnce()).autoRenew).toMatchObject({ SKIPPED_GAVE_UP: 1 });
    const url = `/v1/admin/jobs/renewals/${h.domainId}/retry`;
    expect((await h.app.inject({ method: 'POST', url, headers: { cookie: h.adminCookie }, payload: { tenantId: h.owner.tenantId } })).statusCode).toBe(422);
    const res = await h.app.inject({ method: 'POST', url, headers: { cookie: h.adminCookie }, payload: { tenantId: h.owner.tenantId, reason: 'Customer added a card' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().outcome).toBe('NO_PAYMENT_METHOD');
    const attempts = await h.store.listRecentAutoRenewAttempts(new Date(Date.now() - DAY).toISOString(), 10);
    expect(attempts.length).toBe(2);
    await h.app.close();
  });

  it('lists operations stuck without a registrar answer and rechecks them', async () => {
    const h = await harness();
    const op = (await h.store.listOperations(h.owner.tenantId))[0]!;
    // Pretend a registration was sent and never answered.
    await h.store.updateOperation(op.operationId, op.version, { state: 'REVIEW_REQUIRED', reason: 'Needs a look' });
    const mem = h.store as unknown as { operations: Map<string, { updatedAt: string }> };
    mem.operations.get(op.operationId)!.updatedAt = new Date(Date.now() - 10 * 60_000).toISOString();
    const list = (await h.app.inject({ method: 'GET', url: '/v1/admin/jobs', headers: { cookie: h.supportCookie } })).json();
    expect(list.stuckOperations).toEqual([expect.objectContaining({ operationId: op.operationId, state: 'REVIEW_REQUIRED' })]);
    const re = await h.app.inject({ method: 'POST', url: `/v1/admin/jobs/operations/${op.operationId}/recheck`, headers: { cookie: h.adminCookie } });
    expect(re.json().state).toBe('REVIEW_REQUIRED');
    await h.app.close();
  });
});
