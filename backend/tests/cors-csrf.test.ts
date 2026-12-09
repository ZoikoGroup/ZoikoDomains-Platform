import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { MemoryStore } from '../src/store/memory.js';

const APP = 'https://app.zoikodomains.com';

function setup() {
  const store = new MemoryStore();
  const app = buildApp(new DomainService(store, new FakeRegistrarAdapter()), new AuthService(store, { exposeDevPreviewOtp: true }), {
    store,
    allowedOrigins: [APP],
  });
  return app;
}

describe('CORS and cross-site request protection', () => {
  it('grants CORS with credentials only to the web app origin', async () => {
    const app = setup();
    const ok = await app.inject({ method: 'GET', url: '/v1/auth/me', headers: { origin: APP } });
    expect(ok.headers['access-control-allow-origin']).toBe(APP);
    expect(ok.headers['access-control-allow-credentials']).toBe('true');

    const evil = await app.inject({ method: 'GET', url: '/v1/auth/me', headers: { origin: 'https://evil.example' } });
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
    expect(evil.headers['access-control-allow-credentials']).toBeUndefined();

    const preflight = await app.inject({ method: 'OPTIONS', url: '/v1/domains', headers: { origin: 'https://evil.example' } });
    expect(preflight.statusCode).toBe(204);
    expect(preflight.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('refuses writes from other sites but allows the app, server-to-server calls and Stripe webhooks', async () => {
    const app = setup();
    const body = { email: 'x@example.com', password: 'whatever-123' };
    const evil = await app.inject({ method: 'POST', url: '/v1/auth/login', headers: { origin: 'https://evil.example' }, payload: body });
    expect(evil.statusCode).toBe(403);
    expect(evil.json().title).toBe('ORIGIN_NOT_ALLOWED');

    const sibling = await app.inject({ method: 'POST', url: '/v1/auth/login', headers: { origin: 'https://parked.zoikodomains.com' }, payload: body });
    expect(sibling.statusCode).toBe(403);

    const fromApp = await app.inject({ method: 'POST', url: '/v1/auth/login', headers: { origin: APP }, payload: body });
    expect(fromApp.statusCode).not.toBe(403);
    const noOrigin = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: body });
    expect(noOrigin.statusCode).not.toBe(403);

    const webhook = await app.inject({
      method: 'POST', url: '/v1/webhooks/stripe', headers: { origin: 'https://evil.example', 'stripe-signature': 'x', 'content-type': 'application/json' },
      payload: '{}',
    });
    expect(webhook.json().title).not.toBe('ORIGIN_NOT_ALLOWED');
  });
});
