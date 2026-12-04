import { randomUUID } from 'node:crypto';
import type {
  NotificationDto,
  OrderDto,
  OrderFulfillmentState,
  OrderPaymentState,
  QuoteDto,
} from '@zoiko/shared';
import {
  OpenOperationConflict,
  type ConfirmRegistration,
  type ConfirmRenewal,
  type CreateUserInput,
  type DomainRecord,
  type NewNotificationInput,
  type NewOperation,
  type NewOrderInput,
  type NewQuoteInput,
  type Operation,
  type OperationState,
  type RegistrarAccountRecord,
  type Store,
  type StoredOtpChallenge,
  type StoredUser,
  type UpdateUserPatch,
} from './types.js';

const OPEN_STATES: OperationState[] = [
  'ACCEPTED', 'QUEUED', 'SUBMITTING', 'PENDING_EXTERNAL', 'UNKNOWN_OUTCOME', 'REVIEW_REQUIRED',
];

/** In-memory Store with the same invariants as the Postgres schema. Used by tests. */
export class MemoryStore implements Store {
  readonly accounts = new Map<string, RegistrarAccountRecord>();
  readonly operations = new Map<string, Operation>();
  readonly domains = new Map<string, DomainRecord>();
  readonly users = new Map<string, StoredUser>();
  readonly sessions = new Map<string, { sessionId: string; userId: string; tokenHash: string; expiresAt: string; revokedAt: string | null }>();
  readonly otpChallenges: StoredOtpChallenge[] = [];
  readonly quotes = new Map<string, QuoteDto>();
  readonly orders = new Map<string, OrderDto & { idempotencyKey: string }>();
  readonly notifications = new Map<string, NotificationDto>();

  async ensureAccount(acc: RegistrarAccountRecord): Promise<void> {
    if (!this.accounts.has(acc.accountId)) this.accounts.set(acc.accountId, acc);
  }

  async findOperationByKey(tenantId: string, key: string): Promise<Operation | null> {
    for (const op of this.operations.values()) {
      if (op.tenantId === tenantId && op.idempotencyKey === key) return { ...op };
    }
    return null;
  }

