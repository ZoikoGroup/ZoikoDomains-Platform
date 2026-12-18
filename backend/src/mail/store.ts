// Storage for Zoiko Mail. Kept apart from the main Store so the email feature merges cleanly.
import { randomUUID } from 'node:crypto';
import type {
  MailBillingInterval,
  MailDnsMode,
  MailDomainStatus,
  MailboxStatus,
  MailSubscriptionStatus,
} from '@zoiko/shared';

/** A unique value (address, domain name, live subscription) already exists. */
export class MailUniqueViolation extends Error {
  constructor(readonly what: string) {
    super(`${what} already exists`);
  }
}

export interface MailPlanRecord {
  code: string;
  name: string;
  storageGb: number;
  priceMonthMinor: number;
  priceYearMinor: number;
  wholesaleMonthMinor: number;
  currency: string;
  active: boolean;
  sortOrder: number;
}

export interface MailSubscriptionRecord {
  subscriptionId: string;
  tenantId: string;
  planCode: string;
  seats: number;
  interval: MailBillingInterval;
  status: MailSubscriptionStatus;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  pastDueSince: string | null;
  suspendedAt: string | null;
  pendingSeats: number | null;
  lastRenewalAttemptAt: string | null;
}

export type MailChargeKind = 'PURCHASE' | 'SEATS_ADD' | 'RENEWAL';
export type MailChargeStatus = 'PENDING' | 'PAID' | 'FAILED' | 'VOID';

export interface MailChargeRecord {
  chargeId: string;
  tenantId: string;
  kind: MailChargeKind;
  planCode: string;
  interval: MailBillingInterval;
  seats: number;
  seatsCharged: number;
  periodEnd: string;
  subtotalMinor: number;
  taxMinor: number;
  currency: string;
  status: MailChargeStatus;
  paymentIntentId: string | null;
  failureReason: string | null;
  createdAt: string;
  paidAt: string | null;
}

export interface MailDomainRecord {
  mailDomainId: string;
  tenantId: string;
  domainId: string | null;
  domainName: string;
  dnsMode: MailDnsMode;
  status: MailDomainStatus;
  providerRef: string | null;
  createdAt: string;
  /** Domain registered elsewhere: code from the Openprovider panel for its ownership TXT record. */
  verificationCode?: string | null;
  verifiedAt?: string | null;
  verifiedBy?: string | null;
}

export type MailDomainPatch = Partial<
  Pick<MailDomainRecord, 'status' | 'providerRef' | 'dnsMode' | 'verificationCode' | 'verifiedAt' | 'verifiedBy'>
>;

export type MailDomainClaimStatus = 'PENDING' | 'VERIFIED' | 'CONFLICT' | 'CANCELED' | 'EXPIRED';

/** An account's claim to a domain registered elsewhere (see migration 066). */
export interface MailDomainClaimRecord {
  claimId: string;
  tenantId: string;
  requestedBy: string | null;
  domainName: string;
  token: string;
  status: MailDomainClaimStatus;
  mailDomainId: string | null;
  lastCheckedAt: string | null;
  verifiedAt: string | null;
  ownershipOk: boolean | null;
  ownershipCheckedAt: string | null;
  closedReason: string | null;
  createdAt: string;
}

export type MailDomainClaimPatch = Partial<
  Pick<
    MailDomainClaimRecord,
    'status' | 'mailDomainId' | 'lastCheckedAt' | 'verifiedAt' | 'ownershipOk' | 'ownershipCheckedAt' | 'closedReason'
  >
>;

export interface MailboxRecord {
  mailboxId: string;
  tenantId: string;
  mailDomainId: string;
  localPart: string;
  address: string;
  displayName: string;
  status: MailboxStatus;
  extraStorageGb: number;
  usedMb: number;
  suspendedByBilling: boolean;
  providerRef: string | null;
  /** Forgotten-password codes go here. */
  recoveryEmail?: string | null;
  /** Owner cancelled just this mailbox: it works until the plan renews, then it is deleted and not charged for. */
  cancelAtRenewal?: boolean;
  createdAt: string;
}

/** Webmail two-factor for one mailbox. */
export interface MailboxTwoFactorRecord {
  address: string;
  /** TOTP seed, sealed with DATA_ENCRYPTION_KEY. */
  secret: string;
  backupCodeHashes: string[];
  /** Last accepted 30-second step (blocks reusing a code). */
  lastStep: number;
  enabledAt: string;
}

