import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CreateMailboxSchema, mailPasswordProblems } from '@zoiko/shared';
import { buildApp } from '../src/app.js';
import { FakeMailHost } from '../src/mail/fake-host.js';
import { MailHostError } from '../src/mail/host.js';
import { MailService } from '../src/mail/mail-service.js';
import { MemoryMailStore } from '../src/mail/store.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { MemoryStore } from '../src/store/memory.js';

const A = { tenantId: 't-mail-a', userId: randomUUID() };
const B = { tenantId: 't-mail-b', userId: randomUUID() };
const PASSWORD = 'Str0ng!pass';
const YEAR = new Date(Date.now() + 365 * 864e5).toISOString();

function setup() {
  const store = new MemoryStore();
  const mailStore = new MemoryMailStore();
  const host = new FakeMailHost();
  const mail = new MailService(mailStore, store, host);
  const own = (tenantId: string, name: string, lifecycleState = 'ACTIVE') => {
    const domainId = randomUUID();
    store.domains.set(domainId, {
      domainId,
      tenantId,
      nameALabel: name,
      nameULabel: name,
      lifecycleState,
      expiresAt: YEAR,
      sponsorId: null,
      accountId: null,
      epoch: null,
      autoRenew: true,
      registrarLock: true,
      dnssecEnabled: false,
      privacyEnabled: false,
    });
    return domainId;
  };
  return { store, mailStore, host, mail, own };
}

async function withMailbox() {
  const ctx = setup();
  ctx.own(A.tenantId, 'acme.com');
  const domain = await ctx.mail.enableDomain(A, 'acme.com');
  await ctx.mail.grantSeats(A, { planCode: 'business', seats: 2, interval: 'MONTH', periodEnd: YEAR });
  const box = await ctx.mail.createMailbox(A, { mailDomainId: domain.mailDomainId, localPart: 'ada', displayName: 'Ada', password: PASSWORD });
  return { ...ctx, domain, box };
}

describe('mail password and address rules', () => {
  it('follows the provider password policy', () => {
    expect(mailPasswordProblems(PASSWORD)).toEqual([]);
    expect(mailPasswordProblems('short1!')).toContain('at least 8 characters');
    expect(mailPasswordProblems('nouppercase1!')).toContain('an upper-case letter');
    expect(mailPasswordProblems('NoSpecial123')).toContain('one of ! @ # $ % ^ &');
    expect(mailPasswordProblems('Bad*Char123!')).toContain('only letters, numbers and ! @ # $ % ^ &');
  });

  it('rejects bad and reserved local parts', () => {
    const base = { mailDomainId: randomUUID(), displayName: 'X', password: PASSWORD };
    expect(CreateMailboxSchema.safeParse({ ...base, localPart: 'Ada.Lovelace' }).success).toBe(true);
    expect(CreateMailboxSchema.safeParse({ ...base, localPart: 'postmaster' }).success).toBe(false);
    expect(CreateMailboxSchema.safeParse({ ...base, localPart: 'a..b' }).success).toBe(false);
    expect(CreateMailboxSchema.safeParse({ ...base, localPart: '.ada' }).success).toBe(false);
  });
});

describe('mail domains', () => {
  it('only enables email on active domains the workspace owns', async () => {
    const { mail, own } = setup();
    own(A.tenantId, 'acme.com');
    own(A.tenantId, 'old.com', 'EXPIRED');
    own(B.tenantId, 'other.com');

    await expect(mail.enableDomain(A, 'other.com')).rejects.toMatchObject({ code: 'MAIL_DOMAIN_NOT_OWNED' });
    await expect(mail.enableDomain(A, 'old.com')).rejects.toMatchObject({ code: 'MAIL_DOMAIN_NOT_ACTIVE' });
    const d = await mail.enableDomain(A, 'ACME.com.');
    expect(d).toMatchObject({ domainName: 'acme.com', status: 'PENDING_DNS', dnsMode: 'MANAGED' });
    // Idempotent for the same workspace.
    expect((await mail.enableDomain(A, 'acme.com')).mailDomainId).toBe(d.mailDomainId);
  });

  it('returns the DNS records the domain needs', async () => {
    const { mail, domain } = await withMailbox();
    const records = await mail.dnsRecords(A.tenantId, domain.mailDomainId);
    expect(records.map((r) => r.purpose)).toEqual(expect.arrayContaining(['RECEIVE', 'SPF', 'DKIM', 'DMARC', 'AUTOCONFIG']));
    await expect(mail.dnsRecords(B.tenantId, domain.mailDomainId)).rejects.toMatchObject({ code: 'MAIL_DOMAIN_NOT_FOUND' });
  });

  it('refuses to remove a domain that still has mailboxes', async () => {
    const { mail, domain, box } = await withMailbox();
    await expect(mail.removeDomain(A, domain.mailDomainId)).rejects.toMatchObject({ code: 'MAIL_DOMAIN_IN_USE' });
    await mail.deleteMailbox(A, box.mailboxId);
    await mail.removeDomain(A, domain.mailDomainId);
    expect((await mail.overview(A.tenantId)).domains).toEqual([]);
  });
});

