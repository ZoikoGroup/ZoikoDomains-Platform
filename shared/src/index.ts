import { z } from 'zod';

/**
 * Shared authentication and onboarding contract schemas (Zoiko iD / OIDC ready).
 */
export const LoginRequestSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  rememberMe: z.boolean().default(false),
});

export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const PasswordRuleSchema = z
  .string()
  .min(8, 'Use at least 8 characters')
  .regex(/[A-Z]/, 'Include at least one uppercase letter')
  .regex(/[0-9]/, 'Include at least one number');

export const SignupIdentitySchema = z.object({
  firstName: z.string().trim().min(1, 'Enter your first name').max(80),
  lastName: z.string().trim().min(1, 'Enter your last name').max(80),
  email: z.string().trim().email('Enter a valid email address'),
});

export type SignupIdentityInput = z.infer<typeof SignupIdentitySchema>;

export const SignupAccountSchema = SignupIdentitySchema.extend({
  password: PasswordRuleSchema,
});

export type SignupAccountInput = z.infer<typeof SignupAccountSchema>;

export const ForgotPasswordEmailSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
});

export type ForgotPasswordEmailInput = z.infer<typeof ForgotPasswordEmailSchema>;

export const ResetPasswordSchema = z
  .object({
    password: PasswordRuleSchema,
    confirmPassword: z.string().min(1, 'Confirm your new password'),
  })
  .refine((val) => val.password === val.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  });

export type ResetPasswordInput = z.infer<typeof ResetPasswordSchema>;

const COUNTRY_PHONE_BOUNDS: Record<string, { min: number; max: number }> = {
  US: { min: 10, max: 10 },
  CA: { min: 10, max: 10 },
  IN: { min: 10, max: 10 },
  GB: { min: 10, max: 11 },
  AU: { min: 9, max: 10 },
  DE: { min: 7, max: 12 },
  FR: { min: 9, max: 10 },
  NL: { min: 9, max: 10 },
  SG: { min: 8, max: 8 },
  AE: { min: 8, max: 9 },
  SA: { min: 9, max: 10 },
  JP: { min: 9, max: 10 },
  CN: { min: 8, max: 11 },
  BR: { min: 10, max: 11 },
  IE: { min: 7, max: 10 },
  NZ: { min: 8, max: 10 },
  PK: { min: 10, max: 10 },
  BD: { min: 10, max: 10 },
  ID: { min: 9, max: 12 },
  MY: { min: 9, max: 10 },
  PH: { min: 10, max: 10 },
  NG: { min: 10, max: 10 },
  ZA: { min: 9, max: 9 },
  ES: { min: 9, max: 9 },
  IT: { min: 9, max: 11 },
  PL: { min: 9, max: 9 },
  SE: { min: 7, max: 10 },
  CH: { min: 9, max: 9 },
};

/**
 * Returns valid local phone digit bounds for a country, falling back to ITU-T E.164 limits.
 */
export function getPhoneDigitBounds(
  countryCode?: string,
  dialCode?: string,
): { min: number; max: number } {
  const dialDigitsLen = (dialCode ?? '').replace(/\D/g, '').length;
  const e164Max = Math.max(6, 15 - dialDigitsLen);
  const specific = countryCode ? COUNTRY_PHONE_BOUNDS[countryCode.toUpperCase()] : undefined;
  if (specific) {
    return { min: specific.min, max: Math.min(specific.max, e164Max) };
  }
  return { min: 6, max: e164Max };
}

export const SignupProfileSchema = z
  .object({
    accountType: z.enum(['personal', 'business']),
    companyName: z.string().trim().max(120).optional(),
    country: z.string().trim().min(2, 'Select a country'),
    phoneCountryCode: z.string().trim().min(2).optional(),
    phoneDialCode: z.string().trim().min(1),
    phoneNumber: z
      .string()
      .trim()
      .min(1, 'Enter your phone number')
      .regex(/^[0-9\s-]+$/, 'Use digits, spaces, or hyphens only'),
    addressLine1: z.string().trim().min(3, 'Enter your street address').max(160),
    city: z.string().trim().min(2, 'Enter your city').max(80),
    stateRegion: z.string().trim().min(1, 'Enter state or region').max(80),
    postalCode: z.string().trim().min(2, 'Enter postal code').max(24),
    acceptedTerms: z.literal(true, {
      error: 'Accept the Terms of Service and Registration Agreement to continue',
    }),
  })
  .superRefine((val, ctx) => {
    const localDigits = val.phoneNumber.replace(/\D/g, '');
    const bounds = getPhoneDigitBounds(val.phoneCountryCode ?? val.country, val.phoneDialCode);
    if (localDigits.length < bounds.min || localDigits.length > bounds.max) {
      const msg =
        bounds.min === bounds.max
          ? `Enter a valid ${bounds.min}-digit phone number`
          : `Enter a valid phone number (${bounds.min}–${bounds.max} digits)`;
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['phoneNumber'],
        message: msg,
      });
    }
    if (val.accountType === 'business' && (!val.companyName || val.companyName.length < 2)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['companyName'],
        message: 'Enter your company or organization name',
      });
    }
  });