/** A pending forgotten-password code (only its hash is kept). */
export interface MailboxResetCode {
  address: string;
  codeHash: string;
  expiresAt: string;
  attempts: number;
  createdAt: string;
}

export interface MailAliasRecord {
  aliasId: string;
  tenantId: string;
  mailboxId: string;
  address: string;
  providerRef: string | null;
  createdAt: string;
}

export interface MailForwardRecord {
  forwardId: string;
  tenantId: string;
  mailDomainId: string;
  sourceAddress: string;
  targets: string[];
  providerRef: string | null;
  createdAt: string;
}

export interface MailEventRecord {
  eventId: string;
  tenantId: string;
  actorUserId: string | null;
  action: string;
  target: string;
  detail: Record<string, unknown>;
  createdAt: string;
}

type New<T, K extends keyof T> = Omit<T, K>;

export interface RecoveryPending {
  mailboxId: string;
  email: string;
  codeHash: string;
  expiresAt: string;
  attempts: number;
  createdAt: string;
}

export type MailboxCancelResult =
  | { ok: true; changed: boolean; mailbox: MailboxRecord; renewalSeats: number }
  | { ok: false; reason: 'NOT_FOUND' | 'NO_PLAN' | 'NEEDS_PAYMENT' };

/** Next renewal count after one seat leaves: never below the mailboxes that stay. */
export function seatsAfterRelease(sub: { seats: number; pendingSeats: number | null }, keptMailboxes: number): number | null {
  const next = Math.max(keptMailboxes, (sub.pendingSeats ?? sub.seats) - 1);
  return next === sub.seats ? null : next;
}

/**
 * Immediate seat drop (Openprovider-style delete): lower the purchased `seats` now, never below the
 * mailboxes still kept, and clamp `pendingSeats` so the renewal count never exceeds the new `seats`.
 */
export function seatsAfterImmediateRelease(
  sub: { seats: number; pendingSeats: number | null },
  keptMailboxes: number,
): { seats: number; pendingSeats: number | null } {
  const seats = Math.max(keptMailboxes, sub.seats - 1);
  const rawPending = sub.pendingSeats == null ? seats : Math.min(sub.pendingSeats, seats);
  return { seats, pendingSeats: rawPending === seats ? null : rawPending };
}

export interface MailStore {
  /**
   * Run `fn` while holding a per-tenant lock, so concurrent seat-consuming operations
   * (mailbox creation) for the same tenant are serialized and cannot exceed paid seats.
   */
  withSeatLock<T>(tenantId: string, fn: () => Promise<T>): Promise<T>;

  listPlans(activeOnly: boolean): Promise<MailPlanRecord[]>;
  getPlan(code: string): Promise<MailPlanRecord | null>;
  /** Create or update a plan by code (admin). */
  savePlan(plan: MailPlanRecord): Promise<MailPlanRecord>;

  getLiveSubscription(tenantId: string): Promise<MailSubscriptionRecord | null>;
  /** Create or replace the workspace's live subscription. */
  saveSubscription(input: New<MailSubscriptionRecord, 'subscriptionId'>): Promise<MailSubscriptionRecord>;
  updateSubscription(
    subscriptionId: string,
    patch: Partial<Omit<MailSubscriptionRecord, 'subscriptionId' | 'tenantId'>>,
  ): Promise<MailSubscriptionRecord | null>;
  /** Live subscriptions the billing job must look at (period over, past due or suspended). */
  listSubscriptionsNeedingBilling(nowIso: string): Promise<MailSubscriptionRecord[]>;

  createCharge(input: New<MailChargeRecord, 'chargeId' | 'createdAt' | 'paidAt'>): Promise<MailChargeRecord>;
  getCharge(tenantId: string, chargeId: string): Promise<MailChargeRecord | null>;
  updateCharge(
    chargeId: string,
    patch: Partial<Pick<MailChargeRecord, 'status' | 'paymentIntentId' | 'failureReason' | 'taxMinor' | 'paidAt'>>,
  ): Promise<MailChargeRecord | null>;
  listCharges(tenantId: string, limit: number): Promise<MailChargeRecord[]>;

