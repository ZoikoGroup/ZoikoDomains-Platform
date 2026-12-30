import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { AuthService } from '../src/services/auth-service.js';
import { MemoryStore } from '../src/store/memory.js';

const hash = (t: string) => createHash('sha256').update(t).digest('hex');

describe('staying signed in while using the site', () => {
  async function setup(remember: boolean, remainingMs: number) {
    const store = new MemoryStore();
    const auth = new AuthService(store, { exposeDevPreviewOtp: false });
    const user = await store.createUser({
      email: 'keep@example.com', passwordHash: 'x', displayName: 'Keep', emailVerified: true,
    } as Parameters<MemoryStore['createUser']>[0]);
    const raw = `tok-${remember}-${remainingMs}`;
    await store.createSession(user.userId, hash(raw), new Date(Date.now() + remainingMs).toISOString());
    return { store, auth, raw };
  }
  const H = 3600_000;

  it('moves a one-day session forward once an hour of it is used up', async () => {
    const { store, auth, raw } = await setup(false, 20 * H);
    expect(await auth.renewSession(raw)).toEqual({ maxAgeSec: 24 * 3600 });
    const s = await store.findSessionByTokenHash(hash(raw));
    expect(Date.parse(s!.expiresAt) - Date.now()).toBeGreaterThan(23.9 * H);
  });

  it('keeps 30 days for a remembered session', async () => {
    const { auth, raw } = await setup(true, 25 * 24 * H);
    expect(await auth.renewSession(raw)).toEqual({ maxAgeSec: 30 * 24 * 3600 });
  });

  it('does not write on every request', async () => {
    const { auth, raw } = await setup(false, 23.8 * H);
    expect(await auth.renewSession(raw)).toBeNull();
  });

  it('never brings back a session that ended or was signed out', async () => {
    const { auth, raw } = await setup(false, 5 * H);
    await auth.revokeSession(raw);
    expect(await auth.renewSession(raw)).toBeNull();
    expect(await auth.getSessionUser(raw)).toBeNull();
    const gone = await setup(false, -H);
    expect(await gone.auth.renewSession(gone.raw)).toBeNull();
  });
});
