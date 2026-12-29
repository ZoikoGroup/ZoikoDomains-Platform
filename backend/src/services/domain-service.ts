import { createHash, randomUUID } from 'node:crypto';
import { whiteLabel } from '../domain/white-label.js';
import type { NameserverLookup } from '../domain/current-nameservers.js';
import { presentNameservers } from '../domain/nameservers.js';
import { toOpenproviderPhone } from '../registrar/contact-format.js';
import {
  EXTENSIONS_CATALOG,
  findTldPolicy,
  formatMoneyMinor,
  type DomainContactsDto,
  type NotificationDto,
  type OrderDto,
  type OrderFulfillmentState,
  type OrderPaymentState,
  type QuoteDto,
  QuoteIntroDto,
  checkRegistryEligibility,
  registryRuleFor,
  type RegistryData,
  type RegistryRule,
} from '@zoiko/shared';
import { InvalidDomainNameError, normalizeDomainName, type NormalizedName } from '../domain/names.js';
import {
  calculateStackedCouponsDiscount,
  normalizeCouponList,
  allocateDiscountByHeadroom,
} from '../domain/coupons.js';
import { introRequiredYears, maxDiscountMinor } from '../domain/margin-guard.js';
import { taxForPartialMinor } from './tax-service.js';
import { assessFraudRisk, matchBlocklist } from '../domain/fraud.js';
import { RegistrarError, type AvailabilityResult, type ContactExtensionData, type RegistrarAdapter } from '../registrar/types.js';
import { OpenOperationConflict, type DomainRecord, type InternalTransferRecord, type Operation, type Store } from '../store/types.js';
import { transferRuleFor, type AddonKey, type QuoteAddonLineDto, type TransferCheckDto } from '@zoiko/shared';
import { ProblemError } from './errors.js';
import type { EmailService } from './email-service.js';
import type { PaymentService } from './payment-service.js';
import { calculateRetailMinor, type PricingService } from './pricing-service.js';
import type { AddonService } from './addon-service.js';
import { addonAvailability, requiresRegistrantTrade } from '../domain/addons.js';

export interface RegisterInput {
  tenantId: string;
  userId?: string;
  idempotencyKey: string;
  domainName: string;
  years: number;
  /** Total price the customer accepted, in minor units. */
  expectedPriceMinor: number;
  currency: string;
  autoRenew?: boolean;
  /** Registry eligibility answers (.us / .ca / .eu) from the quote. */
  registryData?: RegistryData | null;
}

export interface CreateQuoteInput {
  tenantId: string;
  userId: string;
  domainName: string;
  operation: 'REGISTER' | 'RENEW' | 'ADDON' | 'TRANSFER' | 'RESTORE';
  years: number;
  selectedAddons?: AddonKey[];
}

export interface CreateOrderInput {
  tenantId: string;
  userId: string;
  idempotencyKey: string;
  quoteId: string;
  acceptedTerms: boolean;
  autoRenew: boolean;
  paymentIntentId?: string;
  paymentMethodId?: string | null;
  deferPaymentSettlement?: boolean;
  /** If given, must equal the add-ons locked in the quote (guards against stale UIs). */
  selectedAddons?: AddonKey[];
  /** EPP authorization code for TRANSFER quotes (passed to the registrar, never stored). */
  authCode?: string;
  couponCode?: string;
  couponCodes?: string[];
  /** Internal: pre-allocated discount for multi-item batch checkout. */
  precomputedDiscountMinor?: number;
  /** The customer's IP address (for the fraud blocklist and the review queue). */
  clientIp?: string;
  /** Internal: hold this order for fraud review (set by batch checkout); the reasons are shown to the reviewer. */
  holdForReview?: string[];
}

export interface OrderResult {
  order: OrderDto;
  /** null for ADDON-only orders (no registrar operation) and for orders held for fraud review. */
  operation: Operation | null;
  replayed: boolean;
  /** True when the order was held for an admin's review: the card is authorized, nothing is registered yet. */
  held?: boolean;
}

export interface BatchCheckoutInput {
  tenantId: string;
  userId: string;
  idempotencyKey: string;
  items: Array<{ quoteId: string; autoRenew: boolean; selectedAddons?: AddonKey[]; authCode?: string }>;
  acceptedTerms: boolean;
  paymentIntentId?: string;
  couponCode?: string;
  couponCodes?: string[];
  clientIp?: string;
}

/** What the order fulfilment needs to know about the checkout it belongs to. */
interface FulfilContext {
  tenantId: string;
  userId: string;
  autoRenew: boolean;
  paymentIntentId?: string;
  deferPaymentSettlement?: boolean;
  authCode?: string;
}

const RECONCILABLE: Operation['state'][] = ['SUBMITTING', 'UNKNOWN_OUTCOME'];
/** Inbound transfers additionally wait in PENDING_EXTERNAL until the losing registrar releases them. */
const TRANSFER_RECONCILABLE: Operation['state'][] = ['SUBMITTING', 'UNKNOWN_OUTCOME', 'PENDING_EXTERNAL'];
/**
 * A transfer still pending after its ending's timeout (ICANN: 5 days + registry lag; .uk IPS tag:
 * 45 days) plus a day of slack needs a human.
 */
function transferReviewAfterMs(domainName: string): number {
  return (transferRuleFor(domainName).timeoutDays + 1) * 24 * 60 * 60 * 1000;
}
const STANDARD_QUOTE_TTL_MS = 15 * 60 * 1000;
const PREMIUM_QUOTE_TTL_MS = 5 * 60 * 1000;
const CONSENT_VERSION = 'v1.0-2026-12-03';
/** Stripe releases uncaptured authorizations after ~7 days; settle what is known before that. */
export const AUTHORIZATION_SETTLE_AFTER_MS = 6 * 24 * 60 * 60 * 1000;
const UNRESOLVED_STATES: Operation['state'][] = ['SUBMITTING', 'UNKNOWN_OUTCOME', 'REVIEW_REQUIRED'];

/**
 * Registration, quote, order, renewal & reconciliation orchestration
 * (ARCH REG-01..03, V42-R07..R10, INT21-R07/R08, Commercial Estate Doc 02/03).
 */
export class DomainService {
  /**
   * Step 1 of Internal Transfer: owner initiates a transfer request to another Zoiko customer.
   * Requires accepting terms ("once transferred and accepted, it cannot be cancelled").
   */
  /**
   * Pre-flight guards shared by request and accept (#7): the domain must be ACTIVE, not on hold,
   * not mid-operation, and — when the registrant will change — not already under an ICANN 60-day lock.
   */
  private async assertInternalTransferEligible(domain: DomainRecord, willChangeRegistrant: boolean): Promise<void> {
    if (domain.lifecycleState !== 'ACTIVE') {
      throw new ProblemError(
        409,
        'DOMAIN_NOT_ELIGIBLE_FOR_TRANSFER',
        `Only ACTIVE domains can be transferred internally (current state: ${domain.lifecycleState}).`,
      );
    }
    if (domain.holdType) {
      throw new ProblemError(
        409,
        'DOMAIN_ON_HOLD',
        `${domain.nameULabel} is on hold (${domain.holdType.replace('_', ' ')}) and cannot be transferred. Contact support.`,
      );
    }
    const openOp = await this.store.findOpenOperationByName(domain.nameALabel);
    if (openOp) {
      throw new ProblemError(
        409,
        'DOMAIN_OPERATION_IN_PROGRESS',
        `Another operation for ${domain.nameULabel} is still in progress. Wait for it to finish, then try again.`,
      );
    }
    if (
      willChangeRegistrant &&
      domain.transferLockUntil &&
      new Date(domain.transferLockUntil).getTime() > Date.now()
    ) {
      throw new ProblemError(
        409,
        'ICANN_60_DAY_TRANSFER_LOCK',
        `${domain.nameULabel} is under the ICANN 60-day lock until ${new Date(domain.transferLockUntil).toDateString()}, so the registrant cannot be changed yet. You can still transfer it without updating registrant details.`,
      );
    }
    if (willChangeRegistrant && requiresRegistrantTrade(domain.nameULabel)) {
      throw new ProblemError(
        409,
        'REGISTRANT_TRADE_REQUIRED',
        `Changing the registrant for ${domain.nameULabel} requires a formal registry "trade" we can't complete automatically. Transfer it without updating registrant details, or contact support to change the owner at the registry.`,
      );
    }
  }

  async requestInternalTransfer(
    actorUserId: string,
    fromTenantId: string,
    domainId: string,
    input: { targetIdentifier: string; updateRegistrantDetails?: boolean; acceptedTerms: boolean },
  ) {
    if (!input.acceptedTerms) {
      throw new ProblemError(
        400,
        'TERMS_REQUIRED',
        'You must accept the Internal Transfer terms and conditions before proceeding.',
      );
    }
    const domain = await this.store.getDomain(fromTenantId, domainId);
    if (!domain) {
      throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');
    }
    await this.assertInternalTransferEligible(domain, input.updateRegistrantDetails !== false);

    const rawTarget = input.targetIdentifier.trim();
    if (!rawTarget) {
      throw new ProblemError(400, 'INVALID_RECIPIENT', 'Enter a recipient Customer ID or email address.');
    }
    const recipient = rawTarget.includes('@')
      ? await this.store.findUserByEmail(rawTarget.toLowerCase())
      : await this.store.findUserByCustomerId(rawTarget.toUpperCase());

    if (!recipient) {
      throw new ProblemError(404, 'RECIPIENT_NOT_FOUND', 'No Zoiko Domains account found for that Customer ID or email.');
    }
    if (recipient.tenantId === fromTenantId) {
      throw new ProblemError(409, 'CANNOT_TRANSFER_TO_SELF', 'You already own this domain.');
    }

    // Block a second request while one is still open for this domain (#10).
    const existingPending = await this.store.findPendingInternalTransferByDomain(domain.domainId);
    if (existingPending) {
      throw new ProblemError(
        409,
        'TRANSFER_ALREADY_PENDING',
        `An internal transfer for ${domain.nameULabel} is already pending (to ${existingPending.recipientCustomerId}). Cancel it before sending another.`,
      );
    }

    const updateDetails = input.updateRegistrantDetails !== false;
    const reqRecord = await this.store.createInternalTransfer({
      domainId: domain.domainId,
      domainName: domain.nameULabel,
      fromTenantId,
      toTenantId: recipient.tenantId,
      recipientCustomerId: recipient.customerId ?? recipient.userId,
      recipientEmail: recipient.email,
      updateRegistrantDetails: updateDetails,
      acceptedTerms: true,
    });

    await this.store
      .createNotification({
        tenantId: recipient.tenantId,
        category: 'registration',
        title: `Internal transfer request for ${domain.nameULabel}`,
        detail: 'Another Zoiko Domains customer wants to transfer this domain to your account. Review and accept it under Transfers -> Internal Transfer.',
        targetRoute: '/transfers?tab=push',
        actionRequired: true,
      })
      .catch(() => undefined);

    // Also email the recipient so the request isn't missed until they next log in (#12).
    await this.emailService
      ?.sendSecurityAlertEmail({
        to: recipient.email,
        name: recipient.firstName?.trim() || recipient.displayName || 'there',
        domainName: domain.nameULabel,
        actionTitle: 'Internal transfer request',
        summary: `Another Zoiko Domains customer wants to transfer ${domain.nameULabel} to your account. Review and accept it under Transfers → Internal Transfer. It cannot be cancelled once you accept.`,
        eventKey: 'security.ownership_changed',
        userId: recipient.userId,
      })
      .catch(() => undefined);

    return reqRecord;
  }

  /**
   * Sender cancels a still-pending internal transfer they initiated (#9). Only the sender's tenant,
   * only while PENDING. Notifies the recipient so they stop seeing the request.
   */
  async cancelInternalTransfer(fromTenantId: string, transferId: string): Promise<InternalTransferRecord> {
    const reqRecord = await this.store.getInternalTransfer(transferId);
    if (!reqRecord) {
      throw new ProblemError(404, 'INTERNAL_TRANSFER_NOT_FOUND', 'Internal transfer request not found.');
    }
    if (reqRecord.fromTenantId !== fromTenantId) {
      throw new ProblemError(403, 'FORBIDDEN', 'Only the sender can cancel this internal transfer.');
    }
    if (reqRecord.status !== 'PENDING') {
      throw new ProblemError(409, 'ALREADY_RESOLVED', `This transfer request is already ${reqRecord.status}.`);
    }
    const resolved = await this.store.resolveInternalTransfer(transferId, 'CANCELLED');
    if (!resolved) {
      throw new ProblemError(409, 'ALREADY_RESOLVED', 'This transfer request was just resolved. Refresh and try again.');
    }
    await this.store
      .createNotification({
        tenantId: reqRecord.toTenantId,
        category: 'registration',
        title: `Internal transfer of ${reqRecord.domainName} was cancelled`,
        detail: `The sender cancelled the internal transfer of ${reqRecord.domainName}. No action is needed.`,
        targetRoute: '/transfers?tab=push',
        actionRequired: false,
      })
      .catch(() => undefined);
    return resolved;
  }

  /**
   * Verify an internal-transfer recipient by Customer ID before the sender commits.
   * Returns a lightly-masked name (first name + last initial) so the sender can confirm
   * they picked the right account, without exposing a full customer directory to enumeration.
   * Requires an exact 8-digit Customer ID match — no partial/fuzzy lookups.
   */
  async lookupInternalTransferRecipient(
    fromTenantId: string,
    customerId: string,
  ): Promise<{ customerId: string; maskedName: string }> {
    const id = customerId.trim().toUpperCase();
    if (!/^[0-9]{6,9}$/.test(id)) {
      throw new ProblemError(400, 'INVALID_CUSTOMER_ID', 'Enter a valid Customer ID (digits only).');
    }
    const recipient = await this.store.findUserByCustomerId(id);
    if (!recipient) {
      throw new ProblemError(404, 'RECIPIENT_NOT_FOUND', 'No Zoiko Domains account found for that Customer ID.');
    }
    if (recipient.tenantId === fromTenantId) {
      throw new ProblemError(409, 'CANNOT_TRANSFER_TO_SELF', 'That Customer ID is your own account.');
    }
    return {
      customerId: recipient.customerId ?? id,
      maskedName: maskRecipientName(recipient),
    };
  }

  async listInternalTransfers(tenantId: string) {
    return this.store.listInternalTransfers(tenantId);
  }

