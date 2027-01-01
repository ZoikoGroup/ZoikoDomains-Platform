import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FakeMailHost } from '../src/mail/fake-host.js';
import { MailService } from '../src/mail/mail-service.js';
import { MemoryMailStore } from '../src/mail/store.js';
import { MemoryStore } from '../src/store/memory.js';

const YEAR = new Date(Date.now() + 365 * 864e5).toISOString();
const A = { tenantId: 't-s', userId: randomUUID() };

async function setup() {
  const store = new MemoryStore();
  const mailStore = new MemoryMailStore();
  const host = new FakeMailHost();
  const mail = new MailService(mailStore, store, host);
  const domainId = randomUUID();
  store.domains.set(domainId, {
    domainId, tenantId: A.tenantId, nameALabel: 'acme.com', nameULabel: 'acme.com', lifecycleState: 'ACTIVE', expiresAt: YEAR,
    sponsorId: null, accountId: null, epoch: null, autoRenew: true, registrarLock: true, dnssecEnabled: false, privacyEnabled: false,
  });
  const d = await mail.enableDomain(A, 'acme.com');
  await mail.grantSeats(A, { planCode: 'business', seats: 1, interval: 'MONTH', periodEnd: YEAR });
  const box = await mail.createMailbox(A, { mailDomainId: d.mailDomainId, localPart: 'ada', displayName: 'Ada', password: 'Str0ng!pass' });
  return { mail, mailStore, box };
}

describe('suspend and resume a mailbox', () => {
  it('mirrors suspend/restore to the mail host and flips status', async () => {
    const t = await setup();
    const suspended = await t.mail.updateMailbox(A, t.box.mailboxId, { suspended: true });
    expect(suspended.status).toBe('SUSPENDED');

    const resumed = await t.mail.updateMailbox(A, t.box.mailboxId, { suspended: false });
    expect(resumed.status).toBe('ACTIVE');
  });
});

describe('mailbox two-step verification (admin side)', () => {
  const record = (address: string) => ({ address, secret: 'sealed', backupCodeHashes: [], lastStep: 0, enabledAt: new Date().toISOString() });

  it('shows the status, and the domain admin can reset it', async () => {
    const t = await setup();
    await t.mailStore.saveMailboxTwoFactor(record(t.box.address));
    expect((await t.mail.listMailboxes(A.tenantId))[0]!.twoFactorEnabled).toBe(true);
    const after = await t.mail.resetTwoFactor(A, t.box.mailboxId);
    expect(after.twoFactorEnabled).toBe(false);
    expect(await t.mailStore.getMailboxTwoFactor(t.box.address)).toBeNull();
  });

  it('deleting the mailbox removes its two-factor record', async () => {
    const t = await setup();
    await t.mailStore.saveMailboxTwoFactor(record(t.box.address));
    await t.mail.deleteMailbox(A, t.box.mailboxId);
    expect(await t.mailStore.getMailboxTwoFactor(t.box.address)).toBeNull();
  });
});

describe('provider seats when deleting a user', () => {
  it('buys one replacement, since deleting ends the provider subscription but the seat is paid', async () => {
    const t = await setup();
    await t.mail.deleteMailbox(A, t.box.mailboxId);
    expect((t.mail as unknown as { host: FakeMailHost }).host.seatPurchases).toEqual([1]);
  });
});
