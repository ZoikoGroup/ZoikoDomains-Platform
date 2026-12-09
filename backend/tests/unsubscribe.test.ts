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

async function setup() {
  const store = new MemoryStore();
  const transport = new CaptureTransport();
  const email = new EmailService(store, {
    from: 'Zoiko Domains <no-reply@zoikodomains.com>',
    replyTo: 'support@zoikodomains.com',
    appUrl: 'http://localhost:3001',
    transport,
    unsubscribeSecret: 'x'.repeat(40),
  });
  const user = await store.createUser({
    tenantId: 't-unsub',
    customerId: '55550001',
    email: 'owner@example.com',
    passwordHash: 'hash',
    displayName: 'Owner',
    emailVerified: true,
    onboardingCompleted: true,
  });
  const domains = new DomainService(store, new FakeRegistrarAdapter());
  const app = buildApp(domains, new AuthService(store, { exposeDevPreviewOtp: false }), { store, emailService: email, allowedOrigins: ['http://localhost:3001'] });
  return { store, transport, email, user, app };
}

describe('email unsubscribe', () => {
  it('signs tokens and rejects tampered ones', async () => {
    const { email, user } = await setup();
    const token = email.createUnsubscribeToken(user.userId, 'domain');
    expect(email.verifyUnsubscribeToken(token)).toEqual({ userId: user.userId, category: 'domain' });
    expect(email.verifyUnsubscribeToken(token.replace('.domain.', '.all.'))).toBeNull();
    expect(email.verifyUnsubscribeToken(`${token}x`)).toBeNull();
    expect(email.verifyUnsubscribeToken('garbage')).toBeNull();
  });

  it('adds a working link and one-click headers to optional emails only', async () => {
    const { transport, email, user } = await setup();
    await email.sendDomainRegisteredEmail({
      userId: user.userId,
      to: user.email,
      name: 'Owner',
      domainName: 'unsub-test.com',
      expiresAt: null,
      domainId: 'd1',
    });
    const msg = transport.sent.at(-1)!;
    expect(msg.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(msg.headers?.['List-Unsubscribe']).toMatch(/^<http:\/\/localhost:3001\/api\/v1\/email\/unsubscribe\?token=/);
    expect(msg.html).toContain('http://localhost:3001/unsubscribe?token=');
    expect(msg.html).not.toContain('__ZD_UNSUBSCRIBE_URL__');
    expect(msg.text).toContain('Unsubscribe: http://localhost:3001/unsubscribe?token=');

    // Mandatory (security) emails have no unsubscribe header.
    await email.sendPasswordChangedEmail({ userId: user.userId, to: user.email, name: 'Owner' });
    expect(transport.sent.at(-1)!.headers).toBeUndefined();
  });

  it('one-click POST (form body, no Origin) turns the category off; GET changes nothing', async () => {
    const { store, email, user, app } = await setup();
    const token = email.createUnsubscribeToken(user.userId, 'domain');
    await store.upsertEmailPreferences(user.userId, { domainRegistrationOn: true, dnsAndSslAlertsOn: true, productUpdatesOn: true });

    const peek = await app.inject({ method: 'GET', url: `/v1/email/unsubscribe?token=${encodeURIComponent(token)}` });
    expect(peek.json()).toEqual({ category: 'domain' });
    expect((await store.getEmailPreferences(user.userId)).domainRegistrationOn).toBe(true);

    const res = await app.inject({
      method: 'POST',
      url: `/v1/email/unsubscribe?token=${encodeURIComponent(token)}`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'List-Unsubscribe=One-Click',
    });
    expect(res.statusCode).toBe(200);
    const prefs = await store.getEmailPreferences(user.userId);
    expect(prefs.domainRegistrationOn).toBe(false);
    expect(prefs.productUpdatesOn).toBe(true);

    const all = await app.inject({ method: 'POST', url: `/v1/email/unsubscribe?token=${encodeURIComponent(token)}&scope=all` });
    expect(all.json()).toMatchObject({ category: 'all' });
    const after = await store.getEmailPreferences(user.userId);
    expect([after.domainRegistrationOn, after.dnsAndSslAlertsOn, after.productUpdatesOn]).toEqual([false, false, false]);

    const bad = await app.inject({ method: 'POST', url: '/v1/email/unsubscribe?token=nope' });
    expect(bad.statusCode).toBe(400);
  });
});