  async createOperation(n: NewOperation): Promise<{ op: Operation; created: boolean }> {
    const existing = await this.findOperationByKey(n.tenantId, n.idempotencyKey);
    if (existing) return { op: existing, created: false };
    for (const op of this.operations.values()) {
      if (op.action === 'register' && op.nameALabel === n.nameALabel && OPEN_STATES.includes(op.state)) {
        throw new OpenOperationConflict('Another registration for this name is in progress');
      }
    }
    if (!this.accounts.has(n.accountId)) throw new Error(`Unknown account ${n.accountId}`);
    const now = new Date().toISOString();
    const op: Operation = {
      ...n,
      operationId: randomUUID(),
      domainId: n.domainId ?? null,
      externalRef: null,
      reason: null,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    this.operations.set(op.operationId, op);
    return { op: { ...op }, created: true };
  }

  async getOperation(tenantId: string, operationId: string): Promise<Operation | null> {
    const op = this.operations.get(operationId);
    return op && op.tenantId === tenantId ? { ...op } : null;
  }

  async listOperations(tenantId: string): Promise<Operation[]> {
    return [...this.operations.values()]
      .filter((op) => op.tenantId === tenantId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((op) => ({ ...op }));
  }

  async updateOperation(
    operationId: string,
    expectedVersion: number,
    patch: { state: OperationState; reason?: string | null; externalRef?: string | null },
  ): Promise<Operation> {
    const op = this.mustGet(operationId, expectedVersion);
    op.state = patch.state;
    if (patch.reason !== undefined) op.reason = patch.reason;
    if (patch.externalRef !== undefined) op.externalRef = patch.externalRef;
    op.version++;
    op.updatedAt = new Date().toISOString();
    return { ...op };
  }

  async confirmRegistration(c: ConfirmRegistration, expectedVersion: number): Promise<Operation> {
    const op = this.mustGet(c.operationId, expectedVersion);
    for (const d of this.domains.values()) {
      if (d.nameALabel === c.nameALabel && d.lifecycleState !== 'RELEASED') {
        throw new Error('duplicate key value violates unique constraint "domains_one_active_name"');
      }
    }
    const domainId = randomUUID();
    this.domains.set(domainId, {
      domainId,
      tenantId: c.tenantId,
      nameALabel: c.nameALabel,
      nameULabel: c.nameULabel,
      lifecycleState: 'ACTIVE',
      expiresAt: c.expiresAt ?? null,
      sponsorId: c.sponsorId,
      accountId: c.accountId,
      epoch: 1,
      autoRenew: Boolean(c.autoRenew),
      registrarLock: true,
      dnssecEnabled: true,
      privacyEnabled: true,
    });
    op.state = 'CONFIRMED';
    op.domainId = domainId;
    op.externalRef = c.externalRef;
    op.reason = null;
    op.version++;
    op.updatedAt = new Date().toISOString();
    return { ...op };
  }

  async confirmRenewal(c: ConfirmRenewal, expectedVersion: number): Promise<Operation> {
    const op = this.mustGet(c.operationId, expectedVersion);
    const domain = this.domains.get(c.domainId);
    if (!domain) throw new Error(`Unknown domain ${c.domainId}`);
    if (c.expiresAt) domain.expiresAt = c.expiresAt;
    op.state = 'CONFIRMED';
    op.domainId = c.domainId;
    op.externalRef = c.externalRef;
    op.reason = null;
    op.version++;
    op.updatedAt = new Date().toISOString();
    return { ...op };
  }

  async listDomains(tenantId: string): Promise<DomainRecord[]> {
    return [...this.domains.values()]
      .filter((d) => d.tenantId === tenantId)
      .map((d) => ({ ...d }));
  }

  async getDomain(tenantId: string, domainId: string): Promise<DomainRecord | null> {
    const d = this.domains.get(domainId);
    return d && d.tenantId === tenantId ? { ...d } : null;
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
  ): Promise<DomainRecord | null> {
    const d = this.domains.get(domainId);
    if (!d || d.tenantId !== tenantId) return null;
    if (patch.autoRenew !== undefined) d.autoRenew = patch.autoRenew;
    if (patch.registrarLock !== undefined) d.registrarLock = patch.registrarLock;
    if (patch.dnssecEnabled !== undefined) d.dnssecEnabled = patch.dnssecEnabled;
    if (patch.privacyEnabled !== undefined) d.privacyEnabled = patch.privacyEnabled;
    return { ...d };
  }

  async findUserByEmail(email: string): Promise<StoredUser | null> {
    const clean = email.trim().toLowerCase();
    for (const u of this.users.values()) {
      if (u.email === clean) return { ...u };
    }
    return null;
  }

  async findUserById(userId: string): Promise<StoredUser | null> {
    const u = this.users.get(userId);
    return u ? { ...u } : null;
  }

  async findUserByCustomerId(customerId: string): Promise<StoredUser | null> {
    for (const u of this.users.values()) {
      if (u.customerId === customerId) return { ...u };
    }
    return null;
  }

  async createUser(input: CreateUserInput): Promise<StoredUser> {
    const email = input.email.trim().toLowerCase();
    if (await this.findUserByEmail(email)) {
      throw new Error('duplicate email');
    }
    const now = new Date().toISOString();
    const user: StoredUser = {
      userId: randomUUID(),
      tenantId: input.tenantId,
      customerId: input.customerId,
      email,
      passwordHash: input.passwordHash,
      displayName: input.displayName,
      firstName: input.firstName,
      lastName: input.lastName,
      accountType: input.accountType,
      companyName: input.companyName,
      country: input.country,
      phone: input.phone,
      addressLine1: input.addressLine1,
      city: input.city,
      stateRegion: input.stateRegion,
      postalCode: input.postalCode,
      emailVerified: Boolean(input.emailVerified),
      onboardingCompleted: Boolean(input.onboardingCompleted),
      twoFactorEnabled: Boolean(input.twoFactorEnabled),
      twoFactorMethod: input.twoFactorMethod,
      isFirstLogin: false,
      authProvider: 'zoiko-id-oidc',
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(user.userId, user);
    return { ...user };
  }

  async updateUser(userId: string, patch: UpdateUserPatch): Promise<StoredUser> {
    const u = this.users.get(userId);
    if (!u) throw new Error(`Unknown user ${userId}`);
    if (patch.passwordHash !== undefined) u.passwordHash = patch.passwordHash;
    if (patch.tenantId !== undefined) u.tenantId = patch.tenantId;
    if (patch.customerId !== undefined) u.customerId = patch.customerId;
    if (patch.displayName !== undefined) u.displayName = patch.displayName;
    if (patch.firstName !== undefined) u.firstName = patch.firstName;
    if (patch.lastName !== undefined) u.lastName = patch.lastName;
    if (patch.accountType !== undefined) u.accountType = patch.accountType;
    if (patch.companyName !== undefined) u.companyName = patch.companyName;
    if (patch.country !== undefined) u.country = patch.country;
    if (patch.phone !== undefined) u.phone = patch.phone;
    if (patch.addressLine1 !== undefined) u.addressLine1 = patch.addressLine1;
    if (patch.city !== undefined) u.city = patch.city;
    if (patch.stateRegion !== undefined) u.stateRegion = patch.stateRegion;
    if (patch.postalCode !== undefined) u.postalCode = patch.postalCode;
    if (patch.emailVerified !== undefined) u.emailVerified = patch.emailVerified;
    if (patch.onboardingCompleted !== undefined) u.onboardingCompleted = patch.onboardingCompleted;
    if (patch.twoFactorEnabled !== undefined) u.twoFactorEnabled = patch.twoFactorEnabled;
    if (patch.twoFactorMethod !== undefined) {
      u.twoFactorMethod = patch.twoFactorMethod ?? undefined;
    }
    u.updatedAt = new Date().toISOString();
    return { ...u };
  }

  async createSession(userId: string, tokenHash: string, expiresAt: string): Promise<void> {
    const sessionId = randomUUID();
    this.sessions.set(tokenHash, { sessionId, userId, tokenHash, expiresAt, revokedAt: null });
  }

  async findSessionByTokenHash(
    tokenHash: string,
  ): Promise<{ sessionId: string; user: StoredUser; expiresAt: string } | null> {
    const s = this.sessions.get(tokenHash);
    if (!s || s.revokedAt || new Date(s.expiresAt).getTime() <= Date.now()) return null;
    const user = this.users.get(s.userId);
    if (!user) return null;
    return { sessionId: s.sessionId, user: { ...user }, expiresAt: s.expiresAt };
  }

  async revokeSessionByTokenHash(tokenHash: string): Promise<void> {
    const s = this.sessions.get(tokenHash);
    if (s) s.revokedAt = new Date().toISOString();
  }

  async revokeAllUserSessions(userId: string): Promise<void> {
    const now = new Date().toISOString();
    for (const s of this.sessions.values()) {
      if (s.userId === userId && !s.revokedAt) s.revokedAt = now;
    }
  }

  async createOtpChallenge(input: {
    email: string;
    purpose: 'signup_verify' | 'password_reset';
    codeHash: string;
    expiresAt: string;
  }): Promise<void> {
    this.otpChallenges.push({
      challengeId: randomUUID(),
      email: input.email.trim().toLowerCase(),
      purpose: input.purpose,
      codeHash: input.codeHash,
      attempts: 0,
      expiresAt: input.expiresAt,
      consumedAt: null,
      createdAt: new Date().toISOString(),
    });
  }

  async getLatestOtpChallenge(
    email: string,
    purpose: 'signup_verify' | 'password_reset',
  ): Promise<StoredOtpChallenge | null> {
    const clean = email.trim().toLowerCase();
    for (let i = this.otpChallenges.length - 1; i >= 0; i--) {
      const c = this.otpChallenges[i]!;
      if (c.email === clean && c.purpose === purpose && !c.consumedAt) {
        return { ...c };
      }
    }
    return null;
  }

  async incrementOtpAttempts(challengeId: string): Promise<number> {
    const c = this.otpChallenges.find((x) => x.challengeId === challengeId);
    if (!c) return 0;
    c.attempts++;
    return c.attempts;
  }

  async consumeOtpChallenge(challengeId: string): Promise<void> {
    const c = this.otpChallenges.find((x) => x.challengeId === challengeId);
    if (c) c.consumedAt = new Date().toISOString();
  }

  async createQuote(input: NewQuoteInput): Promise<QuoteDto> {
    const quote: QuoteDto = {
      quoteId: randomUUID(),
      tenantId: input.tenantId,
      domainName: input.domainALabel,
      displayName: input.domainULabel,
      tld: input.tld,
      operation: input.operation,
      years: input.years,
      unitPriceMinor: input.unitPriceMinor,
      renewalMinor: input.renewalMinor,
      totalMinor: input.totalMinor,
      currency: input.currency,
      premium: input.premium,
      sponsorId: input.sponsorId,
      expiresAt: input.expiresAt,
      consumedAt: null,
      createdAt: new Date().toISOString(),
    };
    this.quotes.set(quote.quoteId, quote);
    return { ...quote };
  }

  async getQuote(tenantId: string, quoteId: string): Promise<QuoteDto | null> {
    const q = this.quotes.get(quoteId);
    return q && q.tenantId === tenantId ? { ...q } : null;
  }

  async consumeQuote(tenantId: string, quoteId: string): Promise<QuoteDto | null> {
    const q = this.quotes.get(quoteId);
    if (!q || q.tenantId !== tenantId) return null;
    if (q.consumedAt || new Date(q.expiresAt).getTime() <= Date.now()) return null;
    q.consumedAt = new Date().toISOString();
    return { ...q };
  }

  async findOrderByKey(tenantId: string, idempotencyKey: string): Promise<OrderDto | null> {
    for (const o of this.orders.values()) {
      if (o.tenantId === tenantId && o.idempotencyKey === idempotencyKey) {
        return stripOrderKey(o);
      }
    }
    return null;
  }

  async createOrder(input: NewOrderInput): Promise<{ order: OrderDto; created: boolean }> {
    const existing = await this.findOrderByKey(input.tenantId, input.idempotencyKey);
    if (existing) return { order: existing, created: false };
    const now = new Date().toISOString();
    const order: OrderDto & { idempotencyKey: string } = {
      orderId: randomUUID(),
      tenantId: input.tenantId,
      quoteId: input.quoteId,
      domainName: input.domainName,
      years: input.years,
      totalMinor: input.totalMinor,
      currency: input.currency,
      autoRenew: input.autoRenew,
      paymentState: input.paymentState,
      fulfillmentState: input.fulfillmentState,
      operationId: null,
      domainId: null,
      consentVersion: input.consentVersion,
      acceptedAt: now,
      createdAt: now,
      updatedAt: now,
      idempotencyKey: input.idempotencyKey,
    };
    this.orders.set(order.orderId, order);
    return { order: stripOrderKey(order), created: true };
  }

  async updateOrder(
    tenantId: string,
    orderId: string,
    patch: {
      paymentState?: OrderPaymentState;
      fulfillmentState?: OrderFulfillmentState;
      operationId?: string | null;
      domainId?: string | null;
    },
  ): Promise<OrderDto | null> {
    const o = this.orders.get(orderId);
    if (!o || o.tenantId !== tenantId) return null;
    if (patch.paymentState !== undefined) o.paymentState = patch.paymentState;
    if (patch.fulfillmentState !== undefined) o.fulfillmentState = patch.fulfillmentState;
    if (patch.operationId !== undefined) o.operationId = patch.operationId;
    if (patch.domainId !== undefined) o.domainId = patch.domainId;
    o.updatedAt = new Date().toISOString();
    return stripOrderKey(o);
  }

  async listOrders(tenantId: string): Promise<OrderDto[]> {
    return [...this.orders.values()]
      .filter((o) => o.tenantId === tenantId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(stripOrderKey);
  }

  async getOrder(tenantId: string, orderId: string): Promise<OrderDto | null> {
    const o = this.orders.get(orderId);
    return o && o.tenantId === tenantId ? stripOrderKey(o) : null;
  }

  async findOrderByOperation(tenantId: string, operationId: string): Promise<OrderDto | null> {
    for (const o of this.orders.values()) {
      if (o.tenantId === tenantId && o.operationId === operationId) return stripOrderKey(o);
    }
    return null;
  }

  async createNotification(input: NewNotificationInput): Promise<NotificationDto> {
    const n: NotificationDto = {
      notificationId: randomUUID(),
      tenantId: input.tenantId,
      category: input.category,
      title: input.title,
      detail: input.detail,
      targetRoute: input.targetRoute,
      actionRequired: Boolean(input.actionRequired),
      readAt: null,
      createdAt: new Date().toISOString(),
    };
    this.notifications.set(n.notificationId, n);
    return { ...n };
  }

  async listNotifications(tenantId: string): Promise<NotificationDto[]> {
    return [...this.notifications.values()]
      .filter((n) => n.tenantId === tenantId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((n) => ({ ...n }));
  }

  async markNotificationRead(tenantId: string, notificationId: string): Promise<NotificationDto | null> {
    const n = this.notifications.get(notificationId);
    if (!n || n.tenantId !== tenantId) return null;
    if (!n.readAt) n.readAt = new Date().toISOString();
    return { ...n };
  }

  async markAllNotificationsRead(tenantId: string): Promise<void> {
    const now = new Date().toISOString();
    for (const n of this.notifications.values()) {
      if (n.tenantId === tenantId && !n.readAt) n.readAt = now;
    }
  }

  private mustGet(operationId: string, expectedVersion: number): Operation {
    const op = this.operations.get(operationId);
    if (!op || op.version !== expectedVersion) {
      throw new Error(`Operation ${operationId} was changed concurrently`);
    }
    return op;
  }
}

function stripOrderKey(o: OrderDto & { idempotencyKey: string }): OrderDto {
  const { idempotencyKey: _ignored, ...rest } = o;
  return { ...rest };
}
