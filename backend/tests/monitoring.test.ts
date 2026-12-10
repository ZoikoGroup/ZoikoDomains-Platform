import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { EmailService, type EmailSendPayload, type EmailTransport } from '../src/services/email-service.js';
import { MonitoringService } from '../src/services/monitoring-service.js';
import { MemoryStore } from '../src/store/memory.js';

class CaptureTransport implements EmailTransport {
  readonly sent: EmailSendPayload[] = [];
  async send(payload: EmailSendPayload) {
    this.sent.push(payload);
    return { id: `msg_${this.sent.length}` };
  }
}

async function createSessionUser(app: ReturnType<typeof buildApp>, email: string, enable2fa: boolean) {
  const signup = await app.inject({
    method: 'POST',
    url: '/v1/auth/signup',
    payload: {
      account: { firstName: 'Mon', lastName: 'Tester', email, password: 'StrongPassword1!' },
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

describe('Uptime Monitoring & Error Alerts', () => {
  it('detects DB/Web outages, sends deduplicated webhook/email alerts, and recovers', async () => {
    const store = new MemoryStore();
    const transport = new CaptureTransport();
    const emailService = new EmailService(store, {
      from: 'Zoiko Domains <no-reply@zoikodomains.com>',
      replyTo: 'support@zoikodomains.com',
      appUrl: 'http://localhost:3001',
      transport,
    });

    let dbHealthy = false;
    let webHealthy = true;
    const webhookCalls: Array<{ url: string; body: string }> = [];

    const monitoring = new MonitoringService(
      {
        checkDb: async () => {
          if (!dbHealthy) throw new Error('ECONNREFUSED postgres');
        },
        checkWeb: async () => ({ ok: webHealthy, status: webHealthy ? 200 : 502 }),
        checkRegistrar: async () => ({ connected: true }),
        emailService,
      },
      {
        alertWebhookUrl: 'https://hooks.example.test/alerts',
        alertEmail: 'ops@zoikodomains.com',
        cooldownMs: 60_000,
        fetchFn: (async (url, init) => {
          webhookCalls.push({ url: String(url), body: String(init?.body ?? '') });
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }) as typeof fetch,
      },
    );

    const first = await monitoring.runUptimeChecks();
    expect(first.find((c) => c.id === 'database')?.status).toBe('outage');
    expect(monitoring.getSnapshot().overall).toBe('outage');
    expect(webhookCalls).toHaveLength(1);
    expect(webhookCalls[0]!.body).toContain('PostgreSQL Database');
    expect(transport.sent.some((m) => m.to === 'ops@zoikodomains.com')).toBe(true);

    // Repeated failing probe does not spam while status is unchanged.
    await monitoring.runUptimeChecks();
    expect(webhookCalls).toHaveLength(1);

    // Recovery sends a recovery notification.
    dbHealthy = true;
    await monitoring.runUptimeChecks();
    expect(monitoring.getSnapshot().overall).toBe('operational');
    expect(webhookCalls).toHaveLength(2);
    expect(webhookCalls[1]!.body).toContain('RECOVERED');
  });

  it('captures backend 500s, frontend client errors, readiness checks, and enforces admin RBAC', async () => {
    const store = new MemoryStore();
    const monitoring = new MonitoringService({
      checkDb: async () => undefined,
      checkWeb: async () => ({ ok: true, status: 200 }),
    });
    const app = buildApp(
      new DomainService(store, new FakeRegistrarAdapter()),
      new AuthService(store, { exposeDevPreviewOtp: true }),
      { store, monitoringService: monitoring },
    );

    // Add a test route that throws an unexpected 500.
    app.get('/v1/test-crash', async () => {
      throw new Error('Unexpected database timeout');
    });

    const readyRes = await app.inject({ method: 'GET', url: '/v1/health/ready' });
    expect(readyRes.statusCode).toBe(200);
    expect(readyRes.json()).toEqual({ status: 'ready', db: 'ok' });

    const crashRes = await app.inject({ method: 'GET', url: '/v1/test-crash' });
    expect(crashRes.statusCode).toBe(500);

    const clientRes = await app.inject({
      method: 'POST',
      url: '/v1/monitoring/client-errors',
      payload: { route: '/checkout', message: 'Cannot read properties of undefined' },
    });
    expect(clientRes.statusCode).toBe(202);

    // Unauthenticated & non-admin blocked from /v1/admin/monitoring.
    expect((await app.inject({ method: 'GET', url: '/v1/admin/monitoring' })).statusCode).toBe(401);
    const cust = await createSessionUser(app, 'mon-cust@example.com', false);
    expect(
      (await app.inject({ method: 'GET', url: '/v1/admin/monitoring', headers: { cookie: cust.cookie } })).statusCode,
    ).toBe(403);

    // 2FA-verified admin sees both errors, runs a probe, and resolves an error.
    const admin = await createSessionUser(app, 'mon-admin@zoikodomains.com', true);
    await store.updateUser(admin.userId, {
      role: 'admin',
      twoFactorEnabled: true,
      twoFactorMethod: 'authenticator',
      totpSecret: 'JBSWY3DPEHPK3PXP',
    });

    const probeRes = await app.inject({
      method: 'POST',
      url: '/v1/admin/monitoring/probe',
      headers: { cookie: admin.cookie },
    });
    expect(probeRes.statusCode).toBe(200);
    const snap = probeRes.json() as {
      overall: string;
      errors: Array<{ errorId: string; source: string; message: string; resolved: boolean }>;
    };
    expect(snap.overall).toBe('operational');
    expect(snap.errors.some((e) => e.source === 'backend' && e.message.includes('Unexpected database timeout'))).toBe(true);
    expect(snap.errors.some((e) => e.source === 'frontend' && e.message.includes('Cannot read properties'))).toBe(true);

    const targetError = snap.errors[0]!;
    const resolveRes = await app.inject({
      method: 'POST',
      url: `/v1/admin/monitoring/errors/${targetError.errorId}/resolve`,
      headers: { cookie: admin.cookie },
    });
    expect(resolveRes.statusCode).toBe(200);
    expect(resolveRes.json().error.resolved).toBe(true);
  });
});
