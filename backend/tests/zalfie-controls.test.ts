// Stage 7: the free-preview safety switch, abuse flags and blocks, the second-approver rule,
// credit-cost changes, draft clean-up, chargebacks and Finance reports.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MemoryZalfieControlsStore } from '../src/zalfie/controls-store.js';
import { controlsStoreContract } from './helpers/controls-contract.js';
import { DAY, trialHarness } from './helpers/zalfie-harness.js';

describe('Zalfie controls store (memory)', () => {
  controlsStoreContract(() => new MemoryZalfieControlsStore());
});

const ipHash = (ip: string) => createHash('sha256').update(`zalfie-trial:${ip}`).digest('hex');

describe('free-preview pause', () => {
  it('stops new previews but lets running ones keep working, and starting again restores it', async () => {
    const h = await trialHarness({ controls: true });
    const running = await h.owner('running@example.com');
    await h.generator.generate(running.actor, running.domainId, h.ok(1)); // preview starts and builds

    await h.controls!.setPaused(true, 'admin@zoiko.test', 'testing');
    const fresh = await h.owner('fresh@example.com');
    await expect(h.generator.generate(fresh.actor, fresh.domainId, h.ok(2))).rejects.toMatchObject({ status: 503, code: 'ZALFIE_TRIALS_PAUSED' });
    // No preview was started and nothing was charged.
    expect((await h.entitlements.getEffective(fresh.tenantId, fresh.domainId)).state).toBe('none');
    expect(await h.balance(fresh)).toBe(0);
    // The running preview can still edit.
    await expect(h.generator.generate(running.actor, running.domainId, h.edit(3))).resolves.toBeDefined();

    // The quote says so, so the page can show a clear message instead of a dead button.
    const quote = await h.meter.quote(fresh.tenantId, fresh.domainId, false);
    expect(quote).toMatchObject({ startsTrial: true, canGenerate: false, trialsPaused: true });

    await h.controls!.setPaused(false, 'admin@zoiko.test', null);
    await expect(h.generator.generate(fresh.actor, fresh.domainId, h.ok(4))).resolves.toBeDefined();
  });

  it('a paid site is never stopped by the pause', async () => {
    const h = await trialHarness({ controls: true });
    const a = await h.owner('paid@example.com');
    await h.paid(a);
    await h.controls!.setPaused(true, 'admin@zoiko.test', null);
    expect((await h.meter.quote(a.tenantId, a.domainId, false)).canGenerate).toBe(true);
  });

  it('pauses itself when the day\'s free-preview spend passes the limit, tells the admins once, and stays paused', async () => {
    const h = await trialHarness({ controls: true });
    const a = await h.owner('spender@example.com');
    await h.generator.generate(a.actor, a.domainId, h.ok(1));
    await h.controls!.setDailyLimitMicros(1000, 'admin@zoiko.test');

    const first = await h.controls!.checkSpend();
    expect(first.autoPaused).toBe(true);
    expect(first.spentTodayMicros).toBeGreaterThan(1000);
    const state = await h.controls!.getState();
    expect(state).toMatchObject({ paused: true, auto: true, pausedBy: 'system' });
    expect(state.reason).toMatch(/daily limit/);
    expect(h.alerts).toHaveLength(1);
    expect(h.alerts[0]!.subject).toMatch(/paused automatically/);
    expect((await h.controls!.listFlags('open')).filter((f) => f.kind === 'trial_spend')).toHaveLength(1);

    expect((await h.controls!.checkSpend()).autoPaused).toBe(false); // already paused: no second alert
    expect(h.alerts).toHaveLength(1);

    // The next day the spend count starts again, but an admin must turn previews back on.
    h.advance(DAY);
    expect((await h.controls!.getState()).spentTodayMicros).toBe(0);
    expect((await h.controls!.getState()).paused).toBe(true);
    await h.controls!.setPaused(false, 'admin@zoiko.test', null);
    expect(await h.controls!.isPaused()).toBe(false);
  });

  it('counts only free-preview spend, not what paying customers cost', async () => {
    const h = await trialHarness({ controls: true });
    const a = await h.owner('payer@example.com');
    await h.paid(a);
    await h.credits.grant({ tenantId: a.tenantId, domainId: a.domainId, kind: 'plan', units: 100, expiresAt: null, grantKey: 'g1' });
    await h.generator.generate(a.actor, a.domainId, h.ok(1));
    expect((await h.controls!.getState()).spentTodayMicros).toBe(0);
    await h.controls!.setDailyLimitMicros(1, 'admin@zoiko.test');
    expect((await h.controls!.checkSpend()).autoPaused).toBe(false);
  });

  it('rejects a daily limit that is not a positive amount', async () => {
    const h = await trialHarness({ controls: true });
    for (const bad of [0, -5, 1.5, Number.NaN]) {
      await expect(h.controls!.setDailyLimitMicros(bad, 'a@x.test')).rejects.toMatchObject({ status: 422 });
    }
  });
});

