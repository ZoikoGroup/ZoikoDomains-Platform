// Zoiko Mail: shared contracts for the email service built into ZoikoDomains.
import { z } from 'zod';

export type MailBillingInterval = 'MONTH' | 'YEAR';
export type MailSubscriptionStatus = 'ACTIVE' | 'PAST_DUE' | 'SUSPENDED' | 'CANCELED';
export type MailDomainStatus = 'PENDING_DNS' | 'ACTIVE' | 'SUSPENDED';
export type MailDnsMode = 'MANAGED' | 'EXTERNAL';
export type MailboxStatus = 'ACTIVE' | 'SUSPENDED';

export interface MailPlanDto {
  code: string;
  name: string;
  storageGb: number;
  priceMonthMinor: number;
  priceYearMinor: number;
  currency: string;
}

export interface MailSubscriptionDto {
  subscriptionId: string;
  planCode: string;
  seats: number;
  interval: MailBillingInterval;
  status: MailSubscriptionStatus;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
}

export interface MailDnsRecordDto {
  type: 'MX' | 'TXT' | 'CNAME';
  name: string;
  value: string;
  priority?: number;
  purpose: 'RECEIVE' | 'SPF' | 'DKIM' | 'DMARC' | 'AUTOCONFIG';
}

export interface MailDomainDto {
  mailDomainId: string;
  domainId: string | null;
  domainName: string;
  dnsMode: MailDnsMode;
  status: MailDomainStatus;
  mailboxCount: number;
  createdAt: string;
}

export interface MailboxDto {
  mailboxId: string;
  mailDomainId: string;
  address: string;
  localPart: string;
  displayName: string;
  status: MailboxStatus;
  storageGb: number;
  usedMb: number;
  aliases: Array<{ aliasId: string; address: string }>;
  /** Where a forgotten-password code is sent. */
  recoveryEmail: string | null;
  createdAt: string;
}

export interface MailForwardDto {
  forwardId: string;
  mailDomainId: string;
  sourceAddress: string;
  targets: string[];
  createdAt: string;
}

export interface MailOverviewDto {
  subscription: MailSubscriptionDto | null;
  plan: MailPlanDto | null;
  seatsUsed: number;
  seatsPurchased: number;
  domains: MailDomainDto[];
  /** Host customers use for webmail, IMAP and SMTP. */
  mailHost: string;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/** Local parts we never hand out: needed for abuse/RFC 2142 role mail or misleading. */
export const RESERVED_LOCAL_PARTS = new Set([
  'postmaster', 'abuse', 'hostmaster', 'webmaster', 'mailer-daemon', 'root', 'noc', 'security',
]);

const localPartSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, 'Enter the part before the @')
  .max(64, 'Use at most 64 characters before the @')
  .regex(/^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/, 'Use letters, numbers, dots, hyphens or underscores')
  .refine((v) => !v.includes('..'), 'Do not use two dots in a row')
  .refine((v) => !RESERVED_LOCAL_PARTS.has(v), 'That address is reserved');

/**
 * Mailbox password rules (provider policy: Openprovider Email Solution):
 * at least 8 characters, a number, an upper- and a lower-case letter, and one of !@#$%^&.
 */
