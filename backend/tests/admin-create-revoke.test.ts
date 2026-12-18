import { describe, expect, it } from 'vitest';
import { AuthService, hashPassword } from '../src/services/auth-service.js';
import { MemoryStore } from '../src/store/memory.js';

function freshAuth() {
  const store = new MemoryStore();
  return { store, auth: new AuthService(store, { exposeDevPreviewOtp: false }) };
}

describe('admin management: create from the panel', () => {
  it('creates a verified admin with the requested role, no session, and lets them sign in', async () => {
    const { store, auth } = freshAuth();
    const created = await auth.createAdminAccount({
      email: 'ops@zoikodomains.com',
      password: 'Str0ng!Passw0rd#',
      firstName: 'Ops',
      lastName: 'One',
      adminRole: 'support',
    });
    expect(created.role).toBe('admin');
    expect(created.adminRole).toBe('support');

    const saved = await store.findUserByEmail('ops@zoikodomains.com');
    expect(saved?.role).toBe('admin');
    expect(saved?.emailVerified).toBe(true);
    expect(saved?.adminRole).toBe('support');

    // The new admin authenticates with the password they were given, but admin login now
    // ALWAYS requires a second factor (TOTP if enrolled, otherwise a one-time email code) —
    // a password alone is never enough for an admin session.
    const res = await auth.loginAdmin({ email: 'ops@zoikodomains.com', password: 'Str0ng!Passw0rd#' });
    expect('requiresTwoFactor' in res && res.requiresTwoFactor).toBe(true);
  });

  it('defaults a new admin to the chosen role, not super_admin', async () => {
    const { store, auth } = freshAuth();
    await auth.createAdminAccount({ email: 'fin@zoikodomains.com', password: 'Str0ng!Passw0rd#', firstName: 'Fin', lastName: 'Two', adminRole: 'finance' });
    expect((await store.findUserByEmail('fin@zoikodomains.com'))?.adminRole).toBe('finance');
  });

  it('promotes an existing customer account instead of duplicating it', async () => {
    const { store, auth } = freshAuth();
    await store.createUser({
      tenantId: 't-cust',
      email: 'cust@example.com',
      passwordHash: hashPassword('old-password-123'),
      displayName: 'Cust',
      firstName: 'Cust',
      lastName: 'Omer',
      emailVerified: true,
    } as Parameters<MemoryStore['createUser']>[0]);
    const created = await auth.createAdminAccount({ email: 'cust@example.com', password: 'Str0ng!Passw0rd#', firstName: 'Cust', lastName: 'Omer', adminRole: 'support' });
    expect(created.role).toBe('admin');
    expect((await store.listAdminUsers()).filter((u) => u.email === 'cust@example.com')).toHaveLength(1);
  });

  it('refuses short passwords and an account that is already an admin', async () => {
    const { auth } = freshAuth();
    await expect(
      auth.createAdminAccount({ email: 'weak@zoikodomains.com', password: 'short', firstName: 'W', lastName: 'K', adminRole: 'support' }),
    ).rejects.toMatchObject({ code: 'WEAK_PASSWORD' });

    await auth.createAdminAccount({ email: 'dup@zoikodomains.com', password: 'Str0ng!Passw0rd#', firstName: 'D', lastName: 'P', adminRole: 'support' });
    await expect(
      auth.createAdminAccount({ email: 'dup@zoikodomains.com', password: 'Str0ng!Passw0rd#', firstName: 'D', lastName: 'P', adminRole: 'finance' }),
    ).rejects.toMatchObject({ code: 'ALREADY_ADMIN' });
  });
});

describe('admin management: revoke', () => {
  it('turns an admin back into a customer, clears the role, and blocks admin sign-in', async () => {
    const { store, auth } = freshAuth();
    const created = await auth.createAdminAccount({ email: 'gone@zoikodomains.com', password: 'Str0ng!Passw0rd#', firstName: 'G', lastName: 'One', adminRole: 'support' });

    await auth.revokeAdminAccount(created.userId);

    const after = await store.findUserById(created.userId);
    expect(after?.role).toBe('customer');
    expect(after?.adminRole).toBeUndefined();
    // Can no longer sign in at the admin console.
    await expect(auth.loginAdmin({ email: 'gone@zoikodomains.com', password: 'Str0ng!Passw0rd#' })).rejects.toMatchObject({ code: 'ADMIN_REQUIRED' });
  });
});

describe('admin sign-in no longer self-promotes', () => {
  it('a correct password on a company domain does NOT become an admin', async () => {
    const { store, auth } = freshAuth();
    await store.createUser({
      tenantId: 't-boss',
      email: 'boss@zoikodomains.com',
      passwordHash: hashPassword('Str0ng!Passw0rd#'),
      displayName: 'Boss',
      firstName: 'Boss',
      lastName: 'Man',
      emailVerified: true,
    } as Parameters<MemoryStore['createUser']>[0]);
    await expect(auth.loginAdmin({ email: 'boss@zoikodomains.com', password: 'Str0ng!Passw0rd#' })).rejects.toMatchObject({ code: 'ADMIN_REQUIRED' });
    expect((await store.findUserByEmail('boss@zoikodomains.com'))?.role).toBe('customer');
  });
});
