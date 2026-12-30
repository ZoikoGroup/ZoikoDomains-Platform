import type {
  CreateMailboxInput,
  CreateMailForwardInput,
  MailBillingInterval,
  MailPlanAdminDto,
  UpsertMailPlanInput,
  MailboxDto,
  AuthUser,
  MailDnsCheckDto,
  MailDnsRecordDto,
  MailDomainDto,
  MailForwardDto,
  MailOverviewDto,
  MailPlanDto,
  MailSubscriptionDto,
  UpdateMailboxInput,
} from '@zoiko/shared';
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

const RECOVERY_TTL_MS = 10 * 60_000;
const RECOVERY_RESEND_MS = 60_000;
const RECOVERY_MAX_ATTEMPTS = 5;
import type { MailboxVault, WebmailTickets } from './vault.js';
import { ProblemError } from '../services/errors.js';
import { usesZoikoDns } from '../domain/nameservers.js';
import type { Store } from '../store/types.js';
import { MailHostError, type MailHostAdapter } from './host.js';
import { MailDnsConflictError, systemResolver, type MailDnsLinker, type MailDnsResolver } from './mail-dns.js';
import {
  MailUniqueViolation,
  type MailboxRecord,
  type MailDomainRecord,
  type MailPlanRecord,
  type MailStore,
  type MailSubscriptionRecord,
} from './store.js';

/** Who did it: the signed-in user (or null for system jobs). */
export interface MailActor {
  tenantId: string;
  userId: string | null;
  /** Shown in the domain's DNS history when records are changed for email. */
  email?: string;
}

/** Result of turning on email or applying its DNS records. */
export interface MailDnsApplyResult {
  domain: MailDomainDto;
  dns: 'APPLIED' | 'EXTERNAL' | 'MX_CONFLICT' | 'NOT_CONFIGURED';
  otherMx: string[];
}

/**
 * Zoiko Mail: email for domains in a ZoikoDomains workspace.
 * Rules live here; the provider (MailHostAdapter) only executes them.
 */
export class MailService {
  constructor(
    private readonly mail: MailStore,
    private readonly store: Store,
    private readonly host: MailHostAdapter,
    private readonly dns?: MailDnsLinker,
    /** Public DNS, for the ownership TXT record of domains registered elsewhere. */
    private readonly resolver: MailDnsResolver = systemResolver,
  ) {}

  get mailHost(): string {
    return this.host.mailHost;
  }

  // ---------------------------------------------------------------- plans & seats

  async listPlans(): Promise<MailPlanDto[]> {
    return (await this.mail.listPlans(true)).map(planDto);
  }

  /** All plans including inactive ones, with wholesale cost (admin only). */
  async listPlansForAdmin(): Promise<MailPlanAdminDto[]> {
    return (await this.mail.listPlans(false)).map(planAdminDto);
  }

  /**
   * Create or update a plan (admin). Prices are validated against the wholesale cost by the schema.
   * Existing subscriptions keep their plan code; new prices apply from their next renewal.
   */
  async savePlan(input: UpsertMailPlanInput): Promise<MailPlanAdminDto> {
    // Deactivating hides a plan from new customers only; current subscribers keep it.
    const existing = await this.mail.getPlan(input.code);
    const saved = await this.mail.savePlan({
      code: input.code,
      name: input.name,
      storageGb: input.storageGb,
      priceMonthMinor: input.priceMonthMinor,
      priceYearMinor: input.priceYearMinor,
      wholesaleMonthMinor: input.wholesaleMonthMinor,
      currency: existing?.currency ?? 'USD',
      active: input.active,
      sortOrder: input.sortOrder,
    });
    return planAdminDto(saved);
  }

  /**
   * Set the seats a workspace has paid for. Called by billing (phase 2) after a successful charge;
   * never directly from a customer request. Seats cannot drop below the mailboxes in use.
   */
  async grantSeats(
    actor: MailActor,
    input: { planCode: string; seats: number; interval: MailBillingInterval; periodEnd: string },
  ): Promise<MailSubscriptionDto> {
    const plan = await this.mail.getPlan(input.planCode);
    if (!plan || !plan.active) throw new ProblemError(422, 'MAIL_PLAN_UNKNOWN', 'That email plan is not available');
    const used = (await this.mail.listMailboxes(actor.tenantId)).length;
    if (input.seats < used) {
      throw new ProblemError(
        409,
        'MAIL_SEATS_IN_USE',
        `You have ${used} mailboxes. Delete some before reducing to ${input.seats}.`,
      );
    }
    const sub = await this.mail.saveSubscription({
      tenantId: actor.tenantId,
      planCode: plan.code,
      seats: input.seats,
      interval: input.interval,
      status: 'ACTIVE',
      currentPeriodEnd: input.periodEnd,
      cancelAtPeriodEnd: false,
      pastDueSince: null,
      suspendedAt: null,
      pendingSeats: null,
      lastRenewalAttemptAt: null,
    });
    await this.event(actor, 'SEATS_SET', plan.code, { seats: input.seats, interval: input.interval });
    return subscriptionDto(sub);
  }

  /** Mail domains whose registration (with us) expires within 14 days or has expired. */
  private async domainWarnings(tenantId: string, domains: { domainName: string }[]) {
    if (domains.length === 0) return [];
    const owned = await this.store.listDomains(tenantId);
    const soon = Date.now() + 14 * 24 * 60 * 60 * 1000;
    const out: { domainName: string; expiresAt: string; expired: boolean }[] = [];
    for (const d of domains) {
      const reg = owned.find((o) => o.nameALabel === d.domainName);
      if (!reg?.expiresAt || new Date(reg.expiresAt).getTime() > soon) continue;
      out.push({ domainName: d.domainName, expiresAt: reg.expiresAt, expired: new Date(reg.expiresAt).getTime() <= Date.now() });
    }
    return out;
  }

  async overview(tenantId: string): Promise<MailOverviewDto> {
    const [sub, domains, mailboxes] = await Promise.all([
      this.mail.getLiveSubscription(tenantId),
      this.mail.listMailDomains(tenantId),
      this.mail.listMailboxes(tenantId),
    ]);
    const plan = sub ? await this.mail.getPlan(sub.planCode) : null;
    return {
      subscription: sub ? subscriptionDto(sub) : null,
      plan: plan ? planDto(plan) : null,
      seatsUsed: mailboxes.length,
      seatsPurchased: sub?.seats ?? 0,
      domains: domains.map((d) => domainDto(d, mailboxes)),
      mailHost: this.host.mailHost,
      forwardingAvailable: this.host.supportsForwarding !== false,
      reusableSeats: this.host.reusableSeats !== false,
      domainWarnings: await this.domainWarnings(tenantId, domains),
    };
  }

  // ---------------------------------------------------------------- domains

  private onSuspended?: (address: string) => void;