  createMailDomain(input: New<MailDomainRecord, 'mailDomainId' | 'createdAt'>): Promise<MailDomainRecord>;
  getMailDomain(tenantId: string, mailDomainId: string): Promise<MailDomainRecord | null>;
  findMailDomainByName(domainName: string): Promise<MailDomainRecord | null>;
  listMailDomains(tenantId: string): Promise<MailDomainRecord[]>;
  updateMailDomain(
    tenantId: string,
    mailDomainId: string,
    patch: MailDomainPatch,
  ): Promise<MailDomainRecord | null>;
  deleteMailDomain(tenantId: string, mailDomainId: string): Promise<void>;

  /** Throws MailUniqueViolation if this account already has an open claim on the domain. */
  createClaim(input: Pick<MailDomainClaimRecord, 'tenantId' | 'requestedBy' | 'domainName' | 'token'>): Promise<MailDomainClaimRecord>;
  getClaim(claimId: string): Promise<MailDomainClaimRecord | null>;
  listClaims(tenantId: string): Promise<MailDomainClaimRecord[]>;
  listAllClaims(): Promise<MailDomainClaimRecord[]>;
  updateClaim(claimId: string, patch: MailDomainClaimPatch): Promise<MailDomainClaimRecord | null>;

  createMailbox(input: New<MailboxRecord, 'mailboxId' | 'createdAt'>): Promise<MailboxRecord>;
  getMailbox(tenantId: string, mailboxId: string): Promise<MailboxRecord | null>;
  listMailboxes(tenantId: string): Promise<MailboxRecord[]>;
  updateMailbox(
    tenantId: string,
    mailboxId: string,
    patch: Partial<Pick<MailboxRecord, 'displayName' | 'status' | 'extraStorageGb' | 'usedMb' | 'providerRef' | 'suspendedByBilling'>>,
  ): Promise<MailboxRecord | null>;
  deleteMailbox(tenantId: string, mailboxId: string): Promise<void>;
  /**
   * Atomically flag (or unflag) one mailbox for cancellation at renewal and move the renewal
   * seat count with it, so the flag and the count can never disagree. Idempotent.
   */
  setMailboxCancelAtRenewal(tenantId: string, mailboxId: string, cancel: boolean): Promise<MailboxCancelResult>;
  /**
   * Atomically delete a mailbox row and adjust seats:
   *  - 'NONE'      keep the paid seat (reusable-seat hosts: the slot stays, ready for a replacement);
   *  - 'RENEWAL'   drop one seat from the next renewal only (`pending_seats`), nothing changes now;
   *  - 'IMMEDIATE' drop one purchased seat right now (`seats`), matching a provider that deletes the
   *                mailbox outright with no empty seat left (Openprovider).
   * Never goes below the mailboxes still kept. A mailbox already cancelled at renewal gave up its
   * seat earlier, so its seat is never dropped twice.
   */
  deleteMailboxAndSeat(
    tenantId: string,
    mailboxId: string,
    release: 'NONE' | 'RENEWAL' | 'IMMEDIATE',
  ): Promise<{ deleted: boolean; seatReleased: boolean }>;

  createAlias(input: New<MailAliasRecord, 'aliasId' | 'createdAt'>): Promise<MailAliasRecord>;
  listAliases(tenantId: string): Promise<MailAliasRecord[]>;
  getAlias(tenantId: string, aliasId: string): Promise<MailAliasRecord | null>;
  deleteAlias(tenantId: string, aliasId: string): Promise<void>;

  createForward(input: New<MailForwardRecord, 'forwardId' | 'createdAt'>): Promise<MailForwardRecord>;
  listForwards(tenantId: string): Promise<MailForwardRecord[]>;
  getForward(tenantId: string, forwardId: string): Promise<MailForwardRecord | null>;
  deleteForward(tenantId: string, forwardId: string): Promise<void>;

