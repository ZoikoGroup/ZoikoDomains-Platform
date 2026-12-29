import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { MemoryStore } from '../src/store/memory.js';

/** Fresh email-OTP step-up, required before transfer actions (auth-code). */
async function stepUp(app: ReturnType<typeof buildApp>, cookie: string): Promise<string> {
  const { devPreviewCode } = (
    await app.inject({ method: 'POST', url: '/v1/auth/step-up/request-otp', headers: { cookie } })
  ).json();
  const verify = await app.inject({
    method: 'POST',
    url: '/v1/auth/step-up/verify',
    headers: { cookie },
    payload: { method: 'email_otp', code: devPreviewCode },
  });
  if (verify.statusCode !== 200) throw new Error(`step-up ${verify.statusCode} ${verify.body}`);
  const raw = verify.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : [String(raw)];
  return `${cookie}; ${list.find((c) => c.startsWith('zoiko_stepup='))!.split(';')[0]}`;
}

async function registerUserAndDomain(
  app: ReturnType<typeof buildApp>,
  email: string,
  domainName: string,
): Promise<{ cookie: string; domainId: string }> {
  const signup = await app.inject({
    method: 'POST',
    url: '/v1/auth/signup',
    payload: {
      account: { firstName: 'Jane', lastName: 'Doe', email, password: 'StrongPassword1!' },
      profile: {
        accountType: 'business',
        companyName: email.split('@')[0],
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
  await app.inject({
    method: 'POST',
    url: '/v1/auth/signup/complete',
    headers: { cookie },
    payload: { twoFactorEnabled: false },
  });

  const quoteRes = await app.inject({
    method: 'POST',
    url: '/v1/quotes',
    headers: { cookie },
    payload: { domainName, operation: 'REGISTER', years: 1 },
  });
  const quoteId = quoteRes.json().quote.quoteId as string;

  const orderRes = await app.inject({
    method: 'POST',
    url: '/v1/orders',
    headers: { cookie, 'idempotency-key': `idem-${domainName}` },
    payload: { quoteId, acceptedTerms: true, autoRenew: true },
  });
  const domainId = orderRes.json().order.domainId as string;
  return { cookie, domainId };
}

describe('White-labeled DNS, Domain Management & Immutable Activity Logs', () => {
  it('supports all 12 domain/DNS capabilities, records immutable logs, and blocks IDOR/XSS', async () => {
    const store = new MemoryStore();
    await store.ensureAccount({
      accountId: 'fake-a',
      providerId: 'fake',
      sponsorId: 'fake-sponsor-a',
      mode: 'SYNTHETIC',
      environment: 'TEST',
    });
    const registrar = new FakeRegistrarAdapter();
    const auth = new AuthService(store, { exposeDevPreviewOtp: true });
    const domainService = new DomainService(store, registrar);
    const domainDnsService = new DomainDnsService(store, registrar);
    const app = buildApp(domainService, auth, { domainDnsService, store, registrar });

    const owner = await registerUserAndDomain(app, 'owner@zoiko.test', 'managedsite.com');
    const attacker = await registerUserAndDomain(app, 'other@zoiko.test', 'othersite.com');

    // 1. Nameservers
    const nsRes = await app.inject({
      method: 'PUT',
      url: `/v1/domains/${owner.domainId}/nameservers`,
      headers: { cookie: owner.cookie },
      payload: { mode: 'CUSTOM', nameservers: ['ns1.custom.com', 'ns2.custom.com'] },
    });
    expect(nsRes.statusCode).toBe(200);
    expect(nsRes.json().domain.nameservers).toEqual(['ns1.custom.com', 'ns2.custom.com']);

    // "Zoiko default" must be nameservers that really serve the zone (the registrar's until
    // Zoiko runs its own DNS), never ns1/ns2.zoikodomains.com while those serve nothing.
    const nsResetRes = await app.inject({
      method: 'PUT',
      url: `/v1/domains/${owner.domainId}/nameservers`,
      headers: { cookie: owner.cookie },
      payload: { mode: 'ZOIKO_DEFAULT' },
    });
    expect(nsResetRes.statusCode).toBe(200);
    // Stored and shown as [] = "Zoiko DNS (default)": the registrar's hostnames never reach customers.
    expect(nsResetRes.json().domain.nameservers).toEqual([]);
    const nsBundleRes = await app.inject({ method: 'GET', url: `/v1/domains/${owner.domainId}/management`, headers: { cookie: owner.cookie } });
    expect(nsBundleRes.json().domain.nameservers).toEqual([]);
    expect(nsBundleRes.body.toLowerCase()).not.toContain('openprovider');

    // 2. Ownership contacts
    const contactRes = await app.inject({
      method: 'PUT',
      url: `/v1/domains/${owner.domainId}/contacts`,
      headers: { cookie: owner.cookie },
      payload: {
        applyToAllRoles: true,
        registrant: {
          firstName: 'Jane',
          lastName: 'Doe',
          email: 'owner@zoiko.test',
          phone: '+14155551234',
          addressLine1: '100 Market St',
          city: 'San Francisco',
          postalCode: '94105',
          country: 'US',
        },
      },
    });
    expect(contactRes.statusCode).toBe(200);
    expect(contactRes.json().domain.contacts.registrant.firstName).toBe('Jane');

    // 3. Domain Lock, Privacy & Auto-Renew (simulate the 60-day post-registration lock having ended)
    const ownedDomain = (await store.listAllDomains()).find((d) => d.domainId === owner.domainId)!;
    await store.updateDomainSettings(ownedDomain.tenantId, owner.domainId, { transferLockUntil: null });
    const settingsRes = await app.inject({
      method: 'PATCH',
      url: `/v1/domains/${owner.domainId}/settings`,
      headers: { cookie: owner.cookie },
      payload: { registrarLock: false, privacyEnabled: false },
    });
    expect(settingsRes.statusCode).toBe(200);
    expect(settingsRes.json().domain.registrarLock).toBe(false);
    expect(settingsRes.json().domain.privacyEnabled).toBe(false);

    // 4. DNS Records + Subdomains + Update + Delete + Reset + History Restore
    const addARes = await app.inject({
      method: 'POST',
      url: `/v1/domains/${owner.domainId}/dns/records`,
      headers: { cookie: owner.cookie },
      payload: { type: 'A', name: '@', value: '203.0.113.10', ttl: 3600 },
    });
    expect(addARes.statusCode).toBe(201);
    const recId = addARes.json().record.recordId as string;

    const addSubRes = await app.inject({
      method: 'POST',
      url: `/v1/domains/${owner.domainId}/dns/records?subdomain=true`,
      headers: { cookie: owner.cookie },
      payload: { type: 'CNAME', name: 'blog', value: 'managedsite.com', ttl: 3600 },
    });
    expect(addSubRes.statusCode).toBe(201);

    const updRes = await app.inject({
      method: 'PATCH',
      url: `/v1/domains/${owner.domainId}/dns/records/${recId}`,
      headers: { cookie: owner.cookie },
      payload: { value: '203.0.113.20' },
    });
    expect(updRes.statusCode).toBe(200);
    expect(updRes.json().record.value).toBe('203.0.113.20');

    // Reset DNS Records
    const resetRes = await app.inject({
      method: 'POST',
      url: `/v1/domains/${owner.domainId}/dns/reset`,
      headers: { cookie: owner.cookie },
    });
    expect(resetRes.statusCode).toBe(200);
    // Without a forwarding server configured, reset never points the domain at a third-party IP.
    const resetRecords = resetRes.json().records as Array<{ type: string; value: string }>;
    expect(resetRecords.map((r) => r.type)).toEqual(['TXT']);
    expect(resetRecords.some((r) => r.value === '76.76.21.21')).toBe(false);

    // 5. Child Nameservers (Glue)
    const cnsRes = await app.inject({
      method: 'POST',
      url: `/v1/domains/${owner.domainId}/child-nameservers`,
      headers: { cookie: owner.cookie },
      payload: { prefix: 'ns1', ipAddresses: ['198.51.100.5'] },
    });
    expect(cnsRes.statusCode).toBe(201);
    expect(cnsRes.json().childNameserver.hostname).toBe('ns1.managedsite.com');

    // 6. Redirects (rejects javascript: XSS, executes valid 301)
    const xssRedir = await app.inject({
      method: 'POST',
      url: `/v1/domains/${owner.domainId}/redirects`,
      headers: { cookie: owner.cookie },
      payload: { sourceHost: '@', targetUrl: 'javascript:alert(1)', redirectType: 301 },
    });
    expect(xssRedir.statusCode).toBe(422);

    const okRedir = await app.inject({
      method: 'POST',
      url: `/v1/domains/${owner.domainId}/redirects`,
      headers: { cookie: owner.cookie },
      payload: { sourceHost: '@', targetUrl: 'https://zoikogroup.com', redirectType: 301 },
    });
    expect(okRedir.statusCode).toBe(201);

    const execRedir = await app.inject({ method: 'GET', url: '/r/managedsite.com' });
    expect(execRedir.statusCode).toBe(301);
    expect(execRedir.headers.location).toBe('https://zoikogroup.com');

    // 7. DNSSEC DS Keys
    const dnssecRes = await app.inject({
      method: 'PUT',
      url: `/v1/domains/${owner.domainId}/dnssec`,
      headers: { cookie: owner.cookie },
      payload: {
        enabled: true,
        dsRecords: [
          {
            keyTag: 12345,
            algorithm: 13,
            digestType: 2,
            digest: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
          },
        ],
      },
    });
    expect(dnssecRes.statusCode).toBe(200);
    expect(dnssecRes.json().domain.dnssecDsRecords.length).toBe(1);

    // 9. Management bundle + DNS History Restore + Immutable Activity Logs
    const bundleRes = await app.inject({
      method: 'GET',
      url: `/v1/domains/${owner.domainId}/management`,
      headers: { cookie: owner.cookie },
    });
    expect(bundleRes.statusCode).toBe(200);
    const bundle = bundleRes.json();
    expect(bundle.dnsHistory.length).toBeGreaterThanOrEqual(4);
    expect(bundle.activityLogs.length).toBeGreaterThanOrEqual(9);

    // Restore an earlier DNS snapshot
    const olderHistoryId = bundle.dnsHistory[1].historyId as string;
    const restoreRes = await app.inject({
      method: 'POST',
      url: `/v1/domains/${owner.domainId}/dns/history/${olderHistoryId}/restore`,
      headers: { cookie: owner.cookie },
    });
    expect(restoreRes.statusCode).toBe(200);

    // Activity logs cannot be deleted (no DELETE endpoint)
    const delLogRes = await app.inject({
      method: 'DELETE',
      url: `/v1/domains/${owner.domainId}/logs`,
      headers: { cookie: owner.cookie },
    });
    expect(delLogRes.statusCode).toBe(404);

    // Cross-tenant IDOR blocked
    const idorBundle = await app.inject({
      method: 'GET',
      url: `/v1/domains/${owner.domainId}/management`,
      headers: { cookie: attacker.cookie },
    });
    expect(idorBundle.statusCode).toBe(404);

    const idorLogs = await app.inject({
      method: 'GET',
      url: `/v1/domains/${owner.domainId}/logs`,
      headers: { cookie: attacker.cookie },
    });
    expect(idorLogs.statusCode).toBe(404);

    // 10. EPP Auth Code + Inbound Transfer + Delete (requires unlock) + Restore
    // Transfer-out requires a fresh identity check: refused without step-up, allowed with it.
    const authCodeNoStepUp = await app.inject({
      method: 'GET',
      url: `/v1/domains/${owner.domainId}/auth-code`,
      headers: { cookie: owner.cookie },
    });
    expect(authCodeNoStepUp.statusCode).toBe(403);
    expect(authCodeNoStepUp.json().title).toBe('STEP_UP_REQUIRED');
    const authCodeRes = await app.inject({
      method: 'GET',
      url: `/v1/domains/${owner.domainId}/auth-code`,
      headers: { cookie: await stepUp(app, owner.cookie) },
    });
    expect(authCodeRes.statusCode).toBe(200);
    expect(authCodeRes.json().authCode).toContain('ZK-');

    const transferRes = await app.inject({
      method: 'POST',
      url: '/v1/domains/transfers',
      headers: { cookie: owner.cookie },
      payload: { domainName: 'transferredin.com', authCode: 'EPP-123456', years: 1, autoRenew: true },
    });
    // Transfers are paid orders now; the old free endpoint refuses.
    expect(transferRes.statusCode).toBe(402);
    expect(transferRes.json().title).toBe('TRANSFER_PAYMENT_REQUIRED');

    // Delete works because domain was unlocked in step 3; re-lock first to test lock guard
    await app.inject({
      method: 'PATCH',
      url: `/v1/domains/${owner.domainId}/settings`,
      headers: { cookie: owner.cookie },
      payload: { registrarLock: true },
    });
    const lockedDel = await app.inject({
      method: 'POST',
      url: `/v1/domains/${owner.domainId}/delete`,
      headers: { cookie: owner.cookie },
    });
    expect(lockedDel.statusCode).toBe(409);

    await app.inject({
      method: 'PATCH',
      url: `/v1/domains/${owner.domainId}/settings`,
      headers: { cookie: owner.cookie },
      payload: { registrarLock: false },
    });
    const okDel = await app.inject({
      method: 'POST',
      url: `/v1/domains/${owner.domainId}/delete`,
      headers: { cookie: owner.cookie },
    });
    expect(okDel.statusCode).toBe(200);
    expect(okDel.json().domain.lifecycleState).toBe('DELETED');

    // Restore is now a paid operation (registry restore fee): the old free endpoint is permanently
    // closed so it can never silently debit the reseller balance. Customers restore via a RESTORE
    // quote + checkout instead.
    const restoreDomRes = await app.inject({
      method: 'POST',
      url: `/v1/domains/${owner.domainId}/restore`,
      headers: { cookie: owner.cookie },
    });
    expect(restoreDomRes.statusCode).toBe(410);
    expect(restoreDomRes.json().title).toBe('RESTORE_REQUIRES_PAYMENT');

    // IDOR on auth-code: the attacker passes their OWN step-up, so a 404 (not a step-up 403) proves
    // the cross-tenant ownership check still blocks them.
    const idorAuthCode = await app.inject({
      method: 'GET',
      url: `/v1/domains/${owner.domainId}/auth-code`,
      headers: { cookie: await stepUp(app, attacker.cookie) },
    });
    expect(idorAuthCode.statusCode).toBe(404);
  });
});

describe('Management bundle reflects live nameservers on first load', () => {
  it('returns the registrar-reported nameservers the first time the overview is opened', async () => {
    // Registrar whose live state reports external (Cloudflare) nameservers.
    class LiveStateRegistrar extends FakeRegistrarAdapter {
      async getDomainFullState(_name: string) {
        return {
          locked: true,
          autorenew: false,
          privacyEnabled: false,
          dnssecEnabled: false,
          nameservers: ['maria.ns.cloudflare.com', 'simon.ns.cloudflare.com'],
          records: [],
        };
      }
    }
    const store = new MemoryStore();
    await store.ensureAccount({
      accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST',
    });
    const registrar = new LiveStateRegistrar();
    const auth = new AuthService(store, { exposeDevPreviewOtp: true });
    const domainService = new DomainService(store, registrar);
    const domainDnsService = new DomainDnsService(store, registrar);
    const app = buildApp(domainService, auth, { domainDnsService, store, registrar });

    const owner = await registerUserAndDomain(app, 'live@zoiko.test', 'livesite.com');

    // First management fetch must already show the live external nameservers — no second
    // visit required (previously the sync was fire-and-forget and the first load was stale).
    const bundle = await app.inject({
      method: 'GET', url: `/v1/domains/${owner.domainId}/management`, headers: { cookie: owner.cookie },
    });
    expect(bundle.statusCode).toBe(200);
    expect(bundle.json().domain.nameservers).toEqual(['maria.ns.cloudflare.com', 'simon.ns.cloudflare.com']);
  });
});
