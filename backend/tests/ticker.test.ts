import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { MemoryStore } from '../src/store/memory.js';

async function createUser(app: ReturnType<typeof buildApp>, email: string, enable2fa: boolean) {
  const signup = await app.inject({
    method: 'POST',
    url: '/v1/auth/signup',
    payload: {
      account: { firstName: 'T', lastName: 'U', email, password: 'StrongPassword1!' },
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
  const userId = (verify.json() as { user: { userId: string } }).user.userId;

  await app.inject({
    method: 'POST',
    url: '/v1/auth/signup/complete',
    headers: { cookie },
    payload: enable2fa ? { twoFactorEnabled: true, twoFactorMethod: 'authenticator' } : { twoFactorEnabled: false },
  });
  return { cookie, userId };
}

describe('Site Ticker (Admin + Public API)', () => {
  it('allows admin to toggle/configure ticker with expiry and hides when disabled or expired', async () => {
    const store = new MemoryStore();
    const registrar = new FakeRegistrarAdapter();
    const domains = new DomainService(store, registrar);
    const auth = new AuthService(store, { exposeDevPreviewOtp: true });
    const app = buildApp(domains, auth, { store, registrar });

    const admin = await createUser(app, 'ticker-admin@zoikodomains.com', true);
    await store.updateUser(admin.userId, { role: 'admin', twoFactorEnabled: true, twoFactorMethod: 'authenticator', totpSecret: 'JBSWY3DPEHPK3PXP' });
    const customer = await createUser(app, 'ticker-user@example.com', false);

    // Initially disabled
    const initPublic = await app.inject({ method: 'GET', url: '/v1/ticker' });
    expect(initPublic.statusCode).toBe(200);
    expect(initPublic.json().ticker).toBeNull();

    // Non-admin blocked
    const forbidden = await app.inject({
      method: 'PUT',
      url: '/v1/admin/ticker',
      headers: { cookie: customer.cookie },
      payload: { enabled: true, message: 'Hacked' },
    });
    expect(forbidden.statusCode).toBe(403);

    // Admin enables ticker with future expiry
    const future = new Date(Date.now() + 60 * 60_000).toISOString();
    const putRes = await app.inject({
      method: 'PUT',
      url: '/v1/admin/ticker',
      headers: { cookie: admin.cookie },
      payload: { enabled: true, message: '20% off with SAVE20!', expiresAt: future },
    });
    expect(putRes.statusCode).toBe(200);
    expect(putRes.json().ticker.enabled).toBe(true);

    const activePublic = await app.inject({ method: 'GET', url: '/v1/ticker' });
    expect(activePublic.json().ticker).toMatchObject({
      enabled: true,
      message: '20% off with SAVE20!',
      messages: ['20% off with SAVE20!'],
      expiresAt: future,
    });

    // Multiple ticker messages
    const multiPut = await app.inject({
      method: 'PUT',
      url: '/v1/admin/ticker',
      headers: { cookie: admin.cookie },
      payload: {
        enabled: true,
        messages: ['Message one', 'Message two'],
        expiresAt: future,
      },
    });
    expect(multiPut.statusCode).toBe(200);
    expect(multiPut.json().ticker.messages).toEqual(['Message one', 'Message two']);

    // Expired ticker is hidden from public
    const past = new Date(Date.now() - 60_000).toISOString();
    await app.inject({
      method: 'PUT',
      url: '/v1/admin/ticker',
      headers: { cookie: admin.cookie },
      payload: { enabled: true, message: 'Expired message', expiresAt: past },
    });
    const expiredPublic = await app.inject({ method: 'GET', url: '/v1/ticker' });
    expect(expiredPublic.json().ticker).toBeNull();

    // Admin still sees raw ticker config
    const adminView = await app.inject({
      method: 'GET',
      url: '/v1/admin/ticker',
      headers: { cookie: admin.cookie },
    });
    expect(adminView.statusCode).toBe(200);
    expect(adminView.json().ticker.message).toBe('Expired message');

    // Admin deletes ticker
    const delRes = await app.inject({
      method: 'DELETE',
      url: '/v1/admin/ticker',
      headers: { cookie: admin.cookie },
    });
    expect(delRes.statusCode).toBe(200);
    expect(delRes.json().ticker).toMatchObject({
      enabled: false,
      message: '',
      messages: [],
      expiresAt: null,
    });

    await app.close();
  });
});
