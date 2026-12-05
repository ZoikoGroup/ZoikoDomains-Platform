import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { EmailService, type EmailSendPayload, type EmailTransport } from '../src/services/email-service.js';
import { MemoryStore } from '../src/store/memory.js';

class MockTransport implements EmailTransport {
  readonly sent: EmailSendPayload[] = [];

  async send(payload: EmailSendPayload): Promise<{ id: string | null; error?: string | null }> {
    this.sent.push(payload);
    return { id: `msg_${this.sent.length}` };
  }
}

describe('EmailService & Preferences API', () => {
  it('always sends mandatory security/billing emails even when optional prefs are false', async () => {
    const store = new MemoryStore();
    const transport = new MockTransport();
    const emailService = new EmailService(store, {
      from: 'Zoiko Domains <no-reply@zoikodomains.com>',
      replyTo: 'support@zoikodomains.com',
      appUrl: 'http://localhost:3001',
      transport,
    });

    const user = await store.createUser({
      tenantId: '12345678',
      customerId: '12345678',
      email: 'alice@example.com',
      passwordHash: 'hash',
      displayName: 'Alice',
      emailVerified: true,
      onboardingCompleted: true,
    });

    await store.upsertEmailPreferences(user.userId, {
      domainRegistrationOn: false,
      dnsAndSslAlertsOn: false,
      productUpdatesOn: false,
    });

    await emailService.sendOtpEmail({
      userId: user.userId,
      to: user.email,
      name: user.displayName,
      code: '123456',
      purpose: 'signup_verify',
    });
    await emailService.sendOrderReceiptEmail({
      userId: user.userId,
      to: user.email,
      name: user.displayName,
      domainName: 'example.com',
      years: 1,
      totalFormatted: '$17.50',
      orderId: 'ord-1',
      paymentStatus: 'CAPTURED',
    });
    await emailService.sendSecurityAlertEmail({
      userId: user.userId,
      to: user.email,
      name: user.displayName,
      domainName: 'example.com',
      actionTitle: 'Domain Lock Disabled',
      summary: 'Lock disabled',
      eventKey: 'security.domain_unlocked',
    });

    expect(transport.sent).toHaveLength(3);
    expect(store.emailDeliveryLogs.filter((l) => l.status === 'SENT')).toHaveLength(3);
  });

  it('skips optional domain.registered and dns.zone_changed when disabled by user', async () => {
    const store = new MemoryStore();
    const transport = new MockTransport();
    const emailService = new EmailService(store, {
      from: 'Zoiko Domains <no-reply@zoikodomains.com>',
      replyTo: 'support@zoikodomains.com',
      appUrl: 'http://localhost:3001',
      transport,
    });

    const user = await store.createUser({
      tenantId: '22345678',
      customerId: '22345678',
      email: 'bob@example.com',
      passwordHash: 'hash',
      displayName: 'Bob',
      emailVerified: true,
      onboardingCompleted: true,
    });

    await store.upsertEmailPreferences(user.userId, {
      domainRegistrationOn: false,
      dnsAndSslAlertsOn: false,
      productUpdatesOn: false,
    });

    await emailService.sendDomainRegisteredEmail({
      userId: user.userId,
      to: user.email,
      name: user.displayName,
      domainName: 'bob.com',
      expiresAt: null,
      domainId: 'dom-1',
    });
    await emailService.sendDnsOrSslNoticeEmail({
      userId: user.userId,
      to: user.email,
      name: user.displayName,
      domainName: 'bob.com',
      summary: 'Nameservers updated',
      domainId: 'dom-1',
      eventKey: 'dns.zone_changed',
    });

    expect(transport.sent).toHaveLength(0);
    expect(store.emailDeliveryLogs.map((l) => l.status)).toEqual([
      'SKIPPED_OPT_OUT',
      'SKIPPED_OPT_OUT',
    ]);
  });

  it('escapes HTML in user-supplied displayName and domainName', async () => {
    const store = new MemoryStore();
    const transport = new MockTransport();
    const emailService = new EmailService(store, {
      from: 'Zoiko Domains <no-reply@zoikodomains.com>',
      replyTo: 'support@zoikodomains.com',
      appUrl: 'http://localhost:3001',
      transport,
    });

    await emailService.sendOrderReceiptEmail({
      to: 'xss@example.com',
      name: '<script>alert(1)</script>',
      domainName: 'bad<img>.com',
      years: 1,
      totalFormatted: '$17.50',
      orderId: 'ord-xss',
      paymentStatus: 'CAPTURED',
    });

    expect(transport.sent).toHaveLength(1);
    const html = transport.sent[0]!.html;
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('bad&lt;img&gt;.com');
  });

  it('requires authentication and isolates email preferences per user on HTTP API', async () => {
    const store = new MemoryStore();
    const registrar = new FakeRegistrarAdapter();
    const authService = new AuthService(store, { exposeDevPreviewOtp: true });
    const domainService = new DomainService(store, registrar);
    const app = buildApp(domainService, authService, { store, registrar });

    const unauth = await app.inject({ method: 'GET', url: '/v1/account/email-preferences' });
    expect(unauth.statusCode).toBe(401);

    const signup = await authService.startSignup({
      account: {
        firstName: 'Carol',
        lastName: 'Tester',
        email: 'carol@example.com',
        password: 'Password123!',
      },
      profile: {
        accountType: 'personal',
        country: 'US',
        phoneCountryCode: 'US',
        phoneDialCode: '+1',
        phoneNumber: '5550100199',
        addressLine1: '100 Main St',
        city: 'Austin',
        stateRegion: 'TX',
        postalCode: '78701',
        acceptedTerms: true,
      },
    });
    const verified = await authService.verifySignupOtp('carol@example.com', signup.devPreviewCode!);
    await authService.completeTwoFactorSetup(verified.user.userId, { twoFactorEnabled: false });

    const cookie = `zoiko_session=${encodeURIComponent(verified.rawToken)}`;
    const getRes = await app.inject({
      method: 'GET',
      url: '/v1/account/email-preferences',
      headers: { cookie },
    });
    expect(getRes.statusCode).toBe(200);
    expect(getRes.json().preferences).toMatchObject({
      mandatorySecurityAndBilling: true,
      domainRegistrationOn: true,
      dnsAndSslAlertsOn: true,
      productUpdatesOn: false,
    });

    const putRes = await app.inject({
      method: 'PUT',
      url: '/v1/account/email-preferences',
      headers: { cookie },
      payload: {
        domainRegistrationOn: false,
        dnsAndSslAlertsOn: true,
        productUpdatesOn: true,
      },
    });
    expect(putRes.statusCode).toBe(200);
    expect(putRes.json().preferences).toMatchObject({
      mandatorySecurityAndBilling: true,
      domainRegistrationOn: false,
      dnsAndSslAlertsOn: true,
      productUpdatesOn: true,
    });
  });
});
