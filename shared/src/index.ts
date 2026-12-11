import { z } from 'zod';

/** Most domains one checkout / one card authorization can cover. */
export const MAX_CHECKOUT_ITEMS = 50;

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

const PERSON_NAME_REGEX = /^[\p{L}\p{M}]+(?:[ '\-.\u2019][\p{L}\p{M}]+)*\.?$/u;

function personNameSchema(label: string, max = 80) {
  return z
    .string()
    .trim()
    .min(1, `Enter your ${label}`)
    .max(max, `${label} must be ${max} characters or fewer`)
    .regex(PERSON_NAME_REGEX, `Enter a valid ${label} (letters only, no numbers or symbols)`);
}

export const SignupIdentitySchema = z.object({
  firstName: personNameSchema('first name', 80),
  lastName: personNameSchema('last name', 80),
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

export interface PostalCodeSpec {
  /** Minimum character length (including any separator). */
  min: number;
  /** Maximum character length (including any separator). */
  max: number;
  /** Digits only (no letters). */
  numericOnly: boolean;
  /** Characters allowed while typing. */
  allowedChars: RegExp;
  /** Full-string validation pattern (matched against trimmed uppercase value). */
  pattern: RegExp;
  /** Example shown in input placeholder. */
  placeholder: string;
  /** Human-readable format description for error messages. */
  formatHint: string;
  /** True for countries/territories without a mandatory postal code system. */
  optional?: boolean;
}

const DEFAULT_POSTAL_SPEC: PostalCodeSpec = {
  min: 2,
  max: 12,
  numericOnly: false,
  allowedChars: /[0-9A-Za-z\s-]/g,
  pattern: /^[0-9A-Za-z][0-9A-Za-z\s-]{0,10}[0-9A-Za-z]$/,
  placeholder: '10001',
  formatHint: '2–12 characters',
};

function digitsSpec(len: number, placeholder: string, pattern?: RegExp): PostalCodeSpec {
  return {
    min: len,
    max: len,
    numericOnly: true,
    allowedChars: /[0-9]/g,
    pattern: pattern ?? new RegExp(`^\\d{${len}}$`),
    placeholder,
    formatHint: `${len} digits`,
  };
}

function digitsRangeSpec(min: number, max: number, placeholder: string): PostalCodeSpec {
  return {
    min,
    max,
    numericOnly: true,
    allowedChars: /[0-9]/g,
    pattern: new RegExp(`^\\d{${min},${max}}$`),
    placeholder,
    formatHint: `${min}–${max} digits`,
  };
}

function optionalPostalSpec(placeholder = 'Optional'): PostalCodeSpec {
  return {
    min: 0,
    max: 12,
    numericOnly: false,
    allowedChars: /[0-9A-Za-z\s-]/g,
    pattern: /^([0-9A-Za-z\s-]{2,12})?$/,
    placeholder,
    formatHint: 'optional',
    optional: true,
  };
}

/**
 * Country-specific postal code formats (ISO 3166-1 alpha-2) derived from CLDR / UPU standards.
 */
export const COUNTRY_POSTAL_SPECS: Record<string, PostalCodeSpec> = {
  US: {
    min: 5,
    max: 10,
    numericOnly: false,
    allowedChars: /[0-9-]/g,
    pattern: /^\d{5}(-\d{4})?$/,
    placeholder: '78701',
    formatHint: '5 digits (or 12345-6789)',
  },
  CA: {
    min: 6,
    max: 7,
    numericOnly: false,
    allowedChars: /[0-9A-Za-z\s]/g,
    pattern: /^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z]\s?\d[ABCEGHJ-NPRSTV-Z]\d$/,
    placeholder: 'K1A 0B1',
    formatHint: '6 characters (e.g. K1A 0B1)',
  },
  MX: digitsSpec(5, '01000'),
  GB: {
    min: 5,
    max: 8,
    numericOnly: false,
    allowedChars: /[0-9A-Za-z\s]/g,
    pattern: /^(GIR\s?0AA|[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2})$/,
    placeholder: 'SW1A 1AA',
    formatHint: 'UK postcode (e.g. SW1A 1AA)',
  },
  IE: {
    min: 7,
    max: 8,
    numericOnly: false,
    allowedChars: /[0-9A-Za-z\s]/g,
    pattern: /^[AC-FHKNPRTV-Y]\d{2}\s?[0-9AC-FHKNPRTV-Y]{4}$|^[D]6W\s?[0-9AC-FHKNPRTV-Y]{4}$/,
    placeholder: 'D02 X285',
    formatHint: 'Eircode (e.g. D02 X285)',
  },
  DE: digitsSpec(5, '10115'),
  FR: digitsSpec(5, '75001'),
  ES: digitsSpec(5, '28001'),
  IT: digitsSpec(5, '00118'),
  NL: {
    min: 6,
    max: 7,
    numericOnly: false,
    allowedChars: /[0-9A-Za-z\s]/g,
    pattern: /^\d{4}\s?[A-Z]{2}$/,
    placeholder: '1012 JS',
    formatHint: '4 digits + 2 letters (e.g. 1012 JS)',
  },
  BE: digitsSpec(4, '1000'),
  CH: digitsSpec(4, '8001'),
  AT: digitsSpec(4, '1010'),
  DK: digitsSpec(4, '1050'),
  NO: digitsSpec(4, '0150'),
  SE: {
    min: 5,
    max: 6,
    numericOnly: false,
    allowedChars: /[0-9\s]/g,
    pattern: /^\d{3}\s?\d{2}$/,
    placeholder: '111 22',
    formatHint: '5 digits (e.g. 111 22)',
  },
  FI: digitsSpec(5, '00100'),
  PL: {
    min: 5,
    max: 6,
    numericOnly: false,
    allowedChars: /[0-9-]/g,
    pattern: /^\d{2}-\d{3}$|^\d{5}$/,
    placeholder: '00-001',
    formatHint: '5 digits (e.g. 00-001)',
  },
  PT: {
    min: 7,
    max: 8,
    numericOnly: false,
    allowedChars: /[0-9-]/g,
    pattern: /^\d{4}-\d{3}$|^\d{7}$/,
    placeholder: '1000-001',
    formatHint: '7 digits (e.g. 1000-001)',
  },
  CZ: {
    min: 5,
    max: 6,
    numericOnly: false,
    allowedChars: /[0-9\s]/g,
    pattern: /^\d{3}\s?\d{2}$/,
    placeholder: '110 00',
    formatHint: '5 digits (e.g. 110 00)',
  },
  SK: {
    min: 5,
    max: 6,
    numericOnly: false,
    allowedChars: /[0-9\s]/g,
    pattern: /^\d{3}\s?\d{2}$/,
    placeholder: '811 01',
    formatHint: '5 digits (e.g. 811 01)',
  },
  GR: {
    min: 5,
    max: 6,
    numericOnly: false,
    allowedChars: /[0-9\s]/g,
    pattern: /^\d{3}\s?\d{2}$/,
    placeholder: '105 57',
    formatHint: '5 digits (e.g. 105 57)',
  },
  HU: digitsSpec(4, '1011'),
  RO: digitsSpec(6, '010011'),
  BG: digitsSpec(4, '1000'),
  HR: digitsSpec(5, '10000'),
  SI: digitsSpec(4, '1000'),
  EE: digitsSpec(5, '10111'),
  LV: {
    min: 4,
    max: 7,
    numericOnly: false,
    allowedChars: /[0-9A-Za-z-]/g,
    pattern: /^(LV-)?\d{4}$/,
    placeholder: '1010',
    formatHint: '4 digits (e.g. LV-1010)',
  },
  LT: {
    min: 5,
    max: 8,
    numericOnly: false,
    allowedChars: /[0-9A-Za-z-]/g,
    pattern: /^(LT-)?\d{5}$/,
    placeholder: '01100',
    formatHint: '5 digits (e.g. 01100)',
  },
  LU: digitsSpec(4, '1111'),
  IS: digitsSpec(3, '101'),
  CY: digitsSpec(4, '1010'),
  MT: {
    min: 7,
    max: 8,
    numericOnly: false,
    allowedChars: /[0-9A-Za-z\s]/g,
    pattern: /^[A-Z]{3}\s?\d{4}$/,
    placeholder: 'VLT 1117',
    formatHint: '3 letters + 4 digits (e.g. VLT 1117)',
  },
  UA: digitsSpec(5, '01001'),
  BY: digitsSpec(6, '220004'),
  RS: digitsSpec(5, '11000'),
  BA: digitsSpec(5, '71000'),
  MK: digitsSpec(4, '1000'),
  ME: digitsSpec(5, '81000'),
  AL: digitsSpec(4, '1001'),
  MD: {
    min: 4,
    max: 7,
    numericOnly: false,
    allowedChars: /[0-9A-Za-z-]/g,
    pattern: /^(MD-)?\d{4}$/,
    placeholder: '2001',
    formatHint: '4 digits',
  },
  AD: {
    min: 5,
    max: 5,
    numericOnly: false,
    allowedChars: /[0-9A-Za-z]/g,
    pattern: /^AD\d{3}$/,
    placeholder: 'AD500',
    formatHint: 'AD + 3 digits',
  },
  MC: digitsSpec(5, '98000'),
  LI: digitsSpec(4, '9490'),
  SM: digitsSpec(5, '47890'),
  VA: digitsSpec(5, '00120'),
  TR: digitsSpec(5, '06100'),
  RU: digitsSpec(6, '101000'),
  IN: digitsSpec(6, '500001', /^[1-9]\d{5}$/),
  SG: digitsSpec(6, '018956'),
  JP: {
    min: 7,
    max: 8,
    numericOnly: false,
    allowedChars: /[0-9-]/g,
    pattern: /^\d{3}-\d{4}$|^\d{7}$/,
    placeholder: '100-0001',
    formatHint: '7 digits (e.g. 100-0001)',
  },
  KR: digitsSpec(5, '03000'),
  CN: digitsSpec(6, '100000'),
  TW: digitsRangeSpec(3, 6, '100'),
  AU: digitsSpec(4, '2000'),
  NZ: digitsSpec(4, '6011'),
  ID: digitsSpec(5, '10110'),
  MY: digitsSpec(5, '50000'),
  TH: digitsSpec(5, '10100'),
  PH: digitsSpec(4, '1000'),
  VN: digitsRangeSpec(5, 6, '100000'),
  PK: digitsSpec(5, '44000'),
  BD: digitsSpec(4, '1000'),
  LK: digitsSpec(5, '00100'),
  NP: digitsSpec(5, '44600'),
  KH: digitsRangeSpec(5, 6, '12000'),
  MM: digitsSpec(5, '11181'),
  LA: digitsSpec(5, '01000'),
  MN: digitsSpec(5, '14200'),
  KZ: digitsSpec(6, '010000'),
  UZ: digitsSpec(6, '100000'),
  AZ: {
    min: 4,
    max: 7,
    numericOnly: false,
    allowedChars: /[0-9A-Za-z\s-]/g,
    pattern: /^(AZ\s?)?\d{4}$/,
    placeholder: 'AZ1000',
    formatHint: '4 digits (e.g. AZ1000)',
  },
  GE: digitsSpec(4, '0100'),
  AM: digitsSpec(4, '0010'),
  KG: digitsSpec(6, '720000'),
  TJ: digitsSpec(6, '734000'),
  TM: digitsSpec(6, '744000'),
  AF: digitsSpec(4, '1001'),
  MV: digitsSpec(5, '20026'),
  BT: digitsSpec(5, '11001'),
  BN: {
    min: 6,
    max: 6,
    numericOnly: false,
    allowedChars: /[0-9A-Za-z]/g,
    pattern: /^[A-Z]{2}\d{4}$/,
    placeholder: 'BB3713',
    formatHint: '2 letters + 4 digits (e.g. BB3713)',
  },
  IL: digitsRangeSpec(5, 7, '6100001'),
  SA: digitsSpec(5, '11564'),
  JO: digitsSpec(5, '11118'),
  LB: {
    min: 4,
    max: 9,
    numericOnly: false,
    allowedChars: /[0-9\s]/g,
    pattern: /^\d{4}(\s?\d{4})?$/,
    placeholder: '1107 2020',
    formatHint: '4 or 8 digits',
  },
  KW: digitsSpec(5, '13001'),
  OM: digitsSpec(3, '100'),
  BH: digitsRangeSpec(3, 4, '317'),
  IQ: digitsSpec(5, '10001'),
  IR: {
    min: 10,
    max: 11,
    numericOnly: false,
    allowedChars: /[0-9-]/g,
    pattern: /^\d{5}-?\d{5}$/,
    placeholder: '11369-11111',
    formatHint: '10 digits',
  },
  PS: digitsSpec(3, '100'),
  BR: {
    min: 8,
    max: 9,
    numericOnly: false,
    allowedChars: /[0-9-]/g,
    pattern: /^\d{5}-?\d{3}$/,
    placeholder: '01001-000',
    formatHint: '8 digits (e.g. 01001-000)',
  },
  AR: {
    min: 4,
    max: 8,
    numericOnly: false,
    allowedChars: /[0-9A-Za-z]/g,
    pattern: /^([A-Z]\d{4}[A-Z]{3}|\d{4})$/,
    placeholder: 'C1001AAA',
    formatHint: '4 digits or CPA (e.g. C1001AAA)',
  },
  CL: digitsSpec(7, '8320000'),
  CO: digitsSpec(6, '110111'),
  PE: digitsSpec(5, '15001'),
  EC: digitsSpec(6, '170150'),
  VE: digitsSpec(4, '1010'),
  UY: digitsSpec(5, '11000'),
  PY: digitsRangeSpec(4, 6, '1209'),
  BO: digitsSpec(4, '0000'),
  CR: digitsSpec(5, '10101'),
  GT: digitsSpec(5, '01001'),
  HN: digitsSpec(5, '11101'),
  SV: digitsSpec(4, '1101'),
  NI: digitsSpec(5, '11001'),
  CU: digitsSpec(5, '10400'),
  DO: digitsSpec(5, '10101'),
  HT: digitsSpec(4, '6110'),
  BB: {
    min: 7,
    max: 7,
    numericOnly: false,
    allowedChars: /[0-9A-Za-z]/g,
    pattern: /^BB\d{5}$/,
    placeholder: 'BB11000',
    formatHint: 'BB + 5 digits',
  },
  JM: digitsSpec(2, '01'),
  ZA: digitsSpec(4, '0001'),
  NG: digitsSpec(6, '100001'),
  KE: digitsSpec(5, '00100'),
  EG: digitsSpec(5, '11511'),
  MA: digitsSpec(5, '10000'),
  TN: digitsSpec(4, '1000'),
  DZ: digitsSpec(5, '16000'),
  ET: digitsSpec(4, '1000'),
  TZ: digitsSpec(5, '11101'),
  ZM: digitsSpec(5, '10101'),
  MZ: digitsSpec(4, '1100'),
  MG: digitsSpec(3, '101'),
  MU: digitsSpec(5, '11101'),
  SN: digitsSpec(5, '12500'),
  SD: digitsSpec(5, '11111'),
  NA: digitsSpec(5, '10001'),
  LS: digitsSpec(3, '100'),
  SZ: {
    min: 4,
    max: 4,
    numericOnly: false,
    allowedChars: /[0-9A-Za-z]/g,
    pattern: /^[A-Z]\d{3}$/,
    placeholder: 'H100',
    formatHint: '1 letter + 3 digits',
  },
  NE: digitsSpec(4, '8001'),
  GN: digitsSpec(3, '001'),
  GW: digitsSpec(4, '1000'),
  CV: digitsSpec(4, '7600'),
  LR: digitsSpec(4, '1000'),
  AE: optionalPostalSpec('Optional (e.g. 00000)'),
  HK: optionalPostalSpec('Optional'),
  QA: optionalPostalSpec('Optional'),
  PA: optionalPostalSpec('Optional'),
  BS: optionalPostalSpec('Optional'),
  AG: optionalPostalSpec('Optional'),
  BZ: optionalPostalSpec('Optional'),
  BJ: optionalPostalSpec('Optional'),
  BW: optionalPostalSpec('Optional'),
  BF: optionalPostalSpec('Optional'),
  BI: optionalPostalSpec('Optional'),
  CM: optionalPostalSpec('Optional'),
  CF: optionalPostalSpec('Optional'),
  TD: optionalPostalSpec('Optional'),
  KM: optionalPostalSpec('Optional'),
  CG: optionalPostalSpec('Optional'),
  CD: optionalPostalSpec('Optional'),
  CI: optionalPostalSpec('Optional'),
  DJ: optionalPostalSpec('Optional'),
  DM: optionalPostalSpec('Optional'),
  GQ: optionalPostalSpec('Optional'),
  ER: optionalPostalSpec('Optional'),
  FJ: optionalPostalSpec('Optional'),
  GA: optionalPostalSpec('Optional'),
  GM: optionalPostalSpec('Optional'),
  GH: optionalPostalSpec('Optional'),
  GD: optionalPostalSpec('Optional'),
  GY: optionalPostalSpec('Optional'),
  KI: optionalPostalSpec('Optional'),
  KP: optionalPostalSpec('Optional'),
  LY: optionalPostalSpec('Optional'),
  MW: optionalPostalSpec('Optional'),
  ML: optionalPostalSpec('Optional'),
  MR: optionalPostalSpec('Optional'),
  NR: optionalPostalSpec('Optional'),
  PW: optionalPostalSpec('Optional'),
  RW: optionalPostalSpec('Optional'),
  KN: optionalPostalSpec('Optional'),
  LC: optionalPostalSpec('Optional'),
  ST: optionalPostalSpec('Optional'),
  SC: optionalPostalSpec('Optional'),
  SL: optionalPostalSpec('Optional'),
  SB: optionalPostalSpec('Optional'),
  SO: optionalPostalSpec('Optional'),
  SR: optionalPostalSpec('Optional'),
  SY: optionalPostalSpec('Optional'),
  TG: optionalPostalSpec('Optional'),
  TO: optionalPostalSpec('Optional'),
  TT: optionalPostalSpec('Optional'),
  TV: optionalPostalSpec('Optional'),
  UG: optionalPostalSpec('Optional'),
  VU: optionalPostalSpec('Optional'),
  YE: optionalPostalSpec('Optional'),
  ZW: optionalPostalSpec('Optional'),
  AO: optionalPostalSpec('Optional'),
  TL: optionalPostalSpec('Optional'),
  SS: optionalPostalSpec('Optional'),
  PG: digitsSpec(3, '111'),
  WS: {
    min: 6,
    max: 6,
    numericOnly: false,
    allowedChars: /[0-9A-Za-z]/g,
    pattern: /^WS\d{4}$/,
    placeholder: 'WS1000',
    formatHint: 'WS + 4 digits',
  },
  VC: {
    min: 6,
    max: 6,
    numericOnly: false,
    allowedChars: /[0-9A-Za-z]/g,
    pattern: /^VC\d{4}$/,
    placeholder: 'VC0100',
    formatHint: 'VC + 4 digits',
  },
  FM: digitsSpec(5, '96941'),
  MH: digitsSpec(5, '96960'),
};

export function getPostalCodeSpec(countryCode?: string): PostalCodeSpec {
  if (!countryCode) return DEFAULT_POSTAL_SPEC;
  return COUNTRY_POSTAL_SPECS[countryCode.toUpperCase()] ?? DEFAULT_POSTAL_SPEC;
}

/**
 * Filters disallowed characters and enforces the selected country's max postal code length.
 */
export function trimPostalCodeToCountry(raw: string, countryCode?: string): string {
  const spec = getPostalCodeSpec(countryCode);
  const matches = raw.match(spec.allowedChars);
  const cleaned = matches ? matches.join('') : '';
  const normalized = spec.numericOnly ? cleaned : cleaned.toUpperCase();
  return normalized.slice(0, spec.max);
}

/**
 * Validates a postal code against the selected country's format and length rules.
 * Returns null when valid, or a user-facing error message when invalid.
 */
export function validatePostalCode(postalCode: string, countryCode?: string): string | null {
  const spec = getPostalCodeSpec(countryCode);
  const trimmed = postalCode.trim().toUpperCase();

  if (!trimmed) {
    return spec.optional ? null : 'Enter postal code';
  }

  if (trimmed.length < spec.min || trimmed.length > spec.max || !spec.pattern.test(trimmed)) {
    return `Enter a valid postal code (${spec.formatHint})`;
  }

  return null;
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
    city: z.string().trim().min(1, 'Select or enter your city').max(80),
    stateRegion: z.string().trim().min(1, 'Select or enter state or region').max(80),
    postalCode: z.string().trim().max(24),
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
    const postalError = validatePostalCode(val.postalCode, val.country);
    if (postalError) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['postalCode'],
        message: postalError,
      });
    }
  });