  /**
   * Step 2 of Internal Transfer: recipient accepts the request.
   * Updates registrant details at Openprovider, reassigns tenantId, sets 60-day ICANN lock,
   * and logs the transfer. Once accepted, it cannot be cancelled.
   */
  async acceptInternalTransfer(actorUserId: string, recipientTenantId: string, transferId: string) {
    const reqRecord = await this.store.getInternalTransfer(transferId);
    if (!reqRecord) {
      throw new ProblemError(404, 'INTERNAL_TRANSFER_NOT_FOUND', 'Internal transfer request not found.');
    }
    if (reqRecord.toTenantId !== recipientTenantId) {
      throw new ProblemError(403, 'FORBIDDEN', 'Only the recipient can accept this internal transfer.');
    }
    if (reqRecord.status !== 'PENDING') {
      throw new ProblemError(409, 'ALREADY_RESOLVED', `This transfer request is already ${reqRecord.status}.`);
    }

    const domain = await this.store.getDomain(reqRecord.fromTenantId, reqRecord.domainId);
    if (!domain) {
      throw new ProblemError(409, 'DOMAIN_NOT_ELIGIBLE', 'Domain is no longer active or owned by the sender.');
    }
    // Re-run the same pre-flight guards at accept time — state can change between request and accept (#7).
    await this.assertInternalTransferEligible(domain, reqRecord.updateRegistrantDetails);

    // The recipient is the authenticated acceptor — resolve by their user id, not the stored email
    // (which can be stale), so we never reassign a domain to a mismatched/deleted account (#3).
    const recipient = await this.store.findUserById(actorUserId);
    if (!recipient || recipient.tenantId !== recipientTenantId) {
      throw new ProblemError(403, 'FORBIDDEN', 'Only the recipient can accept this internal transfer.');
    }
    let transferLockUntil = domain.transferLockUntil ?? null;

    // Validate the registrant-update path BEFORE claiming (read-only; may legitimately reject).
    if (reqRecord.updateRegistrantDetails) {
      // Never publish placeholder WHOIS to ICANN — require a complete recipient profile first (#2).
      const missing = profileGaps(recipient);
      if (missing.length > 0) {
        throw new ProblemError(
          422,
          'RECIPIENT_PROFILE_INCOMPLETE',
          `Complete your profile before accepting this transfer (missing: ${missing.join(', ')}).`,
        );
      }
      const sixtyDaysMs = 60 * 24 * 60 * 60 * 1000;
      transferLockUntil = new Date(Date.now() + sixtyDaysMs).toISOString();
    }

    // Claim the request atomically so two concurrent accepts can't both run the side effects (#11).
    const claimed = await this.store.claimInternalTransfer(transferId);
    if (!claimed) {
      throw new ProblemError(409, 'ALREADY_RESOLVED', 'This transfer request was just resolved. Refresh and try again.');
    }

    let updated: DomainRecord;
    // Set when we change the registry contacts, so we can refresh our stored snapshot after
    // the tenant reassign — otherwise the dashboard keeps showing the old owner (#4).
    let appliedContacts: DomainContactsDto | undefined;
    try {
      // Email does not move with the domain. Purge the sender's email for it FIRST, while the sender
      // still owns the domain — otherwise the email's DNS records (MX/SPF/DKIM) can't be removed from
      // the zone and are left behind after the domain changes hands. The sender acknowledged this.
      if (this.emailPurger) {
        await this.emailPurger(reqRecord.fromTenantId, domain.nameALabel);
      }

      if (reqRecord.updateRegistrantDetails && this.registrar.updateDomainContacts) {
        const contact = {
          firstName: recipient.firstName!.trim(),
          lastName: recipient.lastName!.trim(),
          email: recipient.email.trim(),
          phone: recipient.phone!.trim(),
          organization: recipient.accountType === 'business' ? (recipient.companyName?.trim() ?? '') : '',
          addressLine1: recipient.addressLine1!.trim(),
          city: recipient.city!.trim(),
          stateRegion: recipient.stateRegion?.trim() ?? '',
          postalCode: recipient.postalCode!.trim(),
          country: recipient.country!.trim(),
        };
        // A registrar lock blocks the owner change at some registries — unlock first, then restore (#6).
        const mustUnlock = domain.registrarLock && Boolean(this.registrar.updateDomainUpstream);
        if (mustUnlock) {
          await this.registrar.updateDomainUpstream!(domain.nameALabel, { locked: false });
        }
        let newHandle: string | undefined;
        try {
          newHandle = await this.registrar.updateDomainContacts(domain.nameALabel, {
            registrant: contact,
            admin: contact,
            tech: contact,
            billing: contact,
          });
        } finally {
          // Always re-apply the lock the domain had, even if the owner change failed.
          if (mustUnlock) {
            await this.registrar.updateDomainUpstream!(domain.nameALabel, { locked: true }).catch(() => undefined);
          }
        }
        // Persist the recipient's new Openprovider handle so both dashboards stay reconciled (#4).
        if (newHandle && newHandle !== recipient.registrarContactHandle) {
          await this.store.updateUser(recipient.userId, { registrarContactHandle: newHandle }).catch(() => undefined);
        }
        appliedContacts = { registrant: contact, admin: contact, tech: contact, billing: contact };
      }

      const reassigned = await this.store.reassignDomainTenant(domain.domainId, recipientTenantId, transferLockUntil);
      if (!reassigned) {
        throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');
      }
      updated = reassigned;

      // Lock the domain once it has changed hands so it can't be transferred out again without the
      // new owner deliberately unlocking it. Apply at the registry (best-effort — not every TLD
      // supports a client lock) and record it locally.
      if (this.registrar.updateDomainUpstream) {
        await this.registrar.updateDomainUpstream(domain.nameALabel, { locked: true }).catch(() => undefined);
      }

      // Refresh our stored snapshot now that the domain belongs to the recipient's tenant: the new
      // contacts (so the dashboard doesn't keep showing the previous owner even though the registry
      // is correct) and the registrar lock we just enabled.
      const refreshed = await this.store
        .updateDomainSettings(recipientTenantId, domain.domainId, {
          registrarLock: true,
          ...(appliedContacts ? { contacts: appliedContacts } : {}),
        })
        .catch(() => null);
      if (refreshed) updated = refreshed;
    } catch (err) {
      // Roll the claim back to PENDING so the recipient can retry after a registrar/store failure.
      await this.store.releaseInternalTransfer(transferId).catch(() => undefined);
      throw err;
    }
    const resolved = claimed;

    await this.store
      .createDomainActivityLog({
        tenantId: recipientTenantId,
        domainId: domain.domainId,
        actorUserId,
        actorEmail: reqRecord.recipientEmail,
        category: 'TRANSFER',
        action: 'INTERNAL_TRANSFER_COMPLETED',
        summary: `Internal transfer accepted by ${reqRecord.recipientCustomerId}`,
        detail: {
          transferId,
          fromTenantId: reqRecord.fromTenantId,
          toTenantId: recipientTenantId,
          updateRegistrantDetails: reqRecord.updateRegistrantDetails,
          transferLockUntil,
        },
      })
      .catch(() => undefined);

    // Tell the sender their transfer was accepted (#8) — they no longer own the domain.
    await this.store
      .createNotification({
        tenantId: reqRecord.fromTenantId,
        category: 'registration',
        title: `${domain.nameULabel} was transferred`,
        detail: `${reqRecord.recipientCustomerId} accepted your internal transfer of ${domain.nameULabel}. It has left your account. Any email mailboxes for this domain remain with you and were not transferred.`,
        targetRoute: '/transfers?tab=status',
        actionRequired: false,
      })
      .catch(() => undefined);

    // Tell the new owner what moved and what didn't (email stays with the previous owner).
    await this.store
      .createNotification({
        tenantId: recipientTenantId,
        category: 'registration',
        title: `${updated.nameULabel} is now in your account`,
        detail: `The domain, its DNS and any website are now yours. Email mailboxes stay with the previous owner — set up fresh email for this domain if you need it.`,
        targetRoute: `/domains/${updated.domainId}`,
        actionRequired: false,
      })
      .catch(() => undefined);

    // If the domain auto-renews but the new owner has no payment method, nudge them so renewal
    // doesn't silently fail after the transfer (#13).
    if (updated.autoRenew) {
      const hasCard = await this.store.getDefaultPaymentMethod(recipientTenantId).catch(() => null);
      if (!hasCard) {
        await this.store
          .createNotification({
            tenantId: recipientTenantId,
            category: 'renewal',
            title: `Add a payment method for ${updated.nameULabel}`,
            detail: `${updated.nameULabel} is set to auto-renew but your account has no saved card. Add one so it renews on time, or turn off auto-renew.`,
            targetRoute: `/domains/${updated.domainId}`,
            actionRequired: true,
          })
          .catch(() => undefined);
      }
    }

    return { transfer: resolved, domain: updated };
  }

  async declineInternalTransfer(recipientTenantId: string, transferId: string) {
    const reqRecord = await this.store.getInternalTransfer(transferId);
    if (!reqRecord) {
      throw new ProblemError(404, 'INTERNAL_TRANSFER_NOT_FOUND', 'Internal transfer request not found.');
    }
    if (reqRecord.toTenantId !== recipientTenantId) {
      throw new ProblemError(403, 'FORBIDDEN', 'Only the recipient can decline this internal transfer.');
    }
    if (reqRecord.status !== 'PENDING') {
      throw new ProblemError(409, 'ALREADY_RESOLVED', `This transfer request is already ${reqRecord.status}.`);
    }
    const resolved = await this.store.resolveInternalTransfer(transferId, 'DECLINED');
    if (!resolved) {
      throw new ProblemError(409, 'ALREADY_RESOLVED', 'This transfer request was just resolved. Refresh and try again.');
    }
    // Tell the sender their transfer was declined (#8).
    await this.store
      .createNotification({
        tenantId: reqRecord.fromTenantId,
        category: 'registration',
        title: `Internal transfer of ${reqRecord.domainName} was declined`,
        detail: `${reqRecord.recipientCustomerId} declined your internal transfer of ${reqRecord.domainName}. It remains in your account.`,
        targetRoute: '/transfers?tab=status',
        actionRequired: false,
      })
      .catch(() => undefined);
    return resolved;
  }

  /**
   * Internal Domain Push: transfer ownership of an active domain from one Zoiko customer
   * to another by Customer ID or email, optionally updating registrant contact details
   * and enforcing ICANN's 60-day transfer-out lock when registrant details change.
   */
  async pushDomainToCustomer(
    actorUserId: string,
    fromTenantId: string,
    domainId: string,
    input: { targetIdentifier: string; updateRegistrantDetails?: boolean },
  ): Promise<{
    domain: DomainRecord;
    recipientCustomerId: string;
    recipientEmail: string;
    transferLockUntil: string | null;
  }> {
    const domain = await this.store.getDomain(fromTenantId, domainId);
    if (!domain) {
      throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');
    }
    if (domain.lifecycleState !== 'ACTIVE') {
      throw new ProblemError(
        409,
        'DOMAIN_NOT_ELIGIBLE_FOR_PUSH',
        `Only ACTIVE domains can be pushed (current state: ${domain.lifecycleState}).`,
      );
    }

    const rawTarget = input.targetIdentifier.trim();
    if (!rawTarget) {
      throw new ProblemError(400, 'INVALID_RECIPIENT', 'Enter a recipient Customer ID or email address.');
    }

    const recipient = rawTarget.includes('@')
      ? await this.store.findUserByEmail(rawTarget.toLowerCase())
      : await this.store.findUserByCustomerId(rawTarget.toUpperCase());

    if (!recipient) {
      throw new ProblemError(404, 'RECIPIENT_NOT_FOUND', 'No Zoiko Domains account found for that Customer ID or email.');
    }
    if (recipient.tenantId === fromTenantId) {
      throw new ProblemError(409, 'CANNOT_PUSH_TO_SELF', 'You already own this domain.');
    }

    const updateDetails = input.updateRegistrantDetails !== false;
    let transferLockUntil = domain.transferLockUntil ?? null;

    if (updateDetails) {
      const sixtyDaysMs = 60 * 24 * 60 * 60 * 1000;
      transferLockUntil = new Date(Date.now() + sixtyDaysMs).toISOString();

      if (this.registrar.updateDomainContacts) {
        const contact = {
          firstName: recipient.firstName?.trim() || recipient.displayName.split(' ')[0] || 'Account',
          lastName: recipient.lastName?.trim() || recipient.displayName.split(' ').slice(1).join(' ') || 'Owner',
          email: recipient.email,
          phone: recipient.phone ?? '+1.0000000000',
          organization: '',
          addressLine1: recipient.addressLine1 ?? 'On file',
          city: recipient.city ?? 'New York',
          stateRegion: recipient.stateRegion ?? 'NY',
          postalCode: recipient.postalCode ?? '10001',
          country: recipient.country ?? 'US',
        };
        await this.registrar.updateDomainContacts(domain.nameALabel, {
          registrant: contact,
          admin: contact,
          tech: contact,
          billing: contact,
        });
      }
    }

    const updated = await this.store.reassignDomainTenant(domain.domainId, recipient.tenantId, transferLockUntil);
    if (!updated) {
      throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');
    }

    await this.store
      .createDomainActivityLog({
        tenantId: recipient.tenantId,
        domainId: domain.domainId,
        actorUserId,
        actorEmail: recipient.email,
        category: 'TRANSFER',
        action: 'DOMAIN_PUSHED',
        summary: `Domain pushed to ${recipient.customerId ?? recipient.email}`,
        detail: {
          fromTenantId,
          toTenantId: recipient.tenantId,
          recipientCustomerId: recipient.customerId ?? recipient.userId,
          updateRegistrantDetails: updateDetails,
          transferLockUntil,
        },
      })
      .catch(() => undefined);

    await this.store
      .createNotification({
        tenantId: recipient.tenantId,
        category: 'registration',
        title: `${domain.nameULabel} was transferred to your account`,
        detail: updateDetails
          ? 'Registrant details were updated to your profile. Please verify your email within 15 days (ICANN RAA). A 60-day transfer-out lock applies.'
          : 'This domain was pushed to your Zoiko Domains account.',
        targetRoute: `/domains/${domain.domainId}`,
        actionRequired: updateDetails,
      })
      .catch(() => undefined);

    return {
      domain: updated,
      recipientCustomerId: recipient.customerId ?? recipient.userId,
      recipientEmail: recipient.email,
      transferLockUntil,
    };
  }

  constructor(
    private readonly store: Store,
    private readonly registrar: RegistrarAdapter,
    private readonly paymentService?: PaymentService,
    private readonly pricingService?: PricingService,
    private readonly emailService?: EmailService,
    private readonly addonService?: AddonService,
  ) {}

  private adminAlertEmail?: string;

  /** Where stuck transfers (needing a person) are reported. */
  setAdminAlertEmail(email: string | undefined): void {
    this.adminAlertEmail = email;
  }

  private nsLookup?: NameserverLookup;
  /** Purge a tenant's email (mailboxes + DNS) for a domain. Set by the server (Zoiko Mail). */
  private emailPurger?: (tenantId: string, domainName: string) => Promise<void>;
  private transferChecker?: (domainName: string) => Promise<TransferCheckDto>;

  /** Pre-payment transfer check (registry lock, 60-day rule...). Without it, the registrar decides. */
  setTransferChecker(checker: (domainName: string) => Promise<TransferCheckDto>): void {
    this.transferChecker = checker;
  }

  /** What the customer sees while typing a domain on the transfer page. */
  async checkTransfer(domainName: string): Promise<TransferCheckDto> {
    const name = this.normalize(domainName);
    if (!this.transferChecker) {
      return { domainName: name.aLabel, checked: false, registered: null, registrar: null, createdAt: null, lastTransferredAt: null, expiresAt: null, blockers: [], warnings: [] };
    }
    return this.explainTagChangedFirst(await this.transferChecker(name.aLabel));
  }

  /**
   * A .uk domain whose IPS tag was changed to us BEFORE an order was placed shows as "already
   * with our registrar". If no customer account holds it, say what happened and what to do.
   * It is not attached automatically: anyone could order it, so support first confirms the
   * person really owns it (the admin "attach domain" action).
   */
  private async explainTagChangedFirst(check: TransferCheckDto): Promise<TransferCheckDto> {
    const i = check.blockers.findIndex((b) => b.code === 'ALREADY_HERE');
    const rule = transferRuleFor(check.domainName);
    if (i < 0 || rule.method !== 'IPS_TAG') return check;
    if (await this.store.findDomainByName(check.domainName)) return check;
    const blockers = [...check.blockers];
    blockers[i] = {
      code: 'TAG_CHANGED_FIRST',
      message: `The IPS tag of ${check.domainName} was already changed to ${rule.ipsTag} before an order was placed here, so it has reached us without an order. Don't place a new order or pay again: contact support and we will add it to your account once we confirm you own it.`,
    };
    return { ...check, blockers };
  }

  /**
   * Admin: attach a domain that is already in our registrar account (for example a .uk domain
   * whose IPS tag was changed before an order was placed) to one customer account.
   * Refused if any account already has it, if a transfer/registration for it is open, or if
   * the registrar does not hold it as an active domain. Uses the same confirm step as a
   * completed transfer, so the domain row, transfer lock and history are created atomically.
   */
  async attachExistingDomain(tenantId: string, domainName: string): Promise<Operation> {
    const name = this.normalize(domainName);
    const existing = await this.store.findDomainByName(name.aLabel);
    if (existing) {
      throw new ProblemError(409, 'DOMAIN_ALREADY_MANAGED', `${name.uLabel} is already in a customer account`);
    }
    const found = await this.callRegistrar(() => this.registrar.getDomain(name.aLabel));
    if (!found) {
      throw new ProblemError(404, 'DOMAIN_NOT_IN_ACCOUNT', `${name.uLabel} is not in our registrar account yet. If a transfer is in progress, wait for it to finish.`);
    }
    if (found.status && found.status !== 'ACTIVE') {
      throw new ProblemError(409, 'DOMAIN_NOT_ACTIVE', `${name.uLabel} is not active at the registrar yet (status: ${found.rawStatus ?? found.status}). Try again once the transfer has finished.`);
    }
    let op: Operation;
    try {
      op = (
        await this.store.createOperation({
          tenantId,
          idempotencyKey: `admin-attach:${name.aLabel}:${tenantId}`,
          requestHash: hashRequest({ action: 'attach', name: name.aLabel, tenantId }),
          action: 'transfer',
          nameALabel: name.aLabel,
          accountId: this.registrar.accountId,
          state: 'SUBMITTING',
          years: 0,
          priceMinor: 0,
          currency: 'USD',
          autoRenew: false,
        })
      ).op;
    } catch (err) {
      if (err instanceof OpenOperationConflict) {
        throw new ProblemError(409, 'TRANSFER_IN_PROGRESS', `An order for ${name.uLabel} is already in progress. Let it finish instead.`);
      }
      throw err;
    }
    if (op.state === 'CONFIRMED') return op; // repeated click
    const confirmed = await this.store.confirmRegistration(
      {
        operationId: op.operationId, tenantId, nameALabel: name.aLabel, nameULabel: name.uLabel,
        accountId: this.registrar.accountId, sponsorId: this.registrar.sponsorId,
        externalRef: `domain:${name.aLabel}`, expiresAt: found.expiresAt, source: 'admin_attach', autoRenew: false,
      },
      op.version,
    );
    // Show the domain's real nameservers right away (it usually still uses the old host's DNS).
    if (confirmed.domainId && found.nameservers && found.nameservers.length >= 2) {
      await this.store
        .updateDomainSettings(tenantId, confirmed.domainId, { nameservers: presentNameservers(found.nameservers) })
        .catch(() => undefined);
    }
    return confirmed;
  }

  /** Inbound transfers keep the domain's current nameservers (looked up with this). */
  setNameserverLookup(lookup: NameserverLookup): void {
    this.nsLookup = lookup;
  }

  /**
   * How to permanently delete a domain's email when it is transferred to another account. Must run
   * while the sender still owns the domain, so the email's DNS records can be removed from the zone.
   */
  setEmailPurger(purge: (tenantId: string, domainName: string) => Promise<void>): void {
    this.emailPurger = purge;
  }

  listCatalog() {
    return EXTENSIONS_CATALOG.map((ext) => ({
      ...ext,
      sponsorId: this.registrar.sponsorId,
    }));
  }

  /** Validate and normalize one domain name (throws a 422 ProblemError when invalid). */
  normalizeDomainName(name: string): { aLabel: string; uLabel: string } {
    const n = this.normalize(name);
    return { aLabel: n.aLabel, uLabel: n.uLabel };
  }

