import { describe, expect, it, vi } from 'vitest';
import { clearSamples, DAY, input, reply, trialHarness } from './helpers/zalfie-harness.js';

// Each call to the AI returns a changed headline so an edit counts as a real change.
const changingProvider = () => {
  let n = 0;
  return async () => (n++ === 0 ? reply() : reply({ headline: `Headline number ${n}`, reply: 'Done.' }));
};

describe('free preview: starting', () => {
  it('starts on the first AI request, gives 45 credits, and charges the full build', async () => {
    const h = await trialHarness();
    const a = await h.owner('start@example.com');
    expect((await h.entitlements.getEffective(a.tenantId, a.domainId)).state).toBe('none');
    const r = await h.generator.generate(a.actor, a.domainId, h.ok(1));
    expect(r).toMatchObject({ source: 'ai', credits: { charged: 43, remaining: 2 } });
    const eff = await h.entitlements.getEffective(a.tenantId, a.domainId);
    expect(eff.state).toBe('trial');
    expect(eff.endsAt).toBe(new Date(new Date('2026-12-23T10:00:00Z').getTime() + 30 * DAY).toISOString());
  });

  it('shows what the free preview includes in the quote, and starts nothing', async () => {
    const h = await trialHarness();
    const a = await h.owner('quote@example.com');
    const q = await h.meter.quote(a.tenantId, a.domainId, false);
    expect(q).toMatchObject({ metered: true, startsTrial: true, maxUnits: 43, balance: { total: 45, trial: 45 } });
    expect((await h.entitlements.getEffective(a.tenantId, a.domainId)).state).toBe('none');
  });

  it('does not start when the price was not confirmed, so a bad request cannot use up a free preview', async () => {
    const h = await trialHarness();
    const a = await h.owner('noconfirm@example.com');
    await expect(h.generator.generate(a.actor, a.domainId, { ...input, idempotencyKey: 'request-key-1' })).rejects.toMatchObject({ code: 'QUOTE_REQUIRED' });
    await expect(h.generator.generate(a.actor, a.domainId, h.ok(2, 5))).rejects.toMatchObject({ code: 'QUOTE_CHANGED' });
    expect((await h.entitlements.getEffective(a.tenantId, a.domainId)).state).toBe('none');
  });

  it('is not charged and does not start when free previews are switched off', async () => {
    const h = await trialHarness({ trials: { enabled: false } });
    const a = await h.owner('off@example.com');
    const r = await h.generator.generate(a.actor, a.domainId, input); // no key and no confirmation needed
    expect(r.credits).toBeUndefined();
    expect((await h.entitlements.getEffective(a.tenantId, a.domainId)).state).toBe('none');
  });

  it('a failed first build costs nothing and leaves the free build available', async () => {
    let call = 0;
    const h = await trialHarness({ provider: async () => (++call === 1 ? null : reply()) });
    const a = await h.owner('retry@example.com');
    const failed = await h.generator.generate(a.actor, a.domainId, h.ok(1));
    expect(failed.source).toBe('template');
    expect(await h.balance(a)).toBe(45);
    const retry = await h.generator.generate(a.actor, a.domainId, h.ok(2));
    expect(retry.credits).toEqual({ charged: 43, remaining: 2 });
  });

  it('gives credits to a preview that was started without them', async () => {
    const h = await trialHarness();
    const a = await h.owner('manual@example.com');
    await h.entitlements.startTrial(a.tenantId, a.domainId);
    expect(await h.balance(a)).toBe(0);
    const r = await h.generator.generate(a.actor, a.domainId, h.ok(1));
    expect(r.credits).toEqual({ charged: 43, remaining: 2 });
  });
});