  /** Called with a mailbox address when it is suspended (ends its webmail sessions). */
  setSuspendHandler(fn: (address: string) => void): void {
    this.onSuspended = fn;
  }

  /** Turn on email for a domain this workspace owns in ZoikoDomains. */
  async enableDomain(actor: MailActor, domainNameRaw: string): Promise<MailDomainDto> {
    return (await this.enableDomainWithDns(actor, domainNameRaw, { replaceMx: false })).domain;
  }

  /** Turn on email and write its DNS records (GoDaddy-style one step). */
  async enableDomainWithDns(actor: MailActor, domainNameRaw: string, opts: { replaceMx: boolean }): Promise<MailDnsApplyResult> {
    const domain = await this.enableDomainOnly(actor, domainNameRaw);
    return this.applyDns(actor, domain.mailDomainId, opts);
  }

  private async enableDomainOnly(actor: MailActor, domainNameRaw: string): Promise<MailDomainDto> {
    const domainName = domainNameRaw.trim().toLowerCase().replace(/\.$/, '');
    const owned = (await this.store.listDomains(actor.tenantId)).find((d) => d.nameALabel === domainName);
    if (!owned) {
      throw new ProblemError(
        422,
        'MAIL_DOMAIN_NOT_OWNED',
        'Email can be added to domains registered in this account. Domains managed elsewhere are coming later.',
      );
    }
    if (owned.lifecycleState !== 'ACTIVE') {
      throw new ProblemError(409, 'MAIL_DOMAIN_NOT_ACTIVE', `${owned.nameULabel} is not active, so email cannot be added.`);
    }
    const existing = await this.mail.findMailDomainByName(domainName);
    if (existing) {
      if (existing.tenantId === actor.tenantId) {
        await this.importExistingMailboxes(actor, existing).catch(() => undefined);
        return domainDto(existing, await this.mail.listMailboxes(actor.tenantId));
      }
      // The domain is registered in THIS account (owned is set above), but a mail record still
      // belongs to another tenant — the leftover of a previous owner whose email has not finished
      // clearing after the domain changed hands. Say so plainly instead of "another account".
      throw new ProblemError(
        409,
        'MAIL_DOMAIN_TRANSFER_PENDING',
        `Email for ${owned.nameULabel} is still being cleared from its previous owner's setup. This usually finishes within a few minutes of a transfer — please try again shortly. If it keeps happening, contact support.`,
      );
    }

    const { providerRef } = await this.callHost(() => this.host.enableDomain(domainName));
    let created: MailDomainRecord;
    try {
      created = await this.mail.createMailDomain({
        tenantId: actor.tenantId,
        domainId: owned.domainId,
        domainName,
        // Zoiko DNS (no custom nameservers) = we can write the records ourselves.
        dnsMode: usesZoikoDns(owned.nameservers) ? 'MANAGED' : 'EXTERNAL',
        status: 'PENDING_DNS',
        providerRef,
      });
    } catch (err) {
      if (err instanceof MailUniqueViolation) {
        throw new ProblemError(409, 'MAIL_DOMAIN_TAKEN', 'Email for this domain is already set up.');
      }
      throw err;
    }
    await this.event(actor, 'DOMAIN_ENABLED', domainName, {});
    // Mailboxes that already exist at the provider for this domain join this account.
    await this.importExistingMailboxes(actor, created).catch((err: unknown) => {
      console.warn(`[mail] importing existing mailboxes for ${domainName} failed: ${String(err)}`);
    });
    return domainDto(created, await this.mail.listMailboxes(actor.tenantId));
  }

  /**
   * Add mailboxes (and their aliases) that exist at the provider for this domain but not in this
   * account: created from another environment or the provider's panel. Nothing is changed at the
   * provider, and addresses already used anywhere in this database are left alone.
   */
  async importExistingMailboxes(actor: MailActor, d: MailDomainRecord): Promise<{ imported: string[] }> {
    if (!this.host.listMailboxes) return { imported: [] };
    const existing = await this.callHost(() => this.host.listMailboxes!(d.domainName));
    const imported: string[] = [];
    for (const box of existing) {
      const address = box.address.toLowerCase();
      if (!address.endsWith(`@${d.domainName}`) || (await this.mail.addressInUse(address))) continue;
      let rec: MailboxRecord;
      try {
        rec = await this.mail.createMailbox({
          tenantId: actor.tenantId,
          mailDomainId: d.mailDomainId,
          localPart: address.slice(0, address.lastIndexOf('@')),
          address,
          displayName: box.displayName || address.slice(0, address.lastIndexOf('@')),
          status: 'ACTIVE',
          extraStorageGb: 0,
          usedMb: box.usedMb,
          suspendedByBilling: false,
          providerRef: box.providerRef,
          recoveryEmail: null,
        });
      } catch (err) {
        if (err instanceof MailUniqueViolation) continue; // raced with another import/create
        throw err;
      }
      for (const alias of box.aliases) {
        if (await this.mail.addressInUse(alias.address)) continue;
        await this.mail
          .createAlias({ tenantId: actor.tenantId, mailboxId: rec.mailboxId, address: alias.address, providerRef: alias.providerRef })
          .catch((err: unknown) => {
            if (!(err instanceof MailUniqueViolation)) throw err;
          });
      }
      imported.push(address);
    }
    if (imported.length > 0) await this.event(actor, 'MAILBOXES_IMPORTED', d.domainName, { addresses: imported });
    return { imported };
  }

  /** "Find existing mailboxes" for a domain that already has email in this account. */
  async importForDomain(actor: MailActor, mailDomainId: string): Promise<{ imported: string[] }> {
    return this.importExistingMailboxes(actor, await this.requireVerifiedDomain(actor.tenantId, mailDomainId));
  }

  async dnsRecords(tenantId: string, mailDomainId: string): Promise<MailDnsRecordDto[]> {
    const d = await this.requireVerifiedDomain(tenantId, mailDomainId);
    return this.host.dnsRecords(d.domainName, d.providerRef ?? '');
  }

  private dnsActor(actor: MailActor): AuthUser {
    return {
      userId: actor.userId ?? '00000000-0000-0000-0000-000000000000',
      tenantId: actor.tenantId,
      email: actor.email ?? 'zoiko-mail@system',
      displayName: 'Zoiko Mail',
    } as AuthUser;
  }

  /** Refresh MANAGED/EXTERNAL from the domain's current nameservers. */
  private async syncDnsMode(d: MailDomainRecord): Promise<MailDomainRecord> {
    if (!d.domainId) return d;
    const owned = (await this.store.listDomains(d.tenantId)).find((x) => x.domainId === d.domainId);
    if (!owned) return d;
    const mode = usesZoikoDns(owned.nameservers) ? 'MANAGED' : 'EXTERNAL';
    if (mode === d.dnsMode) return d;
    return (await this.mail.updateMailDomain(d.tenantId, d.mailDomainId, { dnsMode: mode })) ?? d;
  }