describe('abuse flags and blocks', () => {
  it('too many previews from one network: refused, flagged once, and the admin can block that network', async () => {
    const h = await trialHarness({ controls: true, trials: { startsPerIpPerDay: 1 } });
    const a = await h.owner('one@example.com');
    const b = await h.owner('two@example.com');
    await h.generator.generate(a.actor, a.domainId, h.ok(1), { ip: '198.51.100.7' });
    await expect(h.generator.generate(b.actor, b.domainId, h.ok(2), { ip: '198.51.100.7' })).rejects.toMatchObject({ status: 429, code: 'ZALFIE_TRIAL_RATE_LIMITED' });
    await expect(h.generator.generate(b.actor, b.domainId, h.ok(3), { ip: '198.51.100.7' })).rejects.toMatchObject({ status: 429 });

    const flags = (await h.controls!.listFlags('open')).filter((f) => f.kind === 'trial_ip_rate');
    expect(flags).toHaveLength(1); // two refusals the same day, one flag
    expect(flags[0]!.detail.ipHash).toBe(ipHash('198.51.100.7'));
    expect(JSON.stringify(flags[0])).not.toContain('198.51.100.7'); // the address itself is never stored

    // Blocking that network refuses even a fresh start from it, and records the attempt.
    const c = await h.owner('three@example.com');
    await h.controls!.addBlock('ip_hash', flags[0]!.detail.ipHash as string, 'abuse', 'admin@zoiko.test');
    await expect(h.generator.generate(c.actor, c.domainId, h.ok(4), { ip: '198.51.100.7' })).rejects.toMatchObject({ status: 403, code: 'ZALFIE_TRIAL_BLOCKED' });
    expect((await h.controls!.listFlags('open')).some((f) => f.kind === 'blocked_attempt')).toBe(true);
    // Someone else is not affected.
    await expect(h.generator.generate(c.actor, c.domainId, h.ok(5), { ip: '198.51.100.8' })).resolves.toBeDefined();
  });

  it('a blocked domain name cannot start a preview, whoever owns it, and unblocking lets it', async () => {
    const h = await trialHarness({ controls: true });
    const a = await h.owner('owner@example.com', 'spam-site.com');
    const { block } = await h.controls!.addBlock('domain', 'SPAM-Site.com', 'phishing', 'admin@zoiko.test');
    expect(block.value).toBe('spam-site.com');
    await expect(h.generator.generate(a.actor, a.domainId, h.ok(1))).rejects.toMatchObject({ status: 403, code: 'ZALFIE_TRIAL_BLOCKED' });
    expect((await h.entitlements.getEffective(a.tenantId, a.domainId)).state).toBe('none');
    await h.controls!.removeBlock(block.blockId);
    await expect(h.generator.generate(a.actor, a.domainId, h.ok(2))).resolves.toBeDefined();
  });

  it('a block does not touch a site that already has its preview or a plan', async () => {
    const h = await trialHarness({ controls: true });
    const a = await h.owner('owner@example.com', 'later-blocked.com');
    await h.generator.generate(a.actor, a.domainId, h.ok(1));
    await h.controls!.addBlock('domain', 'later-blocked.com', 'x', 'admin@zoiko.test');
    await expect(h.generator.generate(a.actor, a.domainId, h.edit(2))).resolves.toBeDefined();
  });

  it('blocks validate their input', async () => {
    const h = await trialHarness({ controls: true });
    await expect(h.controls!.addBlock('domain', '  ', 'r', 'a')).rejects.toMatchObject({ status: 422 });
    await expect(h.controls!.addBlock('domain', 'x.com', ' ', 'a')).rejects.toMatchObject({ status: 422 });
    await expect(h.controls!.removeBlock('00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ status: 404 });
  });

  it('reaching the per-preview cost cap is flagged once per site', async () => {
    const h = await trialHarness({ controls: true, trials: { costCapMicros: 1 } });
    const a = await h.owner('cap@example.com');
    await h.generator.generate(a.actor, a.domainId, h.ok(1)); // allowed: nothing spent yet
    await expect(h.generator.generate(a.actor, a.domainId, h.edit(2))).rejects.toMatchObject({ code: 'ZALFIE_TRIAL_BUDGET_REACHED' });
    await expect(h.generator.generate(a.actor, a.domainId, h.edit(3))).rejects.toMatchObject({ code: 'ZALFIE_TRIAL_BUDGET_REACHED' });
    const flags = (await h.controls!.listFlags('open')).filter((f) => f.kind === 'trial_budget');
    expect(flags).toHaveLength(1);
    expect(flags[0]!.detail).toMatchObject({ domainId: a.domainId, capMicros: 1 });
  });

  it('an unusually expensive AI job is flagged and still recorded', async () => {
    const h2 = await trialHarness({ controls: { jobCostAlertMicros: 1000 } });
    const a = await h2.owner('costly@example.com');
    await h2.generator.generate(a.actor, a.domainId, h2.ok(1));
    const flags = (await h2.controls!.listFlags('open')).filter((f) => f.kind === 'job_cost');
    expect(flags).toHaveLength(1);
    expect(flags[0]!.detail.vendorCostMicros).toBeGreaterThan(1000);
    expect(await h2.credits.getVendorCostMicros(a.tenantId, a.domainId)).toBeGreaterThan(1000);
  });

  it('a failing flag store never breaks the customer\'s request', async () => {
    const h = await trialHarness({ controls: true, trials: { startsPerIpPerDay: 1 } });
    h.controlsStore.addFlag = async () => { throw new Error('database down'); };
    const a = await h.owner('one@example.com');
    const b = await h.owner('two@example.com');
    await h.generator.generate(a.actor, a.domainId, h.ok(1), { ip: '198.51.100.7' });
    await expect(h.generator.generate(b.actor, b.domainId, h.ok(2), { ip: '198.51.100.7' })).rejects.toMatchObject({ status: 429 }); // the real answer, not a 500
    expect(h.logs.some((l) => /could not record/.test(l))).toBe(true);
  });
});

describe('second approver', () => {
  const costChange = { action: 'standard_edit', units: 2, description: 'Edit', status: 'approved' as const };

  it('is not required before sales are live', async () => {
    const h = await trialHarness({ controls: true });
    expect(h.controls!.requiresApproval()).toBe(false);
  });

  it('a different admin must approve, then the change is applied under their name', async () => {
    const h = await trialHarness({ controls: { paid: true } });
    expect(h.controls!.requiresApproval()).toBe(true);
    const req = await h.controls!.submitChange('credit_cost', 'Edit costs 2', costChange, 'finance@zoiko.test');
    expect(req.status).toBe('pending');
    expect(h.alerts.some((a) => /waiting for approval/.test(a.subject))).toBe(true);
    // Nothing changes while it waits.
    expect((await h.catalogStore.listCreditCosts()).find((c) => c.action === 'standard_edit')!.units).toBe(1);

    await expect(h.controls!.approveChange(req.requestId, 'finance@zoiko.test')).rejects.toMatchObject({ status: 403, code: 'ZALFIE_SELF_APPROVAL' });
    expect((await h.catalogStore.listCreditCosts()).find((c) => c.action === 'standard_edit')!.units).toBe(1);

    const done = await h.controls!.approveChange(req.requestId, 'boss@zoiko.test');
    expect(done).toMatchObject({ status: 'approved', decidedBy: 'boss@zoiko.test', requestedBy: 'finance@zoiko.test' });
    const row = (await h.catalogStore.listCreditCosts()).find((c) => c.action === 'standard_edit')!;
    expect(row).toMatchObject({ units: 2, updatedBy: 'boss@zoiko.test' });

    await expect(h.controls!.approveChange(req.requestId, 'third@zoiko.test')).rejects.toMatchObject({ status: 409, code: 'ZALFIE_REQUEST_DECIDED' });
  });

  it('a rejected change is never applied, and cannot be approved afterwards', async () => {
    const h = await trialHarness({ controls: { paid: true } });
    const req = await h.controls!.submitChange('credit_cost', 'x', costChange, 'a@zoiko.test');
    const r = await h.controls!.rejectChange(req.requestId, 'b@zoiko.test', 'too high');
    expect(r).toMatchObject({ status: 'rejected', decisionNote: 'too high' });
    await expect(h.controls!.approveChange(req.requestId, 'c@zoiko.test')).rejects.toMatchObject({ status: 409 });
    expect((await h.catalogStore.listCreditCosts()).find((c) => c.action === 'standard_edit')!.units).toBe(1);
  });

  it('a change that is no longer valid stays waiting and shows the reason', async () => {
    const h = await trialHarness({ controls: { paid: true } });
    const req = await h.controls!.submitChange('credit_cost', 'bad', { ...costChange, units: 0 }, 'a@zoiko.test');
    await expect(h.controls!.approveChange(req.requestId, 'b@zoiko.test')).rejects.toBeDefined();
    expect((await h.controls!.listChanges('pending')).some((r) => r.requestId === req.requestId)).toBe(true);
  });

  it('a new price applies to the next quote', async () => {
    const h = await trialHarness({ controls: { paid: true } });
    const a = await h.owner('q@example.com');
    await h.paid(a);
    const before = await h.meter.quote(a.tenantId, a.domainId, true);
    const req = await h.controls!.submitChange('credit_cost', 'Edit costs 3', { ...costChange, units: 3 }, 'a@zoiko.test');
    await h.controls!.approveChange(req.requestId, 'b@zoiko.test');
    expect((await h.meter.quote(a.tenantId, a.domainId, true)).maxUnits).toBe(before.maxUnits + 2);
  });

  it('a plan can be put on sale only through approval', async () => {
    const h = await trialHarness({ controls: { paid: true } });
    const plan = {
      sku: 'site', version: 900, market: 'US', currency: 'USD', term: 'monthly', priceMinor: 1999, monthlyEquivalentMinor: 1999, taxClass: 'digital_service',
      releaseGate: 'R2', unitsPerMonth: 40, setupGenerations: 1, siteLimit: 1, hostingQuota: {}, features: ['a'], status: 'active', effectiveFrom: null, effectiveTo: null,
    };
    const req = await h.controls!.submitChange('plan', 'Site v900 active', plan, 'a@zoiko.test');
    expect((await h.catalogStore.listPlans()).some((p) => p.version === 900)).toBe(false);
    await h.controls!.approveChange(req.requestId, 'b@zoiko.test');
    const saved = (await h.catalogStore.listPlans()).find((p) => p.version === 900)!;
    expect(saved).toMatchObject({ status: 'active', approvedBy: 'b@zoiko.test', priceMinor: 1999 });
  });
});

describe('draft clean-up', () => {
  it('deletes the draft of an expired, never-bought preview after the retention time, once', async () => {
    const h = await trialHarness({ controls: { purgeAfterDays: 90 } });
    const gone = await h.owner('gone@example.com');
    const bought = await h.owner('bought@example.com');
    await h.generator.generate(gone.actor, gone.domainId, h.ok(1));
    await h.generator.generate(bought.actor, bought.domainId, h.ok(2));
    await h.paid(bought); // this site later bought a plan

    h.advance(30 * DAY + DAY); // preview over
    expect(await h.controls!.purgeExpiredDrafts()).toBe(0); // inside the retention time
    expect(await h.store.getStarterPage(gone.tenantId, gone.domainId)).not.toBeNull();

    h.advance(90 * DAY);
    expect(await h.controls!.purgeExpiredDrafts()).toBe(1);
    expect(await h.store.getStarterPage(gone.tenantId, gone.domainId)).toBeNull();
    expect(await h.store.getStarterPage(bought.tenantId, bought.domainId)).not.toBeNull();
    expect(await h.controls!.purgeExpiredDrafts()).toBe(0); // nothing left to do
    expect((await h.ents.getTrialByDomainName(gone.domain))!.draftPurgedAt).not.toBeNull();
  });

  it('does nothing when retention is off', async () => {
    const h = await trialHarness({ controls: { purgeAfterDays: 0 } });
    const a = await h.owner('keep@example.com');
    await h.generator.generate(a.actor, a.domainId, h.ok(1));
    h.advance(1000 * DAY);
    expect(await h.controls!.purgeExpiredDrafts()).toBe(0);
    expect(await h.store.getStarterPage(a.tenantId, a.domainId)).not.toBeNull();
  });

  it('runMaintenance does the spend check and the clean-up together', async () => {
    const h = await trialHarness({ controls: { purgeAfterDays: 10 } });
    const a = await h.owner('m@example.com');
    await h.generator.generate(a.actor, a.domainId, h.ok(1));
    h.advance(45 * DAY);
    expect(await h.controls!.runMaintenance()).toMatchObject({ autoPaused: false, draftsDeleted: 1 });
  });
});