  async checkAvailability(names: string[]): Promise<Array<AvailabilityResult & { displayName: string }>> {
    const normalized = names.map((n) => this.normalize(n));
    const rawResults = await this.callRegistrar(() =>
      this.registrar.checkAvailability(normalized.map((n) => n.aLabel)),
    );
    const results = this.pricingService
      ? await this.pricingService.applyMarkupToAvailability(rawResults)
      : rawResults;
    return results.map((r) => ({
      ...r,
      displayName: normalized.find((n) => n.aLabel === r.domainName)?.uLabel ?? r.domainName,
    }));
  }

  /**
   * Anti-abuse: a workspace whose transfers were refused 3+ times in 24 hours (wrong or guessed auth
   * codes, domains that are not theirs) must wait before trying again. Each try holds a card payment.
   */
  private async assertTransferAttemptsAllowed(tenantId: string): Promise<void> {
    const since = Date.now() - 24 * 60 * 60 * 1000;
    const refused = (await this.store.listOperations(tenantId)).filter(
      (op) =>
        op.action === 'transfer' &&
        (op.state === 'REJECTED' || op.state === 'CANCELED') &&
        new Date(op.updatedAt).getTime() > since,
    ).length;
    if (refused >= 3) {
      throw new ProblemError(
        429,
        'TOO_MANY_FAILED_TRANSFERS',
        'Several transfer requests from this account were refused in the last 24 hours. Please check the domain and its authorization code with your current registrar, then try again tomorrow or contact support.',
      );
    }
  }

  async createQuote(input: CreateQuoteInput): Promise<QuoteDto> {
    const name = this.normalize(input.domainName);
    if (input.operation === 'ADDON') return this.createAddonOnlyQuote(input, name);
    if (input.operation === 'RESTORE') return this.createRestoreQuote(input, name);
    // New domains are registered to the customer: stop before payment if the profile cannot be used.
    if (input.operation === 'TRANSFER') await this.assertTransferAttemptsAllowed(input.tenantId);
    if (input.operation === 'REGISTER' || input.operation === 'TRANSFER') {
      // Stop before payment while an order for this name is still being processed (any account).
      const open = await this.store.findOpenOperationByName(name.aLabel);
      if (open) {
        const mine = open.tenantId === input.tenantId;
        throw new ProblemError(
          409,
          'ORDER_IN_PROGRESS',
          mine
            ? `Your ${open.action === 'transfer' ? 'transfer' : 'registration'} of ${name.uLabel} is still being processed. Please wait for it to finish; you can follow it in Billing & orders.`
            : `${name.uLabel} is being registered or transferred right now, so it cannot be ordered.`,
        );
      }
      await this.assertRegistrantProfile(input.userId);
    }
    if (input.operation === 'TRANSFER') return this.createTransferQuote(input, name);
    const policy = findTldPolicy(name.aLabel);
    const tld = policy?.tld ?? `.${name.aLabel.split('.').slice(1).join('.')}`;
    const minYears = policy?.minYears ?? 1;

    if (input.years < minYears || input.years > 10) {
      throw new ProblemError(
        422,
        'INVALID_TERM',
        `${tld} requires at least ${minYears} ${minYears === 1 ? 'year' : 'years'} (max 10)`,
      );
    }

    if (input.operation === 'RENEW') {
      const owned = (await this.store.listDomains(input.tenantId)).find(
        (d) => d.nameALabel === name.aLabel,
      );
      if (!owned) {
        throw new ProblemError(404, 'DOMAIN_NOT_FOUND', `${name.uLabel} is not in this workspace`);
      }
      const [avail] = await this.callRegistrar(() => this.registrar.checkAvailability([name.aLabel]));
      const wholesaleUnitMinor =
        avail?.renewalPrice?.amountMinor ??
        avail?.purchasePrice?.amountMinor ??
        policy?.renewalMinor;
      const currency = avail?.renewalPrice?.currency ?? avail?.purchasePrice?.currency ?? 'USD';
      if (wholesaleUnitMinor === undefined) {
        throw new ProblemError(422, 'PRICE_UNAVAILABLE', `No active renewal price for ${name.uLabel}`);
      }
      const rule = this.pricingService ? await this.pricingService.resolveRuleForDomain(name.aLabel) : null;
      const unitPriceMinor = rule ? calculateRetailMinor(wholesaleUnitMinor, rule) : wholesaleUnitMinor;
      const commissionBps = rule ? rule.commissionBps : null;
      const totalMinor = unitPriceMinor * input.years;
      const expiresAt = new Date(Date.now() + STANDARD_QUOTE_TTL_MS).toISOString();
      const quoteHash = hashRequest({
        tenantId: input.tenantId,
        domain: name.aLabel,
        op: 'RENEW',
        years: input.years,
        totalMinor,
        currency,
      });

      return this.store.createQuote({
        tenantId: input.tenantId,
        userId: input.userId,
        domainALabel: name.aLabel,
        domainULabel: name.uLabel,
        tld,
        operation: 'RENEW',
        years: input.years,
        unitPriceMinor,
        renewalMinor: unitPriceMinor,
        wholesaleUnitMinor: this.pricingService ? wholesaleUnitMinor : null,
        commissionBps,
        currency,
        premium: Boolean(avail?.premium),
        sponsorId: owned.sponsorId ?? this.registrar.sponsorId,
        quoteHash,
        expiresAt,
        ...(await this.addonQuoteFields(input.selectedAddons, currency, totalMinor, name.aLabel)),
      });
    }

    const [quote] = await this.callRegistrar(() => this.registrar.checkAvailability([name.aLabel]));
    if (!quote?.available) {
      throw new ProblemError(409, 'NOT_AVAILABLE', `${name.uLabel} is not available for registration`);
    }
    const wholesaleUnitMinor = quote.purchasePrice?.amountMinor;
    const currency = quote.purchasePrice?.currency ?? 'USD';
    if (wholesaleUnitMinor === undefined) {
      throw new ProblemError(422, 'PRICE_UNAVAILABLE', `Pricing is unavailable for ${name.uLabel}`);
    }
    const wholesaleRenewalMinor = quote.renewalPrice?.amountMinor ?? policy?.renewalMinor ?? wholesaleUnitMinor;
    const rule = this.pricingService ? await this.pricingService.resolveRuleForDomain(name.aLabel) : null;
    const unitPriceMinor = rule ? calculateRetailMinor(wholesaleUnitMinor, rule) : wholesaleUnitMinor;
    const renewalMinor = rule ? calculateRetailMinor(wholesaleRenewalMinor, rule) : wholesaleRenewalMinor;
    const commissionBps = rule ? rule.commissionBps : null;
    const intro = quote.premium || !this.pricingService
      ? null
      : await this.resolveIntro(input.tenantId, tld, currency, input.years, unitPriceMinor, wholesaleUnitMinor);
    const totalMinor = intro?.applied
      ? intro.firstYearMinor + unitPriceMinor * (input.years - 1)
      : unitPriceMinor * input.years;
    const ttlMs = quote.premium ? PREMIUM_QUOTE_TTL_MS : STANDARD_QUOTE_TTL_MS;
    const expiresAt = new Date(Date.now() + ttlMs).toISOString();
    const quoteHash = hashRequest({
      tenantId: input.tenantId,
      domain: name.aLabel,
      op: 'REGISTER',
      years: input.years,
      totalMinor,
      currency,
    });

    return this.store.createQuote({
      tenantId: input.tenantId,
      userId: input.userId,
      domainALabel: name.aLabel,
      domainULabel: name.uLabel,
      tld,
      operation: 'REGISTER',
      years: input.years,
      unitPriceMinor,
      renewalMinor,
      wholesaleUnitMinor: this.pricingService ? wholesaleUnitMinor : null,
      commissionBps,
      currency,
      premium: quote.premium,
      sponsorId: this.registrar.sponsorId,
      quoteHash,
      expiresAt,
      intro,
      ...(await this.addonQuoteFields(input.selectedAddons, currency, totalMinor, name.aLabel)),
    });
  }

  /** Save the customer's registry answers (.us / .ca / .eu) on a quote, after checking them. */
  async setQuoteRegistryData(tenantId: string, userId: string, quoteId: string, data: RegistryData): Promise<QuoteDto> {
    const quote = await this.getQuote(tenantId, quoteId);
    if (!registryRuleFor(quote.domainName)) {
      throw new ProblemError(422, 'NO_REGISTRY_REQUIREMENTS', `${quote.displayName} has no special registry requirements`);
    }
    const user = await this.store.findUserById(userId);
    const errors = checkRegistryEligibility(quote.domainName, user ?? {}, data);
    if (errors.length > 0) throw new ProblemError(422, 'REGISTRY_INELIGIBLE', errors.join(' '));
    const updated = await this.store.setQuoteRegistryData(tenantId, quoteId, data);
    if (!updated) throw new ProblemError(409, 'QUOTE_EXPIRED', 'Quote expired. Create a fresh quote.');
    return updated;
  }

  /** Before payment: TLDs with registry rules need valid answers, or the registry rejects them. */
  private async assertRegistryEligible(tenantId: string, userId: string | undefined, quotes: QuoteDto[]): Promise<void> {
    const relevant = quotes.filter((q) => (q.operation === 'REGISTER' || q.operation === 'TRANSFER') && registryRuleFor(q.domainName));
    if (relevant.length === 0) return;
    const ownerId = userId ?? (await this.store.findOwnerEmailByTenant(tenantId))?.userId;
    const user = ownerId ? await this.store.findUserById(ownerId) : null;
    for (const q of relevant) {
      const errors = checkRegistryEligibility(q.domainName, user ?? {}, q.registryData);
      if (errors.length > 0) {
        throw new ProblemError(422, 'REGISTRY_DATA_REQUIRED', `${q.displayName}: ${errors.join(' ')}`, { quoteId: q.quoteId });
      }
    }
  }

  /** At checkout: one intro per workspace per TLD, even across carts opened in parallel. */
  private async assertIntroRedeemable(tenantId: string, quotes: QuoteDto[]): Promise<void> {
    const seen = new Set<string>();
    for (const q of quotes) {
      if (!q.intro?.applied) continue;
      if (seen.has(q.tld) || (await this.store.countIntroRedemptions(tenantId, q.tld)) > 0) {
        throw new ProblemError(
          409,
          'INTRO_ALREADY_USED',
          `The ${q.tld} intro price can be used once per account. Request a fresh quote for ${q.displayName}.`,
        );
      }
      seen.add(q.tld);
    }
  }

  /**
   * Smart intro offer for a new registration. The intro price is only applied when the
   * term is long enough that the full upfront charge stays above cost (margin guard), the
   * offer is live, the currency matches, and the workspace qualifies. When the term is too
   * short the quote still carries the offer with applied=false so the cart can say
   * "register for N years to get the first year at $X".
   */
  private async resolveIntro(
    tenantId: string,
    tld: string,
    currency: string,
    years: number,
    retailUnitMinor: number,
    wholesaleUnitMinor: number,
  ): Promise<QuoteIntroDto | null> {
    const offer = await this.store.getIntroOffer(tld);
    if (!offer || !offer.active || offer.currency !== currency) return null;
    const now = Date.now();
    if (offer.startsAt && Date.parse(offer.startsAt) > now) return null;
    if (offer.endsAt && Date.parse(offer.endsAt) <= now) return null;
    if (offer.firstYearMinor >= retailUnitMinor) return null;
    const requiredYears = introRequiredYears({
      introFirstYearMinor: offer.firstYearMinor,
      retailUnitMinor,
      wholesaleUnitMinor,
      minYears: offer.minYears,
    });
    if (requiredYears === null) return null;
    if ((await this.store.countIntroRedemptions(tenantId, tld)) > 0) return null;
    if (offer.newCustomersOnly) {
      const orders = await this.store.listOrders(tenantId);
      if (orders.some((o) => o.paymentState === 'CAPTURED' || o.paymentState === 'AUTHORIZED')) return null;
    }
    return {
      applied: years >= requiredYears,
      firstYearMinor: offer.firstYearMinor,
      requiredYears,
      savingsMinor: retailUnitMinor - offer.firstYearMinor,
    };
  }

  /** Price-lock the selected add-ons into a quote: domain subtotal + add-ons = totalMinor. */
  private async addonQuoteFields(
    keys: AddonKey[] | undefined,
    currency: string,
    domainSubtotalMinor: number,
    domainName: string,
  ): Promise<{ addons: QuoteAddonLineDto[]; addonsTotalMinor: number; totalMinor: number }> {
    if (!keys || keys.length === 0) return { addons: [], addonsTotalMinor: 0, totalMinor: domainSubtotalMinor };
    const { unavailable } = await addonAvailability(this.registrar, domainName);
    const blocked = unavailable.find((u) => keys.includes(u.addonKey));
    if (blocked) throw new ProblemError(422, 'ADDON_NOT_SUPPORTED_FOR_TLD', blocked.reason);
    if (!this.pricingService) {
      throw new ProblemError(503, 'ADDONS_UNAVAILABLE', 'Add-on services are not configured');
    }
    const { lines, totalMinor } = await this.pricingService.priceAddons(keys, currency);
    return { addons: lines, addonsTotalMinor: totalMinor, totalMinor: domainSubtotalMinor + totalMinor };
  }

  /** Add-ons bought later for a domain the customer already owns (e.g. future paid services). */
  private async createAddonOnlyQuote(input: CreateQuoteInput, name: NormalizedName): Promise<QuoteDto> {
    const keys = input.selectedAddons ?? [];
    if (keys.length === 0) {
      throw new ProblemError(422, 'ADDON_REQUIRED', 'Select at least one add-on to purchase');
    }
    const owned = (await this.store.listDomains(input.tenantId)).find(
      (d) => d.nameALabel === name.aLabel && d.lifecycleState === 'ACTIVE',
    );
    if (!owned) {
      throw new ProblemError(404, 'DOMAIN_NOT_FOUND', `${name.uLabel} is not an active domain in this workspace`);
    }
    const currency = 'USD';
    const fields = await this.addonQuoteFields(keys, currency, 0, name.aLabel);
    if (fields.totalMinor <= 0) {
      throw new ProblemError(
        422,
        'NOTHING_TO_PURCHASE',
        'The selected add-ons are free. Turn them on from your domain settings instead.',
      );
    }
    return this.store.createQuote({
      tenantId: input.tenantId,
      userId: input.userId,
      domainALabel: name.aLabel,
      domainULabel: name.uLabel,
      tld: `.${name.aLabel.split('.').slice(1).join('.')}`,
      operation: 'ADDON',
      years: 1,
      unitPriceMinor: 0,
      renewalMinor: 0,
      wholesaleUnitMinor: null,
      commissionBps: null,
      currency,
      premium: false,
      sponsorId: owned.sponsorId ?? this.registrar.sponsorId,
      quoteHash: hashRequest({ tenantId: input.tenantId, domain: name.aLabel, op: 'ADDON', addons: keys }),
      expiresAt: new Date(Date.now() + STANDARD_QUOTE_TTL_MS).toISOString(),
      ...fields,
    });
  }

  /**
   * Redemption/RGP restore quote: the registrar's wholesale restore price plus the TLD commission,
   * so the customer is charged (never the reseller balance silently). The domain must be ours and
   * currently in the DELETED/redemption state.
   */
  private async createRestoreQuote(input: CreateQuoteInput, name: NormalizedName): Promise<QuoteDto> {
    if (input.selectedAddons && input.selectedAddons.length > 0) {
      throw new ProblemError(422, 'ADDONS_NOT_AVAILABLE_FOR_RESTORE', 'Add-ons can be turned on once the domain is restored.');
    }
    const owned = (await this.store.listDomains(input.tenantId)).find((d) => d.nameALabel === name.aLabel);
    if (!owned) {
      throw new ProblemError(404, 'DOMAIN_NOT_FOUND', `${name.uLabel} is not in this workspace`);
    }
    if (owned.lifecycleState !== 'DELETED') {
      throw new ProblemError(409, 'NOT_IN_REDEMPTION', `${name.uLabel} is not in redemption, so it cannot be restored.`);
    }
    // Block a second restore order while one for this name is still being processed.
    const open = await this.store.findOpenOperationByName(name.aLabel);
    if (open && open.action === 'restore') {
      throw new ProblemError(409, 'ORDER_IN_PROGRESS', `A restore of ${name.uLabel} is already being processed.`);
    }
    if (!this.registrar.getRestorePrice) {
      throw new ProblemError(501, 'RESTORE_UNSUPPORTED', 'Domain restore is not available for this registrar.');
    }
    const wholesale = await this.callRegistrar(() => this.registrar.getRestorePrice!(name.aLabel));
    if (!wholesale) {
      // Fail closed: never restore (and debit the reseller balance) without a price to charge the customer.
      throw new ProblemError(422, 'PRICE_UNAVAILABLE', `Restore pricing for ${name.uLabel} is unavailable. Please contact support.`);
    }
    const tld = `.${name.aLabel.split('.').slice(1).join('.')}`;
    const currency = wholesale.currency;
    const rule = this.pricingService ? await this.pricingService.resolveRuleForDomain(name.aLabel) : null;
    const unitPriceMinor = rule ? calculateRetailMinor(wholesale.amountMinor, rule) : wholesale.amountMinor;
    const commissionBps = rule ? rule.commissionBps : null;
    return this.store.createQuote({
      tenantId: input.tenantId,
      userId: input.userId,
      domainALabel: name.aLabel,
      domainULabel: name.uLabel,
      tld,
      operation: 'RESTORE',
      years: 1,
      unitPriceMinor,
      renewalMinor: unitPriceMinor,
      wholesaleUnitMinor: this.pricingService ? wholesale.amountMinor : null,
      commissionBps,
      currency,
      premium: false,
      sponsorId: owned.sponsorId ?? this.registrar.sponsorId,
      quoteHash: hashRequest({ tenantId: input.tenantId, domain: name.aLabel, op: 'RESTORE', totalMinor: unitPriceMinor, currency }),
      expiresAt: new Date(Date.now() + STANDARD_QUOTE_TTL_MS).toISOString(),
      ...(await this.addonQuoteFields([], currency, unitPriceMinor, name.aLabel)),
    });
  }