  private async desiredDns(d: MailDomainRecord): Promise<MailDnsRecordDto[]> {
    const records = await this.callHost(() => this.host.dnsRecords(d.domainName, d.providerRef ?? ''));
    return this.dns ? this.dns.desired(records, this.host.mailHost) : records;
  }

  /** Write the email DNS records into the domain's Zoiko DNS zone. */
  async applyDns(actor: MailActor, mailDomainId: string, opts: { replaceMx: boolean }): Promise<MailDnsApplyResult> {
    let d = await this.syncDnsMode(await this.requireVerifiedDomain(actor.tenantId, mailDomainId));
    const dto = async () => domainDto((await this.requireDomain(actor.tenantId, mailDomainId)), await this.mail.listMailboxes(actor.tenantId));
    if (!this.dns || !d.domainId) return { domain: await dto(), dns: 'NOT_CONFIGURED', otherMx: [] };
    if (d.dnsMode === 'EXTERNAL') return { domain: await dto(), dns: 'EXTERNAL', otherMx: [] };
    try {
      await this.dns.apply(this.dnsActor(actor), d.domainId, await this.desiredDns(d), { ...opts, onSpfAdded: this.spfRecorder(actor, d.domainName) });
    } catch (err) {
      if (err instanceof MailDnsConflictError) return { domain: await dto(), dns: 'MX_CONFLICT', otherMx: err.otherMx };
      throw err;
    }
    if (d.status === 'PENDING_DNS') {
      d = (await this.mail.updateMailDomain(actor.tenantId, d.mailDomainId, { status: 'ACTIVE' })) ?? d;
    }
    await this.event(actor, 'DOMAIN_DNS_APPLIED', d.domainName, { replaceMx: opts.replaceMx });
    return { domain: await dto(), dns: 'APPLIED', otherMx: [] };
  }

  /** Zone + public DNS status. Zoiko-DNS domains get missing records (e.g. a late DKIM key) filled in. */
  async checkDns(actor: MailActor, mailDomainId: string): Promise<MailDnsCheckDto & { dnsMode: MailDomainDto['dnsMode'] }> {
    let d = await this.syncDnsMode(await this.requireVerifiedDomain(actor.tenantId, mailDomainId));
    if (!this.dns) throw new ProblemError(503, 'MAIL_DNS_UNAVAILABLE', 'DNS checks are not available');
    const desired = await this.desiredDns(d);
    const zoneId = d.dnsMode === 'MANAGED' ? d.domainId : null;
    let result = await this.dns.check(actor.tenantId, zoneId, d.domainName, desired);
    if (zoneId && result.records.some((r) => r.zone === 'MISSING')) {
      try {
        await this.dns.apply(this.dnsActor(actor), zoneId, desired, { replaceMx: false, onSpfAdded: this.spfRecorder(actor, d.domainName) });
        result = await this.dns.check(actor.tenantId, zoneId, d.domainName, desired);
      } catch {
        // MX conflict or a zone write the registrar refused: still show the check result.
        result = await this.dns.check(actor.tenantId, zoneId, d.domainName, desired);
      }
    }
    const zoneReady = zoneId !== null && result.records.filter((r) => r.record.purpose !== 'AUTOCONFIG').every((r) => r.zone === 'OK');
    const ready = result.receivingReady || zoneReady;
    if (d.status !== 'SUSPENDED' && (d.status === 'ACTIVE') !== ready) {
      d = (await this.mail.updateMailDomain(actor.tenantId, d.mailDomainId, { status: ready ? 'ACTIVE' : 'PENDING_DNS' })) ?? d;
    }
    return { ...result, dnsMode: d.dnsMode };
  }

  /** Remove email from a domain. Only when no mailboxes are left (forwards go with it). */
  async removeDomain(actor: MailActor, mailDomainId: string): Promise<void> {
    const d = await this.requireDomain(actor.tenantId, mailDomainId);
    const inUse = (await this.mail.listMailboxes(actor.tenantId)).some((m) => m.mailDomainId === d.mailDomainId);
    if (inUse) throw new ProblemError(409, 'MAIL_DOMAIN_IN_USE', 'Delete the mailboxes on this domain first.');
    for (const f of (await this.mail.listForwards(actor.tenantId)).filter((x) => x.mailDomainId === d.mailDomainId)) {
      if (f.providerRef) await this.callHost(() => this.host.removeForward(f.providerRef!));
    }
    // Take our records out of Zoiko DNS before the provider forgets the domain (DKIM lookup).
    if (this.dns && d.domainId && d.dnsMode === 'MANAGED') {
      const desired = await this.desiredDns(d).catch(() => null);
      if (desired) await this.dns.remove(this.dnsActor(actor), d.domainId, desired, await this.ownedSpf(actor.tenantId, d.domainName));
    }
    if (d.providerRef) await this.callHost(() => this.host.removeDomain(d.providerRef!));
    await this.mail.deleteMailDomain(actor.tenantId, d.mailDomainId);
    await this.event(actor, 'DOMAIN_REMOVED', d.domainName, {});
  }

  /**
   * Whether this account has email set up on a domain, and how many mailboxes it has. Used when
   * transferring the domain away: the sender must acknowledge these mailboxes will be deleted.
   */
  async countDomainMailboxes(
    tenantId: string,
    domainName: string,
  ): Promise<{ hasEmail: boolean; mailboxCount: number }> {
    const d = await this.mail.findMailDomainByName(domainName);
    if (!d || d.tenantId !== tenantId) return { hasEmail: false, mailboxCount: 0 };
    const mailboxCount = (await this.mail.listMailboxes(tenantId)).filter(
      (m) => m.mailDomainId === d.mailDomainId,
    ).length;
    return { hasEmail: true, mailboxCount };
  }

  /**
   * Permanently delete all email for a domain this account owns: every mailbox (and its stored mail
   * at the provider), its forwards, and the mail domain itself. Called when the domain is transferred
   * to another account, since email does not move with it. No-op if this account has no email here.
   */
  async purgeDomainEmail(actor: MailActor, domainName: string): Promise<void> {
    const d = await this.mail.findMailDomainByName(domainName);
    if (!d || d.tenantId !== actor.tenantId) return;
    const boxes = (await this.mail.listMailboxes(actor.tenantId)).filter(
      (m) => m.mailDomainId === d.mailDomainId,
    );
    for (const box of boxes) {
      await this.deleteMailbox(actor, box.mailboxId, 'STOP_PAYING');
    }
    await this.removeDomain(actor, d.mailDomainId);
  }

  // ---------------------------------------------------- domains registered elsewhere
  //
  // Ownership is proved first with the account's own Zoiko TXT record (ExternalMailDomains). After
  // that, the provider (Openprovider) still wants its own TXT check, which has no API: our team
  // adds the domain in the Openprovider control panel, saves the code here, and presses Verify
  // there. Until then the domain stays PENDING_VERIFICATION and nothing can be ordered or billed.