export type SignupProfileInput = z.infer<typeof SignupProfileSchema>;

export const UpdateProfileSchema = z
  .object({
    firstName: personNameSchema('first name', 60),
    lastName: personNameSchema('last name', 60),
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
    city: z.string().trim().min(1, 'Select or enter your city').max(80),
    stateRegion: z.string().trim().min(1, 'Select or enter state or region').max(80),
    postalCode: z.string().trim().max(24),
    secondaryPhone: z
      .string()
      .trim()
      .max(32, 'Secondary phone number is too long')
      .regex(/^(|\+?[0-9\s()-]{6,25})$/, 'Enter a valid secondary phone number')
      .optional(),
    defaultCurrency: z.enum(['USD', 'EUR', 'GBP', 'INR', 'CAD', 'AUD']).optional(),
    taxId: z.string().trim().max(32).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.taxId) {
      const taxIdError = validateTaxId(val.taxId, val.country);
      if (taxIdError) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['taxId'], message: taxIdError });
    }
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
    const postalError = validatePostalCode(val.postalCode, val.country);
    if (postalError) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['postalCode'],
        message: postalError,
      });
    }
  });

export type UpdateProfileInput = z.infer<typeof UpdateProfileSchema>;

export const ChangePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password'),
    newPassword: PasswordRuleSchema,
    confirmPassword: z.string().min(1, 'Confirm your new password'),
  })
  .refine((val) => val.newPassword !== val.currentPassword, {
    path: ['newPassword'],
    message: 'New password must not match your current password',
  })
  .refine((val) => val.newPassword === val.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  });