export function mailPasswordProblems(password: string): string[] {
  const problems: string[] = [];
  if (password.length < 8) problems.push('at least 8 characters');
  if (password.length > 128) problems.push('at most 128 characters');
  if (!/[0-9]/.test(password)) problems.push('a number');
  if (!/[A-Z]/.test(password)) problems.push('an upper-case letter');
  if (!/[a-z]/.test(password)) problems.push('a lower-case letter');
  if (!/[!@#$%^&]/.test(password)) problems.push('one of ! @ # $ % ^ &');
  if (/[^A-Za-z0-9!@#$%^&]/.test(password)) problems.push('only letters, numbers and ! @ # $ % ^ &');
  return problems;
}

export const mailPasswordSchema = z.string().superRefine((value, ctx) => {
  const problems = mailPasswordProblems(value);
  if (problems.length > 0) {
    ctx.addIssue({ code: 'custom', message: `Password needs ${problems.join(', ')}` });
  }
});

const emailAddressSchema = z.string().trim().toLowerCase().email('Enter a valid email address').max(254);

export const EnableMailDomainSchema = z.object({
  domainName: z.string().trim().toLowerCase().min(3).max(253),
});

export const CreateMailboxSchema = z.object({
  mailDomainId: z.string().uuid(),
  localPart: localPartSchema,
  displayName: z.string().trim().min(1, 'Enter a name').max(120),
  password: mailPasswordSchema,
  recoveryEmail: z.string().trim().toLowerCase().email('Enter a valid recovery email').max(254).optional(),
});

export const UpdateMailboxSchema = z
  .object({
    displayName: z.string().trim().min(1).max(120).optional(),
    suspended: z.boolean().optional(),
    /** Empty string clears it. */
    recoveryEmail: z
      .union([z.literal(''), z.string().trim().toLowerCase().email('Enter a valid recovery email').max(254)])
      .optional(),
  })
  .refine(
    (v) => v.displayName !== undefined || v.suspended !== undefined || v.recoveryEmail !== undefined,
    'Nothing to change',
  );

export const SetMailboxPasswordSchema = z.object({ password: mailPasswordSchema });

export const CreateMailAliasSchema = z.object({ localPart: localPartSchema });

export const CreateMailForwardSchema = z.object({
  mailDomainId: z.string().uuid(),
  localPart: localPartSchema,
  targets: z.array(emailAddressSchema).min(1, 'Add at least one destination').max(10),
});

export type CreateMailboxInput = z.infer<typeof CreateMailboxSchema>;
export type UpdateMailboxInput = z.infer<typeof UpdateMailboxSchema>;
export type CreateMailForwardInput = z.infer<typeof CreateMailForwardSchema>;

// ---------------------------------------------------------------------------
// Admin: mail plans and prices (managed in the ZoikoDomains admin panel)
// ---------------------------------------------------------------------------

export interface MailPlanAdminDto extends MailPlanDto {
  wholesaleMonthMinor: number;
  active: boolean;
  sortOrder: number;
}

/** Stripe card fee used for the price floor: 2.9% + 30 cents per charge. */
const CARD_FEE_RATE = 0.029;
const CARD_FEE_FIXED_MINOR = 30;

/**
 * Lowest retail price that still covers the provider's wholesale cost and the card fee,
 * assuming the worst case of a single mailbox on the charge.
 */
export function mailPlanFloorMinor(wholesaleMonthMinor: number): { month: number; year: number } {
  const floor = (cost: number) => Math.ceil((cost + CARD_FEE_FIXED_MINOR) / (1 - CARD_FEE_RATE));
  return { month: floor(wholesaleMonthMinor), year: floor(wholesaleMonthMinor * 12) };
}

export const UpsertMailPlanSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9][a-z0-9-]{1,30}$/, 'Use 2-31 lowercase letters, numbers or hyphens'),
    name: z.string().trim().min(2).max(60),
    storageGb: z.number().int().min(1).max(1000),
    priceMonthMinor: z.number().int().min(0).max(1_000_000),
    priceYearMinor: z.number().int().min(0).max(10_000_000),
    wholesaleMonthMinor: z.number().int().min(0).max(1_000_000),
    active: z.boolean(),
    sortOrder: z.number().int().min(0).max(999).default(0),
  })
  .superRefine((v, ctx) => {
    const floor = mailPlanFloorMinor(v.wholesaleMonthMinor);
    if (v.priceMonthMinor < floor.month) {
      ctx.addIssue({
        code: 'custom',
        path: ['priceMonthMinor'],
        message: `Monthly price must be at least ${(floor.month / 100).toFixed(2)} to cover cost and card fees`,
      });
    }
    if (v.priceYearMinor < floor.year) {
      ctx.addIssue({
        code: 'custom',
        path: ['priceYearMinor'],
        message: `Yearly price must be at least ${(floor.year / 100).toFixed(2)} to cover cost and card fees`,
      });
    }
  });

export type UpsertMailPlanInput = z.infer<typeof UpsertMailPlanSchema>;

// ---------------------------------------------------------------------------
// Billing: buy seats, renew, failed-payment sequence
// ---------------------------------------------------------------------------

/** Days a renewal may stay unpaid before mailboxes are suspended. */
export const MAIL_PAST_DUE_GRACE_DAYS = 7;
/** Days mailboxes stay suspended (mail kept) before they are deleted. */
export const MAIL_SUSPENDED_DAYS = 30;

export type MailChargeKind = 'PURCHASE' | 'SEATS_ADD' | 'RENEWAL';

export interface MailQuoteDto {
  kind: MailChargeKind;
  planCode: string;
  interval: MailBillingInterval;
  /** Seats after this purchase. */
  seats: number;
  /** Seats this charge pays for (all of them, or only the added ones, prorated). */
  seatsCharged: number;
  unitPriceMinor: number;
  subtotalMinor: number;
  currency: string;
  periodEnd: string;
}

export interface MailChargeDto {
  chargeId: string;
  kind: MailChargeKind;
  planCode: string;
  interval: MailBillingInterval;
  seats: number;
  seatsCharged: number;
  periodEnd: string;
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
  currency: string;
  status: 'PENDING' | 'PAID' | 'FAILED' | 'VOID';
  failureReason: string | null;
  createdAt: string;
  paidAt: string | null;
  /** Invoice number once issued (download at /v1/mail/billing/charges/:id/invoice.pdf). */
  invoiceNumber?: string | null;
}

export interface MailBillingDto {
  subscription:
    | (MailSubscriptionDto & {
        pendingSeats: number | null;
        pastDueSince: string | null;
        suspendedAt: string | null;
        /** When mailboxes will be suspended if still unpaid. */
        suspendOn: string | null;
        /** When mailboxes will be deleted if still unpaid. */
        deleteOn: string | null;
      })
    | null;
  seatsUsed: number;
  charges: MailChargeDto[];
}

export const MailQuoteRequestSchema = z.object({
  planCode: z.string().trim().min(1),
  seats: z.number().int().min(1, 'Choose at least 1 mailbox').max(500),
  interval: z.enum(['MONTH', 'YEAR']),
});

export const UpdateMailSubscriptionSchema = z
  .object({
    seats: z.number().int().min(0).max(500).optional(),
    cancelAtPeriodEnd: z.boolean().optional(),
  })
  .refine((v) => v.seats !== undefined || v.cancelAtPeriodEnd !== undefined, 'Nothing to change');

export type MailQuoteRequest = z.infer<typeof MailQuoteRequestSchema>;

/** Email bought in the domain checkout, charged to the card just used there. */
export const MailCheckoutPurchaseSchema = MailQuoteRequestSchema.extend({
  paymentIntentId: z.string().trim().min(3).max(255),
  /** Turn on email for this domain right away if it is already active. */
  domainName: z.string().trim().toLowerCase().max(253).optional(),
});