  /** Email record for a domain whose ownership this account has proved. Taken anywhere: MAIL_DOMAIN_TAKEN. */
  async createExternalMailDomain(actor: MailActor, domainName: string): Promise<MailDomainRecord> {
    const existing = await this.mail.findMailDomainByName(domainName);
    if (existing) {
      if (existing.tenantId === actor.tenantId) return existing;
      throw new ProblemError(409, 'MAIL_DOMAIN_TAKEN', 'Email for this domain is already set up in another account.');
    }
    try {
      const created = await this.mail.createMailDomain({
        tenantId: actor.tenantId,
        domainId: null,
        domainName,
        dnsMode: 'EXTERNAL',
        status: 'PENDING_VERIFICATION',
        providerRef: null,
      });
      await this.event(actor, 'EXTERNAL_DOMAIN_ADDED', domainName, {});
      return created;
    } catch (err) {
      if (err instanceof MailUniqueViolation) {
        throw new ProblemError(409, 'MAIL_DOMAIN_TAKEN', 'Email for this domain is already set up in another account.');
      }
      throw err;
    }
  }

  /** Any account's mail domain (admin and background jobs). */
  async findMailDomain(mailDomainId: string): Promise<MailDomainRecord | null> {
    return (await this.mail.listAllMailDomains()).find((x) => x.mailDomainId === mailDomainId) ?? null;
  }

  async mailboxCount(tenantId: string, mailDomainId: string): Promise<number> {
    return (await this.mail.listMailboxes(tenantId)).filter((m) => m.mailDomainId === mailDomainId).length;
  }

  /** Is the provider's ownership TXT record (with the saved code) live? null: no code saved yet. */
  async providerTxtFound(d: MailDomainRecord): Promise<boolean | null> {
    if (!d.verificationCode) return null;
    try {
      const txt = await this.resolver.resolveTxt(verificationHost(d.domainName), d.domainName);
      const want = d.verificationCode.trim();
      return txt.some((parts) => parts.join('').trim().replace(/^"|"$/g, '') === want);
    } catch {
      return false; // not published yet (or not visible): never treat a lookup error as found
    }
  }

  private async requirePendingExternal(mailDomainId: string): Promise<MailDomainRecord> {
    const d = await this.findMailDomain(mailDomainId);
    if (!d || d.domainId !== null) throw new ProblemError(404, 'MAIL_DOMAIN_NOT_FOUND', 'Email domain not found');
    if (d.status !== 'PENDING_VERIFICATION') {
      throw new ProblemError(409, 'MAIL_DOMAIN_ALREADY_VERIFIED', `${d.domainName} is already activated.`);
    }
    return d;
  }

  /** Admin: save the code the Openprovider panel showed when the domain was added there. */
  async adminSetVerificationCode(admin: MailActor, mailDomainId: string, code: string): Promise<MailDomainRecord> {
    const d = await this.requirePendingExternal(mailDomainId);
    const updated = await this.mail.updateMailDomain(d.tenantId, d.mailDomainId, { verificationCode: code });
    await this.event({ ...admin, tenantId: d.tenantId }, 'EXTERNAL_DOMAIN_CODE_SET', d.domainName, {});
    return updated ?? d;
  }

  /**
   * Admin: the domain was verified in the Openprovider panel. Requires the provider's TXT record
   * to be live (the panel's check needs it too), then links the domain at the provider.
   */
  async adminMarkVerified(admin: MailActor & { email: string }, mailDomainId: string): Promise<MailDomainRecord> {
    const d = await this.requirePendingExternal(mailDomainId);
    if (!d.verificationCode) {
      throw new ProblemError(409, 'MAIL_VERIFICATION_CODE_MISSING', 'Save the code from the Openprovider panel first.');
    }
    if (!(await this.providerTxtFound(d))) {
      throw new ProblemError(
        409,
        'MAIL_VERIFICATION_TXT_MISSING',
        `The TXT record ${verificationHost(d.domainName)} with this code is not visible in public DNS yet. Ask the customer to add it, wait a few minutes, then try again.`,
      );
    }
    const { providerRef } = await this.callHost(() => this.host.enableDomain(d.domainName));
    await this.mail.updateMailDomain(d.tenantId, d.mailDomainId, {
      status: 'PENDING_DNS',
      providerRef,
      verifiedAt: new Date().toISOString(),
      verifiedBy: admin.email,
    });
    const actor = { ...admin, tenantId: d.tenantId };
    await this.event(actor, 'EXTERNAL_DOMAIN_VERIFIED', d.domainName, {});
    const fresh = await this.requireDomain(d.tenantId, d.mailDomainId);
    await this.importExistingMailboxes(actor, fresh).catch((err: unknown) => {
      console.warn(`[mail] importing existing mailboxes for ${d.domainName} failed: ${String(err)}`);
    });
    return fresh;
  }

  // ---------------------------------------------------------------- mailboxes

  async listMailboxes(tenantId: string): Promise<MailboxDto[]> {
    const [boxes, aliases, sub] = await Promise.all([
      this.mail.listMailboxes(tenantId),
      this.mail.listAliases(tenantId),
      this.mail.getLiveSubscription(tenantId),
    ]);
    const plan = await this.storagePlan(sub);
    const twoFactor = new Set(await this.mail.listTwoFactorAddresses(boxes.map((m) => m.address)));
    return boxes.map((m) => ({
      ...mailboxDto(m, plan, aliases.filter((a) => a.mailboxId === m.mailboxId)),
      twoFactorEnabled: twoFactor.has(m.address),
    }));
  }

