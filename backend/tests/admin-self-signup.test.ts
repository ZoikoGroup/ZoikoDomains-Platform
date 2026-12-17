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

describe('admin sign-up page endpoint (adminSelfSignup)', () => {
  function freshAuth(domains: string[] | undefined) {
    const store = new MemoryStore();
    return { store, auth: new AuthService(store, { exposeDevPreviewOtp: false, adminSignupDomains: domains }) };
  }

  it('creates a verified admin account and a session, with no OTP', async () => {
    const { store, auth } = freshAuth(['zoikodomains.com']);
    const res = await auth.adminSelfSignup({ email: 'owner@zoikodomains.com', password: 'Str0ng!Passw0rd#', firstName: 'O', lastName: 'W' });
    expect(res.user.role).toBe('admin');
    expect(res.rawToken).toBeTruthy();
    const saved = await store.findUserByEmail('owner@zoikodomains.com');
    expect(saved?.role).toBe('admin');
    expect(saved?.emailVerified).toBe(true);
    expect(saved?.twoFactorEnabled).toBe(false);
  });

  it('refuses other domains, short passwords, when off, and an existing admin', async () => {
    const other = freshAuth(['zoikodomains.com']);
    await expect(other.auth.adminSelfSignup({ email: 'a@gmail.com', password: 'Str0ng!Passw0rd#', firstName: 'A', lastName: 'B' })).rejects.toMatchObject({ code: 'ADMIN_SIGNUP_CLOSED' });

    const weak = freshAuth(['zoikodomains.com']);
    await expect(weak.auth.adminSelfSignup({ email: 'c@zoikodomains.com', password: 'short', firstName: 'C', lastName: 'D' })).rejects.toMatchObject({ code: 'WEAK_PASSWORD' });

    const off = freshAuth([]);
    await expect(off.auth.adminSelfSignup({ email: 'd@zoikodomains.com', password: 'Str0ng!Passw0rd#', firstName: 'D', lastName: 'E' })).rejects.toMatchObject({ code: 'ADMIN_SIGNUP_CLOSED' });

    const dup = freshAuth(['zoikodomains.com']);
    await dup.auth.adminSelfSignup({ email: 'e@zoikodomains.com', password: 'Str0ng!Passw0rd#', firstName: 'E', lastName: 'F' });
    await expect(dup.auth.adminSelfSignup({ email: 'e@zoikodomains.com', password: 'Str0ng!Passw0rd#', firstName: 'E', lastName: 'F' })).rejects.toMatchObject({ code: 'EMAIL_ALREADY_REGISTERED' });
  });
});
