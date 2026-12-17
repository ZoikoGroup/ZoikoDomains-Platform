import { randomBytes } from 'node:crypto';
import type { AdminExternalDomainDto, ExternalDomainDto, ExternalDomainStage } from '@zoiko/shared';
import { ProblemError } from '../services/errors.js';
import type { EmailService } from '../services/email-service.js';
import type { Store } from '../store/types.js';
import { systemResolver, type MailDnsResolver } from './mail-dns.js';
import { verificationHost, type MailActor, type MailService } from './mail-service.js';
import { MailUniqueViolation, type MailDomainClaimRecord, type MailDomainRecord, type MailStore } from './store.js';

/** Where the owner publishes our ownership token. */
export const OWNERSHIP_LABEL = '_zoiko-verify';
const PENDING_RECHECK_MS = 5 * 60_000;
const OWNERSHIP_RECHECK_MS = 24 * 60 * 60_000;
const CLAIM_EXPIRES_MS = 30 * 24 * 60 * 60_000;
const MAX_OPEN_CLAIMS_PER_ACCOUNT = 25;

const isOpen = (c: MailDomainClaimRecord) => c.status === 'PENDING' || c.status === 'VERIFIED' || c.status === 'CONFLICT';

/**
 * "Own domains": email on domains registered at another registrar (GoDaddy, Namecheap...).
 *
 * Each account proves control of the domain with its own token (TXT _zoiko-verify.<domain>), so:
 * - asking for a domain never blocks anyone else: only proof counts;
 * - the first account to prove control gets it, and other open claims are closed;
 * - nobody can take a domain from the account using it (that needs support: CONFLICT);
 * - ownership is re-checked daily, and a removed record is flagged to the customer and admins.
 */
export class ExternalMailDomains {
  constructor(
    private readonly mail: MailStore,
    private readonly store: Store,
    private readonly mailService: MailService,
    private readonly resolver: MailDnsResolver = systemResolver,
    private readonly now: () => Date = () => new Date(),
    /** Optional: notify the customer by email when their domain is activated. */
    private readonly email?: Pick<EmailService, 'sendMailPlanNoticeEmail'>,
  ) {}

  // ---------------------------------------------------------------- customer

  async list(tenantId: string): Promise<ExternalDomainDto[]> {
    const claims = (await this.mail.listClaims(tenantId)).filter((c) => c.status !== 'CANCELED');
    claims.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return Promise.all(claims.map((c) => this.dto(c, false)));
  }

  async get(tenantId: string, claimId: string): Promise<ExternalDomainDto> {
    return this.dto(await this.requireOwn(tenantId, claimId), true);
  }

  async request(actor: MailActor, domainName: string): Promise<ExternalDomainDto> {
    const registered = await this.store.findDomainByName(domainName);
    if (registered) {
      if (registered.tenantId === actor.tenantId) {
        throw new ProblemError(
          409,
          'DOMAIN_REGISTERED_HERE',
          `${domainName} is registered in your account. Add email to it from Email → Overview → Add email to a domain.`,
        );
      }
      throw new ProblemError(409, 'MAIL_DOMAIN_TAKEN', 'This domain is registered in another ZoikoDomains account.');
    }
    const mine = await this.mail.listClaims(actor.tenantId);
    const existing = mine.find((c) => isOpen(c) && c.domainName === domainName);
    if (existing) return this.dto(existing, false);
    if (mine.filter(isOpen).length >= MAX_OPEN_CLAIMS_PER_ACCOUNT) {
      throw new ProblemError(429, 'TOO_MANY_DOMAINS', 'Finish or remove some of your pending domains first.');
    }
    const ownMail = await this.mail.findMailDomainByName(domainName);
    // A pending external mail domain left without a request (older sign-up flow) is picked up by the new request.
    const orphan = ownMail?.status === 'PENDING_VERIFICATION' && ownMail.domainId === null;
    if (ownMail?.tenantId === actor.tenantId && !orphan) {
      throw new ProblemError(409, 'MAIL_DOMAIN_EXISTS', `${domainName} already has email in your account.`);
    }
    let claim: MailDomainClaimRecord;
    try {
      claim = await this.mail.createClaim({
        tenantId: actor.tenantId,
        requestedBy: actor.userId,
        domainName,
        token: `zoiko-verify=${randomBytes(16).toString('hex')}`,
      });
    } catch (err) {
      if (err instanceof MailUniqueViolation) {
        const again = (await this.mail.listClaims(actor.tenantId)).find((c) => isOpen(c) && c.domainName === domainName);
        if (again) return this.dto(again, false);
      }
      throw err;
    }
    await this.mail.recordEvent({ tenantId: actor.tenantId, actorUserId: actor.userId, action: 'OWN_DOMAIN_REQUESTED', target: domainName, detail: {} });
    return this.dto(claim, false);
  }