describe('mailboxes and seats', () => {
  it('needs a plan, then enforces the seat limit', async () => {
    const { mail, own } = setup();
    own(A.tenantId, 'acme.com');
    const d = await mail.enableDomain(A, 'acme.com');
    const input = (localPart: string) => ({ mailDomainId: d.mailDomainId, localPart, displayName: localPart, password: PASSWORD });

    await expect(mail.createMailbox(A, input('ada'))).rejects.toMatchObject({ code: 'MAIL_NO_PLAN' });
    await mail.grantSeats(A, { planCode: 'business', seats: 1, interval: 'YEAR', periodEnd: YEAR });
    const box = await mail.createMailbox(A, input('ada'));
    expect(box).toMatchObject({ address: 'ada@acme.com', storageGb: 15, status: 'ACTIVE' });
    await expect(mail.createMailbox(A, input('bob'))).rejects.toMatchObject({ code: 'MAIL_SEATS_FULL' });

    const overview = await mail.overview(A.tenantId);
    expect(overview).toMatchObject({ seatsUsed: 1, seatsPurchased: 1, mailHost: 'mail.zoikodomains.com' });
    expect(overview.domains[0]?.mailboxCount).toBe(1);
    // Seats can't drop below what is in use.
    await expect(mail.grantSeats(A, { planCode: 'business', seats: 0, interval: 'YEAR', periodEnd: YEAR })).rejects.toMatchObject({
      code: 'MAIL_SEATS_IN_USE',
    });
  });

  it('keeps every address unique across mailboxes, aliases and forwards', async () => {
    const { mail, domain, box } = await withMailbox();
    await expect(
      mail.createMailbox(A, { mailDomainId: domain.mailDomainId, localPart: 'ada', displayName: 'Ada 2', password: PASSWORD }),
    ).rejects.toMatchObject({ code: 'MAIL_ADDRESS_TAKEN' });

    const withAlias = await mail.addAlias(A, box.mailboxId, 'info');
    expect(withAlias.aliases.map((a) => a.address)).toEqual(['info@acme.com']);
    await expect(mail.addAlias(A, box.mailboxId, 'info')).rejects.toMatchObject({ code: 'MAIL_ADDRESS_TAKEN' });
    await expect(
      mail.createForward(A, { mailDomainId: domain.mailDomainId, localPart: 'info', targets: ['x@gmail.com'] }),
    ).rejects.toMatchObject({ code: 'MAIL_ADDRESS_TAKEN' });
  });

  it('suspends, renames, resets password and deletes through the provider', async () => {
    const { mail, host, box } = await withMailbox();
    const updated = await mail.updateMailbox(A, box.mailboxId, { displayName: 'Ada L', suspended: true });
    expect(updated).toMatchObject({ displayName: 'Ada L', status: 'SUSPENDED' });
    const ref = [...host.mailboxes.keys()][0]!;
    expect(host.mailboxes.get(ref)).toMatchObject({ displayName: 'Ada L', suspended: true });

    await mail.setPassword(A, box.mailboxId, PASSWORD);
    await mail.addAlias(A, box.mailboxId, 'hello');
    await mail.deleteMailbox(A, box.mailboxId);
    expect(host.mailboxes.size).toBe(0);
    expect(host.aliases.size).toBe(0);
    expect(await mail.listMailboxes(A.tenantId)).toEqual([]);
  });

  it('keeps the paid seat on a reusable-seat host (KEEP_SLOT) so the count stays', async () => {
    // FakeMailHost leaves reusableSeats undefined -> reusable. Deleting with KEEP_SLOT frees the
    // mailbox but keeps the purchased seat, so seatsPurchased does not drop.
    const { mail, box } = await withMailbox();
    expect((await mail.overview(A.tenantId)).reusableSeats).toBe(true);
    await mail.deleteMailbox(A, box.mailboxId, 'KEEP_SLOT');
    const ov = await mail.overview(A.tenantId);
    expect(ov).toMatchObject({ seatsUsed: 0, seatsPurchased: 2 });
  });

  it('drops a purchased seat immediately when the host has no reusable empty seat (Openprovider)', async () => {
    const store = new MemoryStore();
    const mailStore = new MemoryMailStore();
    // A host that deletes outright: no empty seat survives a delete.
    const host = new (class extends FakeMailHost {
      readonly reusableSeats = false;
    })();
    const mail = new MailService(mailStore, store, host);
    const domainId = randomUUID();
    store.domains.set(domainId, {
      domainId, tenantId: A.tenantId, nameALabel: 'acme.com', nameULabel: 'acme.com', lifecycleState: 'ACTIVE',
      expiresAt: YEAR, sponsorId: null, accountId: null, epoch: null, autoRenew: true, registrarLock: true,
      dnssecEnabled: false, privacyEnabled: false,
    });
    const domain = await mail.enableDomain(A, 'acme.com');
    await mail.grantSeats(A, { planCode: 'business', seats: 2, interval: 'MONTH', periodEnd: YEAR });
    const box = await mail.createMailbox(A, { mailDomainId: domain.mailDomainId, localPart: 'ada', displayName: 'Ada', password: PASSWORD });

    expect((await mail.overview(A.tenantId)).reusableSeats).toBe(false);
    // Even with KEEP_SLOT requested by the UI, the seat count drops now: 2 -> 1.
    await mail.deleteMailbox(A, box.mailboxId, 'KEEP_SLOT');
    const ov = await mail.overview(A.tenantId);
    expect(ov).toMatchObject({ seatsUsed: 0, seatsPurchased: 1 });
    // No empty replacement seat was bought back at the provider.
    expect(host.mailboxes.size).toBe(0);
  });

  it('never exposes another workspace’s mailboxes', async () => {
    const { mail, box } = await withMailbox();
    expect(await mail.listMailboxes(B.tenantId)).toEqual([]);
    await expect(mail.updateMailbox(B, box.mailboxId, { displayName: 'x' })).rejects.toMatchObject({ code: 'MAILBOX_NOT_FOUND' });
    await expect(mail.deleteMailbox(B, box.mailboxId)).rejects.toMatchObject({ code: 'MAILBOX_NOT_FOUND' });
  });

  it('turns provider failures into clean errors and stores nothing', async () => {
    const { mail, host, domain } = await withMailbox();
    host.failNext = new MailHostError('upstream timeout', true, 'TIMEOUT');
    await expect(
      mail.createMailbox(A, { mailDomainId: domain.mailDomainId, localPart: 'bob', displayName: 'Bob', password: PASSWORD }),
    ).rejects.toMatchObject({ status: 503, code: 'MAIL_PROVIDER_UNAVAILABLE' });
    expect((await mail.listMailboxes(A.tenantId)).map((m) => m.localPart)).toEqual(['ada']);
  });
});