export type ChangePasswordInput = z.infer<typeof ChangePasswordSchema>;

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
  customerId?: string;
  email: string;
  displayName: string;
  username?: string;
  firstName?: string;
  lastName?: string;
  accountType?: 'personal' | 'business';
  companyName?: string;
  /** VAT / GST / business tax ID, normalized (business accounts only). */
  taxId?: string;
  country?: string;
  phone?: string;
  secondaryPhone?: string;
  defaultCurrency?: string;
  addressLine1?: string;
  city?: string;
  stateRegion?: string;
  postalCode?: string;
  emailVerified: boolean;
  onboardingCompleted: boolean;
  twoFactorEnabled: boolean;
  twoFactorMethod?: 'authenticator' | 'sms';
  totpConfigured?: boolean;
  passwordUpdatedAt?: string;
  role?: 'customer' | 'admin';
  isFirstLogin?: boolean;
  authProvider: 'zoiko-id-stub' | 'zoiko-id-oidc' | 'google' | 'github';
}

export const VerifyTwoFactorLoginSchema = z.object({
  challengeToken: z.string().min(16),
  code: z.string().regex(/^\d{6}$/, 'Enter a 6-digit authenticator code'),
});
export type VerifyTwoFactorLoginInput = z.infer<typeof VerifyTwoFactorLoginSchema>;

export const EnableTotpSchema = z.object({
  secret: z.string().min(16).max(128),
  code: z.string().regex(/^\d{6}$/, 'Enter a 6-digit authenticator code'),
});
export type EnableTotpInput = z.infer<typeof EnableTotpSchema>;

export const DisableTotpSchema = z.object({
  code: z.string().regex(/^\d{6}$/, 'Enter a 6-digit authenticator code'),
});
export type DisableTotpInput = z.infer<typeof DisableTotpSchema>;

export const UpdateUsernameSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, 'Username must be at least 3 characters')
    .max(32, 'Username cannot exceed 32 characters')
    .regex(/^[a-zA-Z0-9._-]+$/, 'Use letters, numbers, dots, underscores, or hyphens only'),
});
export type UpdateUsernameInput = z.infer<typeof UpdateUsernameSchema>;

export type SocialProvider = 'google' | 'github';

export const LinkSocialAccountSchema = z.object({
  provider: z.enum(['google', 'github']),
  providerEmail: z.string().trim().email('Enter a valid email address'),
  displayName: z.string().trim().max(80).optional(),
});
export type LinkSocialAccountInput = z.infer<typeof LinkSocialAccountSchema>;

export interface OAuthConnectionDto {
  connectionId: string;
  provider: SocialProvider;
  providerEmail: string;
  displayName?: string | null;
  connectedAt: string;
  lastUsedAt?: string | null;
}

export type StepUpMethod = 'email_otp' | 'totp';

export const VerifyStepUpSchema = z.object({
  method: z.enum(['email_otp', 'totp']),
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit verification code'),
});
export type VerifyStepUpInput = z.infer<typeof VerifyStepUpSchema>;

export interface StepUpStatusDto {
  verified: boolean;
  expiresAt?: string | null;
  availableMethods: StepUpMethod[];
}

export interface AuthSessionResponse {
  authenticated: boolean;
  user: AuthUser | null;
}

export interface AuthSessionDeviceDto {
  sessionId: string;
  deviceName: string;
  ipAddress?: string | null;
  location?: string | null;
  createdAt: string;
  expiresAt: string;
  current: boolean;
}

export const CreateSupportTicketSchema = z.object({
  category: z.enum(['domains', 'billing', 'dns', 'transfers', 'security', 'abuse', 'other']),
  domainName: z.string().trim().max(253).optional(),
  subject: z.string().trim().min(4, 'Enter a short subject (4+ characters)').max(160),
  message: z.string().trim().min(10, 'Describe your issue (10+ characters)').max(4000),
});

export type CreateSupportTicketInput = z.infer<typeof CreateSupportTicketSchema>;