  /** "Check now": look for the ownership record and move the claim on when it is there. */
  async check(actor: MailActor, claimId: string): Promise<ExternalDomainDto> {
    const claim = await this.requireOwn(actor.tenantId, claimId);
    if (claim.status === 'PENDING') {
      return this.dto(await this.tryVerify(claim, actor), true);
    }
    return this.dto(claim, true);
  }

  /** Stop using the domain. Mailboxes must be deleted first; email is removed with it. */
  async remove(actor: MailActor, claimId: string): Promise<void> {
    const claim = await this.requireOwn(actor.tenantId, claimId);
    await this.close(claim, actor, 'CANCELED', 'Removed by the customer');
  }

  // ---------------------------------------------------------------- admin

  async adminList(): Promise<AdminExternalDomainDto[]> {
    const claims = (await this.mail.listAllClaims()).filter((c) => c.status !== 'CANCELED');
    claims.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const users = new Map<string, AdminExternalDomainDto['customer']>();
    return Promise.all(
      claims.map(async (c) => {
        const key = c.requestedBy ?? '';
        if (!users.has(key)) {
          const u = c.requestedBy ? await this.store.findUserById(c.requestedBy).catch(() => null) : null;
          users.set(key, u ? { customerId: u.customerId ?? '', name: u.displayName, email: u.email } : null);
        }
        return { ...(await this.dto(c, true)), tenantId: c.tenantId, customer: users.get(key) ?? null };
      }),
    );
  }

  async adminGet(claimId: string): Promise<AdminExternalDomainDto> {
    const hit = (await this.adminList()).find((c) => c.claimId === claimId);
    if (!hit) throw new ProblemError(404, 'OWN_DOMAIN_NOT_FOUND', 'Domain not found');
    return hit;
  }

  /** Admin: save the activation code from the Openprovider panel. */
  async adminSetActivationCode(admin: MailActor, claimId: string, code: string): Promise<AdminExternalDomainDto> {
    const claim = await this.requireAdminClaim(claimId);
    if (claim.status !== 'VERIFIED' || !claim.mailDomainId) {
      throw new ProblemError(409, 'OWNERSHIP_NOT_VERIFIED', 'The customer has not proved ownership of this domain yet.');
    }
    await this.mailService.adminSetVerificationCode(admin, claim.mailDomainId, code);
    return this.adminGet(claimId);
  }

  /** Admin: the domain was verified in the Openprovider panel; turn on mailboxes. */
  async adminActivate(admin: MailActor & { email: string }, claimId: string): Promise<AdminExternalDomainDto> {
    const claim = await this.requireAdminClaim(claimId);
    if (claim.status !== 'VERIFIED' || !claim.mailDomainId) {
      throw new ProblemError(409, 'OWNERSHIP_NOT_VERIFIED', 'The customer has not proved ownership of this domain yet.');
    }
    if (claim.ownershipOk === false) {
      throw new ProblemError(409, 'OWNERSHIP_LOST', 'The ownership record has been removed. Ask the customer to put it back first.');
    }
    await this.mailService.adminMarkVerified(admin, claim.mailDomainId);
    await this.notifyActivated(claim).catch((err) =>
      console.warn(`[mail] activation email for ${claim.domainName} failed: ${err instanceof Error ? err.message : String(err)}`),
    );
    return this.adminGet(claimId);
  }