describe('forwards', () => {
  it('creates and deletes a forward, refusing loops', async () => {
    const { mail, domain } = await withMailbox();
    await expect(
      mail.createForward(A, { mailDomainId: domain.mailDomainId, localPart: 'sales', targets: ['sales@acme.com'] }),
    ).rejects.toMatchObject({ code: 'MAIL_FORWARD_LOOP' });
    const f = await mail.createForward(A, {
      mailDomainId: domain.mailDomainId,
      localPart: 'sales',
      targets: ['boss@gmail.com', 'boss@gmail.com'],
    });
    expect(f).toMatchObject({ sourceAddress: 'sales@acme.com', targets: ['boss@gmail.com'] });
    await mail.deleteForward(A, f.forwardId);
    expect(await mail.listForwards(A.tenantId)).toEqual([]);
  });
});

describe('mail routes', () => {
  it('lists plans publicly and requires sign-in for everything else', async () => {
    const { store, mail } = setup();
    const app = buildApp(new DomainService(store, new FakeRegistrarAdapter()), new AuthService(store, { exposeDevPreviewOtp: false }), {
      store,
      mailService: mail,
      allowedOrigins: ['http://localhost:3001'],
    });
    const plans = await app.inject({ method: 'GET', url: '/v1/mail/plans' });
    expect(plans.statusCode).toBe(200);
    expect(plans.json().plans[0]).toMatchObject({ code: 'business', storageGb: 15 });
    for (const [method, url] of [
      ['GET', '/v1/mail/overview'],
      ['GET', '/v1/mail/mailboxes'],
      ['POST', '/v1/mail/domains'],
      ['DELETE', `/v1/mail/mailboxes/${randomUUID()}`],
    ] as const) {
      expect((await app.inject({ method, url })).statusCode).toBe(401);
    }
  });
});