export type SignupProfileInput = z.infer<typeof SignupProfileSchema>;

export const OtpVerificationSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit verification code'),
});

export type OtpVerificationInput = z.infer<typeof OtpVerificationSchema>;

export interface AuthUser {
  userId: string;
  tenantId: string;
  email: string;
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
  emailVerified: boolean;
  onboardingCompleted: boolean;
  twoFactorEnabled: boolean;
  twoFactorMethod?: 'authenticator' | 'sms';
  isFirstLogin?: boolean;
  authProvider: 'zoiko-id-stub' | 'zoiko-id-oidc' | 'google' | 'github';
}

export interface AuthSessionResponse {
  authenticated: boolean;
  user: AuthUser | null;
}

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance?: string;
}

export interface QuoteDto {
  quoteId: string;
  tenantId: string;
  domainName: string;
  displayName: string;
  tld: string;
  operation: 'REGISTER' | 'RENEW';
  years: number;
  unitPriceMinor: number;
  renewalMinor: number;
  totalMinor: number;
  currency: string;
  premium: boolean;
  sponsorId: string;
  expiresAt: string;
  consumedAt: string | null;
  createdAt: string;
}

export type OrderPaymentState = 'AUTHORIZED' | 'CAPTURED' | 'FAILED' | 'VOIDED' | 'REFUNDED';
export type OrderFulfillmentState = 'PENDING' | 'CONFIRMED' | 'FAILED' | 'UNKNOWN';