describe('free preview: one full build and two edits', () => {
  it('allows two AI edits, then stops with a clear message', async () => {
    const h = await trialHarness({ provider: changingProvider() });
    const a = await h.owner('edits@example.com');
    await h.generator.generate(a.actor, a.domainId, h.ok(1));
    expect((await h.generator.generate(a.actor, a.domainId, h.edit(2))).credits).toEqual({ charged: 1, remaining: 1 });
    expect((await h.generator.generate(a.actor, a.domainId, h.edit(3))).credits).toEqual({ charged: 1, remaining: 0 });
    await expect(h.generator.generate(a.actor, a.domainId, h.edit(4))).rejects.toMatchObject({
      status: 403, code: 'ZALFIE_TRIAL_LIMIT', extra: { included: 2 },
    });
  });

  it('does not count an edit that changed nothing or failed', async () => {
    let n = 0;
    const h = await trialHarness({ provider: async () => (++n <= 2 ? reply() : n === 3 ? null : reply({ headline: 'Brand new headline', reply: 'Done.' })) });
    const a = await h.owner('nochange@example.com');
    await h.generator.generate(a.actor, a.domainId, h.ok(1));
    expect((await h.generator.generate(a.actor, a.domainId, h.edit(2))).source).toBe('unchanged'); // same page back
    expect((await h.generator.generate(a.actor, a.domainId, h.edit(3))).source).toBe('unchanged'); // AI down
    expect((await h.generator.generate(a.actor, a.domainId, h.edit(4))).credits).toEqual({ charged: 1, remaining: 1 });
    expect(await h.balance(a)).toBe(1);
  });

  it('does not allow a second full build', async () => {
    const h = await trialHarness();
    const a = await h.owner('rebuild@example.com');
    await h.generator.generate(a.actor, a.domainId, h.ok(1));
    await expect(h.generator.generate(a.actor, a.domainId, h.ok(2))).rejects.toMatchObject({ status: 403, code: 'ZALFIE_TRIAL_LIMIT' });
    expect(await h.balance(a)).toBe(2);
  });

  it('lets only one of six simultaneous first requests build, and grants credits once', async () => {
    const provider = vi.fn(async () => reply());
    const h = await trialHarness({ provider });
    const a = await h.owner('burst@example.com');
    const results = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => h.generator.generate(a.actor, a.domainId, h.ok(100 + i))));
    const built = results.filter((r) => r.status === 'fulfilled' && r.value.source === 'ai');
    expect(built).toHaveLength(1);
    expect(provider).toHaveBeenCalledTimes(1);
    expect(await h.balance(a)).toBe(2); // 45 granted once, 43 charged once
    expect((await h.entitlements.getEffective(a.tenantId, a.domainId)).state).toBe('trial');
  });

  it('does not apply to paid customers', async () => {
    const h = await trialHarness({ provider: changingProvider() });
    const a = await h.owner('paid@example.com');
    await h.paid(a);
    await h.credits.grant({ tenantId: a.tenantId, domainId: a.domainId, kind: 'plan', units: 200, expiresAt: null, grantKey: null });
    await h.generator.generate(a.actor, a.domainId, h.ok(1));
    await h.generator.generate(a.actor, a.domainId, h.ok(2)); // a second full build is fine on a paid plan
    for (let i = 0; i < 4; i++) await h.generator.generate(a.actor, a.domainId, h.edit(10 + i));
    expect(await h.balance(a)).toBe(200 - 43 - 43 - 4);
  });
});

describe('free preview: AI cost cap', () => {
  it('stops AI once the preview has cost its allowance, and counts failed attempts', async () => {
    // A failed AI call still costs the supplier. Three million tokens of cost pushes the preview over a $0.15 cap.
    let n = 0;
    const h = await trialHarness({
      provider: async () => (++n === 1 ? { text: 'not json', inputTokens: 500_000, outputTokens: 500_000 } : reply()),
    });
    const a = await h.owner('cap@example.com');
    const first = await h.generator.generate(a.actor, a.domainId, h.ok(1));
    expect(first.fallbackReason).toBe('BAD_REPLY');
    expect(await h.balance(a)).toBe(45); // the customer paid nothing for it...
    await expect(h.generator.generate(a.actor, a.domainId, h.ok(2))).rejects.toMatchObject({ status: 403, code: 'ZALFIE_TRIAL_BUDGET_REACHED' });
    expect(h.logs.some((l) => /AI cost cap/.test(l))).toBe(true); // ...but we did, and it was counted
  });

  it('lets a preview that stayed under the cap carry on', async () => {
    const h = await trialHarness({ provider: changingProvider() });
    const a = await h.owner('undercap@example.com');
    await h.generator.generate(a.actor, a.domainId, h.ok(1));
    expect((await h.generator.generate(a.actor, a.domainId, h.edit(2))).source).toBe('ai');
  });
});

describe('free preview: expiry', () => {
  it('stops AI after 30 days, keeps the draft, and the credits end with it', async () => {
    const h = await trialHarness();
    const a = await h.owner('expiry@example.com');
    const built = await h.generator.generate(a.actor, a.domainId, h.ok(1));
    h.advance(31 * DAY);
    await expect(h.generator.generate(a.actor, a.domainId, h.edit(2))).rejects.toMatchObject({ status: 403, code: 'ZALFIE_ACCESS_DENIED', extra: { state: 'trial_expired' } });
    expect(await h.balance(a)).toBe(0);
    const page = await h.store.getStarterPage(a.tenantId, a.domainId);
    expect(page!.draft.headline).toBe(built.page.draft.headline);
    // and a second preview cannot be started on the same domain
    expect((await h.entitlements.startTrial(a.tenantId, a.domainId)).created).toBe(false);
  });
});

