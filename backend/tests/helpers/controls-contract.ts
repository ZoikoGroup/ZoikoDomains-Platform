// The same expectations for the in-memory and the Postgres controls store, so they cannot drift apart.
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import type { ZalfieControlsStore } from '../../src/zalfie/controls-store.js';

export function controlsStoreContract(make: () => ZalfieControlsStore): void {
  it('settings: store and read back any value, and a missing one is null', async () => {
    const s = make();
    const key = `k-${randomUUID()}`;
    expect(await s.getSetting(key)).toBeNull();
    await s.setSetting(key, { paused: true, n: 3 }, 'a@x.test');
    expect(await s.getSetting(key)).toEqual({ paused: true, n: 3 });
    await s.setSetting(key, 42, 'a@x.test');
    expect(await s.getSetting(key)).toBe(42);
  });

  it('flags: the same kind and key is recorded once, and can be reviewed or dismissed', async () => {
    const s = make();
    const key = randomUUID();
    const first = await s.addFlag({ kind: 'trial_ip_rate', subject: 'network abc', dedupeKey: key, detail: { n: 11 } });
    const again = await s.addFlag({ kind: 'trial_ip_rate', subject: 'network abc', dedupeKey: key, detail: { n: 99 } });
    expect(first.created).toBe(true);
    expect(again.created).toBe(false);
    expect(again.flag.flagId).toBe(first.flag.flagId);
    expect(again.flag.detail).toEqual({ n: 11 });
    // The same key under another kind is a different thing.
    expect((await s.addFlag({ kind: 'job_cost', subject: 'x', dedupeKey: key, detail: {} })).created).toBe(true);

    expect((await s.listFlags('open', 500)).some((f) => f.flagId === first.flag.flagId)).toBe(true);
    const done = await s.reviewFlag(first.flag.flagId, 'dismissed', 'a@x.test');
    expect(done).toMatchObject({ status: 'dismissed', reviewedBy: 'a@x.test' });
    expect(done!.reviewedAt).not.toBeNull();
    expect((await s.listFlags('open', 500)).some((f) => f.flagId === first.flag.flagId)).toBe(false);
    expect((await s.listFlags('dismissed', 500)).some((f) => f.flagId === first.flag.flagId)).toBe(true);
    expect(await s.reviewFlag(randomUUID(), 'reviewed', 'a@x.test')).toBeNull();
  });

  it('blocks: adding twice returns the first, lookup finds it, removing it frees it', async () => {
    const s = make();
    const value = `bad-${randomUUID().slice(0, 8)}.com`;
    const a = await s.addBlock({ kind: 'domain', value, reason: 'abuse', createdBy: 'a@x.test' });
    const b = await s.addBlock({ kind: 'domain', value, reason: 'again', createdBy: 'b@x.test' });
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.block.reason).toBe('abuse');
    expect(await s.findBlock('domain', value)).toMatchObject({ blockId: a.block.blockId });
    expect(await s.findBlock('ip_hash', value)).toBeNull(); // another kind
    expect(await s.removeBlock(a.block.blockId)).toBe(true);
    expect(await s.removeBlock(a.block.blockId)).toBe(false);
    expect(await s.findBlock('domain', value)).toBeNull();
  });

  it('change requests: only one decision wins, and the requester cannot approve their own', async () => {
    const s = make();
    const r = await s.createRequest({ kind: 'credit_cost', summary: 'Set cost', payload: { units: 50 }, requestedBy: 'a@x.test' });
    expect(r).toMatchObject({ status: 'pending', decidedBy: null });
    await expect(s.decideRequest(r.requestId, 'approved', 'a@x.test', null)).rejects.toThrow();
    expect((await s.getRequest(r.requestId))!.status).toBe('pending');

    // Two different admins at once: exactly one decision is recorded.
    const results = await Promise.all([
      s.decideRequest(r.requestId, 'approved', 'b@x.test', null),
      s.decideRequest(r.requestId, 'rejected', 'c@x.test', 'no'),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const final = (await s.getRequest(r.requestId))!;
    expect(final.status).not.toBe('pending');
    expect(final.decidedBy).toBe(results.find(Boolean)!.decidedBy);
    expect(await s.decideRequest(r.requestId, 'approved', 'd@x.test', null)).toBeNull(); // already decided
    expect((await s.listRequests('pending', 500)).some((x) => x.requestId === r.requestId)).toBe(false);
  });

  it('the requester may reject their own request (withdraw it)', async () => {
    const s = make();
    const r = await s.createRequest({ kind: 'plan', summary: 'x', payload: {}, requestedBy: 'a@x.test' });
    expect(await s.decideRequest(r.requestId, 'rejected', 'a@x.test', 'changed my mind')).toMatchObject({ status: 'rejected' });
  });
}
