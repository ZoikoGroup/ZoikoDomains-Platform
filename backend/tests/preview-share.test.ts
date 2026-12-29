import { describe, expect, it } from 'vitest';
import { MemoryStore } from '../src/store/memory.js';
import { newShareCode, shareExpiry } from '../src/services/preview-share.js';

describe('shared preview links', () => {
  it('makes short, different codes', () => {
    const codes = new Set(Array.from({ length: 200 }, () => newShareCode()));
    expect(codes.size).toBe(200);
    for (const c of codes) expect(c).toMatch(/^[A-Za-z0-9]{10}$/);
  });
  it('expires after 7 days', () => {
    const now = Date.now();
    expect(shareExpiry(now).getTime() - now).toBe(7 * 86_400_000);
  });
  it('opens until it expires, and a new link replaces the old one', async () => {
    const store = new MemoryStore();
    await store.createStarterShareLink('t1', 'p1', 'AAAAAAAAAA', new Date(Date.now() + 60_000));
    expect(await store.getStarterShareLink('AAAAAAAAAA')).toMatchObject({ tenantId: 't1', projectId: 'p1' });
    await store.createStarterShareLink('t1', 'p1', 'BBBBBBBBBB', new Date(Date.now() + 60_000));
    expect(await store.getStarterShareLink('AAAAAAAAAA')).toBeNull();
    expect(await store.getStarterShareLink('BBBBBBBBBB')).not.toBeNull();
    await store.createStarterShareLink('t1', 'p2', 'CCCCCCCCCC', new Date(Date.now() - 1000));
    expect(await store.getStarterShareLink('CCCCCCCCCC')).toBeNull();
  });
});