  /** The mailbox with this exact address in any workspace (webmail sign-in). */
  findMailboxByAddress(address: string): Promise<MailboxRecord | null>;
  setRecoveryEmail(tenantId: string, mailboxId: string, email: string | null): Promise<void>;
  /** One pending code per address: saving replaces any earlier one. */
  saveResetCode(code: Omit<MailboxResetCode, 'attempts' | 'createdAt'>): Promise<void>;
  getResetCode(address: string): Promise<MailboxResetCode | null>;
  bumpResetAttempts(address: string): Promise<void>;
  deleteResetCode(address: string): Promise<void>;
  /** Encrypted mailbox password (for one-click webmail sign-in from Zoiko Domains). */
  saveMailboxSecret(address: string, secret: string): Promise<void>;
  /** A recovery email waiting for its code to be entered. */
  saveRecoveryPending(p: { mailboxId: string; email: string; codeHash: string; expiresAt: string }): Promise<void>;
  getRecoveryPending(mailboxId: string): Promise<RecoveryPending | null>;
  bumpRecoveryAttempts(mailboxId: string): Promise<void>;
  deleteRecoveryPending(mailboxId: string): Promise<void>;
  getMailboxSecret(address: string): Promise<string | null>;
  deleteMailboxSecret(address: string): Promise<void>;
  /** Webmail two-factor settings (only present while turned on). */
  getMailboxTwoFactor(address: string): Promise<MailboxTwoFactorRecord | null>;
  saveMailboxTwoFactor(rec: MailboxTwoFactorRecord): Promise<void>;
  deleteMailboxTwoFactor(address: string): Promise<void>;
  /** Which of these addresses have two-factor turned on. */
  listTwoFactorAddresses(addresses: string[]): Promise<string[]>;
  /** Paid seats not yet used by a mailbox, summed over every workspace still paying (ACTIVE or PAST_DUE). */
  countPaidUnusedSeats(): Promise<number>;
  /** Every mail domain in every workspace (for daily checks such as domain expiry). */
  listAllMailDomains(): Promise<MailDomainRecord[]>;
  /** True when any mailbox, alias or forward already uses this address (any workspace). */
  addressInUse(address: string): Promise<boolean>;

  recordEvent(input: New<MailEventRecord, 'eventId' | 'createdAt'>): Promise<void>;
  listEvents(tenantId: string, limit: number): Promise<MailEventRecord[]>;
}

const now = () => new Date().toISOString();
const clone = <T>(v: T): T => structuredClone(v);

export class MemoryMailStore implements MailStore {
  private seatLocks = new Map<string, Promise<unknown>>();

  async withSeatLock<T>(tenantId: string, fn: () => Promise<T>): Promise<T> {
    // Serialize per tenant by chaining onto the previous holder's promise.
    const prev = this.seatLocks.get(tenantId) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    this.seatLocks.set(
      tenantId,
      run.catch(() => undefined),
    );
    return run;
  }

  plans = new Map<string, MailPlanRecord>([
    [
      'business',
      {
        code: 'business',
        name: 'Business Email',
        storageGb: 15,
        priceMonthMinor: 199,
        priceYearMinor: 1990,
        wholesaleMonthMinor: 70,
        currency: 'USD',
        active: true,
        sortOrder: 1,
      },
    ],
  ]);
  subscriptions: MailSubscriptionRecord[] = [];
  charges: MailChargeRecord[] = [];
  domains: MailDomainRecord[] = [];
  mailboxes: MailboxRecord[] = [];
  aliases: MailAliasRecord[] = [];
  forwards: MailForwardRecord[] = [];
  events: MailEventRecord[] = [];