describe('free preview: abuse limits', () => {
  it('slows down many previews from one network address, without blocking other addresses', async () => {
    const h = await trialHarness({ trials: { startsPerIpPerDay: 2 } });
    const a = await h.owner('ip@example.com');
    const d2 = await h.addDomain(a, 'second-site.com');
    const d3 = await h.addDomain(a, 'third-site.com');
    const ctx = { ip: '198.51.100.7' };
    await h.generator.generate(a.actor, a.domainId, h.ok(1), ctx);
    await h.generator.generate(a.actor, d2, h.ok(2), ctx);
    await expect(h.generator.generate(a.actor, d3, h.ok(3), ctx)).rejects.toMatchObject({ status: 429, code: 'ZALFIE_TRIAL_RATE_LIMITED' });
    expect((await h.entitlements.getEffective(a.tenantId, d3)).state).toBe('none'); // nothing started
    expect((await h.generator.generate(a.actor, d3, h.ok(4), { ip: '198.51.100.8' })).source).toBe('ai');
    h.advance(25 * 60 * 60 * 1000); // a day later the first address may start another
    const d4 = await h.addDomain(a, 'fourth-site.com');
    expect((await h.generator.generate(a.actor, d4, h.ok(5), ctx)).source).toBe('ai');
  });

  it('stores only a hash of the address, never the address', async () => {
    const h = await trialHarness();
    const a = await h.owner('hash@example.com');
    await h.generator.generate(a.actor, a.domainId, h.ok(1), { ip: '203.0.113.99' });
    const trial = (await h.ents.getTrialByDomainName(a.domain))!;
    expect(trial.startIpHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(trial)).not.toContain('203.0.113.99');
  });

  it('does not let the same domain name get a second preview from another account', async () => {
    const h = await trialHarness();
    const a = await h.owner('first@example.com', 'contested.com');
    await h.generator.generate(a.actor, a.domainId, h.ok(1));
    const trial = (await h.ents.getTrialByDomainName('CONTESTED.com'))!;
    const again = await h.ents.startTrial({ domainName: 'contested.com', domainId: 'x', tenantId: 'someone-else', startedAt: new Date().toISOString(), expiresAt: new Date().toISOString() });
    expect(again.created).toBe(false);
    expect(again.trial.trialId).toBe(trial.trialId);
  });
});

describe('free preview: private', () => {
  async function publish(h: Awaited<ReturnType<typeof trialHarness>>, who: { cookie: string; domainId: string }) {
    return h.app.inject({
      method: 'POST', url: `/v1/domains/${who.domainId}/starter-page/publish`, headers: { cookie: who.cookie }, payload: { acceptRules: true },
    });
  }

  it('cannot be published, before or after it starts, or when it has ended', async () => {
    const h = await trialHarness();
    const a = await h.owner('private@example.com');
    const none = await publish(h, a);
    expect(none.statusCode).toBe(403);
    expect(none.json()).toMatchObject({ title: 'ZALFIE_PUBLISH_NOT_ALLOWED', state: 'none' });
    await h.generator.generate(a.actor, a.domainId, h.ok(1));
    expect((await publish(h, a)).json()).toMatchObject({ title: 'ZALFIE_PUBLISH_NOT_ALLOWED', state: 'trial' });
    h.advance(31 * DAY);
    expect((await publish(h, a)).json()).toMatchObject({ title: 'ZALFIE_PUBLISH_NOT_ALLOWED', state: 'trial_expired' });
    const restore = await h.app.inject({ method: 'POST', url: `/v1/domains/${a.domainId}/starter-page/restore-previous`, headers: { cookie: a.cookie }, payload: {} });
    expect(restore.json()).toMatchObject({ title: 'ZALFIE_PUBLISH_NOT_ALLOWED' });
    const draft = await h.store.getStarterPage(a.tenantId, a.domainId);
    expect(draft!.published).toBeNull();
  });

  it('can be published once the customer has a paid plan, and by sites that were free before charging', async () => {
    const h = await trialHarness();
    const a = await h.owner('paying@example.com');
    await h.generator.generate(a.actor, a.domainId, h.ok(1));
    await clearSamples(h, a);
    await h.paid(a);
    const res = await publish(h, a);
    expect(res.statusCode).toBe(200);
    expect((await h.store.getStarterPage(a.tenantId, a.domainId))!.published).not.toBeNull();

    const b = await h.owner('old@example.com');
    await h.store.saveStarterDraft(b.tenantId, b.domainId, (await h.store.getStarterPage(a.tenantId, a.domainId))!.draft);
    await h.paid(b, { source: 'legacy_free', term: 'none', periodStart: null, periodEnd: null });
    expect((await publish(h, b)).statusCode).toBe(200);
  });

  it('can still be edited by hand, previewed, and discarded', async () => {
    const h = await trialHarness();
    const a = await h.owner('manual@example.com');
    const built = await h.generator.generate(a.actor, a.domainId, h.ok(1));
    const save = await h.app.inject({
      method: 'PUT', url: `/v1/domains/${a.domainId}/starter-page`, headers: { cookie: a.cookie }, payload: { ...built.page.draft, headline: 'Edited by hand' },
    });
    expect(save.statusCode).toBe(200);
    expect((await h.app.inject({ method: 'GET', url: `/v1/domains/${a.domainId}/starter-page`, headers: { cookie: a.cookie } })).statusCode).toBe(200);
  });

  it('is not restricted at all when the publish gate is not switched on', async () => {
    const h = await trialHarness({ publishGate: false });
    const a = await h.owner('nogate@example.com');
    await h.generator.generate(a.actor, a.domainId, h.ok(1));
    await clearSamples(h, a);
    expect((await publish(h, a)).statusCode).toBe(200);
  });
});
