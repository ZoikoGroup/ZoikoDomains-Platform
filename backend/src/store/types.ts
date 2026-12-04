import type {
  AuthUser,
  NotificationDto,
  OrderDto,
  OrderFulfillmentState,
  OrderPaymentState,
  QuoteDto,
} from '@zoiko/shared';

export type OperationState =
  | 'ACCEPTED'
  | 'QUEUED'
  | 'SUBMITTING'
  | 'PENDING_EXTERNAL'
  | 'UNKNOWN_OUTCOME'
  | 'CONFIRMED'
  | 'REJECTED'
  | 'REVIEW_REQUIRED'
  | 'CANCELED';

export type OperationAction = 'register' | 'renew';

export interface Operation {
  operationId: string;
  tenantId: string;
  idempotencyKey: string;
  requestHash: string;
  action: OperationAction;
  nameALabel: string;
  domainId: string | null;
  accountId: string;
  state: OperationState;
  years: number;
  priceMinor: number;
  currency: string;
  externalRef: string | null;
  reason: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface NewOperation {
  tenantId: string;
  idempotencyKey: string;
  requestHash: string;
  action: OperationAction;
  nameALabel: string;
  domainId?: string | null;
  accountId: string;
  state: OperationState;
  years: number;
  priceMinor: number;
  currency: string;
}

export interface DomainRecord {
  domainId: string;
  tenantId: string;
  nameALabel: string;
  nameULabel: string;
  lifecycleState: string;
  expiresAt: string | null;
  sponsorId: string | null;
  accountId: string | null;
  epoch: number | null;
  autoRenew: boolean;
  registrarLock: boolean;
  dnssecEnabled: boolean;
  privacyEnabled: boolean;
}

export interface ConfirmRegistration {
  operationId: string;
  tenantId: string;
  nameALabel: string;
  nameULabel: string;
  accountId: string;
  sponsorId: string;
  externalRef: string;
  expiresAt?: string;
  source: string;
  autoRenew?: boolean;
}

export interface ConfirmRenewal {
  operationId: string;
  domainId: string;
  externalRef: string;
  expiresAt?: string;
}

export interface RegistrarAccountRecord {
  accountId: string;
  providerId: string;
  sponsorId: string;
  mode: 'WHOLESALE' | 'DIRECT' | 'SYNTHETIC';
  environment: 'SANDBOX' | 'PRODUCTION' | 'TEST';
}

export interface StoredUser extends AuthUser {
  passwordHash: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateUserInput {
  tenantId: string;
  customerId: string;
  email: string;
  passwordHash: string;
  displayName: string;
  firstName?: string;
  lastName?: string;
  accountType?: 'personal' | 'business';
  companyName?: string;
  country?: string;
  phone?: string;
  addressLine1?: string;
  city?: string;
  stateRegion?: string;
  postalCode?: string;
  emailVerified?: boolean;
  onboardingCompleted?: boolean;
  twoFactorEnabled?: boolean;
  twoFactorMethod?: 'authenticator' | 'sms';
}

export interface UpdateUserPatch {
  passwordHash?: string;
  tenantId?: string;
  customerId?: string;
  displayName?: string;
  firstName?: string;
  lastName?: string;
  accountType?: 'personal' | 'business';
  companyName?: string;
  country?: string;
  phone?: string;
  addressLine1?: string;
  city?: string;
  stateRegion?: string;
  postalCode?: string;
  emailVerified?: boolean;
  onboardingCompleted?: boolean;
  twoFactorEnabled?: boolean;
  twoFactorMethod?: 'authenticator' | 'sms' | null;
}

export interface StoredOtpChallenge {
  challengeId: string;
  email: string;
  purpose: 'signup_verify' | 'password_reset';
  codeHash: string;
  attempts: number;
  expiresAt: string;
  consumedAt: string | null;
  createdAt: string;
}

export interface NewQuoteInput {
  tenantId: string;
  userId: string;
  domainALabel: string;
  domainULabel: string;
  tld: string;
  operation: 'REGISTER' | 'RENEW';
  years: number;
  unitPriceMinor: number;
  renewalMinor: number;
  totalMinor: number;
  currency: string;
  premium: boolean;
  sponsorId: string;
  quoteHash: string;
  expiresAt: string;
}

export interface NewOrderInput {
  tenantId: string;
  userId: string;
  quoteId: string;
  idempotencyKey: string;
  domainName: string;
  years: number;
  totalMinor: number;
  currency: string;
  autoRenew: boolean;
  paymentState: OrderPaymentState;
  fulfillmentState: OrderFulfillmentState;
  consentVersion: string;
}

export interface NewNotificationInput {
  tenantId: string;
  category: NotificationDto['category'];
  title: string;
  detail: string;
  targetRoute: string;
  actionRequired?: boolean;
}

/** Raised when another unresolved registration for the same name already exists. */
export class OpenOperationConflict extends Error {}

export interface Store {
  ensureAccount(acc: RegistrarAccountRecord): Promise<void>;
  findOperationByKey(tenantId: string, key: string): Promise<Operation | null>;
  createOperation(op: NewOperation): Promise<{ op: Operation; created: boolean }>;
  getOperation(tenantId: string, operationId: string): Promise<Operation | null>;
  listOperations(tenantId: string): Promise<Operation[]>;
  updateOperation(
    operationId: string,
    expectedVersion: number,
    patch: { state: OperationState; reason?: string | null; externalRef?: string | null },
  ): Promise<Operation>;
  confirmRegistration(c: ConfirmRegistration, expectedVersion: number): Promise<Operation>;
  confirmRenewal(c: ConfirmRenewal, expectedVersion: number): Promise<Operation>;
  listDomains(tenantId: string): Promise<DomainRecord[]>;
  getDomain(tenantId: string, domainId: string): Promise<DomainRecord | null>;
  updateDomainSettings(
    tenantId: string,
    domainId: string,
    patch: {
      autoRenew?: boolean;
      registrarLock?: boolean;
      dnssecEnabled?: boolean;
      privacyEnabled?: boolean;
    },
  ): Promise<DomainRecord | null>;