  /**
   * Inbound transfer quote: the registrar's transfer price (it includes a 1-year extension)
   * plus the TLD commission. The domain must be registered elsewhere and not already ours.
   */
  private async createTransferQuote(input: CreateQuoteInput, name: NormalizedName): Promise<QuoteDto> {
    if (input.selectedAddons && input.selectedAddons.length > 0) {
      throw new ProblemError(
        422,
        'ADDONS_NOT_AVAILABLE_FOR_TRANSFER',
        'Add-ons can be turned on once the transfer completes.',
      );
    }
    if (!this.registrar.transferDomain || !this.registrar.getTransferPrice) {
      throw new ProblemError(501, 'TRANSFER_UNSUPPORTED', 'Inbound transfers are not available yet');
    }
    const owned = (await this.store.listDomains(input.tenantId)).find(
      (d) => d.nameALabel === name.aLabel && d.lifecycleState !== 'RELEASED',
    );
    if (owned) {
      throw new ProblemError(409, 'DOMAIN_ALREADY_MANAGED', `${name.uLabel} is already in your account`);
    }
    const [avail] = await this.callRegistrar(() => this.registrar.checkAvailability([name.aLabel]));
    if (avail?.available) {
      throw new ProblemError(
        422,
        'DOMAIN_NOT_REGISTERED',
        `${name.uLabel} is not registered yet, so it cannot be transferred. Register it instead.`,
      );
    }
    if (this.transferChecker) {
      const check = await this.transferChecker(name.aLabel).then((c) => this.explainTagChangedFirst(c)).catch(() => null);
      const blocker = check?.blockers[0];
      if (blocker) throw new ProblemError(422, 'TRANSFER_NOT_READY', blocker.message, { code: blocker.code });
    }
    const transferWholesale = await this.callRegistrar(() => this.registrar.getTransferPrice!(name.aLabel));
    // Our real cost to transfer (0 for registries like NASK .pl that quote no transfer fee).
    const actualWholesaleMinor =
      transferWholesale && transferWholesale.amountMinor > 0 ? transferWholesale.amountMinor : 0;
    const rule = this.pricingService ? await this.pricingService.resolveRuleForDomain(name.aLabel) : null;

    let unitPriceMinor: number;
    let currency = transferWholesale?.currency ?? 'USD';
    let wholesaleForRecord = actualWholesaleMinor;

    if (rule && rule.transferPriceMinor != null) {
      // Admin-set retail transfer price for this TLD takes precedence — but never below our cost.
      unitPriceMinor = Math.max(rule.transferPriceMinor, actualWholesaleMinor);
    } else {
      // No admin override: price from the transfer wholesale, or fall back to the renewal
      // (then create) price when the registry quotes no transfer fee (e.g. .pl returns 0).
      let basis = transferWholesale;
      if (!basis || basis.amountMinor <= 0) {
        basis =
          (this.registrar.getRenewalPrice
            ? await this.callRegistrar(() => this.registrar.getRenewalPrice!(name.aLabel))
            : null) ??
          (this.registrar.getCreatePrice
            ? await this.callRegistrar(() => this.registrar.getCreatePrice!(name.aLabel))
            : null);
      }
      if (!basis || basis.amountMinor <= 0) {
        throw new ProblemError(
          422,
          'PRICE_UNAVAILABLE',
          `Transfer pricing is not set up for ${name.uLabel} yet. Contact support.`,
        );
      }
      currency = basis.currency;
      wholesaleForRecord = basis.amountMinor;
      unitPriceMinor = rule ? calculateRetailMinor(basis.amountMinor, rule) : basis.amountMinor;
    }
    if (unitPriceMinor <= 0) {
      throw new ProblemError(
        422,
        'PRICE_UNAVAILABLE',
        `Transfer pricing is not set up for ${name.uLabel} yet. Contact support.`,
      );
    }
    return this.store.createQuote({
      tenantId: input.tenantId,
      userId: input.userId,
      domainALabel: name.aLabel,
      domainULabel: name.uLabel,
      tld: `.${name.aLabel.split('.').slice(1).join('.')}`,
      operation: 'TRANSFER',
      years: 1,
      unitPriceMinor,
      renewalMinor: unitPriceMinor,
      wholesaleUnitMinor: this.pricingService ? wholesaleForRecord : null,
      commissionBps: rule ? rule.commissionBps : null,
      currency,
      premium: false,
      sponsorId: this.registrar.sponsorId,
      quoteHash: hashRequest({ tenantId: input.tenantId, domain: name.aLabel, op: 'TRANSFER', totalMinor: unitPriceMinor }),
      expiresAt: new Date(Date.now() + STANDARD_QUOTE_TTL_MS).toISOString(),
      addons: [],
      addonsTotalMinor: 0,
      totalMinor: unitPriceMinor,
    });
  }

  /** Change the add-ons on an open quote (cart/checkout toggles). Re-priced server-side. */
  async setQuoteAddons(tenantId: string, quoteId: string, keys: AddonKey[]): Promise<QuoteDto> {
    const quote = await this.getQuote(tenantId, quoteId);
    if (quote.consumedAt) throw new ProblemError(409, 'QUOTE_CONSUMED', 'This quote has already been submitted');
    if (quote.operation === 'ADDON' && keys.length === 0) {
      throw new ProblemError(422, 'ADDON_REQUIRED', 'Select at least one add-on to purchase');
    }
    if (quote.operation === 'TRANSFER' && keys.length > 0) {
      throw new ProblemError(422, 'ADDONS_NOT_AVAILABLE_FOR_TRANSFER', 'Add-ons can be turned on once the transfer completes.');
    }
    const domainSubtotal = quote.totalMinor - quote.addonsTotalMinor;
    const fields = await this.addonQuoteFields(keys, quote.currency, domainSubtotal, quote.domainName);
    if (quote.operation === 'ADDON' && fields.totalMinor <= 0) {
      throw new ProblemError(422, 'NOTHING_TO_PURCHASE', 'The selected add-ons are free. Turn them on from your domain settings instead.');
    }
    const updated = await this.store.setQuoteAddons(
      tenantId,
      quoteId,
      fields.addons,
      fields.addonsTotalMinor,
      fields.totalMinor,
    );
    if (!updated) {
      throw new ProblemError(409, 'QUOTE_EXPIRED', 'Quote expired. Create a fresh quote to confirm current pricing.');
    }
    return updated;
  }

  async getQuote(tenantId: string, quoteId: string): Promise<QuoteDto> {
    const q = await this.store.getQuote(tenantId, quoteId);
    if (!q) throw new ProblemError(404, 'QUOTE_NOT_FOUND', 'Quote not found');
    return q;
  }

  async createOrderFromQuote(input: CreateOrderInput): Promise<OrderResult> {
    if (!input.acceptedTerms) {
      throw new ProblemError(422, 'CONSENT_REQUIRED', 'Accept registration terms before placing an order');
    }

    const priorOrder = await this.store.findOrderByKey(input.tenantId, input.idempotencyKey);
    if (priorOrder) {
      if (priorOrder.quoteId !== input.quoteId) {
        throw new ProblemError(409, 'IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was used for a different order');
      }
      const op = priorOrder.operationId
        ? await this.getOperation(input.tenantId, priorOrder.operationId)
        : null;
      const priorQuote = await this.store.getQuote(input.tenantId, priorOrder.quoteId);
      if (!op && priorQuote?.operation !== 'ADDON' && !priorOrder.fraudHold) {
        throw new ProblemError(409, 'ORDER_INCOMPLETE', 'Order operation unavailable');
      }
      return { order: priorOrder, operation: op, replayed: true, ...(priorOrder.fraudHold ? { held: true } : {}) };
    }

    const quote = await this.store.getQuote(input.tenantId, input.quoteId);
    if (!quote) throw new ProblemError(404, 'QUOTE_NOT_FOUND', 'Quote not found');
    if (quote.consumedAt) {
      throw new ProblemError(409, 'QUOTE_CONSUMED', 'This quote has already been submitted');
    }
    if (new Date(quote.expiresAt).getTime() <= Date.now()) {
      throw new ProblemError(409, 'QUOTE_EXPIRED', 'Quote expired. Create a fresh quote to confirm current pricing.');
    }
    if (input.selectedAddons) {
      const want = [...new Set(input.selectedAddons)].sort().join(',');
      const have = quote.addons.map((a) => a.addonKey).sort().join(',');
      if (want !== have) {
        throw new ProblemError(
          409,
          'ADDON_SELECTION_MISMATCH',
          'Your add-on selection changed. Review the updated total and confirm again.',
        );
      }
    }
    if (quote.operation === 'TRANSFER' && transferRuleFor(quote.domainName).method === 'AUTH_CODE' && !input.authCode?.trim()) {
      throw new ProblemError(422, 'AUTH_CODE_REQUIRED', 'Enter the EPP / authorization code from your current registrar');
    }
    if (quote.operation === 'ADDON' && this.addonService === undefined) {
      throw new ProblemError(503, 'ADDONS_UNAVAILABLE', 'Add-on services are not configured');
    }
    const domainSubtotalMinor = quote.totalMinor - quote.addonsTotalMinor;

    let discountMinor = input.precomputedDiscountMinor ?? 0;
    const requestedCodes = normalizeCouponList(input.couponCode, input.couponCodes);
    let appliedCouponCodes: string[] = requestedCodes;
    let appliedCouponCode: string | null = requestedCodes.length > 0 ? requestedCodes.join(',') : null;
    const isStandaloneCoupon = requestedCodes.length > 0 && input.precomputedDiscountMinor === undefined;
    // Redemption slots are claimed atomically just before the order is created (below) and released
    // if the order is abandoned before creation; this is tracked here.
    let claimedCouponCodes: string[] = [];
    if (isStandaloneCoupon) {
      const coupons = await Promise.all(requestedCodes.map((c) => this.store.getCouponByCode(c)));
      // Margin guard: the discount can never take the order below its cost floor.
      const calc = calculateStackedCouponsDiscount(coupons, quote.totalMinor, quote.currency, undefined, maxDiscountMinor([quote]));
      discountMinor = calc.discountMinor;
      appliedCouponCodes = calc.codes;
      appliedCouponCode = calc.code;
    }
    const finalOrderTotalMinor = Math.max(0, quote.totalMinor - discountMinor);

    await this.assertRegistryEligible(input.tenantId, input.userId, [quote]);
    let holdReasons: string[] | null = input.holdForReview ?? null;
    if (!input.deferPaymentSettlement && (quote.operation === 'REGISTER' || quote.operation === 'TRANSFER')) {
      holdReasons = await this.enforceFraudLimits(input.tenantId, input.userId, 1, finalOrderTotalMinor, quote.currency, {
        clientIp: input.clientIp,
        domainNames: [quote.domainName],
        canHold: quote.operation === 'REGISTER',
      });
      await this.assertIntroRedeemable(input.tenantId, [quote]);
    }

    let verifiedMethodId = input.paymentMethodId ?? null;
    if (!input.deferPaymentSettlement && this.paymentService?.isConfigured()) {
      const verified = await this.paymentService.verifyAuthorizedIntent({
        paymentIntentId: input.paymentIntentId,
        tenantId: input.tenantId,
        requiredQuoteIds: [quote.quoteId],
        expectedTotalMinor: finalOrderTotalMinor,
        expectedCurrency: quote.currency,
      });
      verifiedMethodId = verified?.paymentMethodId ?? null;
    }

    // This order's share of the tax calculated when the card was authorized (0 when tax is off).
    const taxRecord =
      input.paymentIntentId && this.paymentService?.isConfigured()
        ? await this.store.getPaymentTax(input.paymentIntentId)
        : null;
    const orderTax = this.paymentService?.orderTaxFrom(taxRecord, quote.quoteId) ?? { taxMinor: 0, tax: null };

    // Claim the coupon redemption slots atomically, just before the order is created. If a coupon is
    // already at its cap (a concurrent order took the last slot), refuse this order — releasing any
    // slot we did claim — rather than applying an over-cap discount.
    if (isStandaloneCoupon && appliedCouponCodes.length > 0) {
      const { claimed, rejected } = await this.claimCouponRedemptions(appliedCouponCodes);
      claimedCouponCodes = claimed;
      if (rejected.length > 0) {
        await this.releaseCouponRedemptions(claimed);
        throw new ProblemError(
          409,
          'COUPON_UNAVAILABLE',
          `Coupon "${rejected.join('", "')}" has reached its redemption limit. Remove it and try again.`,
        );
      }
    }

    const consumed = await this.store.consumeQuote(input.tenantId, quote.quoteId);
    if (!consumed) {
      await this.releaseCouponRedemptions(claimedCouponCodes);
      throw new ProblemError(409, 'QUOTE_EXPIRED', 'Quote could not be claimed; request a new quote.');
    }

    const wholesaleTotalMinor =
      quote.wholesaleUnitMinor !== null && quote.wholesaleUnitMinor !== undefined
        ? quote.wholesaleUnitMinor * quote.years
        : null;

    let order: OrderDto;
    try {
      ({ order } = await this.store.createOrder({
        tenantId: input.tenantId,
        userId: input.userId,
        quoteId: quote.quoteId,
        idempotencyKey: input.idempotencyKey,
        domainName: quote.domainName,
        years: quote.years,
        totalMinor: finalOrderTotalMinor,
        addonsTotalMinor: quote.addonsTotalMinor,
        couponCode: appliedCouponCode,
        discountMinor,
        taxMinor: orderTax.taxMinor,
        tax: orderTax.tax,
        wholesaleTotalMinor,
        commissionBps: quote.commissionBps ?? null,
        currency: quote.currency,
        autoRenew: input.autoRenew,
        paymentState: 'AUTHORIZED',
        fulfillmentState: 'PENDING',
        stripePaymentIntentId: input.paymentIntentId ?? null,
        stripePaymentMethodId: verifiedMethodId,
        consentVersion: CONSENT_VERSION,
        ...(holdReasons && holdReasons.length > 0 ? { fraudHold: true } : {}),
      }));
    } catch (err) {
      // The order did not persist, so give the claimed redemption slots back.
      await this.releaseCouponRedemptions(claimedCouponCodes);
      throw err;
    }

    const knownDomain =
      quote.operation === 'REGISTER'
        ? null
        : ((await this.store.listDomains(input.tenantId)).find((d) => d.nameALabel === quote.domainName) ?? null);
    await this.addonService?.recordOrderAddons(order, quote.addons, knownDomain?.domainId ?? null);

    if (quote.operation === 'ADDON') {
      return this.fulfillAddonOnlyOrder(input, quote, order, knownDomain?.domainId ?? null);
    }

    if (holdReasons && holdReasons.length > 0) {
      // Held for an admin's review: the card stays authorized (not charged) and nothing is registered yet.
      if (!input.deferPaymentSettlement) {
        await this.createFraudReviewFor([order], holdReasons, input.paymentIntentId, quote.currency, input.userId, input.clientIp);
      }
      return { order, operation: null, replayed: false, held: true };
    }

    return this.fulfillPlacedOrder(input, quote, order, { wholesaleTotalMinor, domainSubtotalMinor, discountMinor });
  }