export interface SupportTicketDto {
  ticketId: string;
  reference: string;
  category: string;
  domainName?: string | null;
  subject: string;
  message: string;
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED';
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Public abuse reports (ICANN RAA 3.18): no account needed.
// ---------------------------------------------------------------------------

export const ABUSE_CATEGORIES = {
  phishing: 'Phishing',
  malware: 'Malware or malicious code',
  spam: 'Spam',
  fraud: 'Fraud or scam',
  botnet: 'Botnet command and control',
  trademark: 'Trademark or copyright infringement',
  illegal_content: 'Other illegal content',
  other: 'Something else',
} as const;
export type AbuseCategory = keyof typeof ABUSE_CATEGORIES;

export const CreateAbuseReportSchema = z.object({
  domainName: z
    .string()
    .trim()
    .toLowerCase()
    .max(253)
    .regex(/^(?=.{1,253}$)([a-z0-9-]{1,63}\.)+[a-z0-9-]{2,63}$/, 'Enter a domain name, like example.com'),
  category: z.enum(Object.keys(ABUSE_CATEGORIES) as [AbuseCategory, ...AbuseCategory[]]),
  description: z.string().trim().min(20, 'Describe the abuse (20+ characters)').max(5000),
  evidenceUrls: z
    .array(z.string().trim().url('Each evidence link must be a full URL').max(2000))
    .max(10)
    .default([]),
  reporterName: z.string().trim().max(120).optional(),
  reporterEmail: z.string().trim().email('Enter a valid email address').max(254),
  reporterType: z.enum(['public', 'law_enforcement']).default('public'),
  /** Honeypot: real people leave this empty. */
  website: z.string().max(500).optional(),
});
export type CreateAbuseReportInput = z.infer<typeof CreateAbuseReportSchema>;

export type AbuseReportStatus = 'OPEN' | 'IN_PROGRESS' | 'ACTIONED' | 'REJECTED';

export interface AbuseReportDto {
  reportId: string;
  reference: string;
  category: AbuseCategory;
  domainName: string;
  evidenceUrls: string[];
  description: string;
  reporterName: string | null;
  reporterEmail: string;
  reporterType: 'public' | 'law_enforcement';
  domainManaged: boolean;
  status: AbuseReportStatus;
  adminNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EmailPreferencesDto {
  mandatorySecurityAndBilling: true;
  domainRegistrationOn: boolean;
  dnsAndSslAlertsOn: boolean;
  productUpdatesOn: boolean;
  loginAlertsOn?: boolean;
  updatedAt: string;
}

export interface EmailDeliveryHistoryItemDto {
  deliveryId: string;
  recipient: string;
  eventKey: string;
  subject: string;
  status: 'SENT' | 'SKIPPED_OPT_OUT' | 'DEV_NOOP' | 'FAILED';
  createdAt: string;
}

/** What an unsubscribe link turns off. Security, billing and legal notices are always sent. */
export type UnsubscribeCategory = 'domain' | 'dns' | 'product' | 'all';

export const UNSUBSCRIBE_CATEGORY_LABELS: Record<UnsubscribeCategory, string> = {
  domain: 'domain registration confirmations',
  dns: 'DNS & SSL change alerts',
  product: 'product updates and offers',
  all: 'all optional emails',
};

export const UpdateEmailPreferencesSchema = z.object({
  domainRegistrationOn: z.boolean(),
  dnsAndSslAlertsOn: z.boolean(),
  productUpdatesOn: z.boolean(),
  loginAlertsOn: z.boolean().optional(),
});
export type UpdateEmailPreferencesInput = z.infer<typeof UpdateEmailPreferencesSchema>;

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance?: string;
}

// ---------------------------------------------------------------- Add-on services

export const ADDON_KEYS = ['whois_privacy'] as const;
export type AddonKey = (typeof ADDON_KEYS)[number];
export type AddonCategory = 'PRIVACY';
export const AddonKeySchema = z.enum(ADDON_KEYS);

/** Optional add-ons chosen for one domain. Duplicates are rejected; empty means "no add-ons". */
export const SelectedAddonsSchema = z
  .array(AddonKeySchema)
  .max(ADDON_KEYS.length)
  .refine((keys) => new Set(keys).size === keys.length, 'Each add-on can be selected once');
export type SelectedAddons = z.infer<typeof SelectedAddonsSchema>;

/** Public catalog entry: retail price only (wholesale and commission stay server-side). */
export interface AddonCatalogItemDto {
  addonKey: AddonKey;
  displayName: string;
  description: string;
  category: AddonCategory;
  retailMinor: number;
  currency: string;
}

/** Admin view of an add-on pricing rule, with the computed retail price and margin. */
export interface AddonPricingRuleDto {
  addonKey: AddonKey;
  displayName: string;
  description: string;
  category: AddonCategory;
  wholesaleMinor: number;
  commissionBps: number;
  minMarginMinor: number;
  roundingMode: PricingRoundingMode;
  currency: string;
  active: boolean;
  retailMinor: number;
  marginMinor: number;
  updatedAt: string;
}

export const UpdateAddonPricingRuleSchema = z.object({
  wholesaleMinor: z.number().int().min(0).max(10_000_000).optional(),
  commissionBps: z.number().int().min(0, 'Commission cannot be negative').max(50000, 'Max 500%'),
  minMarginMinor: z.number().int().min(0).max(1_000_000).default(0),
  roundingMode: z.enum(['EXACT', 'CEIL_99']).default('EXACT'),
  active: z.boolean().default(true),
});
export type UpdateAddonPricingRuleInput = z.infer<typeof UpdateAddonPricingRuleSchema>;

/** Add-ons that cannot be used with a domain (e.g. WHOIS privacy on a registry that forbids it). */
export interface AddonAvailabilityDto {
  domainName: string;
  /** Domain ending without the leading dot, e.g. "us". */
  tld: string;
  unavailable: Array<{ addonKey: AddonKey; reason: string }>;
}

/** Price-locked add-on line inside a quote. */
export interface QuoteAddonLineDto {
  addonKey: AddonKey;
  displayName: string;
  category: AddonCategory;
  wholesaleMinor: number;
  retailMinor: number;
}

export const UpdateQuoteAddonsSchema = z.object({
  selectedAddons: SelectedAddonsSchema,
});
export type UpdateQuoteAddonsInput = z.infer<typeof UpdateQuoteAddonsSchema>;

export type OrderAddonStatus = 'PENDING' | 'PENDING_VALIDATION' | 'ACTIVE' | 'FAILED' | 'CANCELED';

export interface OrderAddonDto {
  orderAddonId: string;
  orderId: string;
  domainId: string | null;
  domainName: string;
  addonKey: AddonKey;
  displayName: string;
  category: AddonCategory;
  status: OrderAddonStatus;
  retailMinor: number;
  currency: string;
  failureReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface QuoteDto {
  quoteId: string;
  tenantId: string;
  domainName: string;
  displayName: string;
  tld: string;
  /** ADDON: add-on services only, for a domain the customer already owns. */
  operation: 'REGISTER' | 'RENEW' | 'ADDON' | 'TRANSFER';
  years: number;
  unitPriceMinor: number;
  renewalMinor: number;
  /** Domain subtotal + add-ons; this is the amount authorized on the card. */
  totalMinor: number;
  addons: QuoteAddonLineDto[];
  addonsTotalMinor: number;
  wholesaleUnitMinor?: number | null;
  commissionBps?: number | null;
  currency: string;
  premium: boolean;
  sponsorId: string;
  expiresAt: string;
  consumedAt: string | null;
  createdAt: string;
  /** First-year intro price, when the TLD has an offer the customer qualifies for. */
  intro?: QuoteIntroDto | null;
  /** Registry eligibility answers (.us / .ca / .eu), set in the cart before payment. */
  registryData?: RegistryData | null;
}

/**
 * Intro offer on a quote. `applied` is true when the term is long enough and the first
 * year is charged at `firstYearMinor`; otherwise `requiredYears` tells the cart how many
 * years unlock it. Renewals are always at `renewalMinor`.
 */
export interface QuoteIntroDto {
  applied: boolean;
  firstYearMinor: number;
  requiredYears: number;
  savingsMinor: number;
}

export interface IntroOfferDto {
  tld: string;
  firstYearMinor: number;
  currency: string;
  /** Smallest term the admin wants; the system may require more to stay above cost. */
  minYears: number;
  newCustomersOnly: boolean;
  startsAt: string | null;
  endsAt: string | null;
  active: boolean;
  updatedBy: string | null;
  updatedAt: string;
}

export const UpsertIntroOfferSchema = z.object({
  firstYearMinor: z.number().int().min(0).max(1_000_000),
  currency: z.string().regex(/^[A-Z]{3}$/).default('USD'),
  minYears: z.number().int().min(1).max(10).default(1),
  newCustomersOnly: z.boolean().default(true),
  startsAt: z.string().datetime().nullable().default(null),
  endsAt: z.string().datetime().nullable().default(null),
  active: z.boolean().default(true),
});

export type UpsertIntroOfferInput = z.infer<typeof UpsertIntroOfferSchema>;

export type OrderPaymentState = 'AUTHORIZED' | 'CAPTURED' | 'FAILED' | 'VOIDED' | 'REFUNDED';
export type OrderFulfillmentState = 'PENDING' | 'CONFIRMED' | 'FAILED' | 'UNKNOWN';

export interface OrderDto {
  orderId: string;
  tenantId: string;
  quoteId: string;
  domainName: string;
  years: number;
  /** Domain subtotal + add-ons as quoted (minus any coupon discount). */
  totalMinor: number;
  addonsTotalMinor: number;
  couponCode?: string | null;
  discountMinor?: number;
  /** Tax charged on top of totalMinor (VAT/GST/sales tax). The card is charged totalMinor + taxMinor. */
  taxMinor?: number;
  /** Tax breakdown, customer tax ID and reverse-charge flag at the time of sale (for invoices). */
  tax?: OrderTaxDto | null;
  wholesaleTotalMinor?: number | null;
  commissionBps?: number | null;
  currency: string;
  autoRenew: boolean;
  paymentState: OrderPaymentState;
  fulfillmentState: OrderFulfillmentState;
  operationId: string | null;
  domainId: string | null;
  /** What was bought (from the order's quote). */
  orderType?: 'REGISTER' | 'RENEW' | 'ADDON' | 'TRANSFER';
  stripePaymentIntentId?: string | null;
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
  operation: z.enum(['REGISTER', 'RENEW', 'ADDON', 'TRANSFER']).default('REGISTER'),
  years: z.number().int().min(1).max(10).default(1),
  selectedAddons: SelectedAddonsSchema.optional(),
});

export type CreateQuoteRequest = z.infer<typeof CreateQuoteRequestSchema>;

export const CreateOrderRequestSchema = z.object({
  quoteId: z.string().uuid('Invalid quote identifier'),
  acceptedTerms: z.literal(true, {
    error: 'Accept the registration agreement and renewal terms to continue',
  }),
  autoRenew: z.boolean().default(false),
  paymentIntentId: z.string().min(1).optional(),
  /** Optional confirmation of the add-ons the customer saw; must match the quote. */
  selectedAddons: SelectedAddonsSchema.optional(),
  couponCode: z.string().trim().min(3).max(32).optional(),
  couponCodes: z.array(z.string().trim().min(3).max(32)).max(10).optional(),
  /** EPP authorization code; required for TRANSFER quotes. Sent to the registrar, never stored. */
  authCode: z.string().trim().min(4, 'EPP / Authorization code is required').max(128).optional(),
});

export type CreateOrderRequest = z.infer<typeof CreateOrderRequestSchema>;

export const CreatePaymentIntentRequestSchema = z.object({
  quoteIds: z.array(z.string().uuid('Invalid quote identifier')).min(1).max(MAX_CHECKOUT_ITEMS),
  savePaymentMethod: z.boolean().default(false),
  couponCode: z.string().trim().min(3).max(32).optional(),
  couponCodes: z.array(z.string().trim().min(3).max(32)).max(10).optional(),
});

export type CreatePaymentIntentRequest = z.infer<typeof CreatePaymentIntentRequestSchema>;

export const BatchCheckoutRequestSchema = z.object({
  items: z
    .array(
      z.object({
        quoteId: z.string().uuid('Invalid quote identifier'),
        autoRenew: z.boolean().default(false),
        selectedAddons: SelectedAddonsSchema.optional(),
        /** Required for TRANSFER quotes: EPP code from the current registrar. */
        authCode: z.string().trim().min(4).max(128).optional(),
      }),
    )
    .min(1)
    .max(MAX_CHECKOUT_ITEMS),
  /** Bulk job this checkout fulfils, so its per-domain record is updated. */
  bulkJobId: z.string().uuid().optional(),
  acceptedTerms: z.literal(true, {
    error: 'Accept the registration agreement and non-refundable terms to continue',
  }),
  paymentIntentId: z.string().min(1).optional(),
  couponCode: z.string().trim().min(3).max(32).optional(),
  couponCodes: z.array(z.string().trim().min(3).max(32)).max(10).optional(),
});

export type CouponDiscountType = 'PERCENT' | 'FIXED';

export interface CouponDto {
  couponId: string;
  code: string;
  discountType: CouponDiscountType;
  discountValue: number;
  currency: string | null;
  minOrderMinor: number;
  maxDiscountMinor: number | null;
  maxRedemptions: number | null;
  redemptionCount: number;
  expiresAt: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export const CreateCouponSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9_-]{3,32}$/, 'Code must be 3-32 letters, numbers, hyphens, or underscores'),
    discountType: z.enum(['PERCENT', 'FIXED']),
    discountValue: z.number().int().min(1),
    currency: z.string().trim().toUpperCase().length(3).optional(),
    minOrderMinor: z.number().int().min(0).default(0),
    maxDiscountMinor: z.number().int().min(1).nullable().optional(),
    maxRedemptions: z.number().int().min(1).nullable().optional(),
    expiresAt: z.string().datetime().nullable().optional(),
    active: z.boolean().default(true),
  })
  .refine((v) => (v.discountType === 'PERCENT' ? v.discountValue <= 100 : true), {
    message: 'Percentage discount cannot exceed 100%',
  });
