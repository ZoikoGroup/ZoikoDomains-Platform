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

function setup() {
  const store = new MemoryStore();
  const transport = new CaptureTransport();
  const email = new EmailService(store, {
    from: 'Zoiko Domains <no-reply@zoikodomains.com>',
    replyTo: 'support@zoikodomains.com',
    appUrl: 'http://localhost:3001',
    transport,
  });
  const app = buildApp(new DomainService(store, new FakeRegistrarAdapter()), new AuthService(store, { exposeDevPreviewOtp: false }), {
    store,
    emailService: email,
    abuseEmail: 'abuse@zoikodomains.com',
    allowedOrigins: ['http://localhost:3001'],
  });
  return { store, transport, app };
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
    expect(res.json().reference).toMatch(/^ZD-ABU-[A-Z0-9]{8}$/);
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

  it('admin queue requires an admin', async () => {
    const { app } = setup();
    const res = await app.inject({ method: 'GET', url: '/v1/admin/abuse-reports' });
    expect(res.statusCode).toBe(401);
  });
});