  /**
   * Register / transfer / renew for an order that has been created and its quote claimed, then settle the
   * payment. Used for a normal checkout and again when an admin approves a held order.
   */
  private async fulfillPlacedOrder(
    input: FulfilContext,
    quote: QuoteDto,
    order: OrderDto,
    amounts: { wholesaleTotalMinor: number | null; domainSubtotalMinor: number; discountMinor: number },
  ): Promise<OrderResult> {
    const { wholesaleTotalMinor, domainSubtotalMinor, discountMinor } = amounts;
    const registrarExpectedMinor = wholesaleTotalMinor ?? domainSubtotalMinor;
    const opKey = `order:${order.orderId}`;
    let operation: Operation;
    try {
      if (quote.operation === 'TRANSFER') {
        operation = await this.transferIn({
          tenantId: input.tenantId,
          userId: input.userId,
          idempotencyKey: opKey,
          domainName: quote.domainName,
          authCode: input.authCode ?? '',
          years: quote.years,
          autoRenew: input.autoRenew,
          priceMinor: registrarExpectedMinor,
          currency: quote.currency,
          registryData: quote.registryData ?? null,
        });
      } else if (quote.operation === 'RESTORE') {
        const domain = (await this.store.listDomains(input.tenantId)).find(
          (d) => d.nameALabel === quote.domainName,
        );
        if (!domain) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain no longer owned');
        operation = (
          await this.restoreDomainPaid({
            tenantId: input.tenantId,
            domainId: domain.domainId,
            idempotencyKey: opKey,
            expectedPriceMinor: registrarExpectedMinor,
            currency: quote.currency,
          })
        ).operation;
      } else if (quote.operation === 'RENEW') {
        const domain = (await this.store.listDomains(input.tenantId)).find(
          (d) => d.nameALabel === quote.domainName,
        );
        if (!domain) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain no longer owned');
        operation = (
          await this.renewDomain({
            tenantId: input.tenantId,
            domainId: domain.domainId,
            idempotencyKey: opKey,
            years: quote.years,
            expectedPriceMinor: registrarExpectedMinor,
            currency: quote.currency,
          })
        ).operation;
      } else {
        operation = (
          await this.register({
            tenantId: input.tenantId,
            userId: input.userId,
            idempotencyKey: opKey,
            domainName: quote.domainName,
            years: quote.years,
            expectedPriceMinor: registrarExpectedMinor,
            currency: quote.currency,
            autoRenew: input.autoRenew,
            registryData: quote.registryData ?? null,
          })
        ).operation;
      }
    } catch (err) {
      if (!input.deferPaymentSettlement && input.paymentIntentId && this.paymentService?.isConfigured()) {
        await this.paymentService.cancelIntent(input.paymentIntentId);
      }
      await this.store.updateOrder(input.tenantId, order.orderId, {
        paymentState: 'VOIDED',
        fulfillmentState: 'FAILED',
      });
      await this.addonService?.cancelOrderAddons(order, 'Domain purchase did not complete');
      throw err;
    }

    // Link the order to the operation RIGHT NOW — before add-on provisioning or capture, either of
    // which can throw. The registrar may already have been debited (operation CONFIRMED), so the
    // order must carry operationId/domainId; otherwise settlePayment's no-operation branch would
    // treat a confirmed-but-unlinked order as "nothing delivered", void the authorization, and leave
    // the registrar cost uncovered (money out, customer never charged).
    await this.store.updateOrder(input.tenantId, order.orderId, {
      operationId: operation.operationId,
      domainId: operation.domainId,
    });

    // Add-ons are delivered only once the domain is ours, and BEFORE capture so that only
    // what was actually delivered is charged.
    let chargeAddonsMinor = 0;
    if (operation.state === 'CONFIRMED' && operation.domainId && this.addonService) {
      chargeAddonsMinor = (await this.addonService.provisionOrderAddons(order, operation.domainId, input.userId))
        .chargeableMinor;
    } else if (operation.state === 'REJECTED' || operation.state === 'CANCELED') {
      await this.addonService?.cancelOrderAddons(order, 'Domain purchase did not complete');
    }

    let mapped = mapOperationToOrderStates(operation.state);
    const transferAccepted = quote.operation === 'TRANSFER' && operation.state === 'PENDING_EXTERNAL';
    if (!input.deferPaymentSettlement && input.paymentIntentId && this.paymentService?.isConfigured()) {
      if (operation.state === 'CONFIRMED') {
        const captureMinor = withTax(order, Math.max(0, domainSubtotalMinor + chargeAddonsMinor - discountMinor));
        await this.paymentService.captureIntent(input.paymentIntentId, captureMinor, `capture:${input.paymentIntentId}`);
        mapped = { paymentState: 'CAPTURED', fulfillmentState: 'CONFIRMED' };
      } else if (transferAccepted) {
        // The registrar accepted the transfer request: charge now (refunded automatically if
        // the transfer later fails). The authorization would expire before most transfers end.
        const captureMinor = withTax(order, Math.max(0, domainSubtotalMinor - discountMinor));
        await this.paymentService.captureIntent(input.paymentIntentId, captureMinor, `capture:${input.paymentIntentId}`);
        mapped = { paymentState: 'CAPTURED', fulfillmentState: 'PENDING' };
      } else if (operation.state === 'REJECTED') {
        await this.paymentService.cancelIntent(input.paymentIntentId);
        mapped = { paymentState: 'VOIDED', fulfillmentState: 'FAILED' };
      }
    } else if (input.deferPaymentSettlement && input.paymentIntentId && this.paymentService?.isConfigured()) {
      // Multi-domain checkout settles the shared authorization once, after every item.
      mapped = { ...mapped, paymentState: 'AUTHORIZED' };
    }

    const updatedOrder =
      (await this.store.updateOrder(input.tenantId, order.orderId, {
        paymentState: mapped.paymentState,
        fulfillmentState: mapped.fulfillmentState,
        operationId: operation.operationId,
        domainId: operation.domainId,
      })) ?? order;

    if (quote.operation !== 'TRANSFER') {
      await this.recordOrderNotification(input.tenantId, updatedOrder, operation);
    }
    return { order: updatedOrder, operation, replayed: false };
  }

  /**
   * Submit an inbound transfer at the registrar for a paid TRANSFER order. Throws (so the
   * caller voids the payment) when the registrar refuses; an ambiguous outcome is left as
   * UNKNOWN_OUTCOME for the reconciler.
   */
  async transferIn(input: {
    tenantId: string;
    userId?: string;
    idempotencyKey: string;
    domainName: string;
    authCode: string;
    years: number;
    autoRenew: boolean;
    priceMinor: number;
    currency: string;
    /** Registry answers (.us / .ca / .eu) collected at checkout; registries check them on transfer too. */
    registryData?: RegistryData | null;
  }): Promise<Operation> {
    const name = this.normalize(input.domainName);
    if (!this.registrar.transferDomain) {
      throw new ProblemError(501, 'TRANSFER_UNSUPPORTED', 'Inbound transfers are not available yet');
    }
    const rule = transferRuleFor(name.aLabel);
    // IPS-tag endings (.uk) have no authorization code: never forward one to the registrar.
    const authCode = rule.method === 'AUTH_CODE' ? input.authCode.trim() : '';
    if (rule.method === 'AUTH_CODE' && !authCode) {
      throw new ProblemError(422, 'AUTH_CODE_REQUIRED', 'Enter the EPP / authorization code from your current registrar');
    }
    const prior = await this.store.findOperationByKey(input.tenantId, input.idempotencyKey);
    if (prior) return prior;
    const owned = (await this.store.listDomains(input.tenantId)).find(
      (d) => d.nameALabel === name.aLabel && d.lifecycleState !== 'RELEASED',
    );
    if (owned) {
      throw new ProblemError(409, 'DOMAIN_ALREADY_MANAGED', `${name.uLabel} is already in your account`);
    }

    let op: Operation;
    try {
      op = (
        await this.store.createOperation({
          tenantId: input.tenantId,
          idempotencyKey: input.idempotencyKey,
          requestHash: hashRequest({ action: 'transfer', name: name.aLabel, years: input.years, price: input.priceMinor }),
          action: 'transfer',
          nameALabel: name.aLabel,
          accountId: this.registrar.accountId,
          state: 'SUBMITTING',
          years: input.years,
          priceMinor: input.priceMinor,
          currency: input.currency,
          autoRenew: input.autoRenew,
        })
      ).op;
    } catch (err) {
      if (err instanceof OpenOperationConflict) {
        throw new ProblemError(409, 'TRANSFER_IN_PROGRESS', `A transfer for ${name.uLabel} is already in progress`);
      }
      throw err;
    }

    try {
      const registryRule = registryRuleFor(name.aLabel);
      const contactExtension = registryContactExtension(registryRule, input.registryData);
      const ownerHandle = await this.resolveCustomerHandle(input.tenantId, input.userId, contactExtension);
      // Keep the domain's current nameservers so its website and email keep working.
      const nameservers = (await this.nsLookup?.(name.aLabel).catch(() => null)) ?? undefined;
      const res = await this.registrar.transferDomain({
        domainName: name.aLabel,
        authCode,
        years: input.years,
        autoRenew: input.autoRenew,
        ownerHandle,
        ...(nameservers ? { nameservers } : {}),
        ...(registryRule === 'ca' && input.registryData?.caLegalType
          ? { domainAdditionalData: { legal_type: input.registryData.caLegalType } }
          : {}),
      });
      op = await this.store.updateOperation(op.operationId, op.version, {
        state: 'PENDING_EXTERNAL',
        externalRef: res.externalRef,
      });
    } catch (err) {
      if (err instanceof RegistrarError && err.kind === 'REJECTED') {
        await this.store.updateOperation(op.operationId, op.version, { state: 'REJECTED', reason: err.message });
        throw new ProblemError(
          422,
          'TRANSFER_REJECTED',
          rule.method === 'IPS_TAG'
            ? 'The transfer request was refused by the registry. Check the domain name and that it is not locked or suspended, then try again. You were not charged.'
            : 'The transfer was refused. Check the authorization code and that the domain is unlocked at your current registrar, then try again. You were not charged.',
        );
      }
      // Timeout / 5xx / our own failure: the registrar may have accepted it. Reconcile later.
      op = await this.store
        .updateOperation(op.operationId, op.version, {
          state: 'UNKNOWN_OUTCOME',
          reason: err instanceof Error ? err.message : 'Transfer request outcome unknown',
        })
        .catch(() => op);
    }

    await this.store.createNotification({
      tenantId: input.tenantId,
      category: 'registration',
      title: rule.method === 'IPS_TAG' ? `Action needed: change the IPS tag of ${name.uLabel}` : `Transfer requested: ${name.uLabel}`,
      detail:
        op.state === 'PENDING_EXTERNAL' && rule.method === 'IPS_TAG'
          ? `Ask your current registrar to change the IPS tag of ${name.uLabel} to ${rule.ipsTag}. The transfer completes within a few hours of the change and must happen within ${rule.timeoutDays} days, otherwise it is cancelled and you are refunded.`
          : op.state === 'PENDING_EXTERNAL'
          ? 'The current registrar has been asked to release the domain. This usually takes up to 5 days; approve the transfer email from your current registrar to speed it up. If the transfer fails, you are refunded automatically.'
          : 'We are confirming the transfer request with the registry. Your card is only charged once it is accepted.',
      targetRoute: '/transfers?tab=status',
      actionRequired: rule.method === 'IPS_TAG' && op.state === 'PENDING_EXTERNAL',
    });
    return op;
  }

  /**
   * Settle one payment authorization, shared by every order of a checkout. Stripe allows a
   * single capture per PaymentIntent, so it is captured ONCE, for every delivered item, after
   * all items are resolved (or released when nothing was delivered). `force` settles what is
   * known when the authorization is about to expire.
   */
  async settlePayment(tenantId: string, paymentIntentId: string, force = false): Promise<void> {
    if (!this.paymentService?.isConfigured()) return;
    const all = (await this.store.findOrdersByPaymentIntent(paymentIntentId)).filter((o) => o.tenantId === tenantId);
    if (all.length === 0 || all.some((o) => o.paymentState === 'CAPTURED' || o.paymentState === 'REFUNDED')) return;
    const open = all.filter((o) => o.paymentState === 'AUTHORIZED');
    if (open.length === 0) return;

    const items = await Promise.all(
      open.map(async (order) => {
        if (!order.operationId) {
          return { order, charge: order.fulfillmentState === 'CONFIRMED', pending: order.fulfillmentState === 'PENDING' };
        }
        const op = await this.store.getOperation(tenantId, order.operationId);
        const transferAccepted = op?.action === 'transfer' && op.state === 'PENDING_EXTERNAL';
        return {
          order,
          charge: op?.state === 'CONFIRMED' || transferAccepted,
          pending: !op || UNRESOLVED_STATES.includes(op.state) || (op.action !== 'transfer' && op.state === 'PENDING_EXTERNAL'),
        };
      }),
    );
    if (!force && items.some((i) => i.pending)) return;

    let total = 0;
    for (const i of items) if (i.charge) total += withTax(i.order, await this.chargeableMinorForOrder(i.order, true));
    // One capture per authorization; the idempotency key makes a concurrent settler (reconciler vs.
    // end-of-checkout) replay the same capture instead of erroring on the second call.
    if (total > 0) await this.paymentService.captureIntent(paymentIntentId, total, `capture:${paymentIntentId}`);
    else await this.paymentService.cancelIntent(paymentIntentId);
    for (const i of items) {
      await this.store.updateOrder(tenantId, i.order.orderId, {
        paymentState: i.charge && total > 0 ? 'CAPTURED' : 'VOIDED',
      });
    }
  }

  /** Background: settle authorizations that would otherwise expire unpaid at Stripe. */
  async settleStaleAuthorizations(now = Date.now()): Promise<number> {
    const seen = new Set<string>();
    let settled = 0;
    for (const o of await this.store.listAllOrders(1000)) {
      const pi = o.stripePaymentIntentId;
      if (o.paymentState !== 'AUTHORIZED' || !pi || seen.has(pi)) continue;
      if (now - new Date(o.createdAt).getTime() < AUTHORIZATION_SETTLE_AFTER_MS) continue;
      seen.add(pi);
      await this.settlePayment(o.tenantId, pi, true);
      settled++;
    }
    return settled;
  }

  /** ADDON quote: no registrar operation; provision, then capture what was delivered. */
  private async fulfillAddonOnlyOrder(
    input: CreateOrderInput,
    quote: QuoteDto,
    order: OrderDto,
    domainId: string | null,
  ): Promise<OrderResult> {
    let chargeable = 0;
    if (domainId) {
      chargeable = (await this.addonService!.provisionOrderAddons(order, domainId, input.userId)).chargeableMinor;
    } else {
      await this.addonService!.cancelOrderAddons(order, 'Domain is no longer in this account');
    }
    const netChargeable = Math.max(0, chargeable - (order.discountMinor ?? 0));
    const settle = !input.deferPaymentSettlement && input.paymentIntentId && this.paymentService?.isConfigured();
    if (settle) {
      if (netChargeable > 0) await this.paymentService!.captureIntent(input.paymentIntentId!, withTax(order, netChargeable));
      else await this.paymentService!.cancelIntent(input.paymentIntentId!);
    }
    const delivered = chargeable > 0;
    const updated =
      (await this.store.updateOrder(input.tenantId, order.orderId, {
        paymentState: delivered ? (settle || !input.paymentIntentId ? 'CAPTURED' : 'AUTHORIZED') : 'VOIDED',
        fulfillmentState: delivered ? 'CONFIRMED' : 'FAILED',
        domainId,
      })) ?? order;
    await this.store.createNotification({
      tenantId: input.tenantId,
      category: 'billing',
      title: delivered ? `Add-ons ordered: ${quote.displayName}` : `Add-ons not delivered: ${quote.displayName}`,
      detail: delivered
        ? `${quote.addons.map((a) => a.displayName).join(', ')} added. Manage them from your domain page.`
        : 'We could not provision the selected add-ons, so your card was not charged.',
      targetRoute: domainId ? `/domains/${domainId}` : `/billing/orders/${order.orderId}`,
      actionRequired: !delivered,
    });
    return { order: updated, operation: null, replayed: false };
  }

  /** Amount to charge for an order: domain subtotal (if confirmed) + delivered add-ons. */
  private async chargeableMinorForOrder(order: OrderDto, domainConfirmed: boolean): Promise<number> {
    const addons = this.addonService ? await this.addonService.listOrderAddons(order.tenantId, order.orderId) : [];
    const delivered = addons
      .filter((a) => a.status === 'ACTIVE' || a.status === 'PENDING_VALIDATION')
      .reduce((sum, a) => sum + a.retailMinor, 0);
    const domainSubtotal = order.totalMinor - order.addonsTotalMinor;
    return (domainConfirmed ? domainSubtotal : 0) + delivered;
  }

  /**
   * Atomically claim a redemption slot for each coupon BEFORE the discount is applied.
   * `incrementCouponRedemption` increments only while `redemption_count < max_redemptions`, so under
   * concurrency only up to `max_redemptions` claims can succeed — the rest come back in `rejected`.
   * The caller must apply the discount only when `rejected` is empty, and must release the claimed
   * slots (releaseCouponRedemptions) if the order is abandoned before it is created.
   */
  private async claimCouponRedemptions(codes: string[]): Promise<{ claimed: string[]; rejected: string[] }> {
    const claimed: string[] = [];
    const rejected: string[] = [];
    for (const code of codes) {
      if (await this.store.incrementCouponRedemption(code)) claimed.push(code);
      else rejected.push(code);
    }
    return { claimed, rejected };
  }

  /** Give back redemption slots claimed by claimCouponRedemptions when the order does not complete. */
  private async releaseCouponRedemptions(codes: string[]): Promise<void> {
    await Promise.all(codes.map((c) => this.store.decrementCouponRedemption(c).catch(() => undefined)));
  }