export type CreateCouponInput = z.infer<typeof CreateCouponSchema>;

export const UpdateCouponSchema = z.object({
  active: z.boolean().optional(),
  maxDiscountMinor: z.number().int().min(1).nullable().optional(),
  maxRedemptions: z.number().int().min(1).nullable().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
});
export type UpdateCouponInput = z.infer<typeof UpdateCouponSchema>;

export const ValidateCouponRequestSchema = z
  .object({
    code: z.string().trim().min(3).max(32).optional(),
    codes: z.array(z.string().trim().min(3).max(32)).min(1).max(10).optional(),
    quoteIds: z.array(z.string().uuid('Invalid quote identifier')).min(1).max(20).optional(),
    totalMinor: z.number().int().min(0).optional(),
    currency: z.string().trim().toUpperCase().length(3).optional(),
  })
  .refine((v) => Boolean(v.code || (v.codes && v.codes.length > 0)), {
    message: 'Provide at least one coupon code',
  })
  .refine((v) => Boolean((v.quoteIds && v.quoteIds.length > 0) || v.totalMinor !== undefined), {
    message: 'Provide quoteIds or totalMinor',
  });
export type ValidateCouponRequest = z.infer<typeof ValidateCouponRequestSchema>;

export interface AppliedCouponLineDto {
  code: string;
  discountType: CouponDiscountType;
  discountValue: number;
  discountMinor: number;
}

export interface CouponValidationResultDto {
  valid: true;
  code: string;
  codes: string[];
  applied: AppliedCouponLineDto[];
  discountType: CouponDiscountType;
  discountValue: number;
  originalTotalMinor: number;
  discountMinor: number;
  finalTotalMinor: number;
  currency: string;
  /** The discount was reduced so the order still covers its costs (margin guard). */
  limitedByPriceFloor?: boolean;
}

export interface SiteTickerDto {
  enabled: boolean;
  message: string;
  messages: string[];
  expiresAt: string | null;
  updatedAt: string;
}

export const UpdateSiteTickerSchema = z
  .object({
    enabled: z.boolean(),
    message: z.string().trim().max(300).optional(),
    messages: z.array(z.string().trim().min(1).max(300)).max(20).optional(),
    expiresAt: z.string().datetime().nullable().optional(),
  })
  .refine(
    (v) => {
      if (!v.enabled) return true;
      const list = (v.messages ?? []).map((m) => m.trim()).filter(Boolean);
      return list.length > 0 || Boolean(v.message?.trim());
    },
    {
      message: 'Enter at least one ticker message before enabling it',
    },
  );
export type UpdateSiteTickerInput = z.infer<typeof UpdateSiteTickerSchema>;

export interface AdminReportRevenuePointDto {
  date: string;
  revenueMinor: number;
  wholesaleMinor: number;
  marginMinor: number;
  ordersCount: number;
}

export interface AdminReportTopTldDto {
  tld: string;
  domainCount: number;
  ordersCount: number;
  revenueMinor: number;
  marginMinor: number;
}

export interface AdminReportsDto {
  days: number;
  currency: string;
  summary: {
    totalRevenueMinor: number;
    totalWholesaleMinor: number;
    totalMarginMinor: number;
    capturedOrdersCount: number;
    refundedOrdersCount: number;
  };
  renewalStats: {
    activeDomains: number;
    expiredDomains: number;
    autoRenewEnabledCount: number;
    autoRenewRatePct: number;
    retainedRatePct: number;
    renewalOrdersCount: number;
    renewalRevenueMinor: number;
  };
  revenueOverTime: AdminReportRevenuePointDto[];
  topTlds: AdminReportTopTldDto[];
}

export type PricingRoundingMode = 'EXACT' | 'CEIL_99';

export interface TldPricingRuleDto {
  tld: string;
  commissionBps: number;
  minMarginMinor: number;
  roundingMode: PricingRoundingMode;
  active: boolean;
  updatedAt: string;
}

export const UpdateTldPricingRuleSchema = z.object({
  commissionBps: z.number().int().min(0, 'Commission cannot be negative').max(50000, 'Max 500%'),
  minMarginMinor: z.number().int().min(0).max(1_000_000).default(0),
  roundingMode: z.enum(['EXACT', 'CEIL_99']).default('EXACT'),
  active: z.boolean().default(true),
});

export type UpdateTldPricingRuleInput = z.infer<typeof UpdateTldPricingRuleSchema>;

export interface AdminAuditLogDto {
  auditId: string;
  actorUserId: string;
  actorEmail: string;
  action: string;
  target: string;
  detail: Record<string, unknown>;
  createdAt: string;
}

export const DNS_RECORD_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'SRV', 'CAA', 'NS'] as const;
export type DnsRecordType = (typeof DNS_RECORD_TYPES)[number];

export interface DnsRecordDto {
  recordId: string;
  domainId: string;
  type: DnsRecordType;
  name: string;
  value: string;
  ttl: number;
  priority: number | null;
  createdAt: string;
  updatedAt: string;
}