  // Auth, sessions & OTP
  findUserByEmail(email: string): Promise<StoredUser | null>;
  findUserById(userId: string): Promise<StoredUser | null>;
  findUserByCustomerId(customerId: string): Promise<StoredUser | null>;
  createUser(input: CreateUserInput): Promise<StoredUser>;
  updateUser(userId: string, patch: UpdateUserPatch): Promise<StoredUser>;
  createSession(userId: string, tokenHash: string, expiresAt: string): Promise<void>;
  findSessionByTokenHash(
    tokenHash: string,
  ): Promise<{ sessionId: string; user: StoredUser; expiresAt: string } | null>;
  revokeSessionByTokenHash(tokenHash: string): Promise<void>;
  revokeAllUserSessions(userId: string): Promise<void>;
  createOtpChallenge(input: {
    email: string;
    purpose: 'signup_verify' | 'password_reset';
    codeHash: string;
    expiresAt: string;
  }): Promise<void>;
  getLatestOtpChallenge(
    email: string,
    purpose: 'signup_verify' | 'password_reset',
  ): Promise<StoredOtpChallenge | null>;
  incrementOtpAttempts(challengeId: string): Promise<number>;
  consumeOtpChallenge(challengeId: string): Promise<void>;

  // Quotes & orders
  createQuote(input: NewQuoteInput): Promise<QuoteDto>;
  getQuote(tenantId: string, quoteId: string): Promise<QuoteDto | null>;
  consumeQuote(tenantId: string, quoteId: string): Promise<QuoteDto | null>;
  findOrderByKey(tenantId: string, idempotencyKey: string): Promise<OrderDto | null>;
  createOrder(input: NewOrderInput): Promise<{ order: OrderDto; created: boolean }>;
  updateOrder(
    tenantId: string,
    orderId: string,
    patch: {
      paymentState?: OrderPaymentState;
      fulfillmentState?: OrderFulfillmentState;
      operationId?: string | null;
      domainId?: string | null;
    },
  ): Promise<OrderDto | null>;
  listOrders(tenantId: string): Promise<OrderDto[]>;
  getOrder(tenantId: string, orderId: string): Promise<OrderDto | null>;
  findOrderByOperation(tenantId: string, operationId: string): Promise<OrderDto | null>;

  // Notifications
  createNotification(input: NewNotificationInput): Promise<NotificationDto>;
  listNotifications(tenantId: string): Promise<NotificationDto[]>;
  markNotificationRead(tenantId: string, notificationId: string): Promise<NotificationDto | null>;
  markAllNotificationsRead(tenantId: string): Promise<void>;
}