  async createMailbox(actor: MailActor, input: CreateMailboxInput): Promise<MailboxDto> {
    const d = await this.requireVerifiedDomain(actor.tenantId, input.mailDomainId);
    if (d.status === 'SUSPENDED') throw new ProblemError(409, 'MAIL_DOMAIN_SUSPENDED', 'Email on this domain is suspended.');
    const address = `${input.localPart}@${d.domainName}`;
    if (input.recoveryEmail && input.recoveryEmail === address) {
      throw new ProblemError(422, 'RECOVERY_SAME_AS_MAILBOX', 'Use a different email address for recovery.');
    }

    // Hold a per-tenant seat lock across the whole seat-check → provider-create → DB-insert
    // sequence, so concurrent creates cannot each pass `used < seats` and overshoot paid seats.
    const { box, plan } = await this.mail.withSeatLock(actor.tenantId, async () => {
      const { plan } = await this.requireSeat(actor.tenantId);
      await this.requireFreeAddress(address);
      const { providerRef } = await this.callHost(() =>
        this.host.createMailbox({
          domainRef: d.providerRef ?? '',
          address,
          displayName: input.displayName,
          password: input.password,
          storageGb: plan.storageGb,
        }),
      );
      try {
        const created = await this.mail.createMailbox({
          tenantId: actor.tenantId,
          mailDomainId: d.mailDomainId,
          localPart: input.localPart,
          address,
          displayName: input.displayName,
          status: 'ACTIVE',
          extraStorageGb: 0,
          usedMb: 0,
          suspendedByBilling: false,
          providerRef,
          recoveryEmail: null,
        });
        return { box: created, plan };
      } catch (err) {
        // Lost a race for the address: undo at the provider so we don't pay for an orphan.
        await this.host.deleteMailbox(providerRef).catch(() => undefined);
        await this.replaceProviderSeat(actor.tenantId);
        if (err instanceof MailUniqueViolation) throw addressTaken(address);
        throw err;
      }
    });

    await this.remember(address, input.password);
    await this.event(actor, 'MAILBOX_CREATED', address, {});
    // A recovery email given at creation is saved once its code is entered.
    if (input.recoveryEmail) {
      await this.startRecoveryVerification(actor, box.mailboxId, input.recoveryEmail).catch((err: unknown) =>
        console.warn('[mail] could not send recovery code', err),
      );
    }
    return mailboxDto(box, plan, []);
  }

  async updateMailbox(actor: MailActor, mailboxId: string, input: UpdateMailboxInput): Promise<MailboxDto> {
    const box = await this.requireMailbox(actor.tenantId, mailboxId);
    if (input.displayName !== undefined && input.displayName !== box.displayName && box.providerRef) {
      await this.callHost(() => this.host.updateMailbox(box.providerRef!, { displayName: input.displayName }));
    }
    if (input.suspended !== undefined && (box.status === 'SUSPENDED') !== input.suspended && box.providerRef) {
      await this.callHost(() => this.host.setSuspended(box.providerRef!, input.suspended!));
      if (input.suspended) {
        // Open webmail sessions end now, not when they next touch the mail server.
        this.onSuspended?.(box.address);
      } else {
        // Suspending replaced the password at the provider: put the saved one back so the user
        // signs in as before. Without a saved copy they set a new one (page shows how).
        const saved = await this.vault?.load(box.address).catch(() => null);
        if (saved) await this.callHost(() => this.host.setPassword(box.providerRef!, saved));
      }
    }
    if (input.recoveryEmail !== undefined) {
      // Adding or changing it needs the emailed code (startRecoveryVerification); only removing is direct.
      if (input.recoveryEmail) {
        throw new ProblemError(422, 'RECOVERY_VERIFY_REQUIRED', 'Verify the recovery email with the code we send to it.');
      }
      await this.mail.setRecoveryEmail(actor.tenantId, mailboxId, null);
      await this.mail.deleteRecoveryPending(mailboxId);
    }
    const updated = await this.mail.updateMailbox(actor.tenantId, mailboxId, {
      displayName: input.displayName,
      status: input.suspended === undefined ? undefined : input.suspended ? 'SUSPENDED' : 'ACTIVE',
    });
    await this.event(actor, 'MAILBOX_UPDATED', box.address, {
      ...(input.displayName !== undefined ? { displayName: true } : {}),
      ...(input.suspended !== undefined ? { suspended: input.suspended } : {}),
      ...(input.recoveryEmail !== undefined ? { recoveryEmail: true } : {}),
    });
    return this.toDto(actor.tenantId, updated!);
  }

  async setPassword(actor: MailActor, mailboxId: string, password: string): Promise<void> {
    const box = await this.requireMailbox(actor.tenantId, mailboxId);
    if (box.providerRef) await this.callHost(() => this.host.setPassword(box.providerRef!, password));
    await this.remember(box.address, password);
    await this.event(actor, 'MAILBOX_PASSWORD_SET', box.address, {});
  }

  // ---------------------------------------------------------------- recovery email (verified by code)

  private recoverySender?: (m: { to: string; address: string; code: string }) => Promise<void>;
  private recoverySecret = randomBytes(32).toString('hex');

  enableRecoveryVerification(sender: (m: { to: string; address: string; code: string }) => Promise<void>, secret: string): void {
    this.recoverySender = sender;
    this.recoverySecret = secret;
  }

  private recoveryHash(mailboxId: string, email: string, code: string): string {
    return createHmac('sha256', this.recoverySecret).update(`recovery:${mailboxId}:${email}:${code}`).digest('hex');
  }