const hostnameRegex = /^(?=.{1,253}$)(?:@|\*|(?:\*\.)?[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?(?:\.[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?)*)$/i;
const fqdnRegex = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export const CreateDnsRecordSchema = z.object({
  type: z.enum(DNS_RECORD_TYPES),
  name: z.string().trim().min(1, 'Host name is required').max(253).regex(hostnameRegex, 'Invalid DNS host name'),
  value: z.string().trim().min(1, 'Record value is required').max(2000),
  ttl: z.coerce.number().int().min(60, 'Minimum TTL is 60s').max(86400, 'Maximum TTL is 86400s').default(3600),
  priority: z.coerce.number().int().min(0).max(65535).nullable().optional(),
});
export type CreateDnsRecordInput = z.infer<typeof CreateDnsRecordSchema>;

export const UpdateDnsRecordSchema = CreateDnsRecordSchema.partial().refine(
  (d) => Object.keys(d).length > 0,
  'Provide at least one field to update',
);
export type UpdateDnsRecordInput = z.infer<typeof UpdateDnsRecordSchema>;

export const UpdateNameserversSchema = z.object({
  mode: z.enum(['ZOIKO_DEFAULT', 'CUSTOM']).default('CUSTOM'),
  nameservers: z
    .array(z.string().trim().toLowerCase().regex(fqdnRegex, 'Enter a valid nameserver hostname (e.g. ns1.example.com)'))
    .min(2, 'At least 2 nameservers are required')
    .max(6, 'Maximum 6 nameservers allowed')
    .optional(),
});
export type UpdateNameserversInput = z.infer<typeof UpdateNameserversSchema>;

export const DomainContactSchema = z.object({
  firstName: personNameSchema('first name', 80),
  lastName: personNameSchema('last name', 80),
  email: z.string().trim().email().max(150),
  phone: z.string().trim().min(6).max(32),
  organization: z.string().trim().max(120).optional().default(''),
  addressLine1: z.string().trim().min(2).max(160),
  city: z.string().trim().min(1).max(100),
  stateRegion: z.string().trim().max(100).optional().default(''),
  postalCode: z.string().trim().min(2).max(24),
  country: z.string().trim().length(2, 'Use 2-letter ISO country code').transform((c) => c.toUpperCase()),
});
export type DomainContactDto = z.infer<typeof DomainContactSchema>;

export interface DomainContactsDto {
  registrant?: DomainContactDto;
  admin?: DomainContactDto;
  tech?: DomainContactDto;
  billing?: DomainContactDto;
}

export const UpdateDomainContactsSchema = z.object({
  registrant: DomainContactSchema,
  applyToAllRoles: z.boolean().default(true),
  admin: DomainContactSchema.optional(),
  tech: DomainContactSchema.optional(),
  billing: DomainContactSchema.optional(),
});
export type UpdateDomainContactsInput = z.infer<typeof UpdateDomainContactsSchema>;

export const DnssecDsRecordSchema = z.object({
  keyTag: z.coerce.number().int().min(1).max(65535),
  algorithm: z.coerce.number().int().min(1).max(255),
  digestType: z.coerce.number().int().min(1).max(255),
  digest: z.string().trim().regex(/^[0-9a-fA-F]{32,128}$/, 'Digest must be hex (32-128 chars)'),
});
export type DnssecDsRecordDto = z.infer<typeof DnssecDsRecordSchema>;

export const UpdateDnssecSchema = z.object({
  enabled: z.boolean(),
  dsRecords: z.array(DnssecDsRecordSchema).max(8).optional(),
});
export type UpdateDnssecInput = z.infer<typeof UpdateDnssecSchema>;

export interface ChildNameserverDto {
  childNsId: string;
  domainId: string;
  hostname: string;
  ipAddresses: string[];
  createdAt: string;
}

const ipRegex = /^(?:(?:\d{1,3}\.){3}\d{1,3}|[0-9a-fA-F:]{2,39})$/;
export const CreateChildNameserverSchema = z.object({
  prefix: z
    .string()
    .trim()
    .toLowerCase()
    .min(1, 'Prefix required (e.g. ns1)')
    .max(63)
    .regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/, 'Invalid host prefix'),
  ipAddresses: z
    .array(z.string().trim().regex(ipRegex, 'Enter valid IPv4 or IPv6 address'))
    .min(1, 'At least one IP address is required')
    .max(6),
});
export type CreateChildNameserverInput = z.infer<typeof CreateChildNameserverSchema>;

export interface DomainRedirectDto {
  redirectId: string;
  domainId: string;
  sourceHost: string;
  targetUrl: string;
  redirectType: 301 | 302;
  forwardPath: boolean;
  createdAt: string;
}

export const CreateRedirectSchema = z.object({
  sourceHost: z
    .string()
    .trim()
    .toLowerCase()
    .min(1)
    .max(120)
    .regex(/^(?:@|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9-]+)*)$/, 'Use @ or a valid subdomain'),
  targetUrl: z
    .string()
    .trim()
    .url('Enter a valid URL starting with https:// or http://')
    .refine((u) => /^https?:\/\//i.test(u), 'Only http:// and https:// URLs are allowed')
    .refine((u) => !/^https?:\/\/[^/?#]*@/i.test(u), 'The URL cannot contain a user name or password (user@host)')
    .refine((u) => !isPrivateHost(u), 'Redirects to private or local network addresses are not allowed'),
  redirectType: z.coerce.number().int().refine((v) => v === 301 || v === 302, 'Use 301 or 302').default(301),
  forwardPath: z.boolean().default(true),
});
export type CreateRedirectInput = z.infer<typeof CreateRedirectSchema>;

/** True for localhost and private/loopback/link-local IP literals (internal-network targets). */
function isPrivateHost(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch {
    return false;
  }
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true;
  const v4 = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  return host === '::1' || host === '::' || /^f[cd]/.test(host) || /^fe[89ab]/.test(host);
}

export const SaveRedirectRequestSchema = CreateRedirectSchema.extend({
  /** Replace existing website records at this host so the redirect can take effect. */
  replaceExisting: z.boolean().default(false),
});

export interface DnsHistoryEntryDto {
  historyId: string;
  domainId: string;
  actorEmail: string;
  changeType: string;
  summary: string;
  snapshot: DnsRecordDto[];
  createdAt: string;
}

export type DomainActivityCategory =
  | 'NAMESERVERS'
  | 'OWNERSHIP'
  | 'PRIVACY'
  | 'LOCK'
  | 'DNS_RECORDS'
  | 'CHILD_NS'
  | 'REDIRECTS'
  | 'DNSSEC'
  | 'SUBDOMAINS'
  | 'SSL'
  | 'DNS_RESET'
  | 'AUTO_RENEW'
  | 'AUTH_CODE'
  | 'TRANSFER'
  | 'LIFECYCLE';

export const TransferDomainSchema = z.object({
  domainName: z.string().trim().min(3, 'Enter a valid domain name').max(253),
  authCode: z.string().trim().min(4, 'EPP / Authorization code is required').max(128),
  years: z.coerce.number().int().min(1).max(10).default(1),
  autoRenew: z.boolean().default(true),
});
export type TransferDomainInput = z.infer<typeof TransferDomainSchema>;

export interface DomainActivityLogDto {
  logId: string;
  domainId: string;
  actorEmail: string;
  category: DomainActivityCategory;
  action: string;
  summary: string;
  detail: Record<string, unknown>;
  createdAt: string;
}

export type BatchCheckoutRequest = z.infer<typeof BatchCheckoutRequestSchema>;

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

export const USD_DISPLAY_RATES: Record<string, number> = {
  USD: 1,
  INR: 85,
  EUR: 0.92,
  GBP: 0.79,
  CAD: 1.38,
  AUD: 1.54,
};

export const DISPLAY_CURRENCIES = ['USD', 'EUR', 'GBP', 'INR', 'CAD', 'AUD'] as const;
export type DisplayCurrency = (typeof DISPLAY_CURRENCIES)[number];

/** Eurozone members and territories that use the euro. */
const EURO_COUNTRIES = new Set([
  'AT', 'BE', 'HR', 'CY', 'EE', 'FI', 'FR', 'DE', 'GR', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PT', 'SK', 'SI', 'ES',
  'AD', 'MC', 'SM', 'VA', 'ME', 'XK', 'GF', 'GP', 'MQ', 'YT', 'RE', 'BL', 'MF', 'PM', 'AX',
]);
const COUNTRY_CURRENCY: Record<string, DisplayCurrency> = {
  GB: 'GBP', IM: 'GBP', JE: 'GBP', GG: 'GBP',
  IN: 'INR',
  CA: 'CAD',
  AU: 'AUD', NF: 'AUD', CX: 'AUD', CC: 'AUD',
};

/** Display currency for an ISO 3166-1 alpha-2 country; USD where we have no local currency. */
export function currencyForCountry(country?: string | null): DisplayCurrency {
  const cc = (country ?? '').trim().toUpperCase();
  if (EURO_COUNTRIES.has(cc)) return 'EUR';
  return COUNTRY_CURRENCY[cc] ?? 'USD';
}

export function formatMoneyMinor(amountMinor: number, currency = 'USD'): string {
  const value = (amountMinor / 100).toFixed(2);
  if (currency === 'USD') return `$${value}`;
  if (currency === 'GBP') return `£${value}`;
  if (currency === 'EUR') return `€${value}`;
  if (currency === 'INR') return `₹${value}`;
  if (currency === 'CAD') return `CA$${value}`;
  if (currency === 'AUD') return `A$${value}`;
  return `${value} ${currency}`;
}

export function formatDisplayMoneyMinor(
  amountMinor: number,
  sourceCurrency = 'USD',
  displayCurrency = 'USD',
): string {
  const src = sourceCurrency.toUpperCase();
  const target = displayCurrency.toUpperCase();
  if (src === target || src !== 'USD') {
    return formatMoneyMinor(amountMinor, src);
  }
  const rate = USD_DISPLAY_RATES[target];
  if (!rate) return formatMoneyMinor(amountMinor, src);
  const convertedMinor = Math.round(amountMinor * rate);
  return formatMoneyMinor(convertedMinor, target);
}

// ------------------------------------------------------------------ bulk tools

export const BULK_SEARCH_MAX = 500;
export const BULK_DNS_MAX_DOMAINS = 100;

export type BulkJobKind = 'SEARCH' | 'REGISTER' | 'TRANSFER' | 'DNS';
export type BulkItemStatus = 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'SKIPPED';
export type BulkJobStatus = 'RUNNING' | 'COMPLETED' | 'PARTIAL' | 'FAILED';

export interface BulkJobItemDto {
  seq: number;
  /** Domain the line is about. */
  subject: string;
  status: BulkItemStatus;
  detail: string;
  quoteId: string | null;
  orderId: string | null;
  /** Retail price for search/quote lines (minor units). */
  amountMinor: number | null;
  currency: string | null;
}

export interface BulkJobDto {
  jobId: string;
  kind: BulkJobKind;
  status: BulkJobStatus;
  /** What was asked, e.g. "Add 2 DNS records". */
  summary: string;
  total: number;
  succeeded: number;
  failed: number;
  skipped: number;
  pending: number;
  actorEmail: string;
  createdAt: string;
  items?: BulkJobItemDto[];
}

/** Lines of names: newline / comma / space separated. */
export const BulkSearchRequestSchema = z.object({
  names: z.array(z.string().trim().max(253)).min(1).max(BULK_SEARCH_MAX),
});

export const BulkQuoteRequestSchema = z.object({
  operation: z.enum(['REGISTER', 'TRANSFER']),
  years: z.coerce.number().int().min(1).max(10).default(1),
  domainNames: z.array(z.string().trim().min(1).max(253)).min(1).max(MAX_CHECKOUT_ITEMS),
});

const BulkDnsRecordSchema = z.object({
  type: z.enum(DNS_RECORD_TYPES),
  name: z.string().trim().min(1).max(253),
  value: z.string().trim().min(1).max(2000),
  ttl: z.coerce.number().int().min(60).max(86400).default(3600),
  priority: z.coerce.number().int().min(0).max(65535).nullable().optional(),
});

export const BulkDnsRequestSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('ADD_RECORDS'),
    domainIds: z.array(z.string().uuid()).min(1).max(BULK_DNS_MAX_DOMAINS),
    records: z.array(BulkDnsRecordSchema).min(1).max(20),
  }),
  z.object({
    action: z.literal('REMOVE_RECORDS'),
    domainIds: z.array(z.string().uuid()).min(1).max(BULK_DNS_MAX_DOMAINS),
    /** Remove records with this type + host; value narrows it further when given. */
    matches: z
      .array(z.object({ type: z.enum(DNS_RECORD_TYPES), name: z.string().trim().min(1).max(253), value: z.string().trim().max(2000).optional() }))
      .min(1)
      .max(20),
  }),
  z.object({
    action: z.literal('SET_NAMESERVERS'),
    domainIds: z.array(z.string().uuid()).min(1).max(BULK_DNS_MAX_DOMAINS),
    mode: z.enum(['ZOIKO_DEFAULT', 'CUSTOM']),
    nameservers: z.array(z.string().trim().toLowerCase()).max(6).optional(),
  }),
]);
export type BulkDnsRequest = z.infer<typeof BulkDnsRequestSchema>;