  async checkoutBatch(input: BatchCheckoutInput): Promise<{
    orders: OrderDto[];
    operations: Operation[];
  }> {
    if (!input.acceptedTerms) {
      throw new ProblemError(422, 'CONSENT_REQUIRED', 'Accept registration terms before placing an order');
    }

    const quotes = await Promise.all(
      input.items.map(async (item) => {
        const q = await this.store.getQuote(input.tenantId, item.quoteId);
        if (!q) throw new ProblemError(404, 'QUOTE_NOT_FOUND', 'One or more quotes were not found');
        if (q.consumedAt) {
          throw new ProblemError(409, 'QUOTE_CONSUMED', `${q.displayName} quote has already been submitted`);
        }
        if (new Date(q.expiresAt).getTime() <= Date.now()) {
          throw new ProblemError(409, 'QUOTE_EXPIRED', `Price hold expired for ${q.displayName}. Request a fresh quote.`);
        }
        if (q.operation === 'TRANSFER' && transferRuleFor(q.domainName).method === 'AUTH_CODE' && !item.authCode?.trim()) {
          throw new ProblemError(422, 'AUTH_CODE_REQUIRED', `Enter the authorization code for ${q.displayName}`);
        }
        return { quote: q, autoRenew: item.autoRenew, selectedAddons: item.selectedAddons, authCode: item.authCode };
      }),
    );

    const originalTotalMinor = quotes.reduce((sum, x) => sum + x.quote.totalMinor, 0);
    const currency = quotes[0]!.quote.currency;
    if (quotes.some((x) => x.quote.currency !== currency)) {
      throw new ProblemError(422, 'MIXED_CURRENCY_CHECKOUT', 'Items in one checkout must share the same currency');
    }

    let appliedCouponCodes: string[] = [];
    let appliedCouponCode: string | undefined;
    let perItemDiscounts = quotes.map(() => 0);
    let finalTotalMinor = originalTotalMinor;
    // Redemption slots claimed up-front for the basket; released below if no order is created.
    let claimedCouponCodes: string[] = [];
    const requestedCodes = normalizeCouponList(input.couponCode, input.couponCodes);
    if (requestedCodes.length > 0) {
      const coupons = await Promise.all(requestedCodes.map((c) => this.store.getCouponByCode(c)));
      // Margin guard: cap the basket discount at the combined headroom above each line's
      // cost floor, then split it by headroom so no single domain is sold below cost.
      const headrooms = quotes.map((x) => maxDiscountMinor([x.quote]));
      const calc = calculateStackedCouponsDiscount(
        coupons,
        originalTotalMinor,
        currency,
        undefined,
        headrooms.reduce((s, n) => s + n, 0),
      );
      if (calc.codes.length > 0) {
        // Claim each coupon's redemption slot atomically before granting the basket discount; refuse
        // the checkout (releasing any claimed slot) if a coupon is already at its cap.
        const { claimed, rejected } = await this.claimCouponRedemptions(calc.codes);
        claimedCouponCodes = claimed;
        if (rejected.length > 0) {
          await this.releaseCouponRedemptions(claimed);
          throw new ProblemError(
            409,
            'COUPON_UNAVAILABLE',
            `Coupon "${rejected.join('", "')}" has reached its redemption limit. Remove it and try again.`,
          );
        }
      }
      appliedCouponCodes = calc.codes;
      appliedCouponCode = calc.code;
      finalTotalMinor = calc.finalTotalMinor;
      perItemDiscounts = allocateDiscountByHeadroom(headrooms, calc.discountMinor);
    }

    const newDomainItemsCount = quotes.filter(
      (x) => x.quote.operation === 'REGISTER' || x.quote.operation === 'TRANSFER',
    ).length;
    const holdReasons = await this.enforceFraudLimits(input.tenantId, input.userId, newDomainItemsCount, finalTotalMinor, currency, {
      clientIp: input.clientIp,
      domainNames: quotes.map((x) => x.quote.domainName),
      canHold: quotes.every((x) => x.quote.operation === 'REGISTER'),
    });
    await this.assertIntroRedeemable(input.tenantId, quotes.map((x) => x.quote));
    await this.assertRegistryEligible(input.tenantId, input.userId, quotes.map((x) => x.quote));

    let verifiedMethodId: string | null = null;
    if (this.paymentService?.isConfigured()) {
      const verified = await this.paymentService.verifyAuthorizedIntent({
        paymentIntentId: input.paymentIntentId,
        tenantId: input.tenantId,
        requiredQuoteIds: quotes.map((x) => x.quote.quoteId),
        expectedTotalMinor: finalTotalMinor,
        expectedCurrency: currency,
      });
      verifiedMethodId = verified?.paymentMethodId ?? null;
    }

    const orders: OrderDto[] = [];
    const operations: Operation[] = [];

    for (let i = 0; i < quotes.length; i++) {
      const { quote, autoRenew, selectedAddons, authCode } = quotes[i]!;
      const itemKey = `${input.idempotencyKey}:${i}`;
      try {
        const res = await this.createOrderFromQuote({
          tenantId: input.tenantId,
          userId: input.userId,
          idempotencyKey: itemKey,
          quoteId: quote.quoteId,
          acceptedTerms: true,
          autoRenew,
          paymentIntentId: input.paymentIntentId,
          paymentMethodId: verifiedMethodId,
          deferPaymentSettlement: true,
          selectedAddons,
          authCode,
          couponCode: appliedCouponCode,
          precomputedDiscountMinor: perItemDiscounts[i] ?? 0,
          clientIp: input.clientIp,
          ...(holdReasons ? { holdForReview: holdReasons } : {}),
        });
        orders.push(res.order);
        if (res.operation) operations.push(res.operation);
      } catch (err) {
        const persisted = await this.store.findOrderByKey(input.tenantId, itemKey);
        if (persisted) {
          orders.push(persisted);
        } else {
          // If quote was claimed before register threw, no order row exists; cancel hold only if nothing else confirmed.
          if (quotes.length === 1) {
            if (this.paymentService?.isConfigured() && input.paymentIntentId) {
              await this.paymentService.cancelIntent(input.paymentIntentId);
            }
            await this.releaseCouponRedemptions(claimedCouponCodes);
            throw err;
          }
        }
      }
    }

    if (holdReasons && orders.length > 0) {
      // The whole basket waits for one decision; the card is only authorized until then.
      await this.createFraudReviewFor(orders, holdReasons, input.paymentIntentId, currency, input.userId, input.clientIp);
      // Redemption slots were already claimed up-front; orders exist, so they stay claimed.
      return { orders, operations };
    }

    // One capture for everything delivered, once every item has an outcome. Items still being
    // confirmed by the registrar keep the authorization open; the reconciler settles it later.
    if (this.paymentService?.isConfigured() && input.paymentIntentId) {
      await this.settlePayment(input.tenantId, input.paymentIntentId);
      for (let i = 0; i < orders.length; i++) {
        const fresh = await this.store.getOrder(input.tenantId, orders[i]!.orderId);
        if (fresh) orders[i] = fresh;
      }
    }

    if (orders.length === 0) {
      // Nothing was created, so give the claimed redemption slots back.
      await this.releaseCouponRedemptions(claimedCouponCodes);
      throw new ProblemError(409, 'NOT_AVAILABLE', 'None of the selected domains could be registered');
    }

    // Redemption slots were already claimed up-front; at least one order exists, so they stay claimed.
    return { orders, operations };
  }

  async listOrders(tenantId: string): Promise<OrderDto[]> {
    return this.store.listOrders(tenantId);
  }

  async getOrder(tenantId: string, orderId: string): Promise<OrderDto> {
    const order = await this.store.getOrder(tenantId, orderId);
    if (!order) throw new ProblemError(404, 'NOT_FOUND', 'Order not found');
    return order;
  }

  async register(input: RegisterInput): Promise<{ operation: Operation; replayed: boolean }> {
    const name = this.normalize(input.domainName);
    const requestHash = hashRequest({
      action: 'register', name: name.aLabel, years: input.years,
      price: input.expectedPriceMinor, currency: input.currency,
    });

    // 1. Idempotency: the same key returns the same operation; a different body is a conflict.
    const prior = await this.store.findOperationByKey(input.tenantId, input.idempotencyKey);
    if (prior) return { operation: this.checkReplay(prior, requestHash), replayed: true };

    // 2. Re-check availability and price right before the irreversible action (FIN-01).
    const [quote] = await this.callRegistrar(() => this.registrar.checkAvailability([name.aLabel]));
    if (!quote?.available) {
      throw new ProblemError(409, 'NOT_AVAILABLE', `${name.uLabel} is not available for registration`);
    }
    const currentTotal = quote.purchasePrice ? quote.purchasePrice.amountMinor * input.years : undefined;
    if (
      currentTotal === undefined ||
      quote.purchasePrice?.currency !== input.currency ||
      currentTotal !== input.expectedPriceMinor
    ) {
      throw new ProblemError(409, 'REQUOTE_REQUIRED', 'The price has changed. Get a new quote and confirm again.', {
        currentPriceMinor: currentTotal,
        currency: quote.purchasePrice?.currency,
      });
    }

    // 3. Persist the intent BEFORE calling the registrar, pinned to this account (route binding).
    let created: { op: Operation; created: boolean };
    try {
      created = await this.store.createOperation({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        requestHash,
        action: 'register',
        nameALabel: name.aLabel,
        accountId: this.registrar.accountId,
        state: 'SUBMITTING',
        years: input.years,
        priceMinor: input.expectedPriceMinor,
        currency: input.currency,
        autoRenew: Boolean(input.autoRenew),
      });
    } catch (err) {
      if (err instanceof OpenOperationConflict) {
        throw new ProblemError(409, 'OPERATION_IN_PROGRESS', 'A registration for this name is already in progress');
      }
      throw err;
    }
    // Lost a race with a concurrent request using the same key.
    if (!created.created) return { operation: this.checkReplay(created.op, requestHash), replayed: true };
    const op = created.op;

    // 4. Call the registrar and classify the outcome.
    try {
      const rule = registryRuleFor(name.aLabel);
      const contactExtension = registryContactExtension(rule, input.registryData);
      const ownerHandle = await this.resolveCustomerHandle(input.tenantId, input.userId, contactExtension);
      if (rule === 'de' && this.registrar.syncDnsZone) {
        // DENIC checks that the nameservers answer for the domain before it is registered.
        await this.registrar.syncDnsZone(name.aLabel, []).catch(() => undefined);
      }
      const result = await this.registrar.register({
        domainName: name.aLabel,
        years: input.years,
        expectedPrice: { amountMinor: input.expectedPriceMinor, currency: input.currency },
        autoRenew: input.autoRenew,
        ownerHandle,
        ...(rule === 'ca' && input.registryData?.caLegalType
          ? { domainAdditionalData: { legal_type: input.registryData.caLegalType } }
          : {}),
      });
      const confirmed = await this.store.confirmRegistration(
        {
          operationId: op.operationId, tenantId: input.tenantId, nameALabel: name.aLabel,
          nameULabel: name.uLabel, accountId: this.registrar.accountId, sponsorId: this.registrar.sponsorId,
          externalRef: result.externalRef, expiresAt: result.expiresAt, source: 'register_response',
          autoRenew: input.autoRenew,
        },
        op.version,
      );
      if (this.registrar.syncDnsZone) {
        await this.registrar.syncDnsZone(name.aLabel, []).catch(() => undefined);
      }
      return { operation: confirmed, replayed: false };
    } catch (err) {
      if (err instanceof RegistrarError && err.kind === 'REJECTED') {
        const rejected = await this.store.updateOperation(op.operationId, op.version, {
          state: 'REJECTED', reason: err.message,
        });
        return { operation: rejected, replayed: false };
      }
      // Ambiguous registrar error, or our own crash/DB failure after the registrar call:
      // the domain may exist. Never retry blindly; mark for reconciliation.
      const reason = err instanceof RegistrarError ? err.message : 'Local failure after registrar call';
      const unknown = await this.store
        .updateOperation(op.operationId, op.version, { state: 'UNKNOWN_OUTCOME', reason })
        .catch(() => op);
      return { operation: unknown, replayed: false };
    }
  }

  async renewDomain(input: {
    tenantId: string;
    domainId: string;
    idempotencyKey: string;
    years: number;
    expectedPriceMinor: number;
    currency: string;
  }): Promise<{ operation: Operation; replayed: boolean }> {
    const domain = await this.store.getDomain(input.tenantId, input.domainId);
    if (!domain) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');

    const requestHash = hashRequest({
      action: 'renew',
      domainId: domain.domainId,
      name: domain.nameALabel,
      years: input.years,
      price: input.expectedPriceMinor,
      currency: input.currency,
    });

    const prior = await this.store.findOperationByKey(input.tenantId, input.idempotencyKey);
    if (prior) return { operation: this.checkReplay(prior, requestHash), replayed: true };

    const created = await this.store.createOperation({
      tenantId: input.tenantId,
      idempotencyKey: input.idempotencyKey,
      requestHash,
      action: 'renew',
      nameALabel: domain.nameALabel,
      domainId: domain.domainId,
      accountId: this.registrar.accountId,
      state: 'SUBMITTING',
      years: input.years,
      priceMinor: input.expectedPriceMinor,
      currency: input.currency,
    });
    if (!created.created) return { operation: this.checkReplay(created.op, requestHash), replayed: true };
    const op = created.op;

    try {
      const result = await this.registrar.renew({
        domainName: domain.nameALabel,
        years: input.years,
        expectedPrice: { amountMinor: input.expectedPriceMinor, currency: input.currency },
      });
      const confirmed = await this.store.confirmRenewal(
        {
          operationId: op.operationId,
          domainId: domain.domainId,
          externalRef: result.externalRef,
          expiresAt: result.expiresAt,
        },
        op.version,
      );
      return { operation: confirmed, replayed: false };
    } catch (err) {
      if (err instanceof RegistrarError && err.kind === 'REJECTED') {
        const rejected = await this.store.updateOperation(op.operationId, op.version, {
          state: 'REJECTED',
          reason: err.message,
        });
        return { operation: rejected, replayed: false };
      }
      const reason = err instanceof RegistrarError ? err.message : 'Local failure after renewal call';
      const unknown = await this.store
        .updateOperation(op.operationId, op.version, { state: 'UNKNOWN_OUTCOME', reason })
        .catch(() => op);
      return { operation: unknown, replayed: false };
    }
  }

  /**
   * Paid restore: the customer has already been charged (via the RESTORE quote/order). This records a
   * `restore` operation, calls the registrar's restore (which debits our reseller balance — now covered
   * by the customer payment), and reactivates the domain. Mirrors `renewDomain`'s idempotency.
   */
  async restoreDomainPaid(input: {
    tenantId: string;
    domainId: string;
    idempotencyKey: string;
    expectedPriceMinor: number;
    currency: string;
  }): Promise<{ operation: Operation; replayed: boolean }> {
    const domain = await this.store.getDomain(input.tenantId, input.domainId);
    if (!domain) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');

    const requestHash = hashRequest({
      action: 'restore',
      domainId: domain.domainId,
      name: domain.nameALabel,
      price: input.expectedPriceMinor,
      currency: input.currency,
    });

    const prior = await this.store.findOperationByKey(input.tenantId, input.idempotencyKey);
    if (prior) return { operation: this.checkReplay(prior, requestHash), replayed: true };

    const created = await this.store.createOperation({
      tenantId: input.tenantId,
      idempotencyKey: input.idempotencyKey,
      requestHash,
      action: 'restore',
      nameALabel: domain.nameALabel,
      domainId: domain.domainId,
      accountId: this.registrar.accountId,
      state: 'SUBMITTING',
      years: 1,
      priceMinor: input.expectedPriceMinor,
      currency: input.currency,
    });
    if (!created.created) return { operation: this.checkReplay(created.op, requestHash), replayed: true };
    const op = created.op;

    try {
      let expiresAt: string | undefined = domain.expiresAt ?? undefined;
      if (this.registrar.restoreDomain) {
        const res = await this.registrar.restoreDomain(domain.nameALabel);
        if (res.expiresAt) expiresAt = res.expiresAt;
      }
      const confirmed = await this.store.confirmRenewal(
        {
          operationId: op.operationId,
          domainId: domain.domainId,
          externalRef: `restore:${domain.nameALabel}`,
          expiresAt,
        },
        op.version,
      );
      // Reactivate the domain now that the registrar restore succeeded.
      await this.store.updateDomainSettings(input.tenantId, input.domainId, {
        lifecycleState: 'ACTIVE',
        expiresAt,
      });
      return { operation: confirmed, replayed: false };
    } catch (err) {
      if (err instanceof RegistrarError && err.kind === 'REJECTED') {
        const rejected = await this.store.updateOperation(op.operationId, op.version, {
          state: 'REJECTED',
          reason: err.message,
        });
        return { operation: rejected, replayed: false };
      }
      const reason = err instanceof RegistrarError ? err.message : 'Local failure after restore call';
      const unknown = await this.store
        .updateOperation(op.operationId, op.version, { state: 'UNKNOWN_OUTCOME', reason })
        .catch(() => op);
      return { operation: unknown, replayed: false };
    }
  }

  /**
   * Support goodwill: renew at the registrar for `years` without charging the customer. The operation
   * records what Zoiko paid the registrar, so it still reconciles like any other renewal.
   */
  async extendDomainComplimentary(tenantId: string, domainId: string, years: number): Promise<Operation> {
    const domain = await this.store.getDomain(tenantId, domainId);
    if (!domain) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');
    const [avail] = await this.callRegistrar(() => this.registrar.checkAvailability([domain.nameALabel]));
    const policy = findTldPolicy(domain.nameALabel);
    const unitMinor = avail?.renewalPrice?.amountMinor ?? avail?.purchasePrice?.amountMinor ?? policy?.renewalMinor;
    if (unitMinor === undefined) {
      throw new ProblemError(422, 'PRICE_UNAVAILABLE', `No renewal price available for ${domain.nameULabel}`);
    }
    const currency = avail?.renewalPrice?.currency ?? avail?.purchasePrice?.currency ?? 'USD';
    const { operation } = await this.renewDomain({
      tenantId,
      domainId,
      idempotencyKey: `admin-extend-${randomUUID()}`,
      years,
      expectedPriceMinor: unitMinor * years,
      currency,
    });
    return operation;
  }

  async getOperation(tenantId: string, operationId: string): Promise<Operation> {
    const op = await this.store.getOperation(tenantId, operationId);
    if (!op) throw new ProblemError(404, 'NOT_FOUND', 'Operation not found');
    return op;
  }

  listOperations(tenantId: string): Promise<Operation[]> {
    return this.store.listOperations(tenantId);
  }

