import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FakeMailHost } from '../src/mail/fake-host.js';
import { MailService } from '../src/mail/mail-service.js';
import { MemoryMailStore } from '../src/mail/store.js';
import { MemoryStore } from '../src/store/memory.js';

const YEAR = new Date(Date.now() + 365 * 864e5).toISOString();
const PASSWORD = 'Str0ng!pass';

/** One environment (its own database) talking to a mail provider that may be shared. */
function env(host: FakeMailHost) {
  const store = new MemoryStore();
  const mailStore = new MemoryMailStore();
  const mail = new MailService(mailStore, store, host);
  const own = (tenantId: string, name: string) => {
    const domainId = randomUUID();
    store.domains.set(domainId, {
      domainId, tenantId, nameALabel: name, nameULabel: name, lifecycleState: 'ACTIVE', expiresAt: YEAR,
      sponsorId: null, accountId: null, epoch: null, autoRenew: true, registrarLock: true, dnssecEnabled: false, privacyEnabled: false,
    });
  };
  return { mail, mailStore, own };
}

describe('import mailboxes that already exist at the provider', () => {
  it('adds a mailbox created from another environment when email is turned on, with its aliases', async () => {
    const host = new FakeMailHost();
    const A = { tenantId: 't-local', userId: randomUUID() };
    const local = env(host);
    local.own(A.tenantId, 'shop.co.uk');
    const d1 = await local.mail.enableDomain(A, 'shop.co.uk');
    await local.mail.grantSeats(A, { planCode: 'business', seats: 1, interval: 'MONTH', periodEnd: YEAR });
    const box = await local.mail.createMailbox(A, { mailDomainId: d1.mailDomainId, localPart: 'support', displayName: 'Support', password: PASSWORD });
    await local.mail.addAlias(A, box.mailboxId, 'help');

    // Production: separate database, same provider.
    const P = { tenantId: 't-prod', userId: randomUUID() };
    const prod = env(host);
    prod.own(P.tenantId, 'shop.co.uk');
    const d2 = await prod.mail.enableDomain(P, 'shop.co.uk');
    expect(d2.mailboxCount).toBe(1);
    const [imported] = await prod.mailStore.listMailboxes(P.tenantId);
    expect(imported).toMatchObject({ address: 'support@shop.co.uk', displayName: 'Support', status: 'ACTIVE' });
    expect((await prod.mailStore.listAliases(P.tenantId)).map((a) => a.address)).toEqual(['help@shop.co.uk']);
    // Nothing was created or removed at the provider.
    expect(host.mailboxes.size).toBe(1);
    // No plan yet: storage shows the standard plan size, not 0 GB.
    const [dto] = await prod.mail.listMailboxes(P.tenantId);
    expect(dto!.storageGb).toBeGreaterThan(0);
  });

  it('is safe to run again and never takes an address already used in this database', async () => {
    const host = new FakeMailHost();
    const A = { tenantId: 't-a', userId: randomUUID() };
    const e = env(host);
    e.own(A.tenantId, 'acme.com');
    const d = await e.mail.enableDomain(A, 'acme.com');
    await e.mail.grantSeats(A, { planCode: 'business', seats: 1, interval: 'MONTH', periodEnd: YEAR });
    await e.mail.createMailbox(A, { mailDomainId: d.mailDomainId, localPart: 'ada', displayName: 'Ada', password: PASSWORD });

    expect(await e.mail.importForDomain(A, d.mailDomainId)).toEqual({ imported: [] });
    expect(await e.mailStore.listMailboxes(A.tenantId)).toHaveLength(1);
  });

  it('imports only for the workspace that owns the domain', async () => {
    const host = new FakeMailHost();
    const A = { tenantId: 't-owner', userId: randomUUID() };
    const B = { tenantId: 't-other', userId: randomUUID() };
    const e = env(host);
    e.own(A.tenantId, 'acme.com');
    await e.mail.enableDomain(A, 'acme.com');
    await expect(e.mail.enableDomain(B, 'acme.com')).rejects.toMatchObject({ code: 'MAIL_DOMAIN_NOT_OWNED' });
    const [dA] = await e.mailStore.listMailDomains(A.tenantId);
    await expect(e.mail.importForDomain(B, dA!.mailDomainId)).rejects.toMatchObject({ code: 'MAIL_DOMAIN_NOT_FOUND' });
  });

  it('still turns on email when the provider list fails', async () => {
    const host = new FakeMailHost();
    const A = { tenantId: 't-a', userId: randomUUID() };
    const e = env(host);
    e.own(A.tenantId, 'acme.com');
    const orig = host.listMailboxes.bind(host);
    host.listMailboxes = async () => {
      throw new Error('provider down');
    };
    const d = await e.mail.enableDomain(A, 'acme.com');
    expect(d.mailboxCount).toBe(0);
    host.listMailboxes = orig;
  });
});
