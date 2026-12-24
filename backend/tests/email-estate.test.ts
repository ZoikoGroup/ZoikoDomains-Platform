import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { EmailService, type EmailSendPayload, type EmailTransport } from '../src/services/email-service.js';
import { LifecycleJobs } from '../src/services/lifecycle-jobs.js';
import { MemoryStore } from '../src/store/memory.js';

class MockTransport implements EmailTransport {
  readonly sent: EmailSendPayload[] = [];
  failNext = 0;

  async send(payload: EmailSendPayload): Promise<{ id: string | null; error?: string | null }> {
    if (this.failNext > 0) {
      this.failNext--;
      return { id: null, error: 'Transient 503 from provider' };
    }
    this.sent.push(payload);
    return { id: `msg_${this.sent.length}` };
  }
}

function makeEmailService(store: MemoryStore, transport: MockTransport) {
  return new EmailService(store, {
    from: 'Zoiko Domains <no-reply@zoikodomains.com>',
    replyTo: 'support@zoikodomains.com',
    appUrl: 'http://localhost:3001',
    transport,
  });
}

describe('Global Email Estate (Phases 1-7)', () => {
  it('Phase 1: renders all 6 reusable L1-L6 layout previews with brand tokens', () => {
    const store = new MemoryStore();
    const email = makeEmailService(store, new MockTransport());
    const previews = email.getTemplatePreviews();
    expect(previews.map((p) => p.id)).toEqual(['L1', 'L2', 'L3', 'L4', 'L5', 'L6']);
    for (const p of previews) {
      expect(p.html).toContain('600px');
      expect(p.html).toContain('#D8EC36');
      expect(p.html).toContain('#252820');
      expect(p.html).toContain('Zoiko Domains is a service of Zoiko Tech Inc.');
      expect(p.html).toContain('Notice ID:');
    }
  });

  it('Phase 2 & 3: sends account security (L4/L1) and billing refund / auto-renew failure emails', async () => {
    const store = new MemoryStore();
    const transport = new MockTransport();
    const email = makeEmailService(store, transport);
    const ts = '2026-12-08T12:00:00.000Z';

    await email.sendCustomerLoginAlertEmail({
      userId: 'u1',
      to: 'cust@example.com',
      name: 'Cust',
      deviceName: 'Chrome on Windows',
      location: 'Hyderabad, IN',
      timestamp: ts,
    });
    await email.sendTotpStatusEmail({
      userId: 'u1',
      to: 'cust@example.com',
      name: 'Cust',
      enabled: true,
      timestamp: ts,
    });
    await email.sendSessionRevokedEmail({
      userId: 'u1',
      to: 'cust@example.com',
      name: 'Cust',
      deviceName: 'Firefox on macOS',
      timestamp: ts,
    });
    await email.sendProfileUpdatedEmail({
      userId: 'u1',
      to: 'cust@example.com',
      name: 'Cust',
      timestamp: ts,
    });
    await email.sendRefundIssuedEmail({
      userId: 'u1',
      to: 'cust@example.com',
      name: 'Cust',
      domainName: 'refund.com',
      totalFormatted: '$14.99',
      orderId: 'ord-r1',
      reason: 'Transfer failed',
    });
    await email.sendAutoRenewPaymentFailedEmail({
      userId: 'u1',
      to: 'cust@example.com',
      name: 'Cust',
      domainName: 'failrenew.com',
      domainId: 'dom-1',
      expiresAt: '2027-01-01T00:00:00.000Z',
      detail: 'Card declined',
    });

    expect(transport.sent).toHaveLength(6);
    expect(transport.sent[0]!.html).toContain('Review activity');
    expect(transport.sent[4]!.html).toContain('$14.99');
    expect(transport.sent[5]!.html).toContain('failrenew.com');
  });

  it('Phase 4: notifies distinct registrant separately, handles lock enable/disable, and sends annual WHOIS reminder', async () => {
    const store = new MemoryStore();
    await store.ensureAccount({
      accountId: 'fake-a',
      providerId: 'fake',
      sponsorId: 'fake-sponsor-a',
      mode: 'SYNTHETIC',
      environment: 'TEST',
    });
    const transport = new MockTransport();
    const email = makeEmailService(store, transport);
    const registrar = new FakeRegistrarAdapter();
    const domains = new DomainService(store, registrar, undefined, undefined, email);
    const dns = new DomainDnsService(store, registrar, email);

    const user = await store.createUser({
      tenantId: 't-p4',
      customerId: '44440001',
      email: 'owner@example.com',
      passwordHash: 'hash',
      displayName: 'Owner',
      emailVerified: true,
      onboardingCompleted: true,
    });

    await domains.register({
      tenantId: user.tenantId,
      idempotencyKey: 'reg-p4',
      domainName: 'phase4.com',
      years: 1,
      expectedPriceMinor: 1299,
      currency: 'USD',
    });
    const [domain] = await store.listDomains(user.tenantId);
    expect(domain).toBeDefined();

    // Test registrar lock disable & enable before applying an owner-change 60-day lock
    await store.updateDomainSettings(user.tenantId, domain!.domainId, { transferLockUntil: null }); // registration lock ended
    transport.sent.length = 0;
    await dns.updateSettingsWithLog(user, domain!.domainId, { registrarLock: false });
    expect(transport.sent.map((m) => m.subject)).toEqual([
      'Security alert: Domain Lock Disabled (phase4.com)',
    ]);

    transport.sent.length = 0;
    await dns.updateSettingsWithLog(user, domain!.domainId, { registrarLock: true });
    expect(transport.sent.map((m) => m.subject)).toEqual([
      'Security alert: Domain Lock Enabled (phase4.com)',
    ]);

    transport.sent.length = 0;
    await dns.updateContacts(user, domain!.domainId, {
      applyToAllRoles: true,
      registrant: {
        firstName: 'Reg',
        lastName: 'User',
        email: 'registrant@example.com',
        phone: '+12125550100',
        organization: 'Example Org',
        addressLine1: '1 Main St',
        city: 'New York',
        stateRegion: 'NY',
        postalCode: '10001',
        country: 'US',
      },
    });

    // Separate scoped sends to owner and registrant (no shared To list)
    expect(transport.sent.map((m) => m.to)).toEqual(['owner@example.com', 'registrant@example.com']);

    transport.sent.length = 0;
    await email.sendAnnualWhoisReminderEmail({
      userId: user.userId,
      to: 'registrant@example.com',
      name: 'Reg User',
      domainName: 'phase4.com',
      registrantEmail: 'registrant@example.com',
      domainId: domain!.domainId,
    });
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0]!.html).toContain('Annual WHOIS contact review');
  });

  it('Phase 5: sends post-expiry (-1, -25) L3 reminders with live renewal quote and auto-renew status', async () => {
    const store = new MemoryStore();
    await store.ensureAccount({
      accountId: 'fake-a',
      providerId: 'fake',
      sponsorId: 'fake-sponsor-a',
      mode: 'SYNTHETIC',
      environment: 'TEST',
    });
    const transport = new MockTransport();
    const email = makeEmailService(store, transport);
    const registrar = new FakeRegistrarAdapter();
    const domains = new DomainService(store, registrar, undefined, undefined, email);

    const user = await store.createUser({
      tenantId: 't-p5',
      customerId: '55550001',
      email: 'renew@example.com',
      passwordHash: 'hash',
      displayName: 'Renewer',
      emailVerified: true,
      onboardingCompleted: true,
    });

    await domains.register({
      tenantId: user.tenantId,
      idempotencyKey: 'reg-p5',
      domainName: 'expired-soon.com',
      years: 1,
      expectedPriceMinor: 1299,
      currency: 'USD',
    });
    const [domain] = await store.listDomains(user.tenantId);
    const now = new Date('2026-12-08T12:00:00.000Z');
    const expiredTwoDaysAgo = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000).toISOString();
    await store.updateDomainSettings(user.tenantId, domain!.domainId, {
      autoRenew: false,
      expiresAt: expiredTwoDaysAgo,
    });

    transport.sent.length = 0;
    const jobs = new LifecycleJobs(
      store,
      registrar,
      domains,
      undefined,
      email,
      {},
      { info: () => undefined, warn: () => undefined, error: () => undefined },
      () => now,
    );

    const summary = await jobs.runOnce();
    expect(summary.remindersSent).toBe(1);
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0]!.subject).toContain('expired 2 day(s) ago');
    expect(transport.sent[0]!.html).toContain('Current renewal quote');
    expect(transport.sent[0]!.html).toContain('Auto-renew');
  });

  it('Phase 6 & 7: support ticket confirmation (L2), email history API, and outbox retry/dead-letter', async () => {
    const store = new MemoryStore();
    const transport = new MockTransport();
    const email = makeEmailService(store, transport);
    const registrar = new FakeRegistrarAdapter();
    const domains = new DomainService(store, registrar, undefined, undefined, email);
    const auth = new AuthService(store, { exposeDevPreviewOtp: true }, email);
    const app = buildApp(domains, auth, { store, registrar, emailService: email });

    const signup = await auth.startSignup({
      account: {
        firstName: 'Support',
        lastName: 'User',
        email: 'support@example.com',
        password: 'StrongPassword123!',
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
    const verified = await auth.verifySignupOtp('support@example.com', signup.devPreviewCode!);
    await auth.completeTwoFactorSetup(verified.user.userId, { twoFactorEnabled: false });
    const cookie = `zoiko_session=${encodeURIComponent(verified.rawToken)}`;

    const ticketRes = await app.inject({
      method: 'POST',
      url: '/v1/support/tickets',
      headers: { cookie },
      payload: {
        category: 'domains',
        domainName: 'helpme.com',
        subject: 'Need help with domain lock',
        message: 'Please check why my domain lock toggle is pending.',
      },
    });
    expect(ticketRes.statusCode).toBe(201);
    const ticketBody = ticketRes.json() as { ticket: { reference: string } };
    expect(ticketBody.ticket.reference).toMatch(/^#[^-]+-\d+$/);

    await new Promise((r) => setTimeout(r, 20));
    expect(transport.sent.some((m) => m.subject.includes(ticketBody.ticket.reference))).toBe(true);

    const historyRes = await app.inject({
      method: 'GET',
      url: '/v1/account/email-history',
      headers: { cookie },
    });
    expect(historyRes.statusCode).toBe(200);
    const historyBody = historyRes.json() as { deliveries: Array<{ subject: string; status: string }> };
    expect(historyBody.deliveries.length).toBeGreaterThanOrEqual(1);
    expect(historyBody.deliveries[0]!.subject).toContain(ticketBody.ticket.reference);

    // Phase 7 outbox retry test
    transport.failNext = 1;
    await email.sendProfileUpdatedEmail({
      userId: 'u-retry',
      to: 'retry@example.com',
      name: 'Retry User',
      timestamp: '2026-12-08T12:00:00.000Z',
    });
    expect(store.emailOutbox).toHaveLength(1);
    expect(store.emailOutbox[0]!.status).toBe('PENDING');

    const retryResult = await email.processOutbox(new Date(Date.now() + 10 * 60_000));
    expect(retryResult.sent).toBe(1);
    expect(store.emailOutbox[0]!.status).toBe('SENT');

    await app.close();
  });
});