  /** Sends a 6-digit code to the new recovery email; it is saved only when the code is entered. */
  async startRecoveryVerification(actor: MailActor, mailboxId: string, email: string): Promise<{ email: string; expiresAt: string }> {
    const box = await this.requireMailbox(actor.tenantId, mailboxId);
    const to = email.trim().toLowerCase();
    if (to === box.address) {
      throw new ProblemError(422, 'RECOVERY_SAME_AS_MAILBOX', 'Use an email address outside this mailbox.');
    }
    if (to === box.recoveryEmail) throw new ProblemError(422, 'RECOVERY_UNCHANGED', 'This is already the recovery email.');
    if (!this.recoverySender) throw new ProblemError(503, 'RECOVERY_UNAVAILABLE', 'Email codes cannot be sent right now.');
    const pending = await this.mail.getRecoveryPending(mailboxId);
    if (pending && Date.now() - Date.parse(pending.createdAt) < RECOVERY_RESEND_MS) {
      throw new ProblemError(429, 'RECOVERY_CODE_RECENT', 'A code was just sent. Wait a minute before asking for another.');
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = new Date(Date.now() + RECOVERY_TTL_MS).toISOString();
    await this.mail.saveRecoveryPending({ mailboxId, email: to, codeHash: this.recoveryHash(mailboxId, to, code), expiresAt });
    try {
      await this.recoverySender({ to, address: box.address, code });
    } catch {
      await this.mail.deleteRecoveryPending(mailboxId);
      throw new ProblemError(502, 'RECOVERY_SEND_FAILED', 'The code could not be sent to that address. Check it and try again.');
    }
    await this.event(actor, 'MAILBOX_RECOVERY_CODE_SENT', box.address, {});
    return { email: to, expiresAt };
  }

  /** Checks the code and saves the recovery email. */
  async confirmRecoveryVerification(actor: MailActor, mailboxId: string, code: string): Promise<MailboxDto> {
    const box = await this.requireMailbox(actor.tenantId, mailboxId);
    const pending = await this.mail.getRecoveryPending(mailboxId);
    if (!pending) throw new ProblemError(400, 'RECOVERY_CODE_INVALID', 'Request a new code.');
    if (Date.parse(pending.expiresAt) < Date.now()) {
      await this.mail.deleteRecoveryPending(mailboxId);
      throw new ProblemError(410, 'RECOVERY_CODE_EXPIRED', 'This code has expired. Request a new one.');
    }
    if (pending.attempts >= RECOVERY_MAX_ATTEMPTS) {
      await this.mail.deleteRecoveryPending(mailboxId);
      throw new ProblemError(429, 'RECOVERY_CODE_LOCKED', 'Too many wrong codes. Request a new one.');
    }
    const given = Buffer.from(this.recoveryHash(mailboxId, pending.email, code.trim()), 'hex');
    const want = Buffer.from(pending.codeHash, 'hex');
    if (given.length !== want.length || !timingSafeEqual(given, want)) {
      await this.mail.bumpRecoveryAttempts(mailboxId);
      if (pending.attempts + 1 >= RECOVERY_MAX_ATTEMPTS) {
        await this.mail.deleteRecoveryPending(mailboxId);
        throw new ProblemError(429, 'RECOVERY_CODE_LOCKED', 'Too many wrong codes. Request a new one.');
      }
      throw new ProblemError(400, 'RECOVERY_CODE_INVALID', 'That code is not correct.');
    }
    await this.mail.setRecoveryEmail(actor.tenantId, mailboxId, pending.email);
    await this.mail.deleteRecoveryPending(mailboxId);
    await this.event(actor, 'MAILBOX_RECOVERY_VERIFIED', box.address, {});
    return this.toDto(actor.tenantId, (await this.mail.getMailbox(actor.tenantId, mailboxId))!);
  }

  // ---------------------------------------------------------------- one-click webmail

  private vault?: MailboxVault;
  private tickets?: WebmailTickets;

  /** Enables "Open webmail" (sign in to a mailbox from Zoiko Domains without its password). */
  enableWebmailSso(vault: MailboxVault, tickets: WebmailTickets): void {
    this.vault = vault;
    this.tickets = tickets;
  }

  /** Saves the password for one-click sign-in; never blocks the action that set it. */
  private async remember(address: string, password: string): Promise<void> {
    await this.vault?.save(address, password).catch((err: unknown) => console.warn('[mail] could not save mailbox password', err));
  }

  /** A single-use ticket that opens this mailbox in webmail; the mailbox must belong to the caller's account. */
  async webmailTicket(actor: MailActor, mailboxId: string): Promise<{ ticket: string; address: string; passwordKnown: boolean }> {
    if (!this.vault || !this.tickets) {
      throw new ProblemError(503, 'WEBMAIL_SSO_UNAVAILABLE', 'One-click webmail is not set up on this server.');
    }
    const box = await this.requireMailbox(actor.tenantId, mailboxId);
    if (box.status !== 'ACTIVE' || box.suspendedByBilling) {
      throw new ProblemError(409, 'MAILBOX_SUSPENDED', 'This mailbox is suspended. Restore it first.');
    }
    const passwordKnown = (await this.vault.load(box.address)) !== null;
    await this.event(actor, 'MAILBOX_WEBMAIL_OPENED', box.address, {});
    return { ticket: this.tickets.issue(box.address), address: box.address, passwordKnown };
  }

  /** Permanently delete a mailbox and its aliases. The route requires a fresh step-up. */
  /**
   * Delete one mailbox now. `KEEP_SLOT` keeps paying for its seat (a new user can take it);
   * `STOP_PAYING` also drops one seat from the next renewal. Only this mailbox is touched.
   */
  async deleteMailbox(actor: MailActor, mailboxId: string, mode: 'KEEP_SLOT' | 'STOP_PAYING' = 'KEEP_SLOT'): Promise<void> {
    const box = await this.requireMailbox(actor.tenantId, mailboxId);
    // Provider first: if it fails nothing has changed here. The row + seat change then commit together.
    if (box.providerRef) await this.callHost(() => this.host.deleteMailbox(box.providerRef!));
    // On a provider that deletes the mailbox outright (no reusable empty seat, e.g. Openprovider) the
    // seat is gone the moment the mailbox is: drop one purchased seat now and never hold/re-buy an
    // empty slot. Otherwise KEEP_SLOT keeps the paid seat and STOP_PAYING drops it at renewal.
    const immediate = this.host.reusableSeats === false;
    const release = immediate ? 'IMMEDIATE' : mode === 'STOP_PAYING' ? 'RENEWAL' : 'NONE';
    const res = await this.mail.deleteMailboxAndSeat(actor.tenantId, mailboxId, release);
    if (!res.deleted) return; // a concurrent delete already finished the job
    await this.vault?.forget(box.address).catch(() => undefined);
    await this.mail.deleteMailboxTwoFactor(box.address).catch(() => undefined);
    await this.event(actor, 'MAILBOX_DELETED', box.address, { mode, release, seatReleased: res.seatReleased, wasCancelled: Boolean(box.cancelAtRenewal) });
    // The provider ended that seat with the mailbox; buy it back only when we keep a reusable paid slot.
    if (!immediate && box.providerRef && mode === 'KEEP_SLOT' && !box.cancelAtRenewal) await this.replaceProviderSeat(actor.tenantId);
  }

  /**
   * Cancel (or undo cancelling) one mailbox at the next renewal. It keeps working until then;
   * at renewal it is deleted and its seat is not charged. Other mailboxes are not affected.
   */
  async setMailboxCancelAtRenewal(actor: MailActor, mailboxId: string, cancel: boolean): Promise<MailboxDto> {
    await this.requireMailbox(actor.tenantId, mailboxId);
    const res = await this.mail.setMailboxCancelAtRenewal(actor.tenantId, mailboxId, cancel);
    if (!res.ok) {
      if (res.reason === 'NOT_FOUND') throw new ProblemError(404, 'MAIL_MAILBOX_NOT_FOUND', 'Mailbox not found');
      if (res.reason === 'NO_PLAN') throw new ProblemError(404, 'MAIL_NO_PLAN', 'You do not have an email plan yet.');
      throw new ProblemError(409, 'MAIL_SEATS_NEED_PAYMENT', 'Your renewal has no free seat for this mailbox. Add a mailbox seat first, or raise your renewal count.');
    }
    if (res.changed) {
      await this.event(actor, cancel ? 'MAILBOX_CANCEL_SCHEDULED' : 'MAILBOX_CANCEL_UNDONE', res.mailbox.address, { renewalSeats: res.renewalSeats });
    }
    return this.toDto(actor.tenantId, res.mailbox);
  }
  private async replaceProviderSeat(tenantId: string): Promise<void> {
    if (!this.host.purchaseSeats) return;
    const sub = await this.mail.getLiveSubscription(tenantId);
    if (!sub || sub.status !== 'ACTIVE' || sub.cancelAtPeriodEnd) return;
    const used = (await this.mail.listMailboxes(tenantId)).length;
    if (used >= (sub.pendingSeats ?? sub.seats)) return;
    await this.host.purchaseSeats(1).catch((err: unknown) =>
      console.warn(`[mail] replacement seat for ${tenantId}: ${err instanceof Error ? err.message : String(err)}`),
    );
  }

  /** Domain admin: turn off a user's webmail two-factor (lost phone); they can set it up again. */
  async resetTwoFactor(actor: MailActor, mailboxId: string): Promise<MailboxDto> {
    const box = await this.requireMailbox(actor.tenantId, mailboxId);
    await this.mail.deleteMailboxTwoFactor(box.address);
    await this.event(actor, 'MAILBOX_2FA_RESET', box.address, {});
    return this.toDto(actor.tenantId, box);
  }

  // ---------------------------------------------------------------- aliases

  async addAlias(actor: MailActor, mailboxId: string, localPart: string): Promise<MailboxDto> {
    const box = await this.requireMailbox(actor.tenantId, mailboxId);
    const d = await this.requireDomain(actor.tenantId, box.mailDomainId);
    this.assertDomainNotSuspended(d);
    const address = `${localPart}@${d.domainName}`;
    await this.requireFreeAddress(address);
    const { providerRef } = await this.callHost(() => this.host.addAlias(box.providerRef ?? '', address));
    try {
      await this.mail.createAlias({ tenantId: actor.tenantId, mailboxId, address, providerRef });
    } catch (err) {
      await this.host.removeAlias(providerRef).catch(() => undefined);
      if (err instanceof MailUniqueViolation) throw addressTaken(address);
      throw err;
    }
    await this.event(actor, 'ALIAS_ADDED', address, { mailbox: box.address });
    return this.toDto(actor.tenantId, box);
  }

  async removeAlias(actor: MailActor, aliasId: string): Promise<void> {
    const alias = await this.mail.getAlias(actor.tenantId, aliasId);
    if (!alias) throw new ProblemError(404, 'MAIL_ALIAS_NOT_FOUND', 'Alias not found');
    if (alias.providerRef) await this.callHost(() => this.host.removeAlias(alias.providerRef!));
    await this.mail.deleteAlias(actor.tenantId, aliasId);
    await this.event(actor, 'ALIAS_REMOVED', alias.address, {});
  }

  // ---------------------------------------------------------------- forwards

  async listForwards(tenantId: string): Promise<MailForwardDto[]> {
    return (await this.mail.listForwards(tenantId)).map(forwardDto);
  }

  async createForward(actor: MailActor, input: CreateMailForwardInput): Promise<MailForwardDto> {
    if (this.host.supportsForwarding === false) {
      throw new ProblemError(422, 'MAIL_FORWARDING_UNAVAILABLE', 'Forwarding to outside addresses is not available. Add an alias to a mailbox instead.');
    }
    const d = await this.requireVerifiedDomain(actor.tenantId, input.mailDomainId);
    this.assertDomainNotSuspended(d);
    const source = `${input.localPart}@${d.domainName}`;
    const targets = [...new Set(input.targets)];
    if (targets.includes(source)) {
      throw new ProblemError(422, 'MAIL_FORWARD_LOOP', 'An address cannot forward to itself.');
    }
    // Reject a two-hop loop: a target that already forwards back to this source (A→B while B→A).
    const existingForwards = await this.mail.listForwards(actor.tenantId);
    const loopTarget = targets.find((t) =>
      existingForwards.some(
        (f) => f.sourceAddress.toLowerCase() === t.toLowerCase() && f.targets.some((ft) => ft.toLowerCase() === source.toLowerCase()),
      ),
    );
    if (loopTarget) {
      throw new ProblemError(422, 'MAIL_FORWARD_LOOP', `${loopTarget} already forwards back to ${source}, which would create a mail loop.`);
    }
    await this.requireFreeAddress(source);
    const { providerRef } = await this.callHost(() => this.host.addForward(d.providerRef ?? '', source, targets));
    try {
      const f = await this.mail.createForward({
        tenantId: actor.tenantId,
        mailDomainId: d.mailDomainId,
        sourceAddress: source,
        targets,
        providerRef,
      });
      await this.event(actor, 'FORWARD_CREATED', source, { targets: targets.length });
      return forwardDto(f);
    } catch (err) {
      await this.host.removeForward(providerRef).catch(() => undefined);
      if (err instanceof MailUniqueViolation) throw addressTaken(source);
      throw err;
    }
  }

  async deleteForward(actor: MailActor, forwardId: string): Promise<void> {
    const f = await this.mail.getForward(actor.tenantId, forwardId);
    if (!f) throw new ProblemError(404, 'MAIL_FORWARD_NOT_FOUND', 'Forward not found');
    if (f.providerRef) await this.callHost(() => this.host.removeForward(f.providerRef!));
    await this.mail.deleteForward(actor.tenantId, forwardId);
    await this.event(actor, 'FORWARD_DELETED', f.sourceAddress, {});
  }

  // ---------------------------------------------------------------- helpers

  private async requireDomain(tenantId: string, mailDomainId: string): Promise<MailDomainRecord> {
    const d = await this.mail.getMailDomain(tenantId, mailDomainId);
    if (!d) throw new ProblemError(404, 'MAIL_DOMAIN_NOT_FOUND', 'Email domain not found');
    return d;
  }

  /** A domain the provider knows about: not one still waiting for its ownership check. */
  private async requireVerifiedDomain(tenantId: string, mailDomainId: string): Promise<MailDomainRecord> {
    const d = await this.requireDomain(tenantId, mailDomainId);
    if (d.status === 'PENDING_VERIFICATION') {
      throw new ProblemError(
        409,
        'MAIL_DOMAIN_NOT_VERIFIED',
        `We have not verified that you own ${d.domainName} yet. Add the TXT record shown for it; mailboxes can be created once it is verified.`,
      );
    }
    return d;
  }

  /** New email resources (mailboxes, aliases, forwards) cannot be created on a suspended domain. */
  private assertDomainNotSuspended(d: MailDomainRecord): void {
    if (d.status === 'SUSPENDED') {
      throw new ProblemError(409, 'MAIL_DOMAIN_SUSPENDED', 'Email on this domain is suspended.');
    }
  }

  private async requireMailbox(tenantId: string, mailboxId: string): Promise<MailboxRecord> {
    const m = await this.mail.getMailbox(tenantId, mailboxId);
    if (!m) throw new ProblemError(404, 'MAILBOX_NOT_FOUND', 'Mailbox not found');
    return m;
  }

  private async requireSeat(tenantId: string): Promise<{ sub: MailSubscriptionRecord; plan: MailPlanRecord }> {
    const sub = await this.mail.getLiveSubscription(tenantId);
    if (!sub || sub.seats === 0) {
      throw new ProblemError(402, 'MAIL_NO_PLAN', 'Choose an email plan before creating mailboxes.');
    }
    if (sub.status !== 'ACTIVE') {
      throw new ProblemError(402, 'MAIL_PLAN_INACTIVE', 'Your email plan needs attention before you can add mailboxes.');
    }
    const used = (await this.mail.listMailboxes(tenantId)).length;
    if (used >= sub.seats) {
      throw new ProblemError(409, 'MAIL_SEATS_FULL', `All ${sub.seats} mailboxes in your plan are in use. Add more to continue.`, {
        seats: sub.seats,
        used,
      });
    }
    const plan = await this.mail.getPlan(sub.planCode);
    if (!plan) throw new ProblemError(500, 'MAIL_PLAN_MISSING', 'Email plan is missing');
    return { sub, plan };
  }

  /**
   * Plan whose storage a mailbox shows: the workspace's plan, or (no plan yet, e.g. imported
   * mailboxes) the standard plan, which is what the provider gives every mailbox.
   */
  private async storagePlan(sub: MailSubscriptionRecord | null): Promise<MailPlanRecord | null> {
    if (sub) return this.mail.getPlan(sub.planCode);
    const plans = await this.mail.listPlans(true);
    return [...plans].sort((x, y) => x.priceMonthMinor - y.priceMonthMinor)[0] ?? null;
  }

  private async requireFreeAddress(address: string): Promise<void> {
    if (await this.mail.addressInUse(address)) throw addressTaken(address);
  }

  private async toDto(tenantId: string, box: MailboxRecord): Promise<MailboxDto> {
    const [aliases, sub] = await Promise.all([this.mail.listAliases(tenantId), this.mail.getLiveSubscription(tenantId)]);
    const plan = await this.storagePlan(sub);
    const twoFactorEnabled = (await this.mail.listTwoFactorAddresses([box.address])).length > 0;
    return { ...mailboxDto(box, plan, aliases.filter((a) => a.mailboxId === box.mailboxId)), twoFactorEnabled };
  }

  /** Provider failures become clean API errors; no provider names leak to customers. */
  private async callHost<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof MailHostError && err.providerCode === 'NO_FREE_SUBSCRIPTION') {
        console.warn(`[mail] ${err.message}`);
        throw new ProblemError(
          409,
          'MAIL_SEAT_NOT_READY',
          'Your paid mailbox is still being set up. Please try again in a few minutes, or contact support if this continues.',
        );
      }
      if (err instanceof MailHostError) {
        // Support needs the provider's own message; customers only see the generic one.
        console.warn(`[mail] provider error ${err.providerCode ?? ''}: ${err.message}`);
        throw new ProblemError(
          err.retryable ? 503 : 502,
          err.retryable ? 'MAIL_PROVIDER_UNAVAILABLE' : 'MAIL_PROVIDER_ERROR',
          err.retryable
            ? 'Email service is temporarily unavailable. Please try again in a few minutes.'
            : 'The email service could not complete this change. Please contact support.',
          { providerCode: err.providerCode ?? null },
        );
      }
      throw err;
    }
  }

  /** Logs the SPF entries Zoiko adds to a domain, so removal can take out exactly those. */
  private spfRecorder(actor: MailActor, domainName: string) {
    return async (mechanisms: string[]) => {
      if (mechanisms.length) await this.event(actor, 'DOMAIN_SPF_ADDED', domainName, { mechanisms });
    };
  }

  /** SPF entries Zoiko added to this domain; undefined for domains set up before this was recorded. */
  private async ownedSpf(tenantId: string, domainName: string): Promise<string[] | undefined> {
    const events = (await this.mail.listEvents(tenantId, 5000)).filter((e) => e.action === 'DOMAIN_SPF_ADDED' && e.target === domainName);
    if (events.length === 0) return undefined;
    return [...new Set(events.flatMap((e) => (Array.isArray(e.detail.mechanisms) ? (e.detail.mechanisms as string[]) : [])))];
  }

  private async event(actor: MailActor, action: string, target: string, detail: Record<string, unknown>) {
    await this.mail.recordEvent({ tenantId: actor.tenantId, actorUserId: actor.userId, action, target, detail });
  }
}