// ------------------------------------------------------------------ forwarding & parking

export interface ForwardingHostDto {
  /** '@' or a subdomain label such as 'www'. */
  host: string;
  fqdn: string;
  mode: 'REDIRECT' | 'PARKED';
  target: string | null;
  /** DNS for this host points at the forwarding server. */
  dnsReady: boolean;
}

export interface ForwardingStatusDto {
  /** The forwarding server has a public IP configured. */
  configured: boolean;
  forwardingIp: string | null;
  /** DNS is hosted by us, so records can be set automatically. */
  managedDns: boolean;
  parkingEnabled: boolean;
  hosts: ForwardingHostDto[];
  /** What the owner must do by hand (custom nameservers), if anything. */
  setupHint: string | null;
}

export const SetParkingSchema = z.object({
  enabled: z.boolean(),
  /** Replace existing website records (A/AAAA/CNAME) at @ and www. */
  replaceExisting: z.boolean().default(false),
});

// ---------------------------------------------------------------------------
// Tax (VAT / GST / sales tax). Amounts are calculated by Stripe Tax on the final,
// discounted price and added on top (tax-exclusive pricing).
// ---------------------------------------------------------------------------

const EU_VAT_PREFIX: Record<string, string> = {
  AT: 'AT', BE: 'BE', BG: 'BG', HR: 'HR', CY: 'CY', CZ: 'CZ', DK: 'DK', EE: 'EE', FI: 'FI', FR: 'FR',
  DE: 'DE', GR: 'EL', HU: 'HU', IE: 'IE', IT: 'IT', LV: 'LV', LT: 'LT', LU: 'LU', MT: 'MT', NL: 'NL',
  PL: 'PL', PT: 'PT', RO: 'RO', SK: 'SK', SI: 'SI', ES: 'ES', SE: 'SE',
};

interface TaxIdRule {
  /** Stripe tax ID type sent with the calculation (drives reverse charge / B2B rules). */
  type: string;
  label: string;
  pattern: RegExp;
  example: string;
}

const TAX_ID_RULES: Record<string, TaxIdRule> = {
  GB: { type: 'gb_vat', label: 'VAT number', pattern: /^GB(\d{9}|\d{12})$/, example: 'GB123456789' },
  IN: { type: 'in_gst', label: 'GSTIN', pattern: /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, example: '27AAPFU0939F1ZV' },
  AU: { type: 'au_abn', label: 'ABN', pattern: /^\d{11}$/, example: '12345678912' },
  NZ: { type: 'nz_gst', label: 'GST number', pattern: /^\d{8,9}$/, example: '123456789' },
  CA: { type: 'ca_bn', label: 'Business number', pattern: /^\d{9}$/, example: '123456789' },
  CH: { type: 'ch_vat', label: 'VAT number', pattern: /^CHE\d{9}(MWST|TVA|IVA)$/, example: 'CHE123456789MWST' },
  NO: { type: 'no_vat', label: 'VAT number', pattern: /^\d{9}MVA$/, example: '123456789MVA' },
  SG: { type: 'sg_gst', label: 'GST registration number', pattern: /^([A-Z]\d{8}[A-Z]|\d{9}[A-Z])$/, example: 'M12345678X' },
  ZA: { type: 'za_vat', label: 'VAT number', pattern: /^4\d{9}$/, example: '4123456789' },
  AE: { type: 'ae_trn', label: 'TRN', pattern: /^\d{15}$/, example: '123456789012345' },
  SA: { type: 'sa_vat', label: 'VAT number', pattern: /^3\d{14}$/, example: '312345678901233' },
  US: { type: 'us_ein', label: 'EIN', pattern: /^\d{9}$/, example: '123456789' },
};

/** Normalize a tax ID as typed (spaces, dots, dashes removed; upper case). */
export function normalizeTaxId(raw: string): string {
  return raw.replace(/[\s.\-]/g, '').toUpperCase();
}

/** The tax ID rule for a billing country, or null when we only store it for invoices. */
export function taxIdRuleForCountry(country?: string | null): TaxIdRule | null {
  const cc = (country ?? '').trim().toUpperCase();
  const prefix = EU_VAT_PREFIX[cc];
  if (prefix) {
    return { type: 'eu_vat', label: 'VAT number', pattern: new RegExp(`^${prefix}[0-9A-Z]{8,12}$`), example: `${prefix}123456789` };
  }
  return TAX_ID_RULES[cc] ?? null;
}

/** Returns an error message, or null when the tax ID is acceptable for the country. */
export function validateTaxId(raw: string, country?: string | null): string | null {
  const value = normalizeTaxId(raw);
  if (!value) return null;
  if (value.length < 4 || value.length > 20 || !/^[0-9A-Z]+$/.test(value)) return 'Enter a valid tax ID';
  const rule = taxIdRuleForCountry(country);
  if (rule && !rule.pattern.test(value)) return `Enter a valid ${rule.label} (for example ${rule.example})`;
  return null;
}

export interface TaxLineDto {
  /** e.g. "VAT", "GST", "IGST", "Sales tax". */
  displayName: string;
  /** Percentage as a string, e.g. "20" or "18". */
  percentage: string;
  country: string | null;
  state: string | null;
  amountMinor: number;
  taxableAmountMinor: number;
  /** standard_rated, reverse_charge, not_collecting, zero_rated, ... */
  taxabilityReason: string;
}

export type InvoiceKind = 'INVOICE' | 'CREDIT_NOTE';

/** Everything printed on an invoice, frozen when it is issued. */
export interface InvoiceSnapshot {
  seller: { legalName: string; address: string | null; taxIds: string[] };
  buyer: {
    name: string;
    companyName: string | null;
    email: string;
    addressLines: string[];
    country: string | null;
    taxId: string | null;
  };
  lines: Array<{ description: string; detail: string | null; amountMinor: number }>;
  taxLines: Array<{ label: string; amountMinor: number }>;
  reverseCharge: boolean;
  orderReference: string;
  paymentReference: string | null;
  /** Credit notes: the invoice being credited. */
  creditsInvoiceNumber: string | null;
}

export interface InvoiceDto {
  invoiceId: string;
  orderId: string;
  kind: InvoiceKind;
  number: string;
  issuedAt: string;
  currency: string;
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
  snapshot: InvoiceSnapshot;
}

/** A card saved on the customer's Stripe account (no card numbers ever reach our servers). */
export interface SavedCardDto {
  paymentMethodId: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
  /** Used for automatic renewals. */
  isDefault: boolean;
}

export interface OrderTaxDto {
  lines: TaxLineDto[];
  reverseCharge: boolean;
  customerTaxId: string | null;
  customerCountry: string | null;
  calculationId: string | null;
}

export interface TaxSummaryDto {
  /** stripe: calculated by Stripe Tax. off: tax collection is disabled. */
  mode: 'stripe' | 'off';
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
  currency: string;
  lines: TaxLineDto[];
  /** B2B supply where the customer accounts for the tax (EU/UK VAT reverse charge). */
  reverseCharge: boolean;
  customerTaxId: string | null;
}