describe('admin-managed mail plans', () => {
  it('refuses prices below wholesale cost plus card fees', async () => {
    const { mailPlanFloorMinor, UpsertMailPlanSchema } = await import('@zoiko/shared');
    expect(mailPlanFloorMinor(70)).toEqual({ month: 103, year: 896 });
    const base = { code: 'business', name: 'Business Email', storageGb: 15, wholesaleMonthMinor: 70, active: true };
    expect(UpsertMailPlanSchema.safeParse({ ...base, priceMonthMinor: 199, priceYearMinor: 1990 }).success).toBe(true);
    const low = UpsertMailPlanSchema.safeParse({ ...base, priceMonthMinor: 99, priceYearMinor: 500 });
    expect(low.success).toBe(false);
    expect(low.error?.issues.map((i) => i.path[0])).toEqual(['priceMonthMinor', 'priceYearMinor']);
  });

  it('lets admins add, reprice and hide plans; customers only see active ones', async () => {
    const { mail } = setup();
    await mail.savePlan({
      code: 'pro', name: 'Pro Email', storageGb: 50, monthlyCredits: 2000, priceMonthMinor: 399, priceYearMinor: 3990,
      wholesaleMonthMinor: 120, active: true, sortOrder: 2,
    });
    await mail.savePlan({
      code: 'business', name: 'Business Email', storageGb: 15, monthlyCredits: 0, priceMonthMinor: 249, priceYearMinor: 2490,
      wholesaleMonthMinor: 70, active: false, sortOrder: 1,
    });
    expect((await mail.listPlans()).map((p) => p.code)).toEqual(['pro']);
    const admin = await mail.listPlansForAdmin();
    expect(admin.map((p) => [p.code, p.priceMonthMinor, p.active])).toEqual([
      ['business', 249, false],
      ['pro', 399, true],
    ]);
  });

  it('admin plan routes need an admin', async () => {
    const { store, mail } = setup();
    const app = buildApp(new DomainService(store, new FakeRegistrarAdapter()), new AuthService(store, { exposeDevPreviewOtp: false }), {
      store,
      mailService: mail,
      allowedOrigins: ['http://localhost:3001'],
    });
    expect((await app.inject({ method: 'GET', url: '/v1/admin/mail/plans' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'PUT', url: '/v1/admin/mail/plans/business', payload: {} })).statusCode).toBe(401);
  });
});