export interface OrderDto {
  orderId: string;
  tenantId: string;
  quoteId: string;
  domainName: string;
  years: number;
  totalMinor: number;
  currency: string;
  autoRenew: boolean;
  paymentState: OrderPaymentState;
  fulfillmentState: OrderFulfillmentState;
  operationId: string | null;
  domainId: string | null;
  consentVersion: string;
  acceptedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationDto {
  notificationId: string;
  tenantId: string;
  category: 'security' | 'registration' | 'renewal' | 'billing' | 'account';
  title: string;
  detail: string;
  targetRoute: string;
  actionRequired: boolean;
  readAt: string | null;
  createdAt: string;
}

export const CreateQuoteRequestSchema = z.object({
  domainName: z.string().trim().min(1).max(300),
  operation: z.enum(['REGISTER', 'RENEW']).default('REGISTER'),
  years: z.number().int().min(1).max(10).default(1),
});

export type CreateQuoteRequest = z.infer<typeof CreateQuoteRequestSchema>;

export const CreateOrderRequestSchema = z.object({
  quoteId: z.string().uuid('Invalid quote identifier'),
  acceptedTerms: z.literal(true, {
    error: 'Accept the registration agreement and renewal terms to continue',
  }),
  autoRenew: z.boolean().default(false),
});

export type CreateOrderRequest = z.infer<typeof CreateOrderRequestSchema>;

export type ExtensionCategory =
  | 'Business & commerce'
  | 'Technology'
  | 'Creative & personal'
  | 'Country code'
  | 'General';

export interface DomainExtension {
  tld: string;
  category: ExtensionCategory;
  registrationMinor: number;
  registrationTerm: string;
  registrationNote?: string;
  renewalMinor: number;
  renewalTerm: string;
  transferMinor: number;
  transferTerm: string;
  minYears: number;
  hasSpecialRequirements: boolean;
  requirementSummary: string;
  dnssecSupported: boolean;
  graceDays: number;
  redemptionDays: number;
  description: string;
}

export const EXTENSION_CATEGORIES: ExtensionCategory[] = [
  'Business & commerce',
  'Technology',
  'Creative & personal',
  'Country code',
  'General',
];

export const EXTENSIONS_CATALOG: DomainExtension[] = [
  {
    tld: '.agency',
    category: 'Business & commerce',
    registrationMinor: 799,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 2499,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 2299,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: false,
    requirementSummary: 'Open to any individual or organization worldwide.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'Built for marketing, design, staffing, and consulting agencies.',
  },
  {
    tld: '.ai',
    category: 'Technology',
    registrationMinor: 6999,
    registrationTerm: 'USD · 2 years minimum',
    registrationNote: 'About $34.99 per year (estimate, not the amount due)',
    renewalMinor: 6999,
    renewalTerm: 'USD · 2 years · may change',
    transferMinor: 6999,
    transferTerm: 'USD · term effect TBC',
    minYears: 2,
    hasSpecialRequirements: false,
    requirementSummary: 'Open registration; 2-year minimum term applies.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'Standard extension for artificial intelligence and machine learning products.',
  },
  {
    tld: '.app',
    category: 'Technology',
    registrationMinor: 1699,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 1899,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 1699,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: true,
    requirementSummary: 'Requires HTTPS (SSL/TLS) on all live web endpoints via HSTS.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'HTTPS-enforced extension for mobile, desktop, and web applications.',
  },
  {
    tld: '.art',
    category: 'Creative & personal',
    registrationMinor: 699,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 1499,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 1299,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: false,
    requirementSummary: 'Open to artists, galleries, studios, and creators.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'Dedicated namespace for visual artists, studios, and cultural institutions.',
  },
  {
    tld: '.biz',
    category: 'Business & commerce',
    registrationMinor: 1499,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 2199,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 1899,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: false,
    requirementSummary: 'Intended for commercial and business use.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'Established commercial extension for small and mid-sized businesses.',
  },
  {
    tld: '.blog',
    category: 'Creative & personal',
    registrationMinor: 599,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 2699,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 2399,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: false,
    requirementSummary: 'Open registration with standard ICANN contact verification.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'Clear home for publications, engineering blogs, and editorial sites.',
  },
  {
    tld: '.cloud',
    category: 'Technology',
    registrationMinor: 1299,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 2499,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 2199,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: false,
    requirementSummary: 'Open to any registrant globally.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'Tailored for SaaS infrastructure, hosting, and cloud platforms.',
  },
  {
    tld: '.co',
    category: 'Business & commerce',
    registrationMinor: 1199,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 3199,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 2899,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: false,
    requirementSummary: 'Open global registration; no local presence required.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'Short, widely recognized domain for startups and global ventures.',
  },
  {
    tld: '.co.uk',
    category: 'Country code',
    registrationMinor: 899,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 1099,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 0,
    transferTerm: 'USD · IPS tag transfer',
    minYears: 1,
    hasSpecialRequirements: true,
    requirementSummary: 'Requires UK service address if registrant is outside the UK; IPS tag transfer flow.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 60,
    description: 'Primary commercial extension for United Kingdom businesses.',
  },
  {
    tld: '.com',
    category: 'General',
    registrationMinor: 1299,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 1499,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 1299,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: false,
    requirementSummary: 'Open registration; standard 60-day ICANN post-transfer lock applies.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'The global standard extension for commercial and brand presence.',
  },
  {
    tld: '.company',
    category: 'Business & commerce',
    registrationMinor: 999,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 1899,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 1699,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: false,
    requirementSummary: 'Open to any registrant globally.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'Clean corporate namespace for registered companies and startups.',
  },
  {
    tld: '.de',
    category: 'Country code',
    registrationMinor: 799,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 999,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 899,
    transferTerm: 'USD · Auth-Info code',
    minYears: 1,
    hasSpecialRequirements: true,
    requirementSummary: 'DENIC requires valid nameserver configuration prior to delegation.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'Official country-code extension for Germany.',
  },
  {
    tld: '.design',
    category: 'Creative & personal',
    registrationMinor: 1299,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 4299,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 3999,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: false,
    requirementSummary: 'Open to designers, studios, and product teams.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'Purpose-built extension for product design portfolios and studios.',
  },
  {
    tld: '.dev',
    category: 'Technology',
    registrationMinor: 1599,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 1699,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 1599,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: true,
    requirementSummary: 'Included in the HSTS preload list; HTTPS is mandatory.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'Developer-focused namespace for documentation, tools, and APIs.',
  },
  {
    tld: '.digital',
    category: 'Business & commerce',
    registrationMinor: 799,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 3299,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 2999,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: false,
    requirementSummary: 'Open global registration.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'Modern extension for digital products and media firms.',
  },
  {
    tld: '.eu',
    category: 'Country code',
    registrationMinor: 899,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 1099,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 999,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: true,
    requirementSummary: 'EURid requires registrant residency or establishment within the EU/EEA.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 40,
    description: 'Regional extension for businesses and citizens across the European Union.',
  },
  {
    tld: '.finance',
    category: 'Business & commerce',
    registrationMinor: 1999,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 4999,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 4599,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: false,
    requirementSummary: 'Open registration; high-security DNSSEC and lock recommended.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'Focused extension for fintech, advisory, and treasury platforms.',
  },
  {
    tld: '.global',
    category: 'Business & commerce',
    registrationMinor: 2499,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 6999,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 6499,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: false,
    requirementSummary: 'Open global registration.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'International brand namespace for multi-region organizations.',
  },
  {
    tld: '.group',
    category: 'Business & commerce',
    registrationMinor: 1299,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 2199,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 1999,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: false,
    requirementSummary: 'Open global registration.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'Suited for holding companies, collectives, and multi-brand groups.',
  },
  {
    tld: '.host',
    category: 'Technology',
    registrationMinor: 999,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 7499,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 6999,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: false,
    requirementSummary: 'Open registration.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'Infrastructure namespace for hosting providers and cloud endpoints.',
  },
  {
    tld: '.info',
    category: 'General',
    registrationMinor: 699,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 2199,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 1999,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: false,
    requirementSummary: 'Open global registration.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'Widely recognized extension for knowledge bases and information portals.',
  },
  {
    tld: '.io',
    category: 'Technology',
    registrationMinor: 3999,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 4999,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 4499,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: false,
    requirementSummary: 'Open global registration with standard contact verification.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'Popular extension among technology startups and SaaS platforms.',
  },
  {
    tld: '.me',
    category: 'Creative & personal',
    registrationMinor: 999,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 2199,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 1999,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: false,
    requirementSummary: 'Open global registration.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'Personal and brandable namespace for portfolios and short links.',
  },
  {
    tld: '.net',
    category: 'General',
    registrationMinor: 1399,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 1699,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 1399,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: false,
    requirementSummary: 'Open registration; standard ICANN transfer policy applies.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'Foundational internet extension ideal for networks and core services.',
  },
  {
    tld: '.org',
    category: 'General',
    registrationMinor: 1099,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 1499,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 1299,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: false,
    requirementSummary: 'Open registration; widely used by nonprofits and open-source projects.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'Trusted namespace for communities, foundations, and organizations.',
  },
  {
    tld: '.shop',
    category: 'Business & commerce',
    registrationMinor: 499,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 3499,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 3199,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: false,
    requirementSummary: 'Open global registration.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'E-commerce storefront extension for retail brands.',
  },
  {
    tld: '.site',
    category: 'General',
    registrationMinor: 399,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 2999,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 2699,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: false,
    requirementSummary: 'Open global registration.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'Flexible website extension for campaigns, landing pages, and projects.',
  },
  {
    tld: '.store',
    category: 'Business & commerce',
    registrationMinor: 599,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 4499,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 3999,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: false,
    requirementSummary: 'Open global registration.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'Dedicated retail extension for online merchants.',
  },
  {
    tld: '.tech',
    category: 'Technology',
    registrationMinor: 799,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 4999,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 4499,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: false,
    requirementSummary: 'Open global registration.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'Industry extension for software teams, hardware, and technical events.',
  },
  {
    tld: '.uk',
    category: 'Country code',
    registrationMinor: 899,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 1099,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 0,
    transferTerm: 'USD · IPS tag transfer',
    minYears: 1,
    hasSpecialRequirements: true,
    requirementSummary: 'Nominet requires a UK service address; transfers use IPS tag release.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 60,
    description: 'Short national extension for the United Kingdom.',
  },
  {
    tld: '.xyz',
    category: 'General',
    registrationMinor: 399,
    registrationTerm: 'USD · 1 year',
    renewalMinor: 1499,
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 1399,
    transferTerm: 'USD · +1 year',
    minYears: 1,
    hasSpecialRequirements: false,
    requirementSummary: 'Open global registration.',
    dnssecSupported: true,
    graceDays: 30,
    redemptionDays: 30,
    description: 'Modern, versatile namespace across industries and web projects.',
  },
];

const SORTED_BY_SUFFIX_LEN = [...EXTENSIONS_CATALOG].sort((a, b) => b.tld.length - a.tld.length);

/**
 * Resolves the longest matching suffix policy (e.g., .co.uk before .uk).
 */
export function findTldPolicy(domainName: string): DomainExtension | undefined {
  const clean = domainName.trim().toLowerCase();
  return SORTED_BY_SUFFIX_LEN.find((ext) => clean === ext.tld || clean.endsWith(ext.tld));
}

export function formatMoneyMinor(amountMinor: number, currency = 'USD'): string {
  const value = (amountMinor / 100).toFixed(2);
  if (currency === 'USD') return `$${value}`;
  return `${value} ${currency}`;
}