  /** Tell the customer their domain's email is now switched on (best-effort; never blocks activation). */
  private async notifyActivated(claim: MailDomainClaimRecord): Promise<void> {
    if (!this.email || !claim.requestedBy) return;
    const user = await this.store.findUserById(claim.requestedBy).catch(() => null);
    if (!user?.email) return;
    await this.email.sendMailPlanNoticeEmail({
      userId: claim.requestedBy,
      to: user.email,
      name: user.displayName,
      heading: `Email is now active for ${claim.domainName}`,
      summary:
        `Email has been switched on for ${claim.domainName}. You can now create mailboxes from Email → your domain. ` +
        `If any DNS records are still shown as pending, add them at your DNS provider so mail can send and receive.`,
    });
  }

  /** Admin: close a request (wrong owner, abuse...). Refused while mailboxes exist. */
  async adminClose(admin: MailActor, claimId: string, reason: string): Promise<void> {
    const claim = await this.requireAdminClaim(claimId);
    await this.close(claim, { ...admin, tenantId: claim.tenantId }, 'CANCELED', reason || 'Closed by support');
  }

  // ---------------------------------------------------------------- background

  /** Lifecycle job: check pending claims, expire stale ones, re-check verified ownership daily. */
  async runChecks(): Promise<{ verified: number; expired: number; lost: number }> {
    const out = { verified: 0, expired: 0, lost: 0 };
    const now = this.now().getTime();
    for (const c of await this.mail.listAllClaims()) {
      try {
        if (c.status === 'PENDING') {
          if (now - Date.parse(c.createdAt) > CLAIM_EXPIRES_MS) {
            await this.mail.updateClaim(c.claimId, { status: 'EXPIRED', closedReason: 'Not verified within 30 days' });
            out.expired += 1;
          } else if (!c.lastCheckedAt || now - Date.parse(c.lastCheckedAt) >= PENDING_RECHECK_MS) {
            const after = await this.tryVerify(c, { tenantId: c.tenantId, userId: null });
            if (after.status === 'VERIFIED') out.verified += 1;
          }
        } else if (c.status === 'VERIFIED' && (!c.ownershipCheckedAt || now - Date.parse(c.ownershipCheckedAt) >= OWNERSHIP_RECHECK_MS)) {
          const found = await this.ownershipFound(c);
          await this.mail.updateClaim(c.claimId, { ownershipOk: found, ownershipCheckedAt: this.now().toISOString() });
          if (!found && c.ownershipOk !== false) {
            out.lost += 1;
            await this.mail.recordEvent({ tenantId: c.tenantId, actorUserId: null, action: 'OWN_DOMAIN_OWNERSHIP_LOST', target: c.domainName, detail: {} });
          }
        }
      } catch (err) {
        console.warn(`[mail] own-domain check for ${c.domainName} failed: ${String(err)}`);
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- internals

  private async requireOwn(tenantId: string, claimId: string): Promise<MailDomainClaimRecord> {
    const c = await this.mail.getClaim(claimId);
    // Another account's claim looks exactly like a missing one.
    if (!c || c.tenantId !== tenantId || c.status === 'CANCELED') {
      throw new ProblemError(404, 'OWN_DOMAIN_NOT_FOUND', 'Domain not found');
    }
    return c;
  }

  private async requireAdminClaim(claimId: string): Promise<MailDomainClaimRecord> {
    const c = await this.mail.getClaim(claimId);
    if (!c || c.status === 'CANCELED') throw new ProblemError(404, 'OWN_DOMAIN_NOT_FOUND', 'Domain not found');
    return c;
  }

  private async ownershipFound(c: MailDomainClaimRecord): Promise<boolean> {
    try {
      const txt = await this.resolver.resolveTxt(`${OWNERSHIP_LABEL}.${c.domainName}`, c.domainName);
      return txt.some((parts) => parts.join('').trim().replace(/^"|"$/g, '') === c.token);
    } catch {
      return false;
    }
  }

  private async tryVerify(claim: MailDomainClaimRecord, actor: MailActor): Promise<MailDomainClaimRecord> {
    const checkedAt = this.now().toISOString();
    if (!(await this.ownershipFound(claim))) {
      return (await this.mail.updateClaim(claim.claimId, { lastCheckedAt: checkedAt })) ?? claim;
    }
    // Proved. Someone else may already be using email on it: that needs support, never a silent takeover.
    let mailDomain: MailDomainRecord;
    try {
      mailDomain = await this.mailService.createExternalMailDomain({ ...actor, tenantId: claim.tenantId }, claim.domainName);
    } catch (err) {
      if (err instanceof ProblemError && err.code === 'MAIL_DOMAIN_TAKEN') {
        return (
          (await this.mail.updateClaim(claim.claimId, {
            status: 'CONFLICT',
            lastCheckedAt: checkedAt,
            closedReason: 'Another account already uses email on this domain',
          })) ?? claim
        );
      }
      throw err;
    }
    const verified =
      (await this.mail.updateClaim(claim.claimId, {
        status: 'VERIFIED',
        mailDomainId: mailDomain.mailDomainId,
        lastCheckedAt: checkedAt,
        verifiedAt: checkedAt,
        ownershipOk: true,
        ownershipCheckedAt: checkedAt,
      })) ?? claim;
    // First to prove control wins: close everyone else's open request for this domain.
    for (const other of await this.mail.listAllClaims()) {
      if (other.claimId !== claim.claimId && other.domainName === claim.domainName && other.status === 'PENDING') {
        await this.mail.updateClaim(other.claimId, { status: 'EXPIRED', closedReason: 'Another account proved ownership first' });
      }
    }
    await this.mail.recordEvent({ tenantId: claim.tenantId, actorUserId: actor.userId, action: 'OWN_DOMAIN_VERIFIED', target: claim.domainName, detail: {} });
    return verified;
  }

  private async close(claim: MailDomainClaimRecord, actor: MailActor, status: 'CANCELED', reason: string): Promise<void> {
    if (claim.mailDomainId) {
      const d = await this.mailService.findMailDomain(claim.mailDomainId);
      if (d) {
        if ((await this.mailService.mailboxCount(d.tenantId, d.mailDomainId)) > 0) {
          throw new ProblemError(409, 'MAIL_DOMAIN_IN_USE', `Delete the mailboxes on ${d.domainName} first.`);
        }
        await this.mailService.removeDomain({ ...actor, tenantId: d.tenantId }, d.mailDomainId);
      }
    }
    await this.mail.updateClaim(claim.claimId, { status, closedReason: reason });
    await this.mail.recordEvent({ tenantId: claim.tenantId, actorUserId: actor.userId, action: 'OWN_DOMAIN_CLOSED', target: claim.domainName, detail: { reason } });
  }

  private async dto(c: MailDomainClaimRecord, live: boolean): Promise<ExternalDomainDto> {
    const d = c.mailDomainId ? await this.mailService.findMailDomain(c.mailDomainId) : null;
    const providerHost = verificationHost(c.domainName);
    const stage: ExternalDomainStage =
      c.status === 'CANCELED' || c.status === 'EXPIRED'
        ? 'CLOSED'
        : c.status === 'CONFLICT'
          ? 'CONFLICT'
          : c.status === 'PENDING'
            ? 'OWNERSHIP'
            : !d
              ? 'CLOSED'
              : d.status === 'PENDING_VERIFICATION'
                ? 'ACTIVATION'
                : d.status === 'PENDING_DNS'
                  ? 'DNS'
                  : 'READY';
    return {
      claimId: c.claimId,
      domainName: c.domainName,
      status: c.status,
      stage,
      ownershipRecord: { type: 'TXT', name: OWNERSHIP_LABEL, fqdn: `${OWNERSHIP_LABEL}.${c.domainName}`, value: c.token },
      ownershipFound: c.status === 'PENDING' ? (live ? await this.ownershipFound(c) : c.lastCheckedAt ? false : null) : true,
      ownershipOk: c.ownershipOk,
      lastCheckedAt: c.lastCheckedAt,
      verifiedAt: c.verifiedAt,
      mailDomainId: d?.mailDomainId ?? null,
      mailStatus: d?.status ?? null,
      mailboxCount: d ? await this.mailService.mailboxCount(d.tenantId, d.mailDomainId) : 0,
      activationRecord: d
        ? {
            type: 'TXT',
            name: providerHost.slice(0, -(c.domainName.length + 1)),
            fqdn: providerHost,
            value: d.verificationCode ?? null,
          }
        : null,
      activationFound: d && d.status === 'PENDING_VERIFICATION' ? (live ? await this.mailService.providerTxtFound(d) : null) : d ? true : null,
      closedReason: c.closedReason,
      createdAt: c.createdAt,
    };
  }
}
