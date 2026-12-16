import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { EmailService, type EmailSendPayload, type EmailTransport } from '../src/services/email-service.js';
import { MemoryStore } from '../src/store/memory.js';

class CaptureTransport implements EmailTransport {
  readonly sent: EmailSendPayload[] = [];
  async send(payload: EmailSendPayload) {
    this.sent.push(payload);
    return { id: `msg_${this.sent.length}` };
  }
}

function setup(exposeDevPreviewOtp = false) {
  const store = new MemoryStore();
  const transport = new CaptureTransport();
  const email = new EmailService(store, {
    from: 'Zoiko Domains <no-reply@zoikodomains.com>',
    replyTo: 'support@zoikodomains.com',
    appUrl: 'http://localhost:3001',
    transport,
  });
  const app = buildApp(new DomainService(store, new FakeRegistrarAdapter()), new AuthService(store, { exposeDevPreviewOtp }), {
    store,
    emailService: email,
    abuseEmail: 'abuse@zoikodomains.com',
    allowedOrigins: ['http://localhost:3001'],
  });
  return { store, transport, app };
}

async function createSessionUser(app: ReturnType<typeof buildApp>, email: string, enable2fa: boolean) {
  const signup = await app.inject({
    method: 'POST',
    url: '/v1/auth/signup',
    payload: {
      account: { firstName: 'Test', lastName: 'User', email, password: 'StrongPassword1!' },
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

const valid = {
  domainName: 'Phish-Bank.com',
  category: 'phishing',
  description: 'This site imitates a bank login page and collects passwords.',
  evidenceUrls: ['https://phish-bank.com/login'],
  reporterEmail: 'reporter@example.org',
};

const flush = () => new Promise((r) => setTimeout(r, 20));

describe('public abuse reports', () => {
  it('accepts a report without login, stores it and emails reporter and abuse team', async () => {
    const { store, transport, app } = setup();
    const res = await app.inject({ method: 'POST', url: '/v1/abuse-reports', payload: valid });
    expect(res.statusCode).toBe(201);
    expect(res.json().reference).toBe('#ABU-1');
    const [report] = await store.listAbuseReports();
    expect(report).toMatchObject({ domainName: 'phish-bank.com', status: 'OPEN', domainManaged: false });
    await flush();
    const to = transport.sent.map((m) => m.to);
    expect(to).toContain('reporter@example.org');
    expect(to).toContain('abuse@zoikodomains.com');
  });

  it('rejects bad input and quietly drops honeypot submissions', async () => {
    const { store, app } = setup();
    const bad = await app.inject({ method: 'POST', url: '/v1/abuse-reports', payload: { ...valid, domainName: 'not a domain' } });
    expect(bad.statusCode).toBe(422);
    const bot = await app.inject({ method: 'POST', url: '/v1/abuse-reports', payload: { ...valid, website: 'spam' } });
    expect(bot.statusCode).toBe(201);
    expect(await store.listAbuseReports()).toHaveLength(0);
  });

  it('is rate limited per IP', async () => {
    const { app } = setup();
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) {
      codes.push((await app.inject({ method: 'POST', url: '/v1/abuse-reports', payload: valid })).statusCode);
    }
    expect(codes.slice(0, 5).every((c) => c === 201)).toBe(true);
    expect(codes[5]).toBe(429);
  });

  it('admin queue requires an admin and blocks non-admin customers with 403', async () => {
    const { app } = setup(true);
    const unauth = await app.inject({ method: 'GET', url: '/v1/admin/abuse-reports' });
    expect(unauth.statusCode).toBe(401);

    const customer = await createSessionUser(app, 'abuse-cust@example.com', false);
    const custList = await app.inject({
      method: 'GET',
      url: '/v1/admin/abuse-reports',
      headers: { cookie: customer.cookie },
    });
    expect(custList.statusCode).toBe(403);

    const custPatch = await app.inject({
      method: 'PATCH',
      url: '/v1/admin/abuse-reports/00000000-0000-0000-0000-000000000001',
      headers: { cookie: customer.cookie },
      payload: { status: 'ACTIONED' },
    });
    expect(custPatch.statusCode).toBe(403);
  });

  it('allows 2FA-verified admin to view submitted abuse reports and update status and notes', async () => {
    const { store, app } = setup(true);
    const admin = await createSessionUser(app, 'abuse-admin@zoikodomains.com', true);
    await store.updateUser(admin.userId, {
      role: 'admin',
      twoFactorEnabled: true,
      twoFactorMethod: 'authenticator',
      totpSecret: 'JBSWY3DPEHPK3PXP',
    });

    const pubRes = await app.inject({ method: 'POST', url: '/v1/abuse-reports', payload: valid });
    expect(pubRes.statusCode).toBe(201);

    const leRes = await app.inject({
      method: 'POST',
      url: '/v1/abuse-reports',
      payload: {
        ...valid,
        domainName: 'malware-host.net',
        category: 'malware',
        reporterType: 'law_enforcement',
        reporterEmail: 'officer@agency.gov',
      },
    });
    expect(leRes.statusCode).toBe(201);

    const listRes = await app.inject({
      method: 'GET',
      url: '/v1/admin/abuse-reports',
      headers: { cookie: admin.cookie },
    });
    expect(listRes.statusCode).toBe(200);
    const { reports } = listRes.json() as {
      reports: Array<{
        reportId: string;
        domainName: string;
        reporterType: string;
        status: string;
        adminNote: string | null;
      }>;
    };
    expect(reports).toHaveLength(2);
    expect(reports[0]!.domainName).toBe('malware-host.net');
    expect(reports[0]!.reporterType).toBe('law_enforcement');

    const target = reports[1]!;
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/v1/admin/abuse-reports/${target.reportId}`,
      headers: { cookie: admin.cookie },
      payload: { status: 'ACTIONED', adminNote: 'Suspended domain and notified reporter.' },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().report).toMatchObject({
      reportId: target.reportId,
      status: 'ACTIONED',
      adminNote: 'Suspended domain and notified reporter.',
    });

    const auditLogs = await store.listAuditLogs(10);
    expect(auditLogs.some((l) => l.action === 'ABUSE_REPORT_UPDATED')).toBe(true);
  });

  it('emails the reporter once when a report is actioned or rejected', async () => {
    const { store, transport, app } = setup(true);
    const admin = await createSessionUser(app, 'abuse-admin2@zoikodomains.com', true);
    await store.updateUser(admin.userId, {
      role: 'admin',
      twoFactorEnabled: true,
      twoFactorMethod: 'authenticator',
      totpSecret: 'JBSWY3DPEHPK3PXP',
    });
    await app.inject({ method: 'POST', url: '/v1/abuse-reports', payload: valid });
    await flush();
    const [report] = await store.listAbuseReports();
    const patch = (status: string, adminNote?: string) =>
      app.inject({
        method: 'PATCH',
        url: `/v1/admin/abuse-reports/${report!.reportId}`,
        headers: { cookie: admin.cookie },
        payload: { status, adminNote },
      });
    const outcomes = () => transport.sent.filter((m) => /abuse report \(#ABU-1\)/.test(m.subject) && !/received/.test(m.subject));

    expect((await patch('IN_PROGRESS')).json().outcomeEmailed).toBe(false);
    await flush();
    expect(outcomes()).toHaveLength(0);

    const done = await patch('ACTIONED', 'Domain suspended.');
    expect(done.json().outcomeEmailed).toBe(true);
    await flush();
    expect(outcomes()).toHaveLength(1);
    expect(outcomes()[0]!.to).toBe('reporter@example.org');
    expect(outcomes()[0]!.text).toContain('Domain suspended.');

    expect((await patch('ACTIONED', 'Edited note')).json().outcomeEmailed).toBe(false);
    await flush();
    expect(outcomes()).toHaveLength(1);
  });
});