function addressTaken(address: string) {
  return new ProblemError(409, 'MAIL_ADDRESS_TAKEN', `${address} is already in use.`);
}

function planDto(p: MailPlanRecord): MailPlanDto {
  return {
    code: p.code,
    name: p.name,
    storageGb: p.storageGb,
    priceMonthMinor: p.priceMonthMinor,
    priceYearMinor: p.priceYearMinor,
    currency: p.currency,
  };
}

function planAdminDto(p: MailPlanRecord): MailPlanAdminDto {
  return { ...planDto(p), wholesaleMonthMinor: p.wholesaleMonthMinor, active: p.active, sortOrder: p.sortOrder };
}

function subscriptionDto(s: MailSubscriptionRecord): MailSubscriptionDto {
  return {
    subscriptionId: s.subscriptionId,
    planCode: s.planCode,
    seats: s.seats,
    interval: s.interval,
    status: s.status,
    currentPeriodEnd: s.currentPeriodEnd,
    cancelAtPeriodEnd: s.cancelAtPeriodEnd,
  };
}

function domainDto(d: MailDomainRecord, boxes: MailboxRecord[]): MailDomainDto {
  return {
    mailDomainId: d.mailDomainId,
    domainId: d.domainId,
    domainName: d.domainName,
    dnsMode: d.dnsMode,
    status: d.status,
    mailboxCount: boxes.filter((m) => m.mailDomainId === d.mailDomainId).length,
    createdAt: d.createdAt,
    registeredElsewhere: d.domainId === null,
    verification:
      d.status === 'PENDING_VERIFICATION' ? { host: verificationHost(d.domainName), value: d.verificationCode ?? null } : null,
  };
}

/** Where the owner publishes the provider's ownership code. */
export function verificationHost(domainName: string): string {
  return `_openprovider-domain-verification.${domainName}`;
}

function mailboxDto(m: MailboxRecord, plan: MailPlanRecord | null, aliases: Array<{ aliasId: string; address: string }>): MailboxDto {
  return {
    mailboxId: m.mailboxId,
    mailDomainId: m.mailDomainId,
    address: m.address,
    localPart: m.localPart,
    displayName: m.displayName,
    status: m.status,
    storageGb: (plan?.storageGb ?? 0) + m.extraStorageGb,
    usedMb: m.usedMb,
    aliases: aliases.map((a) => ({ aliasId: a.aliasId, address: a.address })),
    recoveryEmail: m.recoveryEmail ?? null,
    cancelAtRenewal: Boolean(m.cancelAtRenewal),
    createdAt: m.createdAt,
  };
}

function forwardDto(f: { forwardId: string; mailDomainId: string; sourceAddress: string; targets: string[]; createdAt: string }): MailForwardDto {
  return {
    forwardId: f.forwardId,
    mailDomainId: f.mailDomainId,
    sourceAddress: f.sourceAddress,
    targets: f.targets,
    createdAt: f.createdAt,
  };
}