describe('recovery email verification', () => {
  it('saves a new recovery email only after the emailed code is entered', async () => {
    const ctx = await withMailbox();
    const sent: Array<{ to: string; code: string }> = [];
    ctx.mail.enableRecoveryVerification(async (m) => void sent.push(m), 'k'.repeat(40));
    const id = ctx.box.mailboxId;

    // Direct change is refused; removing is allowed.
    await expect(ctx.mail.updateMailbox(A, id, { recoveryEmail: 'ada@gmail.com' })).rejects.toMatchObject({ code: 'RECOVERY_VERIFY_REQUIRED' });
    await expect(ctx.mail.startRecoveryVerification(A, id, ctx.box.address)).rejects.toMatchObject({ code: 'RECOVERY_SAME_AS_MAILBOX' });

    await ctx.mail.startRecoveryVerification(A, id, 'Ada@Gmail.com');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe('ada@gmail.com');
    expect((await ctx.mailStore.getMailbox(A.tenantId, id))!.recoveryEmail).toBeNull();

    // Resend too soon; other tenants cannot confirm.
    await expect(ctx.mail.startRecoveryVerification(A, id, 'ada@gmail.com')).rejects.toMatchObject({ code: 'RECOVERY_CODE_RECENT' });
    await expect(ctx.mail.confirmRecoveryVerification(B, id, sent[0]!.code)).rejects.toBeTruthy();

    const wrong = sent[0]!.code === '000000' ? '111111' : '000000';
    await expect(ctx.mail.confirmRecoveryVerification(A, id, wrong)).rejects.toMatchObject({ code: 'RECOVERY_CODE_INVALID' });
    const box = await ctx.mail.confirmRecoveryVerification(A, id, sent[0]!.code);
    expect(box.recoveryEmail).toBe('ada@gmail.com');
    // Used once only.
    await expect(ctx.mail.confirmRecoveryVerification(A, id, sent[0]!.code)).rejects.toMatchObject({ code: 'RECOVERY_CODE_INVALID' });

    await ctx.mail.updateMailbox(A, id, { recoveryEmail: '' });
    expect((await ctx.mailStore.getMailbox(A.tenantId, id))!.recoveryEmail).toBeNull();
  });

  it('locks after 5 wrong codes', async () => {
    const ctx = await withMailbox();
    const sent: Array<{ code: string }> = [];
    ctx.mail.enableRecoveryVerification(async (m) => void sent.push(m), 'k'.repeat(40));
    await ctx.mail.startRecoveryVerification(A, ctx.box.mailboxId, 'ada@gmail.com');
    const wrong = sent[0]!.code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) await expect(ctx.mail.confirmRecoveryVerification(A, ctx.box.mailboxId, wrong)).rejects.toMatchObject({ code: 'RECOVERY_CODE_INVALID' });
    await expect(ctx.mail.confirmRecoveryVerification(A, ctx.box.mailboxId, wrong)).rejects.toMatchObject({ code: 'RECOVERY_CODE_LOCKED' });
    await expect(ctx.mail.confirmRecoveryVerification(A, ctx.box.mailboxId, sent[0]!.code)).rejects.toMatchObject({ code: 'RECOVERY_CODE_INVALID' });
  });
});

describe('email on an internal domain transfer', () => {
  it('reports the mailbox count only for the owning account', async () => {
    const ctx = await withMailbox();
    expect(await ctx.mail.countDomainMailboxes(A.tenantId, 'acme.com')).toEqual({ hasEmail: true, mailboxCount: 1 });
    // Another account, or a domain with no email, reports nothing.
    expect(await ctx.mail.countDomainMailboxes(B.tenantId, 'acme.com')).toEqual({ hasEmail: false, mailboxCount: 0 });
    expect(await ctx.mail.countDomainMailboxes(A.tenantId, 'no-email.com')).toEqual({ hasEmail: false, mailboxCount: 0 });
  });

  it('purges the domain email entirely: mailboxes, provider state and the mail domain', async () => {
    const ctx = await withMailbox();
    expect(ctx.host.mailboxes.size).toBe(1);

    await ctx.mail.purgeDomainEmail(A, 'acme.com');

    // Nothing left in our records, at the provider, or as a reusable mail domain.
    expect(await ctx.mail.listMailboxes(A.tenantId)).toEqual([]);
    expect(ctx.host.mailboxes.size).toBe(0);
    expect(await ctx.mailStore.findMailDomainByName('acme.com')).toBeNull();
    expect((await ctx.mail.overview(A.tenantId)).domains).toEqual([]);
  });

  it('is a no-op when the account has no email on the domain', async () => {
    const ctx = await withMailbox();
    // B does not own acme.com's email; purging under B must not touch A's mailbox.
    await ctx.mail.purgeDomainEmail(B, 'acme.com');
    expect(await ctx.mail.listMailboxes(A.tenantId)).toHaveLength(1);
    expect(ctx.host.mailboxes.size).toBe(1);
  });
});