// ---------------------------------------------------------------------------
// Registry eligibility (TLD-specific rules). Field names and codes verified against the
// Openprovider API: .ca legal_type is domain data; .us nexus/purpose and .eu citizenship
// are stored on the registrant contact; .de needs its DNS zone before registration.
// ---------------------------------------------------------------------------

export const US_NEXUS_CATEGORIES = {
  C11: 'US citizen',
  C12: 'US permanent resident',
  C21: 'US organization (incorporated in the US)',
  C31: 'Foreign organization that regularly does business in the US',
  C32: 'Foreign organization with an office or property in the US',
} as const;

export const US_PURPOSES = {
  P1: 'Business use for profit',
  P2: 'Non-profit, club, association or religious organization',
  P3: 'Personal use',
  P4: 'Educational purposes',
  P5: 'Government purposes',
} as const;

export const CA_LEGAL_TYPES = {
  CCT: 'Canadian citizen',
  RES: 'Permanent resident of Canada',
  CCO: 'Corporation (Canada or a Canadian province or territory)',
  PRT: 'Partnership registered in Canada',
  TRD: 'Canadian trade union',
  TRS: 'Trust established in Canada',
  ASS: 'Canadian unincorporated association',
  EDU: 'Canadian educational institution',
  HOP: 'Canadian hospital',
  LAM: 'Canadian library, archive or museum',
  PLT: 'Canadian political party',
  GOV: 'Government or government entity in Canada',
  ABO: 'Aboriginal Peoples indigenous to Canada',
  INB: 'Indian Band recognized by the Indian Act of Canada',
  LGR: 'Legal representative of a Canadian citizen or permanent resident',
  OMK: 'Official mark registered in Canada',
  TDM: 'Trade-mark registered in Canada (by a non-Canadian owner)',
  MAJ: 'His Majesty the King',
} as const;

const EU_MEMBER_STATES = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU',
  'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
]);
/** .eu: residents of the EU and the EEA (Iceland, Liechtenstein, Norway) qualify. */
const EU_EEA = new Set([...EU_MEMBER_STATES, 'IS', 'LI', 'NO']);

export const RegistryDataSchema = z.object({
  usNexusCategory: z.enum(Object.keys(US_NEXUS_CATEGORIES) as [keyof typeof US_NEXUS_CATEGORIES]).optional(),
  usPurpose: z.enum(Object.keys(US_PURPOSES) as [keyof typeof US_PURPOSES]).optional(),
  caLegalType: z.enum(Object.keys(CA_LEGAL_TYPES) as [keyof typeof CA_LEGAL_TYPES]).optional(),
  /** .eu for individuals living outside the EU/EEA: country of EU citizenship. */
  euCitizenship: z.string().trim().toUpperCase().length(2).optional(),
});
export type RegistryData = z.infer<typeof RegistryDataSchema>;

export type RegistryRule = 'us' | 'ca' | 'eu' | 'de';

/** Which registry rule applies to a domain (by its last label), if any. */
export function registryRuleFor(domainOrTld: string): RegistryRule | null {
  const last = domainOrTld.trim().toLowerCase().replace(/\.$/, '').split('.').pop() ?? '';
  return last === 'us' || last === 'ca' || last === 'eu' || last === 'de' ? last : null;
}

/** Plain-language summary shown in search results and the cart. */
export const REGISTRY_RULE_SUMMARY: Record<RegistryRule, string> = {
  us: '.us requires a US connection (nexus) and the intended purpose.',
  ca: '.ca requires Canadian presence: choose your legal type (e.g. Canadian citizen or corporation).',
  eu: '.eu is only for residents of the EU/EEA, or EU citizens living abroad.',
  de: '.de is registered with working nameservers; we set up DNS automatically.',
};

export interface RegistrantProfile {
  country?: string | null;
  accountType?: 'personal' | 'business' | null;
  companyName?: string | null;
}

/**
 * Problems that would make the registry reject this registrant, in plain language.
 * An empty list means the registration can go ahead.
 */
export function checkRegistryEligibility(domain: string, profile: RegistrantProfile, data: RegistryData | null | undefined): string[] {
  const rule = registryRuleFor(domain);
  const country = (profile.country ?? '').trim().toUpperCase();
  const business = profile.accountType === 'business';
  const d = data ?? {};
  const errors: string[] = [];
  if (rule === 'us') {
    if (!d.usNexusCategory) errors.push('Choose your connection to the United States (nexus) for .us.');
    if (!d.usPurpose) errors.push('Choose how the .us domain will be used.');
    if (d.usNexusCategory && ['C11', 'C12'].includes(d.usNexusCategory) && business) {
      errors.push('A business account must use an organization nexus (C21, C31 or C32) for .us.');
    }
    if (d.usNexusCategory && ['C21', 'C31', 'C32'].includes(d.usNexusCategory) && !business) {
      errors.push('Organization nexus categories need a business account with a company name.');
    }
  } else if (rule === 'ca') {
    const t = d.caLegalType;
    if (!t) {
      errors.push('Choose your Canadian legal type for .ca.');
    } else {
      const individual = ['CCT', 'RES', 'ABO', 'LGR'].includes(t);
      if (!individual && !(profile.companyName ?? '').trim()) {
        errors.push(`${CA_LEGAL_TYPES[t]} needs a business account with the organization's legal name.`);
      }
      // Citizens may live abroad and trade-mark owners may be foreign; everyone else must be in Canada.
      if (!['CCT', 'TDM'].includes(t) && country !== 'CA') {
        errors.push('.ca requires a Canadian address for this legal type. Update your billing address or choose another domain.');
      }
    }
  } else if (rule === 'eu') {
    if (!EU_EEA.has(country)) {
      if (business) {
        errors.push('.eu is only available to organizations established in the EU or EEA.');
      } else if (!d.euCitizenship || !EU_MEMBER_STATES.has(d.euCitizenship)) {
        errors.push('.eu needs an address in the EU/EEA, or select the EU country you are a citizen of.');
      }
    }
  }
  return errors;
}

// ---------------------------------------------------------------------------------------------
// Inbound transfer rules per domain ending. Most endings move with an EPP / authorization code;
// UK endings (Nominet) move when the current registrar changes the domain's IPS tag to ours.
// Source: Openprovider knowledge base (.uk / .org.uk), ICANN transfer policy.
// ---------------------------------------------------------------------------------------------

export type TransferMethod = 'AUTH_CODE' | 'IPS_TAG';

/** Openprovider's Nominet IPS tag: the tag the losing registrar must set for a .uk transfer. */
export const OPENPROVIDER_IPS_TAG = 'REGISTRAR-EU';

export interface TransferRule {
  method: TransferMethod;
  /** Tag the current registrar must set (IPS_TAG only). */
  ipsTag?: string;
  /** Whether completing the transfer adds a year to the expiry date. */
  addsYear: boolean;
  /** Days after registration or a previous transfer before a transfer is allowed (0 = none). */
  lockDays: number;
  /** Days before an unfinished transfer request times out at the registrar. */
  timeoutDays: number;
  /** How long completion usually takes, in customer wording. */
  typicalDuration: string;
  /** What the customer must do, in order. */
  steps: string[];
}

const UK_ENDINGS = new Set(['uk', 'co.uk', 'org.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'net.uk', 'sch.uk']);

/** Ending of a domain without the leading dot, e.g. "example.co.uk" -> "co.uk". */
function transferEnding(domainName: string): string {
  const parts = domainName.trim().toLowerCase().replace(/\.$/, '').split('.');
  const lastTwo = parts.slice(-2).join('.');
  return parts.length >= 3 && UK_ENDINGS.has(lastTwo) ? lastTwo : (parts[parts.length - 1] ?? '');
}

export function transferRuleFor(domainName: string): TransferRule {
  const ending = transferEnding(domainName);
  if (UK_ENDINGS.has(ending)) {
    return {
      method: 'IPS_TAG',
      ipsTag: OPENPROVIDER_IPS_TAG,
      addsYear: false,
      lockDays: 0,
      timeoutDays: 45,
      typicalDuration: 'a few hours after the tag is changed',
      steps: [
        'Place the transfer order here first (no authorization code is needed).',
        `Then ask your current registrar to change the domain's IPS tag to ${OPENPROVIDER_IPS_TAG}.`,
        'The transfer completes within a few hours of the tag change. It must be done within 45 days.',
      ],
    };
  }
  if (ending === 'de') {
    return {
      method: 'AUTH_CODE',
      addsYear: false,
      lockDays: 0,
      timeoutDays: 30,
      typicalDuration: 'usually within a day',
      steps: [
        'Get the AuthInfo code from your current registrar.',
        'Enter it here and complete payment.',
      ],
    };
  }
  const common = [
    'Unlock the domain at your current registrar.',
    'Get the EPP / authorization code from your current registrar.',
    'Enter it here and complete payment, then approve any confirmation email from your current registrar.',
  ];
  if (ending === 'eu') {
    return { method: 'AUTH_CODE', addsYear: true, lockDays: 0, timeoutDays: 30, typicalDuration: 'usually within a day', steps: common };
  }
  return {
    method: 'AUTH_CODE',
    addsYear: true,
    lockDays: 60,
    timeoutDays: 10,
    typicalDuration: 'up to 5-7 days',
    steps: [
      ...common.slice(0, 2),
      'The domain must be at least 60 days old and not transferred in the last 60 days.',
      common[2]!,
    ],
  };
}