  async listPlans(activeOnly: boolean) {
    return [...this.plans.values()]
      .filter((p) => !activeOnly || p.active)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code))
      .map(clone);
  }
  async savePlan(plan: MailPlanRecord) {
    this.plans.set(plan.code, clone(plan));
    return clone(plan);
  }
  async getPlan(code: string) {
    const p = this.plans.get(code);
    return p ? clone(p) : null;
  }

  async getLiveSubscription(tenantId: string) {
    const s = this.subscriptions.find((x) => x.tenantId === tenantId && x.status !== 'CANCELED');
    return s ? clone(s) : null;
  }
  async saveSubscription(input: New<MailSubscriptionRecord, 'subscriptionId'>) {
    const existing = this.subscriptions.find((x) => x.tenantId === input.tenantId && x.status !== 'CANCELED');
    if (existing) {
      Object.assign(existing, input);
      return clone(existing);
    }
    const rec = { ...input, subscriptionId: randomUUID() };
    this.subscriptions.push(rec);
    return clone(rec);
  }

  async updateSubscription(id: string, patch: Partial<Omit<MailSubscriptionRecord, 'subscriptionId' | 'tenantId'>>) {
    const s = this.subscriptions.find((x) => x.subscriptionId === id);
    if (!s) return null;
    Object.assign(s, Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)));
    return clone(s);
  }
  async listSubscriptionsNeedingBilling(nowIso: string) {
    return this.subscriptions
      .filter((s) => s.status !== 'CANCELED' && (s.status !== 'ACTIVE' || s.currentPeriodEnd <= nowIso))
      .map(clone);
  }

  async createCharge(input: New<MailChargeRecord, 'chargeId' | 'createdAt' | 'paidAt'>) {
    const rec: MailChargeRecord = { ...input, chargeId: randomUUID(), createdAt: now(), paidAt: null };
    this.charges.unshift(rec);
    return clone(rec);
  }
  async getCharge(tenantId: string, id: string) {
    const c = this.charges.find((x) => x.tenantId === tenantId && x.chargeId === id);
    return c ? clone(c) : null;
  }
  async updateCharge(
    id: string,
    patch: Partial<Pick<MailChargeRecord, 'status' | 'paymentIntentId' | 'failureReason' | 'taxMinor' | 'paidAt'>>,
  ) {
    const c = this.charges.find((x) => x.chargeId === id);
    if (!c) return null;
    Object.assign(c, patch);
    return clone(c);
  }
  async listCharges(tenantId: string, limit: number) {
    return this.charges.filter((c) => c.tenantId === tenantId).slice(0, limit).map(clone);
  }

  async createMailDomain(input: New<MailDomainRecord, 'mailDomainId' | 'createdAt'>) {
    if (this.domains.some((d) => d.domainName === input.domainName)) throw new MailUniqueViolation('Mail domain');
    const rec = { ...input, mailDomainId: randomUUID(), createdAt: now() };
    this.domains.push(rec);
    return clone(rec);
  }
  async getMailDomain(tenantId: string, id: string) {
    const d = this.domains.find((x) => x.tenantId === tenantId && x.mailDomainId === id);
    return d ? clone(d) : null;
  }
  async findMailDomainByName(name: string) {
    const d = this.domains.find((x) => x.domainName === name);
    return d ? clone(d) : null;
  }
  async listMailDomains(tenantId: string) {
    return this.domains.filter((x) => x.tenantId === tenantId).map(clone);
  }
  async updateMailDomain(tenantId: string, id: string, patch: MailDomainPatch) {
    const d = this.domains.find((x) => x.tenantId === tenantId && x.mailDomainId === id);
    if (!d) return null;
    Object.assign(d, patch);
    return clone(d);
  }
  async deleteMailDomain(tenantId: string, id: string) {
    this.domains = this.domains.filter((x) => !(x.tenantId === tenantId && x.mailDomainId === id));
    this.forwards = this.forwards.filter((x) => x.mailDomainId !== id);
  }

  claims: MailDomainClaimRecord[] = [];
  async createClaim(input: Pick<MailDomainClaimRecord, 'tenantId' | 'requestedBy' | 'domainName' | 'token'>) {
    const open = (c: MailDomainClaimRecord) => c.status === 'PENDING' || c.status === 'VERIFIED' || c.status === 'CONFLICT';
    if (this.claims.some((c) => open(c) && c.tenantId === input.tenantId && c.domainName === input.domainName)) {
      throw new MailUniqueViolation('Mail domain claim');
    }
    const rec: MailDomainClaimRecord = {
      ...input,
      claimId: randomUUID(),
      status: 'PENDING',
      mailDomainId: null,
      lastCheckedAt: null,
      verifiedAt: null,
      ownershipOk: null,
      ownershipCheckedAt: null,
      closedReason: null,
      createdAt: now(),
    };
    this.claims.push(rec);
    return clone(rec);
  }
  async getClaim(claimId: string) {
    const c = this.claims.find((x) => x.claimId === claimId);
    return c ? clone(c) : null;
  }
  async listClaims(tenantId: string) {
    return this.claims.filter((x) => x.tenantId === tenantId).map(clone);
  }
  async listAllClaims() {
    return this.claims.map(clone);
  }
  async updateClaim(claimId: string, patch: MailDomainClaimPatch) {
    const c = this.claims.find((x) => x.claimId === claimId);
    if (!c) return null;
    Object.assign(c, patch);
    return clone(c);
  }

  async createMailbox(input: New<MailboxRecord, 'mailboxId' | 'createdAt'>) {
    if (this.mailboxes.some((m) => m.address === input.address)) throw new MailUniqueViolation('Mailbox');
    const rec = { ...input, mailboxId: randomUUID(), createdAt: now() };
    this.mailboxes.push(rec);
    return clone(rec);
  }
  async getMailbox(tenantId: string, id: string) {
    const m = this.mailboxes.find((x) => x.tenantId === tenantId && x.mailboxId === id);
    return m ? clone(m) : null;
  }
  async listMailboxes(tenantId: string) {
    return this.mailboxes.filter((x) => x.tenantId === tenantId).map(clone);
  }
  async updateMailbox(
    tenantId: string,
    id: string,
    patch: Partial<Pick<MailboxRecord, 'displayName' | 'status' | 'extraStorageGb' | 'usedMb' | 'providerRef' | 'suspendedByBilling'>>,
  ) {
    const m = this.mailboxes.find((x) => x.tenantId === tenantId && x.mailboxId === id);
    if (!m) return null;
    Object.assign(m, patch);
    return clone(m);
  }
  async deleteMailbox(tenantId: string, id: string) {
    this.mailboxes = this.mailboxes.filter((x) => !(x.tenantId === tenantId && x.mailboxId === id));
    this.aliases = this.aliases.filter((x) => x.mailboxId !== id);
  }
  async setMailboxCancelAtRenewal(tenantId: string, id: string, cancel: boolean): Promise<MailboxCancelResult> {
    const s = this.subscriptions.find((x) => x.tenantId === tenantId && x.status !== 'CANCELED');
    const m = this.mailboxes.find((x) => x.tenantId === tenantId && x.mailboxId === id);
    if (!m) return { ok: false, reason: 'NOT_FOUND' };
    if (!s) return { ok: false, reason: 'NO_PLAN' };
    const current = s.pendingSeats ?? s.seats;
    if (Boolean(m.cancelAtRenewal) === cancel) return { ok: true, changed: false, mailbox: clone(m), renewalSeats: current };
    const next = cancel ? current - 1 : current + 1;
    if (next > s.seats) return { ok: false, reason: 'NEEDS_PAYMENT' };
    m.cancelAtRenewal = cancel;
    s.pendingSeats = next === s.seats ? null : Math.max(0, next);
    return { ok: true, changed: true, mailbox: clone(m), renewalSeats: s.pendingSeats ?? s.seats };
  }
  async deleteMailboxAndSeat(tenantId: string, id: string, release: 'NONE' | 'RENEWAL' | 'IMMEDIATE') {
    const m = this.mailboxes.find((x) => x.tenantId === tenantId && x.mailboxId === id);
    if (!m) return { deleted: false, seatReleased: false };
    const s = this.subscriptions.find((x) => x.tenantId === tenantId && x.status !== 'CANCELED');
    const wasCancelled = m.cancelAtRenewal;
    await this.deleteMailbox(tenantId, id);
    if (release === 'NONE' || wasCancelled || !s) return { deleted: true, seatReleased: false };
    const kept = this.mailboxes.filter((x) => x.tenantId === tenantId && !x.cancelAtRenewal).length;
    if (release === 'IMMEDIATE') {
      const next = seatsAfterImmediateRelease(s, kept);
      s.seats = next.seats;
      s.pendingSeats = next.pendingSeats;
    } else {
      s.pendingSeats = seatsAfterRelease(s, kept);
    }
    return { deleted: true, seatReleased: true };
  }

  async createAlias(input: New<MailAliasRecord, 'aliasId' | 'createdAt'>) {
    if (this.aliases.some((a) => a.address === input.address)) throw new MailUniqueViolation('Alias');
    const rec = { ...input, aliasId: randomUUID(), createdAt: now() };
    this.aliases.push(rec);
    return clone(rec);
  }
  async listAliases(tenantId: string) {
    return this.aliases.filter((x) => x.tenantId === tenantId).map(clone);
  }
  async getAlias(tenantId: string, id: string) {
    const a = this.aliases.find((x) => x.tenantId === tenantId && x.aliasId === id);
    return a ? clone(a) : null;
  }
  async deleteAlias(tenantId: string, id: string) {
    this.aliases = this.aliases.filter((x) => !(x.tenantId === tenantId && x.aliasId === id));
  }

  async createForward(input: New<MailForwardRecord, 'forwardId' | 'createdAt'>) {
    if (this.forwards.some((f) => f.sourceAddress === input.sourceAddress)) throw new MailUniqueViolation('Forward');
    const rec = { ...input, forwardId: randomUUID(), createdAt: now() };
    this.forwards.push(rec);
    return clone(rec);
  }
  async listForwards(tenantId: string) {
    return this.forwards.filter((x) => x.tenantId === tenantId).map(clone);
  }
  async getForward(tenantId: string, id: string) {
    const f = this.forwards.find((x) => x.tenantId === tenantId && x.forwardId === id);
    return f ? clone(f) : null;
  }
  async deleteForward(tenantId: string, id: string) {
    this.forwards = this.forwards.filter((x) => !(x.tenantId === tenantId && x.forwardId === id));
  }

  async findMailboxByAddress(address: string) {
    const m = this.mailboxes.find((x) => x.address === address);
    return m ? clone(m) : null;
  }
  private resetCodes = new Map<string, MailboxResetCode>();
  private secrets = new Map<string, string>();
  private recoveryPending = new Map<string, RecoveryPending>();
  async saveRecoveryPending(p: { mailboxId: string; email: string; codeHash: string; expiresAt: string }) {
    this.recoveryPending.set(p.mailboxId, { ...p, attempts: 0, createdAt: now() });
  }
  async getRecoveryPending(mailboxId: string) {
    const p = this.recoveryPending.get(mailboxId);
    return p ? { ...p } : null;
  }
  async bumpRecoveryAttempts(mailboxId: string) {
    const p = this.recoveryPending.get(mailboxId);
    if (p) p.attempts += 1;
  }
  async deleteRecoveryPending(mailboxId: string) {
    this.recoveryPending.delete(mailboxId);
  }
  async saveMailboxSecret(address: string, secret: string) {
    this.secrets.set(address, secret);
  }
  async getMailboxSecret(address: string) {
    return this.secrets.get(address) ?? null;
  }
  async deleteMailboxSecret(address: string) {
    this.secrets.delete(address);
  }
  private readonly twoFactor = new Map<string, MailboxTwoFactorRecord>();
  async getMailboxTwoFactor(address: string) {
    const r = this.twoFactor.get(address);
    return r ? { ...r, backupCodeHashes: [...r.backupCodeHashes] } : null;
  }
  async saveMailboxTwoFactor(rec: MailboxTwoFactorRecord) {
    this.twoFactor.set(rec.address, { ...rec, backupCodeHashes: [...rec.backupCodeHashes] });
  }
  async deleteMailboxTwoFactor(address: string) {
    this.twoFactor.delete(address);
  }
  async listTwoFactorAddresses(addresses: string[]) {
    return addresses.filter((a) => this.twoFactor.has(a));
  }
  async countPaidUnusedSeats() {
    let total = 0;
    for (const sub of this.subscriptions) {
      if (sub.status !== 'ACTIVE' && sub.status !== 'PAST_DUE') continue;
      const used = this.mailboxes.filter((m) => m.tenantId === sub.tenantId).length;
      total += Math.max(0, sub.seats - used);
    }
    return total;
  }
  async listAllMailDomains() {
    return this.domains.map((d) => ({ ...d }));
  }
  async setRecoveryEmail(tenantId: string, id: string, email: string | null) {
    const m = this.mailboxes.find((x) => x.tenantId === tenantId && x.mailboxId === id);
    if (m) m.recoveryEmail = email;
  }
  async saveResetCode(code: Omit<MailboxResetCode, 'attempts' | 'createdAt'>) {
    this.resetCodes.set(code.address, { ...code, attempts: 0, createdAt: now() });
  }
  async getResetCode(address: string) {
    const c = this.resetCodes.get(address);
    return c ? { ...c } : null;
  }
  async bumpResetAttempts(address: string) {
    const c = this.resetCodes.get(address);
    if (c) c.attempts += 1;
  }
  async deleteResetCode(address: string) {
    this.resetCodes.delete(address);
  }
  async addressInUse(address: string) {
    return (
      this.mailboxes.some((m) => m.address === address) ||
      this.aliases.some((a) => a.address === address) ||
      this.forwards.some((f) => f.sourceAddress === address)
    );
  }

  async recordEvent(input: New<MailEventRecord, 'eventId' | 'createdAt'>) {
    this.events.unshift({ ...input, eventId: randomUUID(), createdAt: now() });
  }
  async listEvents(tenantId: string, limit: number) {
    return this.events.filter((e) => e.tenantId === tenantId).slice(0, limit).map(clone);
  }
}