  /** Resolve an UNKNOWN_OUTCOME by reading the pinned registrar account (V42-R10). */
  async reconcile(tenantId: string, operationId: string): Promise<Operation> {
    const op = await this.getOperation(tenantId, operationId);
    if (op.action === 'transfer') return this.reconcileTransfer(op);
    if (!RECONCILABLE.includes(op.state)) return op;

    // Route pinning: only the account the request was sent to can answer what happened.
    if (op.accountId !== this.registrar.accountId) {
      return this.store.updateOperation(op.operationId, op.version, {
        state: 'REVIEW_REQUIRED',
        reason: 'Sent through a different registrar connection than the one now active; needs manual review',
      });
    }

    const registrarView = await this.callRegistrar(() => this.registrar.getDomain(op.nameALabel));
    // Still being processed upstream: do not decide yet, the next run checks again.
    if (registrarView?.status === 'PENDING') return op;
    // A failed/deleted object at the registrar is not a successful registration.
    const found =
      registrarView && registrarView.status !== 'FAILED' && registrarView.status !== 'DELETED'
        ? registrarView
        : null;
    let resolved: Operation;
    if (op.action === 'renew' && op.domainId) {
      // A renewed domain ALWAYS still exists in our account, so "found" cannot prove the renewal
      // applied. Confirm (and let the customer be charged) only when the registrar's expiry actually
      // advanced past the pre-renewal expiry; otherwise the renewal never took effect (e.g. a timeout
      // before the registry processed it) and we must not charge for it.
      const priorDomain = await this.store.getDomain(tenantId, op.domainId);
      const priorExpiryMs = priorDomain?.expiresAt ? new Date(priorDomain.expiresAt).getTime() : null;
      const newExpiryMs = found?.expiresAt ? new Date(found.expiresAt).getTime() : null;
      const renewApplied =
        Boolean(found) && newExpiryMs !== null && (priorExpiryMs === null || newExpiryMs > priorExpiryMs);
      resolved = renewApplied
        ? await this.store.confirmRenewal(
            {
              operationId: op.operationId,
              domainId: op.domainId,
              externalRef: op.externalRef ?? `domain:${op.nameALabel}`,
              expiresAt: found!.expiresAt,
            },
            op.version,
          )
        : await this.store.updateOperation(op.operationId, op.version, {
            state: 'REJECTED',
            reason: found
              ? 'Verified no effect: renewal did not advance the expiry date'
              : 'Verified no effect: registrar account does not hold the domain',
          });
    } else if (found) {
      const name = normalizeDomainName(op.nameALabel);
      resolved = await this.store.confirmRegistration(
        {
          operationId: op.operationId, tenantId, nameALabel: name.aLabel, nameULabel: name.uLabel,
          accountId: this.registrar.accountId, sponsorId: this.registrar.sponsorId,
          externalRef: op.externalRef ?? `domain:${op.nameALabel}`, expiresAt: found.expiresAt,
          source: 'reconciliation_read', autoRenew: op.autoRenew,
        },
        op.version,
      );
    } else {
      resolved = await this.store.updateOperation(op.operationId, op.version, {
        state: 'REJECTED', reason: 'Verified no effect: registrar account does not hold the domain',
      });
    }

    const linkedOrder = await this.store.findOrderByOperation(tenantId, resolved.operationId);
    if (linkedOrder) {
      if (resolved.state === 'CONFIRMED' && resolved.domainId && this.addonService) {
        const owner = await this.store.findOwnerEmailByTenant(tenantId);
        if (owner) await this.addonService.provisionOrderAddons(linkedOrder, resolved.domainId, owner.userId);
      } else if (resolved.state === 'REJECTED') {
        await this.addonService?.cancelOrderAddons(linkedOrder, 'Domain purchase did not complete');
      }
      const mapped = mapOperationToOrderStates(resolved.state);
      const settles = Boolean(linkedOrder.stripePaymentIntentId && this.paymentService?.isConfigured());
      await this.store.updateOrder(tenantId, linkedOrder.orderId, {
        fulfillmentState: mapped.fulfillmentState,
        domainId: resolved.domainId,
        ...(settles ? {} : { paymentState: mapped.paymentState }),
      });
      if (settles) await this.settlePayment(tenantId, linkedOrder.stripePaymentIntentId!);
      const updatedOrder = await this.store.getOrder(tenantId, linkedOrder.orderId);
      if (updatedOrder) {
        await this.recordOrderNotification(tenantId, updatedOrder, resolved);
      }
    }

    return resolved;
  }

  /**
   * Inbound transfer: confirm ownership only when the registrar reports the domain ACTIVE in
   * our account; fail it when the registrar reports failure or never received it.
   */
  private async reconcileTransfer(op: Operation): Promise<Operation> {
    if (!TRANSFER_RECONCILABLE.includes(op.state)) return op;
    if (op.accountId !== this.registrar.accountId) {
      return this.store.updateOperation(op.operationId, op.version, {
        state: 'REVIEW_REQUIRED',
        reason: 'Sent through a different registrar connection than the one now active; needs manual review',
      });
    }

    const view = await this.callRegistrar(() => this.registrar.getDomain(op.nameALabel));
    const status = view ? (view.status ?? 'ACTIVE') : null;
    let resolved: Operation;

    if (status === 'ACTIVE') {
      const name = normalizeDomainName(op.nameALabel);
      resolved = await this.store.confirmRegistration(
        {
          operationId: op.operationId,
          tenantId: op.tenantId,
          nameALabel: name.aLabel,
          nameULabel: name.uLabel,
          accountId: this.registrar.accountId,
          sponsorId: this.registrar.sponsorId,
          externalRef: op.externalRef ?? `transfer:${op.nameALabel}`,
          expiresAt: view?.expiresAt,
          source: 'inbound_transfer',
          autoRenew: op.autoRenew,
        },
        op.version,
      );
      await this.store.createNotification({
        tenantId: op.tenantId,
        category: 'registration',
        title: `Transfer complete: ${name.uLabel}`,
        detail: `${name.uLabel} is now managed in your Zoiko Domains account.`,
        targetRoute: resolved.domainId ? `/domains/${resolved.domainId}` : '/domains',
        actionRequired: false,
      });
      await this.settleTransferOrder(resolved);
      return resolved;
    }

    if (status === 'PENDING') {
      const ageMs = Date.now() - new Date(op.createdAt).getTime();
      const reviewAfterMs = transferReviewAfterMs(op.nameALabel);
      if (ageMs > reviewAfterMs) {
        const days = Math.round(reviewAfterMs / 86_400_000);
        const review = await this.store.updateOperation(op.operationId, op.version, {
          state: 'REVIEW_REQUIRED',
          reason: `Transfer still pending at registrar (${view?.rawStatus ?? 'pending'}) after ${days} days`,
        });
        // Tell the customer we are on it, and alert a person to sort it out (refund or push it through).
        await this.store
          .createNotification({
            tenantId: op.tenantId,
            category: 'registration',
            title: `We are checking your transfer of ${op.nameALabel}`,
            detail: `The transfer is taking longer than the usual ${days} days, so our team is looking into it. No action is needed from you. If it cannot complete, your payment is refunded in full.`,
            targetRoute: '/transfers?tab=status',
            actionRequired: false,
          })
          .catch(() => undefined);
        if (this.adminAlertEmail && this.emailService) {
          await this.emailService
            .sendSystemAlert({
              to: this.adminAlertEmail,
              subject: `Transfer needs review: ${op.nameALabel}`,
              detail: `Inbound transfer of ${op.nameALabel} (tenant ${op.tenantId}, operation ${op.operationId}) is still pending at the registrar (${view?.rawStatus ?? 'pending'}) after ${days} days. Check it at Openprovider, then complete or refund it from the admin transfers page.`,
            })
            .catch(() => undefined);
        }
        return review;
      }
      // Accepted upstream; move ambiguous states forward and refresh the check timestamp.
      const accepted = await this.store.updateOperation(op.operationId, op.version, { state: 'PENDING_EXTERNAL' });
      await this.settleTransferOrder(accepted);
      return accepted;
    }

    const reason =
      status === null
        ? 'Verified no effect: registrar has no transfer for this domain'
        : `Transfer failed at registrar (${view?.rawStatus ?? status})`;
    resolved = await this.store.updateOperation(op.operationId, op.version, { state: 'REJECTED', reason });
    const refunded = await this.settleTransferOrder(resolved);
    await this.store.createNotification({
      tenantId: op.tenantId,
      category: 'registration',
      title: `Transfer failed: ${op.nameALabel}`,
      detail: `The transfer did not complete. ${refunded ? 'Your payment has been refunded. ' : 'You were not charged. '}${
        transferRuleFor(op.nameALabel).method === 'IPS_TAG'
          ? `Make sure the current registrar changes the IPS tag to ${transferRuleFor(op.nameALabel).ipsTag}, then try again.`
          : 'Check the authorization code and that the domain is unlocked at the current registrar, then try again.'
      }`,
      targetRoute: '/transfers?tab=status',
      actionRequired: true,
    });
    return resolved;
  }

  /**
   * Keep the transfer's order in step with the operation: capture once the registrar accepted
   * it, refund (if already charged) or release the hold when it failed. Returns true when a
   * refund was issued.
   */
  private async settleTransferOrder(op: Operation): Promise<boolean> {
    const order = await this.store.findOrderByOperation(op.tenantId, op.operationId);
    if (!order) return false; // legacy free transfers had no order
    const pi = order.stripePaymentIntentId;
    const payments = Boolean(pi && this.paymentService?.isConfigured());

    if (op.state === 'CONFIRMED' || op.state === 'PENDING_EXTERNAL') {
      await this.store.updateOrder(op.tenantId, order.orderId, {
        fulfillmentState: op.state === 'CONFIRMED' ? 'CONFIRMED' : 'PENDING',
        domainId: op.domainId ?? null,
        ...(payments ? {} : { paymentState: 'CAPTURED' as const }),
      });
      if (payments && order.paymentState === 'AUTHORIZED') await this.settlePayment(op.tenantId, pi!);
      return false;
    }
    if (op.state === 'REJECTED' || op.state === 'CANCELED') {
      let refunded = false;
      let paymentState: OrderPaymentState = order.paymentState === 'CAPTURED' ? 'REFUNDED' : 'VOIDED';
      if (payments && order.paymentState === 'CAPTURED') {
        // Claim before refunding so a concurrent admin refund or duplicate poll can't refund twice.
        const claimed = await this.store.updateOrder(op.tenantId, order.orderId, {
          paymentState: 'REFUNDED',
          fulfillmentState: 'FAILED',
          expectPaymentState: 'CAPTURED',
        });
        if (!claimed) return false;
        try {
          // Refund only this order's amount: the payment may also cover other domains.
          await this.paymentService!.refundIntent(pi!, order.totalMinor + (order.taxMinor ?? 0), `refund:${order.orderId}`);
        } catch (err) {
          await this.store.updateOrder(op.tenantId, order.orderId, { paymentState: 'CAPTURED', expectPaymentState: 'REFUNDED' });
          throw err;
        }
        refunded = true;
        await this.sendTransferRefundEmail(op, order);
        return true;
      } else if (!payments) {
        paymentState = 'VOIDED';
      }
      await this.store.updateOrder(op.tenantId, order.orderId, { paymentState, fulfillmentState: 'FAILED' });
      if (payments && order.paymentState === 'AUTHORIZED') {
        // Not charged for this one. Release the hold only if no other order still needs it;
        // otherwise settle the shared payment for whatever else was delivered.
        const siblings = (await this.store.findOrdersByPaymentIntent(pi!)).filter(
          (o) => o.tenantId === op.tenantId && o.orderId !== order.orderId,
        );
        if (siblings.some((o) => o.paymentState === 'AUTHORIZED')) await this.settlePayment(op.tenantId, pi!);
        else if (!siblings.some((o) => o.paymentState === 'CAPTURED' || o.paymentState === 'REFUNDED')) {
          await this.paymentService!.cancelIntent(pi!);
        }
      }
      return refunded;
    }
    return false;
  }

  /** Refund email for a failed transfer (never blocks the refund itself). */
  private async sendTransferRefundEmail(op: Operation, order: OrderDto): Promise<void> {
    if (!this.emailService) return;
    try {
      const owner = await this.store.findOwnerEmailByTenant(op.tenantId);
      if (!owner) return;
      await this.emailService.sendRefundIssuedEmail({
        userId: owner.userId,
        to: owner.email,
        name: owner.displayName,
        domainName: order.domainName,
        totalFormatted: formatMoneyMinor(order.totalMinor + (order.taxMinor ?? 0), order.currency),
        orderId: order.orderId,
        reason: whiteLabel(op.reason) ?? 'Transfer did not complete.',
      });
    } catch {
      // Non-blocking
    }
  }

  /** Background entry point: reconcile one operation without a user session. */
  reconcileOperation(op: Operation): Promise<Operation> {
    return this.reconcile(op.tenantId, op.operationId);
  }

  listDomains(tenantId: string): Promise<DomainRecord[]> {
    return this.store.listDomains(tenantId);
  }

  listOrderAddons(tenantId: string, orderId: string) {
    return this.store.listOrderAddons(tenantId, orderId);
  }

  async listDomainAddons(tenantId: string, domainId: string) {
    await this.getDomain(tenantId, domainId);
    return this.store.listDomainAddons(tenantId, domainId);
  }

  async getDomain(tenantId: string, domainId: string): Promise<DomainRecord> {
    const domain = await this.store.getDomain(tenantId, domainId);
    if (!domain) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');
    return domain;
  }

  async updateDomainSettings(
    tenantId: string,
    domainId: string,
    patch: {
      autoRenew?: boolean;
      registrarLock?: boolean;
      dnssecEnabled?: boolean;
      privacyEnabled?: boolean;
    },
  ): Promise<DomainRecord> {
    if (patch.registrarLock === false) {
      const current = await this.store.getDomain(tenantId, domainId);
      if (current?.holdType) {
        throw new ProblemError(
          409,
          'DOMAIN_ON_HOLD',
          `${current.nameULabel} is on hold (${current.holdType.replace('_', ' ')}) and cannot be unlocked. Contact support.`,
        );
      }
      if (
        current?.transferLockUntil &&
        new Date(current.transferLockUntil).getTime() > Date.now()
      ) {
        throw new ProblemError(
          409,
          'ICANN_60_DAY_TRANSFER_LOCK',
          `Transfer lock cannot be disabled until ${new Date(current.transferLockUntil).toDateString()} under the ICANN 60-day lock (applied after a new registration, an incoming transfer or an owner change).`,
        );
      }
    }
    const updated = await this.store.updateDomainSettings(tenantId, domainId, patch);
    if (!updated) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');

    if (patch.registrarLock !== undefined) {
      await this.store.createNotification({
        tenantId,
        category: 'security',
        title: `Registrar lock ${patch.registrarLock ? 'enabled' : 'disabled'}: ${updated.nameULabel}`,
        detail: `Registrar transfer lock was updated for ${updated.nameULabel}.`,
        targetRoute: `/domains/${updated.domainId}`,
        actionRequired: !patch.registrarLock,
      });
    } else if (patch.autoRenew !== undefined) {
      await this.store.createNotification({
        tenantId,
        category: 'renewal',
        title: `Auto-renew ${patch.autoRenew ? 'enabled' : 'disabled'}: ${updated.nameULabel}`,
        detail: `Automatic renewal preference updated for ${updated.nameULabel}.`,
        targetRoute: `/domains/${updated.domainId}`,
        actionRequired: false,
      });
    }

    return updated;
  }

  listNotifications(tenantId: string): Promise<NotificationDto[]> {
    return this.store.listNotifications(tenantId);
  }

  async markNotificationRead(tenantId: string, notificationId: string): Promise<NotificationDto> {
    const updated = await this.store.markNotificationRead(tenantId, notificationId);
    if (!updated) throw new ProblemError(404, 'NOT_FOUND', 'Notification not found');
    return updated;
  }

  markAllNotificationsRead(tenantId: string): Promise<void> {
    return this.store.markAllNotificationsRead(tenantId);
  }

  listRegistrarDomains() {
    return this.callRegistrar(() => this.registrar.listDomains());
  }

  private async recordOrderNotification(tenantId: string, order: OrderDto, op: Operation): Promise<void> {
    if (op.state === 'CONFIRMED') {
      const titleByAction =
        op.action === 'renew'
          ? `Domain renewed: ${op.nameALabel}`
          : op.action === 'restore'
            ? `Domain restored: ${op.nameALabel}`
            : `Domain registered: ${op.nameALabel}`;
      const detailByAction =
        op.action === 'renew'
          ? `Renewal confirmed for ${op.years} ${op.years === 1 ? 'year' : 'years'}. All sales are final and non-refundable.`
          : op.action === 'restore'
            ? `Restore confirmed; your domain is active again. All sales are final and non-refundable.`
            : `Registration confirmed. All domain purchases are final and non-refundable.`;
      await this.store.createNotification({
        tenantId,
        category: op.action === 'renew' ? 'renewal' : 'registration',
        title: titleByAction,
        detail: detailByAction,
        targetRoute: op.domainId ? `/domains/${op.domainId}` : `/billing/orders/${order.orderId}`,
        actionRequired: false,
      });
    } else if (op.state === 'UNKNOWN_OUTCOME' || op.state === 'SUBMITTING') {
      await this.store.createNotification({
        tenantId,
        category: 'billing',
        title: `Confirmation pending: ${op.nameALabel}`,
        detail: 'Registrar confirmation is pending reconciliation. Do not submit a duplicate order.',
        targetRoute: `/billing/orders/${order.orderId}`,
        actionRequired: true,
      });
    } else if (op.state === 'REJECTED') {
      await this.store.createNotification({
        tenantId,
        category: 'billing',
        title: `Order not completed: ${op.nameALabel}`,
        detail: whiteLabel(op.reason) ?? 'This domain could not be registered, so your card was not charged.',
        targetRoute: `/billing/orders/${order.orderId}`,
        actionRequired: true,
      });
    }

    if (this.emailService && (op.state === 'CONFIRMED' || op.state === 'REJECTED')) {
      try {
        const owner = await this.store.findOwnerEmailByTenant(tenantId);
        if (owner) {
          if (op.state === 'CONFIRMED') {
            const totalFormatted = formatMoneyMinor(order.totalMinor + (order.taxMinor ?? 0), order.currency);
            if (op.action === 'renew') {
              await this.emailService.sendRenewalReceiptEmail({
                userId: owner.userId,
                to: owner.email,
                name: owner.displayName,
                domainName: op.nameALabel,
                years: op.years,
                totalFormatted,
                orderId: order.orderId,
                paymentStatus: 'CAPTURED',
              });
            } else {
              const domain = op.domainId ? await this.store.getDomain(tenantId, op.domainId) : null;
              await this.emailService.sendOrderReceiptEmail({
                userId: owner.userId,
                to: owner.email,
                name: owner.displayName,
                domainName: op.nameALabel,
                years: op.years,
                totalFormatted,
                orderId: order.orderId,
                paymentStatus: 'CAPTURED',
                paidOn: new Date(),
                ...(order.taxMinor ? { taxFormatted: formatMoneyMinor(order.taxMinor, order.currency) } : {}),
                ...(domain?.expiresAt ? { paidUntil: new Date(domain.expiresAt) } : {}),
              });
              await this.emailService.sendDomainRegisteredEmail({
                userId: owner.userId,
                to: owner.email,
                name: owner.displayName,
                domainName: op.nameALabel,
                expiresAt: domain?.expiresAt ?? null,
                domainId: op.domainId ?? order.orderId,
              });
            }
          } else if (op.state === 'REJECTED') {
            await this.emailService.sendPaymentVoidedEmail({
              userId: owner.userId,
              to: owner.email,
              name: owner.displayName,
              domainName: op.nameALabel,
              reason: whiteLabel(op.reason) ?? 'Domain registration was rejected; authorization hold released.',
            });
          }
        }
      } catch {
        // Non-blocking: never fail domain order lifecycle on email error.
      }
    }
  }

