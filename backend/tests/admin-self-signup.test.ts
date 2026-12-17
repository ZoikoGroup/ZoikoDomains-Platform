import { describe, expect, it } from 'vitest';
import { AuthService, hashPassword } from '../src/services/auth-service.js';
import { MemoryStore } from '../src/store/memory.js';

async function setup(domains: string[] | undefined, email: string, emailVerified = true) {
  const store = new MemoryStore();
  await store.createUser({
    tenantId: `t-${email}`,
    email,
    passwordHash: hashPassword('Str0ng!Passw0rd#'),
    displayName: 'U',
    firstName: 'U',
    lastName: 'U',
    emailVerified,
  } as Parameters<MemoryStore['createUser']>[0]);
  const auth = new AuthService(store, { exposeDevPreviewOtp: false, adminSignupDomains: domains });
  return { store, auth };
}

describe('temporary admin sign-up on /admin/signin', () => {
  it('promotes a company-domain account on first admin sign-in (no email code needed)', async () => {
    const { store, auth } = await setup(['zoikodomains.com'], 'boss@zoikodomains.com');
    const res = await auth.loginAdmin({ email: 'boss@zoikodomains.com', password: 'Str0ng!Passw0rd#' });
    expect('user' in res && res.user.role).toBe('admin');
    expect((await store.findUserByEmail('boss@zoikodomains.com'))?.role).toBe('admin');
  });

  it('promotes even an unverified company-domain account (verification is bypassed)', async () => {
    const { store, auth } = await setup(['zoikodomains.com'], 'new@zoikodomains.com', false);
    const res = await auth.loginAdmin({ email: 'new@zoikodomains.com', password: 'Str0ng!Passw0rd#' });
    expect('user' in res && res.user.role).toBe('admin');
    expect((await store.findUserByEmail('new@zoikodomains.com'))?.emailVerified).toBe(true);
  });

  it('never promotes other domains, wrong passwords, or when turned off', async () => {
    const other = await setup(['zoikodomains.com'], 'someone@gmail.com');
    await expect(other.auth.loginAdmin({ email: 'someone@gmail.com', password: 'Str0ng!Passw0rd#' })).rejects.toMatchObject({ code: 'ADMIN_REQUIRED' });

    const wrong = await setup(['zoikodomains.com'], 'x@zoikodomains.com');
    await expect(wrong.auth.loginAdmin({ email: 'x@zoikodomains.com', password: 'nope-nope-nope' })).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect((await wrong.store.findUserByEmail('x@zoikodomains.com'))?.role).not.toBe('admin');

    const off = await setup([], 'y@zoikodomains.com');
    await expect(off.auth.loginAdmin({ email: 'y@zoikodomains.com', password: 'Str0ng!Passw0rd#' })).rejects.toMatchObject({ code: 'ADMIN_REQUIRED' });
  });
});