  private normalize(input: string): NormalizedName {
    try {
      return normalizeDomainName(input);
    } catch (err) {
      if (err instanceof InvalidDomainNameError) throw new ProblemError(422, 'INVALID_DOMAIN_NAME', err.message);
      throw err;
    }
  }

  private checkReplay(prior: Operation, requestHash: string): Operation {
    if (prior.requestHash !== requestHash) {
      throw new ProblemError(409, 'IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was used with a different request');
    }
    return prior;
  }

  /** Read-only registrar calls: surface failures as a safe 503 without supplier internals. */
  private async callRegistrar<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof RegistrarError) {
        throw new ProblemError(503, 'CAPABILITY_UNAVAILABLE', 'The registrar could not complete the request');
      }
      throw err;
    }
  }

  /**
   * Resolves or creates a per-customer registrar contact handle from the account owner's
   * verified profile so WHOIS/ICANN records reflect the customer rather than a shared handle.
   * Throws (REJECTED, so the payment is released) when the profile is incomplete or the contact cannot be
   * saved: a domain is never registered to a shared or default contact.
   */
  /** Before payment: the profile must be complete enough to become the domain's registrant. */
  private async assertRegistrantProfile(userId: string): Promise<void> {
    if (!this.registrar.ensureCustomerHandle) return;
    const user = await this.store.findUserById(userId);
    const missing = user ? profileGaps(user) : ['profile'];
    if (missing.length > 0) {
      throw new ProblemError(
        422,
        'PROFILE_INCOMPLETE',
        `Complete your profile before buying domains (missing: ${missing.join(', ')}). The domain is registered in your name.`,
        { missing },
      );
    }
  }

  private async resolveCustomerHandle(
    tenantId: string,
    userId?: string,
    /** Registry data for this registration: a dedicated contact is created and not reused. */
    extensionData?: ContactExtensionData[],
  ): Promise<string | undefined> {
    if (!this.registrar.ensureCustomerHandle) return undefined;
    let resolvedUserId = userId;
    if (!resolvedUserId) {
      const owner = await this.store.findOwnerEmailByTenant(tenantId);
      resolvedUserId = owner?.userId;
    }
    if (!resolvedUserId) return undefined;

    const user = await this.store.findUserById(resolvedUserId);
    if (!user) return undefined;
    const dedicated = Boolean(extensionData && extensionData.length > 0);
    if (user.registrarContactHandle && !dedicated) return user.registrarContactHandle;

    const missing = profileGaps(user);
    if (missing.length > 0) {
      throw new RegistrarError(
        'REJECTED',
        `Complete your profile before registering domains (missing: ${missing.join(', ')}).`,
        422,
      );
    }

    try {
      const handle = await this.registrar.ensureCustomerHandle({
        firstName: user.firstName!.trim(),
        lastName: user.lastName!.trim(),
        organization: user.accountType === 'business' ? (user.companyName?.trim() ?? '') : '',
        email: user.email.trim(),
        phone: user.phone!.trim(),
        addressLine1: user.addressLine1!.trim(),
        city: user.city!.trim(),
        stateRegion: user.stateRegion?.trim() ?? '',
        postalCode: user.postalCode!.trim(),
        country: user.country!.trim(),
      }, extensionData);
      if (!dedicated) await this.store.updateUser(user.userId, { registrarContactHandle: handle });
      return handle;
    } catch (err) {
      // Never fall back to a shared contact: the customer must own their domain.
      if (err instanceof RegistrarError) throw err;
      throw new RegistrarError(
        'REJECTED',
        dedicated
          ? 'Your registrant details could not be saved with the registry data. Check your profile address and try again.'
          : 'Your registrant details could not be saved. Check your profile (phone with country code, address) and try again.',
        422,
      );
    }
  }

  /**
   * Risk checks before a registration or transfer is authorized. Returns null when all is well, or the reasons
   * the checkout should be held for review. Throws for a blocklist match, an hourly flood, and for limit
   * breaches that cannot be held (anything other than new domain registrations).
   */
  private async enforceFraudLimits(
    tenantId: string,
    userId: string | undefined,
    checkoutNewDomainsCount: number,
    checkoutTotalMinor: number,
    currency: string,
    ctx: { clientIp?: string; domainNames: string[]; canHold: boolean },
  ): Promise<string[] | null> {
    if (checkoutNewDomainsCount <= 0) return null;

    let resolvedUserId = userId;
    if (!resolvedUserId) {
      const owner = await this.store.findOwnerEmailByTenant(tenantId);
      resolvedUserId = owner?.userId;
    }
    const user = resolvedUserId ? await this.store.findUserById(resolvedUserId) : null;

    // Admin-managed blocklist (IP, email, email domain, domain name): refused with a neutral message.
    if (user?.role !== 'admin') {
      const hit = matchBlocklist(await this.store.listBlocklist(), {
        email: user?.email,
        ip: ctx.clientIp,
        domains: ctx.domainNames,
      });
      if (hit) {
        throw new ProblemError(403, 'ORDER_BLOCKED', 'We cannot process this order. Please contact support if you think this is a mistake.');
      }
    }

    const [domains, orders] = await Promise.all([
      this.store.listDomains(tenantId),
      this.store.listOrders(tenantId),
    ]);
    const existingActiveDomainsCount = domains.filter((d) => d.lifecycleState !== 'RELEASED').length;
    const oneHourAgoMs = Date.now() - 60 * 60 * 1000;
    const recentOneHourOrdersCount = orders.filter(
      (o) =>
        o.fulfillmentState !== 'FAILED' &&
        (o.orderType === undefined || o.orderType === 'REGISTER' || o.orderType === 'TRANSFER') &&
        new Date(o.createdAt).getTime() >= oneHourAgoMs,
    ).length;

    const assessment = assessFraudRisk({
      accountCreatedAt: user?.createdAt ?? null,
      isAdmin: user?.role === 'admin',
      existingActiveDomainsCount,
      recentOneHourOrdersCount,
      checkoutNewDomainsCount,
      checkoutTotalMinor,
      currency,
    });
    if (assessment.decision === 'ALLOW') return null;
    if (assessment.decision === 'REVIEW' && ctx.canHold) return assessment.reasons;

    await this.store
      .createNotification({
        tenantId,
        category: 'security',
        title: 'Order blocked by fraud protection',
        detail: assessment.message,
        targetRoute: '/support',
        actionRequired: false,
      })
      .catch(() => undefined);
    throw new ProblemError(429, 'FRAUD_LIMIT_EXCEEDED', assessment.message);
  }

  /** Records a held checkout for the admin review queue and tells the customer it is being reviewed. */
  private async createFraudReviewFor(
    orders: OrderDto[],
    reasons: string[],
    paymentIntentId: string | undefined,
    currency: string,
    userId: string | undefined,
    clientIp: string | undefined,
  ): Promise<void> {
    const first = orders[0]!;
    await this.store.createFraudReview({
      tenantId: first.tenantId,
      userId: userId ?? null,
      orderIds: orders.map((o) => o.orderId),
      paymentIntentId: paymentIntentId ?? null,
      reasons,
      totalMinor: orders.reduce((sum, o) => sum + o.totalMinor + (o.taxMinor ?? 0), 0),
      currency,
      clientIp: clientIp ?? null,
    });
    const names = orders.map((o) => o.domainName).join(', ');
    await this.store
      .createNotification({
        tenantId: first.tenantId,
        category: 'billing',
        title: orders.length === 1 ? `Order under review: ${first.domainName}` : 'Your order is under review',
        detail: `We are checking your order for ${names}. This usually takes up to one business day. Your card has not been charged, and we will update you here.`,
        targetRoute: `/billing/orders/${first.orderId}`,
        actionRequired: false,
      })
      .catch(() => undefined);
  }

  /** The orders of a held checkout, or a 409 when they are no longer waiting (for example the authorization lapsed). */
  async heldOrdersFor(review: { tenantId: string; orderIds: string[] }): Promise<OrderDto[]> {
    const orders = (await Promise.all(review.orderIds.map((id) => this.store.getOrder(review.tenantId, id)))).filter(
      (o): o is OrderDto => Boolean(o),
    );
    if (
      orders.length !== review.orderIds.length ||
      orders.some((o) => !o.fraudHold || o.paymentState !== 'AUTHORIZED' || o.operationId)
    ) {
      throw new ProblemError(409, 'HOLD_NO_LONGER_ACTIVE', 'These orders are no longer waiting for review (the card authorization may have expired).');
    }
    return orders;
  }

  /** Admin approved: run the registrations that were held, then charge what was delivered. */
  async releaseHeldCheckout(review: {
    tenantId: string;
    userId: string | null;
    paymentIntentId: string | null;
    orderIds: string[];
  }): Promise<OrderDto[]> {
    const held = await this.heldOrdersFor(review);
    // Re-check the LIVE authorization before touching the registrar. A held order's local state can
    // still say AUTHORIZED after Stripe's ~7-day auth has already expired; registering then would debit
    // the reseller balance with nothing left to capture. If the hold is gone, void the orders instead.
    if (review.paymentIntentId && this.paymentService?.isConfigured()) {
      let liveStatus: string | null = null;
      try {
        liveStatus = (await this.paymentService.chargeIntentStatus(review.paymentIntentId, review.tenantId)).status;
      } catch {
        liveStatus = null;
      }
      if (liveStatus !== 'requires_capture') {
        await this.rejectHeldCheckout(review);
        throw new ProblemError(
          409,
          'AUTHORIZATION_EXPIRED',
          'The card authorization is no longer valid (it likely expired), so nothing was registered. Ask the customer to check out again.',
        );
      }
    }
    const userId = review.userId ?? (await this.store.findOwnerEmailByTenant(review.tenantId))?.userId;
    if (!userId) throw new ProblemError(409, 'NO_ACCOUNT_OWNER', 'The account for this order could not be found');
    const results: OrderDto[] = [];
    let succeeded = 0;
    for (const order of held) {
      await this.store.updateOrder(review.tenantId, order.orderId, { fraudHold: false });
      const quote = await this.store.getQuote(review.tenantId, order.quoteId);
      if (!quote) continue;
      const wholesaleTotalMinor =
        quote.wholesaleUnitMinor !== null && quote.wholesaleUnitMinor !== undefined ? quote.wholesaleUnitMinor * quote.years : null;
      try {
        const res = await this.fulfillPlacedOrder(
          {
            tenantId: review.tenantId,
            userId,
            autoRenew: order.autoRenew,
            paymentIntentId: review.paymentIntentId ?? undefined,
            deferPaymentSettlement: true,
          },
          quote,
          { ...order, fraudHold: false },
          { wholesaleTotalMinor, domainSubtotalMinor: quote.totalMinor - quote.addonsTotalMinor, discountMinor: order.discountMinor ?? 0 },
        );
        results.push(res.order);
        succeeded++;
      } catch {
        // fulfilment already voided this order and told the customer; carry on with the others.
        const fresh = await this.store.getOrder(review.tenantId, order.orderId);
        if (fresh) results.push(fresh);
      }
    }
    if (review.paymentIntentId && this.paymentService?.isConfigured()) {
      if (succeeded > 0) await this.settlePayment(review.tenantId, review.paymentIntentId);
      else await this.paymentService.cancelIntent(review.paymentIntentId);
    }
    const out: OrderDto[] = [];
    for (const o of results) out.push((await this.store.getOrder(review.tenantId, o.orderId)) ?? o);
    return out;
  }

  /** Admin rejected: release the card hold and close the orders. The customer is not told why. */
  async rejectHeldCheckout(review: {
    tenantId: string;
    paymentIntentId: string | null;
    orderIds: string[];
  }): Promise<void> {
    const held = await this.heldOrdersFor(review);
    if (review.paymentIntentId && this.paymentService?.isConfigured()) {
      await this.paymentService.cancelIntent(review.paymentIntentId);
    }
    for (const order of held) {
      await this.store.updateOrder(review.tenantId, order.orderId, { paymentState: 'VOIDED', fulfillmentState: 'FAILED', fraudHold: false });
      await this.addonService?.cancelOrderAddons(order, 'Order was not approved');
      await this.store
        .createNotification({
          tenantId: review.tenantId,
          category: 'billing',
          title: `Order not completed: ${order.domainName}`,
          detail: 'We could not complete this order, and your card was not charged. Contact support if you have questions.',
          targetRoute: `/billing/orders/${order.orderId}`,
          actionRequired: false,
        })
        .catch(() => undefined);
    }
  }
}

function mapOperationToOrderStates(opState: Operation['state']): {
  paymentState: OrderPaymentState;
  fulfillmentState: OrderFulfillmentState;
} {
  if (opState === 'CONFIRMED') return { paymentState: 'CAPTURED', fulfillmentState: 'CONFIRMED' };
  if (opState === 'REJECTED' || opState === 'CANCELED') {
    return { paymentState: 'VOIDED', fulfillmentState: 'FAILED' };
  }
  if (opState === 'UNKNOWN_OUTCOME' || opState === 'SUBMITTING' || opState === 'REVIEW_REQUIRED') {
    return { paymentState: 'AUTHORIZED', fulfillmentState: 'UNKNOWN' };
  }
  return { paymentState: 'AUTHORIZED', fulfillmentState: 'PENDING' };
}

function hashRequest(body: Record<string, unknown>): string {
  const canonical = JSON.stringify(Object.keys(body).sort().map((k) => [k, body[k]]));
  return createHash('sha256').update(canonical).digest('hex');
}

/**
 * Amount to charge the card for `netMinor` of an order: the order's tax is added in
 * proportion to the part actually charged (all of it when the whole order is delivered).
 */
function withTax(order: Pick<OrderDto, 'totalMinor' | 'taxMinor'>, netMinor: number): number {
  return netMinor + taxForPartialMinor(order.totalMinor, order.taxMinor ?? 0, netMinor);
}

/** Contact-level registry data for Openprovider (field names verified on the sandbox). */
function registryContactExtension(rule: RegistryRule | null, data: RegistryData | null | undefined): ContactExtensionData[] | undefined {
  if (rule === 'us' && data?.usNexusCategory && data.usPurpose) {
    return [{ name: 'us', data: { nexus_category: data.usNexusCategory, applicant_purpose: data.usPurpose } }];
  }
  if (rule === 'eu' && data?.euCitizenship) {
    return [{ name: 'eu', data: { country_of_citizenship: data.euCitizenship } }];
  }
  return undefined;
}

/** Profile fields a registrant contact needs, in customer wording. Empty when complete. */
export function profileGaps(user: {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  addressLine1?: string | null;
  city?: string | null;
  postalCode?: string | null;
  country?: string | null;
}): string[] {
  const gaps: string[] = [];
  if (!user.firstName?.trim()) gaps.push('first name');
  if (!user.lastName?.trim()) gaps.push('last name');
  if (!user.email?.trim()) gaps.push('email');
  if (!user.phone?.trim()) gaps.push('phone');
  else if (!toOpenproviderPhone(user.phone)) gaps.push('phone country code');
  if (!user.addressLine1?.trim()) gaps.push('address');
  if (!user.city?.trim()) gaps.push('city');
  if (!user.postalCode?.trim()) gaps.push('postal code');
  if (!user.country?.trim()) gaps.push('country');
  return gaps;
}

/**
 * Mask a recipient's name for internal-transfer verification: full first name + last initial
 * (e.g. "John D."). Enough for the sender to confirm the right account without exposing full PII.
 */
function maskRecipientName(user: {
  firstName?: string | null;
  lastName?: string | null;
  displayName?: string | null;
}): string {
  const first = (user.firstName?.trim() || user.displayName?.trim()?.split(/\s+/)[0] || '').trim();
  const lastSource = (user.lastName?.trim() || user.displayName?.trim()?.split(/\s+/).slice(1).join(' ') || '').trim();
  const lastInitial = lastSource ? `${lastSource.charAt(0).toUpperCase()}.` : '';
  const name = [first, lastInitial].filter(Boolean).join(' ').trim();
  return name || 'Zoiko customer';
}
