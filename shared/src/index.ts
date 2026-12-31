import { z } from 'zod';
import { StarterDesignSchema, STARTER_DESIGN_FONT_IDS, STARTER_DESIGN_PRESET_IDS, STARTER_DESIGN_RADII } from './design.js';
import { defaultStarterChrome, StarterChromeSchema, starterMapHref } from './chrome.js';
import { StarterLayoutSchema } from './layout.js';

export * from './design.js';
export * from './chrome.js';
export * from './rich-text.js';
export * from './layout.js';
export * from './blocks.js';
export * from './design-font-files.js';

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

/** Validates local phone digits for a country, including India (+91) 6–9 starting digit rule. */
export function validateLocalPhoneDigits(
  localDigits: string,
  countryCode?: string,
  dialCode?: string,
): string | null {
  const bounds = getPhoneDigitBounds(countryCode, dialCode);
  if (localDigits.length < bounds.min || localDigits.length > bounds.max) {
    return bounds.min === bounds.max
      ? `Enter a valid ${bounds.min}-digit phone number`
      : `Enter a valid phone number (${bounds.min}–${bounds.max} digits)`;
  }
  const isIndia = countryCode?.trim().toUpperCase() === 'IN' || (dialCode ?? '').trim() === '+91';
  if (isIndia && !/^[6-9]/.test(localDigits)) {
    return 'Indian mobile numbers must start with 6, 7, 8, or 9';
  }
  return null;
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
 * The official written form of a postal code, as registries and couriers expect it
 * (e.g. GB "BR29RN" -> "BR2 9RN", NL "1234AB" -> "1234 AB", PL "00950" -> "00-950").
 * Unknown formats are returned trimmed and upper-cased. Safe to run more than once.
 */
export function normalizePostalCode(postalCode: string | null | undefined, countryCode?: string | null): string {
  const cc = (countryCode ?? '').trim().toUpperCase();
  const raw = (postalCode ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
  if (!raw) return '';
  const compact = raw.replace(/[\s-]/g, '');
  const split = (at: number, sep = ' ') => `${compact.slice(0, at)}${sep}${compact.slice(at)}`;
  switch (cc) {
    case 'GB': case 'IM': case 'JE': case 'GG':
      if (/^(GIR0AA|[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2})$/.test(compact)) return split(compact.length - 3);
      break;
    case 'CA':
      if (/^[A-Z]\d[A-Z]\d[A-Z]\d$/.test(compact)) return split(3);
      break;
    case 'NL':
      if (/^\d{4}[A-Z]{2}$/.test(compact)) return split(4);
      break;
    case 'IE':
      if (/^[A-Z0-9]{3}[A-Z0-9]{4}$/.test(compact)) return split(3);
      break;
    case 'MT':
      if (/^[A-Z]{3}\d{4}$/.test(compact)) return split(3);
      break;
    case 'SE': case 'CZ': case 'SK': case 'GR':
      if (/^\d{5}$/.test(compact)) return split(3);
      break;
    case 'PL':
      if (/^\d{5}$/.test(compact)) return split(2, '-');
      break;
    case 'PT':
      if (/^\d{7}$/.test(compact)) return split(4, '-');
      break;
    case 'JP':
      if (/^\d{7}$/.test(compact)) return split(3, '-');
      break;
    case 'BR':
      if (/^\d{8}$/.test(compact)) return split(5, '-');
      break;
    case 'US':
      if (/^\d{9}$/.test(compact)) return split(5, '-');
      if (/^\d{5}$/.test(compact)) return compact;
      break;
    default:
      if (getPostalCodeSpec(cc).numericOnly) return raw.replace(/\D/g, '');
  }
  return raw;
}

/**
 * Countries whose addresses (and registries) need a state / province. Elsewhere it is optional,
 * because many countries have no states, or none that are used in postal addresses.
 */
export const STATE_REQUIRED_COUNTRIES: ReadonlySet<string> = new Set(['US', 'CA', 'AU', 'IN', 'BR', 'MX', 'AR', 'MY', 'CN', 'IT', 'ES']);
export function isStateRequired(countryCode?: string | null): boolean {
  return STATE_REQUIRED_COUNTRIES.has((countryCode ?? '').trim().toUpperCase());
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
    stateRegion: z.string().trim().max(80),
    postalCode: z.string().trim().max(24),
    acceptedTerms: z.literal(true, {
      error: 'Accept the Terms of Service and Registration Agreement to continue',
    }),
  })
  .superRefine((val, ctx) => {
    if (isStateRequired(val.country) && !val.stateRegion) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['stateRegion'], message: 'Select or enter state or region' });
    }
    const localDigits = val.phoneNumber.replace(/\D/g, '');
    const phoneErr = validateLocalPhoneDigits(localDigits, val.phoneCountryCode ?? val.country, val.phoneDialCode);
    if (phoneErr) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['phoneNumber'],
        message: phoneErr,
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
  })
  // Save the official written form (e.g. "BR29RN" -> "BR2 9RN") so registries accept it.
  .transform((val) => ({ ...val, postalCode: normalizePostalCode(val.postalCode, val.country) }));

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
    stateRegion: z.string().trim().max(80),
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
    if (isStateRequired(val.country) && !val.stateRegion) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['stateRegion'], message: 'Select or enter state or region' });
    }
    if (val.taxId) {
      const taxIdError = validateTaxId(val.taxId, val.country);
      if (taxIdError) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['taxId'], message: taxIdError });
    }
    const localDigits = val.phoneNumber.replace(/\D/g, '');
    const phoneErr = validateLocalPhoneDigits(localDigits, val.phoneCountryCode ?? val.country, val.phoneDialCode);
    if (phoneErr) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['phoneNumber'],
        message: phoneErr,
      });
    }
    const secondaryRaw = (val.secondaryPhone ?? '').trim();
    const secondaryDigits = secondaryRaw.replace(/\D/g, '');
    if (secondaryDigits.length > 0) {
      if (secondaryDigits.length < 7 || secondaryDigits.length > 15) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['secondaryPhone'],
          message: 'Enter a valid secondary phone number (country code and number, up to 15 digits)',
        });
      } else if (secondaryRaw.startsWith('+91')) {
        const localIn = secondaryDigits.slice(2);
        const inErr = validateLocalPhoneDigits(localIn, 'IN', '+91');
        if (inErr) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['secondaryPhone'],
            message: inErr,
          });
        }
      }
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
  })
  // Save the official written form (e.g. "BR29RN" -> "BR2 9RN") so registries accept it.
  .transform((val) => ({ ...val, postalCode: normalizePostalCode(val.postalCode, val.country) }));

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
  twoFactorMethod?: 'authenticator' | 'email' | 'sms';
  totpConfigured?: boolean;
  createdAt?: string;
  passwordUpdatedAt?: string;
  role?: 'customer' | 'admin';
  /** Set for administrators: what they are allowed to do. */
  adminRole?: 'super_admin' | 'support' | 'finance';
  /** Set while an admin has suspended the account. */
  suspendedAt?: string | null;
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

export interface TicketTimelineEventDto {
  status: string;
  label: string;
  note?: string | null;
  timestamp: string;
}

export interface SupportTicketDto {
  ticketId: string;
  reference: string;
  category: string;
  domainName?: string | null;
  subject: string;
  message: string;
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED';
  adminNote?: string | null;
  timeline?: TicketTimelineEventDto[];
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
  timeline?: TicketTimelineEventDto[];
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
  /** ADDON: add-on services only, for a domain the customer already owns. RESTORE: redemption/RGP restore. */
  operation: 'REGISTER' | 'RENEW' | 'ADDON' | 'TRANSFER' | 'RESTORE';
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
  orderType?: 'REGISTER' | 'RENEW' | 'ADDON' | 'TRANSFER' | 'RESTORE';
  stripePaymentIntentId?: string | null;
  /** Part of the card payment (price + tax) already refunded. Equals the full payment once REFUNDED. */
  refundedMinor?: number;
  /** True while the order waits for an admin's fraud review (the card is only authorized; nothing is registered yet). */
  fraudHold?: boolean;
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
  operation: z.enum(['REGISTER', 'RENEW', 'ADDON', 'TRANSFER', 'RESTORE']).default('REGISTER'),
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
  /** Admin-set retail transfer price (USD minor). When set it is used as the transfer
   *  price for this TLD (never below our cost), overriding the wholesale×margin default.
   *  Needed for registries that quote no transfer fee (e.g. NASK .pl returns 0). Null = auto. */
  transferPriceMinor: number | null;
  roundingMode: PricingRoundingMode;
  active: boolean;
  updatedAt: string;
}

export const UpdateTldPricingRuleSchema = z.object({
  commissionBps: z.number().int().min(0, 'Commission cannot be negative').max(50000, 'Max 500%'),
  minMarginMinor: z.number().int().min(0).max(1_000_000).default(0),
  transferPriceMinor: z.number().int().min(0).max(10_000_000).nullable().default(null),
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

// Strict literals for DNS record values, matching what Openprovider accepts in a zone record.
const ipv4Regex = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const ipv6Regex =
  /^(?:(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,7}:|(?:[0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,5}(?::[0-9a-fA-F]{1,4}){1,2}|(?:[0-9a-fA-F]{1,4}:){1,4}(?::[0-9a-fA-F]{1,4}){1,3}|(?:[0-9a-fA-F]{1,4}:){1,3}(?::[0-9a-fA-F]{1,4}){1,4}|(?:[0-9a-fA-F]{1,4}:){1,2}(?::[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:(?::[0-9a-fA-F]{1,4}){1,6}|:(?:(?::[0-9a-fA-F]{1,4}){1,7}|:)|::(?:ffff(?::0{1,4})?:)?(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)|(?:[0-9a-fA-F]{1,4}:){1,4}:(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d))$/;
// A DNS target hostname (CNAME/MX/NS/SRV target): a fully-qualified name, trailing dot allowed.
// Underscore labels are allowed (e.g. DKIM "selector._domainkey.example.com").
const dnsTargetRegex = /^(?=.{1,253}\.?$)(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?\.)+[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?\.?$/i;

/**
 * Validate a DNS record's value for its type, the way Openprovider's zone editor does.
 * Returns an error message, or null when the value is acceptable. The priority of MX/SRV
 * records is entered separately in the Priority field, so it is not part of the value here.
 */
export function validateDnsRecordValue(type: DnsRecordType, rawValue: string): string | null {
  const value = (rawValue ?? '').trim();
  if (!value) return 'Record value is required';
  switch (type) {
    case 'A':
      return ipv4Regex.test(value) ? null : 'Enter a valid IPv4 address (e.g. 192.0.2.1)';
    case 'AAAA':
      return ipv6Regex.test(value) ? null : 'Enter a valid IPv6 address (e.g. 2001:db8::1)';
    case 'CNAME':
    case 'NS':
      return dnsTargetRegex.test(value)
        ? null
        : 'Enter a valid hostname ending in a domain (e.g. target.example.com)';
    case 'MX':
      return dnsTargetRegex.test(value)
        ? null
        : 'Enter the mail server hostname (e.g. mail.example.com). Set its priority in the Priority field.';
    case 'TXT':
      return value.length <= 2000 ? null : 'Text value is too long';
    case 'SRV': {
      // "weight port target" — the SRV priority goes in the Priority field.
      const parts = value.split(/\s+/);
      if (parts.length !== 3) {
        return 'SRV value must be "weight port target" (e.g. 5 5060 sip.example.com)';
      }
      const [weight, port, target] = parts as [string, string, string];
      if (!/^\d{1,5}$/.test(weight) || Number(weight) > 65535) return 'SRV weight must be 0-65535';
      if (!/^\d{1,5}$/.test(port) || Number(port) > 65535) return 'SRV port must be 0-65535';
      if (target !== '.' && !dnsTargetRegex.test(target)) return 'SRV target must be a hostname or "."';
      return null;
    }
    case 'CAA': {
      // "<flags> <tag> <value>" e.g. 0 issue "letsencrypt.org"
      const m = value.match(/^(\d{1,3})\s+(issue|issuewild|iodef)\s+(.+)$/i);
      if (!m) return 'CAA value must be "<flags> <tag> <value>" (e.g. 0 issue "letsencrypt.org")';
      if (Number(m[1]) > 255) return 'CAA flags must be 0-255';
      return null;
    }
    default:
      return null;
  }
}

const DnsRecordFields = z.object({
  type: z.enum(DNS_RECORD_TYPES),
  name: z.string().trim().min(1, 'Host name is required').max(253).regex(hostnameRegex, 'Invalid DNS host name'),
  value: z.string().trim().min(1, 'Record value is required').max(2000),
  ttl: z.coerce.number().int().min(60, 'Minimum TTL is 60s').max(86400, 'Maximum TTL is 86400s').default(3600),
  priority: z.coerce.number().int().min(0).max(65535).nullable().optional(),
});

export const CreateDnsRecordSchema = DnsRecordFields.superRefine((d, ctx) => {
  const err = validateDnsRecordValue(d.type, d.value);
  if (err) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['value'], message: err });
});
export type CreateDnsRecordInput = z.infer<typeof CreateDnsRecordSchema>;

// No defaults here: a PATCH that changes one field must not reset the others (e.g. TTL to 3600).
export const UpdateDnsRecordSchema = DnsRecordFields.extend({
  ttl: z.coerce.number().int().min(60, 'Minimum TTL is 60s').max(86400, 'Maximum TTL is 86400s'),
})
  .partial()
  .superRefine((d, ctx) => {
    // Only enforce value syntax when both type and value are being set in this patch.
    if (d.type && d.value != null) {
      const err = validateDnsRecordValue(d.type, d.value);
      if (err) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['value'], message: err });
    }
  })
  .refine((d) => Object.keys(d).length > 0, 'Provide at least one field to update');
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

/** "Move DNS to Zoiko": the records found at the domain's current DNS host. */
export interface DnsMovePreviewDto {
  domainName: string;
  /** Already using Zoiko nameservers: nothing to move. */
  alreadyOnZoiko: boolean;
  currentNameservers: string[];
  /** Nameservers the domain will use after the move ([] = Zoiko DNS, names hidden). */
  zoikoNameservers: string[];
  /** Answers came straight from the current DNS host (not a cache). */
  authoritative: boolean;
  wildcard: boolean;
  records: Array<{ type: DnsRecordType; name: string; value: string; ttl: number; priority: number | null; problem: string | null }>;
  /** Records already in the Zoiko zone; they are replaced by the move. */
  zoneRecords: Array<{ type: DnsRecordType; name: string; value: string; priority: number | null }>;
}

export const MoveDnsToZoikoSchema = z.object({
  records: z
    .array(
      z.object({
        type: z.enum(DNS_RECORD_TYPES),
        name: z.string().trim().toLowerCase().min(1).max(253),
        value: z.string().trim().min(1).max(2000),
        ttl: z.number().int().min(60).max(86_400).default(3600),
        priority: z.number().int().min(0).max(65_535).nullable().default(null),
      }),
    )
    .max(500),
  /** The customer confirmed that the list is complete. */
  confirm: z.literal(true),
});
export type MoveDnsToZoikoInput = z.infer<typeof MoveDnsToZoikoSchema>;

export interface DnsMoveResultDto {
  domainName: string;
  recordsCopied: number;
  /** True when the Zoiko nameservers were checked to serve the copied records before the switch. */
  verified: boolean;
}

export const DomainContactSchema = z.object({
  firstName: personNameSchema('first name', 80),
  lastName: personNameSchema('last name', 80),
  email: z.string().trim().email().max(150),
  phone: z.string().trim().min(6).max(32),
  organization: z.string().trim().max(120).optional().default(''),
  addressLine1: z.string().trim().min(2).max(160),
  city: z.string().trim().min(1).max(100),
  stateRegion: z.string().trim().max(100).optional().default(''),
  postalCode: z.string().trim().max(24).optional().default(''),
  country: z.string().trim().length(2, 'Use 2-letter ISO country code').transform((c) => c.toUpperCase()),
})
  .superRefine((val, ctx) => {
    const postalError = validatePostalCode(val.postalCode, val.country);
    if (postalError) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['postalCode'], message: postalError });
  })
  .transform((val) => ({ ...val, postalCode: normalizePostalCode(val.postalCode, val.country) }));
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
  | 'LIFECYCLE'
  | 'WEBSITE';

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
    tld: '.pl',
    category: 'Country code',
    // CONFIRM(pricing): retail below is a PROPOSAL from Openprovider Tier-1 wholesale
    // (register 46.50 PLN, renew 118.80 PLN) at ~4.0 PLN/USD + margin. Adjust before/with go-live.
    registrationMinor: 1499, // ≈ $14.99 (wholesale ~$11.6); CONFIRM retail
    registrationTerm: 'USD · 1 year',
    renewalMinor: 3499, // ≈ $34.99 (wholesale ~$29.7 — .pl renewal is high); CONFIRM retail
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 0, // .pl transfer is free at wholesale and adds NO year; CONFIRM whether to charge
    transferTerm: 'USD · Auth-Info code · no year added',
    minYears: 1, // Openprovider: 1–10 years
    hasSpecialRequirements: true,
    requirementSummary:
      'Open worldwide (no local presence). Nameservers must resolve before registration/transfer. Transfers use an Auth-Info code, the registrant confirms by email within 5 days, and the expiry date does not change. Owner changes need both old and new registrant to confirm by email (handled by support).',
    dnssecSupported: true,
    graceDays: 0, // Openprovider: no soft/auto-renew grace for .pl
    redemptionDays: 30, // Openprovider: 30-day redemption with a restore fee
    description: "Poland's country-code extension, operated by NASK — strong recognition across the Polish market.",
  },
  {
    // Second-level .pl (NASK). Same rules as .pl; Openprovider did not quote second-level wholesale,
    // so the browse estimate below is provisional — the charged price comes from wholesale + admin margin.
    tld: '.com.pl',
    category: 'Country code',
    registrationMinor: 1299, // estimate; CONFIRM via admin pricing / Openprovider CP
    registrationTerm: 'USD · 1 year',
    renewalMinor: 2999, // estimate; CONFIRM
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 0, // free at wholesale, no year added; CONFIRM
    transferTerm: 'USD · Auth-Info code · no year added',
    minYears: 1,
    hasSpecialRequirements: true,
    requirementSummary:
      'Open worldwide (no local presence). Nameservers must resolve before registration/transfer. Transfers use an Auth-Info code, the registrant confirms by email within 5 days, and the expiry date does not change. Owner changes need both old and new registrant to confirm by email (handled by support).',
    dnssecSupported: true,
    graceDays: 0,
    redemptionDays: 30,
    description: 'Commercial second-level Polish extension — a .pl option when the exact name is taken.',
  },
  {
    tld: '.net.pl',
    category: 'Country code',
    registrationMinor: 1299, // estimate; CONFIRM
    registrationTerm: 'USD · 1 year',
    renewalMinor: 2999, // estimate; CONFIRM
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 0, // free at wholesale, no year added; CONFIRM
    transferTerm: 'USD · Auth-Info code · no year added',
    minYears: 1,
    hasSpecialRequirements: true,
    requirementSummary:
      'Open worldwide (no local presence). Nameservers must resolve before registration/transfer. Transfers use an Auth-Info code, the registrant confirms by email within 5 days, and the expiry date does not change. Owner changes need both old and new registrant to confirm by email (handled by support).',
    dnssecSupported: true,
    graceDays: 0,
    redemptionDays: 30,
    description: 'Network-oriented second-level Polish extension within the .pl namespace.',
  },
  {
    tld: '.org.pl',
    category: 'Country code',
    registrationMinor: 1299, // estimate; CONFIRM
    registrationTerm: 'USD · 1 year',
    renewalMinor: 2999, // estimate; CONFIRM
    renewalTerm: 'USD · 1 year · may change',
    transferMinor: 0, // free at wholesale, no year added; CONFIRM
    transferTerm: 'USD · Auth-Info code · no year added',
    minYears: 1,
    hasSpecialRequirements: true,
    requirementSummary:
      'Open worldwide (no local presence). Nameservers must resolve before registration/transfer. Transfers use an Auth-Info code, the registrant confirms by email within 5 days, and the expiry date does not change. Owner changes need both old and new registrant to confirm by email (handled by support).',
    dnssecSupported: true,
    graceDays: 0,
    redemptionDays: 30,
    description: 'Organization-oriented second-level Polish extension within the .pl namespace.',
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

const BulkDnsRecordSchema = z
  .object({
    type: z.enum(DNS_RECORD_TYPES),
    name: z.string().trim().min(1).max(253),
    value: z.string().trim().min(1).max(2000),
    ttl: z.coerce.number().int().min(60).max(86400).default(3600),
    priority: z.coerce.number().int().min(0).max(65535).nullable().optional(),
  })
  .superRefine((d, ctx) => {
    const err = validateDnsRecordValue(d.type, d.value);
    if (err) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['value'], message: err });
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

// ---------------------------------------------------------------------------
// Starter website. Edits go to a draft; the live page changes only on Publish.
// ---------------------------------------------------------------------------

export const STARTER_PAGE_CATEGORIES = [
  'business', 'blog', 'portfolio', 'store', 'agency', 'restaurant', 'healthcare', 'education', 'coming_soon',
] as const;
export type StarterPageCategory = (typeof STARTER_PAGE_CATEGORIES)[number];

/** A link target a visitor can safely follow: web address, email link, or the page's contact section. */
export function isSafeStarterLink(value: string): boolean {
  if (value === '#contact') return true;
  if (/^mailto:[^\s<>"']{3,200}$/i.test(value)) return true;
  try {
    const u = new URL(value);
    return (u.protocol === 'https:' || u.protocol === 'http:') && Boolean(u.hostname);
  } catch {
    return false;
  }
}

/** A small inline image data URL (PNG, JPEG, or WebP) safe to embed without server file storage. */
export function isSafeStarterMediaDataUrl(value: string): boolean {
  return value.length <= 160_000 && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value);
}

export interface StarterPageCategoryInfo {
  id: StarterPageCategory;
  label: string;
  description: string;
}

/** Names and one-line explanations for the category picker. */
export const STARTER_PAGE_CATEGORY_INFO: Record<StarterPageCategory, StarterPageCategoryInfo> = {
  business: { id: 'business', label: 'Business', description: 'Explain what you do and let customers get in touch.' },
  blog: { id: 'blog', label: 'Blog', description: 'Share articles, news and ideas.' },
  portfolio: { id: 'portfolio', label: 'Portfolio', description: 'Show your work and how to hire you.' },
  coming_soon: { id: 'coming_soon', label: 'Coming soon', description: 'A simple holding page while your site is being built.' },
  // Not a shop: it has no cart, checkout or payments, so the name says so.
  store: {
    id: 'store',
    label: 'Online Store (landing page)',
    description: 'A landing page that points visitors to your shop. It does not include a cart or take payments.',
  },
  agency: { id: 'agency', label: 'Agency', description: 'Present your services and past clients.' },
  restaurant: { id: 'restaurant', label: 'Restaurant / Cafe', description: 'Menu highlights, opening hours and where to find you.' },
  healthcare: { id: 'healthcare', label: 'Healthcare / Clinic', description: 'Your services, hours and how to book.' },
  education: { id: 'education', label: 'Education / Coaching', description: 'What you teach and how to start.' },
};

/**
 * Categories customers can pick today. The rest are defined (and have template text) but switched
 * off until publishing and editing have proven stable; add an id here to switch one on.
 */
export const STARTER_PAGE_LAUNCH_CATEGORIES: readonly StarterPageCategory[] = [
  'business', 'blog', 'portfolio', 'store', 'agency', 'restaurant', 'healthcare', 'education', 'coming_soon',
];

/** How long a website is kept after its domain expires without being renewed. */
export const STARTER_PAGE_EXPIRED_KEEP_DAYS = 90;

/** Shown to customers when they publish, and repeated in the Terms. */
export const STARTER_PAGE_EXPIRY_NOTICE =
  `If your domain expires, your website goes offline straight away. If you renew it, the website comes back on its own. We keep the website of an expired domain for ${STARTER_PAGE_EXPIRED_KEEP_DAYS} days and then delete it. If the domain is transferred away or released, the website is deleted.`;

export const STARTER_WIDGET_KINDS = [
  'card',
  'container',
  'heading',
  'text',
  'image',
  'image_card',
  'bullets',
  'points',
  'button',
  'divider',
  'spacer',
  'quote',
  'accordion',
  'social_links',
  'gallery',
  'pricing_card',
  'booking_band',
  'stats',
  'price_pills',
  'reviews',
] as const;
export type StarterWidgetKind = (typeof STARTER_WIDGET_KINDS)[number];

export const STARTER_SOCIAL_PLATFORMS = [
  'instagram', 'facebook', 'linkedin', 'x', 'youtube', 'whatsapp', 'github', 'email',
  'tiktok', 'pinterest', 'snapchat', 'telegram', 'threads', 'reddit', 'twitch', 'discord', 'medium', 'behance', 'dribbble', 'website',
] as const;
export type StarterSocialPlatform = (typeof STARTER_SOCIAL_PLATFORMS)[number];

/** How each platform is named and what a typical address looks like, for every list and hint in the product. */
export const STARTER_SOCIAL_INFO: Record<StarterSocialPlatform, { label: string; placeholder: string }> = {
  instagram: { label: 'Instagram', placeholder: 'https://instagram.com/yourbrand' },
  facebook: { label: 'Facebook', placeholder: 'https://facebook.com/yourpage' },
  linkedin: { label: 'LinkedIn', placeholder: 'https://linkedin.com/in/yourbrand' },
  x: { label: 'X (Twitter)', placeholder: 'https://x.com/yourbrand' },
  youtube: { label: 'YouTube', placeholder: 'https://youtube.com/@yourbrand' },
  whatsapp: { label: 'WhatsApp', placeholder: 'https://wa.me/15551234567' },
  github: { label: 'GitHub', placeholder: 'https://github.com/yourbrand' },
  email: { label: 'Email', placeholder: 'you@example.com' },
  tiktok: { label: 'TikTok', placeholder: 'https://tiktok.com/@yourbrand' },
  pinterest: { label: 'Pinterest', placeholder: 'https://pinterest.com/yourbrand' },
  snapchat: { label: 'Snapchat', placeholder: 'https://snapchat.com/add/yourbrand' },
  telegram: { label: 'Telegram', placeholder: 'https://t.me/yourbrand' },
  threads: { label: 'Threads', placeholder: 'https://threads.net/@yourbrand' },
  reddit: { label: 'Reddit', placeholder: 'https://reddit.com/u/yourbrand' },
  twitch: { label: 'Twitch', placeholder: 'https://twitch.tv/yourbrand' },
  discord: { label: 'Discord', placeholder: 'https://discord.gg/yourinvite' },
  medium: { label: 'Medium', placeholder: 'https://medium.com/@yourbrand' },
  behance: { label: 'Behance', placeholder: 'https://behance.net/yourbrand' },
  dribbble: { label: 'Dribbble', placeholder: 'https://dribbble.com/yourbrand' },
  website: { label: 'Website or other link', placeholder: 'https://example.com' },
};

/** Icons for the platforms added after the first eight: 24x24, stroke only, like the others. */
export const STARTER_SOCIAL_EXTRA_ICONS: Record<Exclude<StarterSocialPlatform, 'instagram' | 'facebook' | 'linkedin' | 'x' | 'youtube' | 'whatsapp' | 'github' | 'email'>, string> = {
  tiktok: '<path d="M14 3v11.5a3.5 3.5 0 1 1-3.5-3.5"/><path d="M14 3c.4 2.4 2 4 4.5 4.2"/>',
  pinterest: '<circle cx="12" cy="12" r="9"/><path d="M10.5 20.5 12 13"/><path d="M9.5 11a3 3 0 1 1 5.2 2c-.6.7-1.7.9-2.4.2"/>',
  snapchat: '<path d="M12 3a5 5 0 0 0-5 5v3l-2 1.5 2 1c-.3 1.4-1.2 2.3-2 2.8 1.6.3 3 .7 3.7 2 .6.3 1.2.2 1.8-.1.5-.3 1-.4 1.5-.4s1 .1 1.5.4c.6.3 1.2.4 1.8.1.7-1.3 2.1-1.7 3.7-2-.8-.5-1.7-1.4-2-2.8l2-1-2-1.5V8a5 5 0 0 0-5-5z"/>',
  telegram: '<path d="M21.5 3 2.5 10.5l6 2.2L10.5 20l3-3.5 4.5 3.3z"/><path d="m8.5 12.7 9-6.2"/>',
  threads: '<path d="M17.5 9.5C16.8 6.5 14.7 5 12 5c-3.3 0-5.5 2.6-5.5 7s2.2 7 5.5 7c2.6 0 4.5-1.4 4.5-3.5 0-2.2-2-3.2-4.2-3.2-1.7 0-2.8.8-2.8 2 0 1 .9 1.7 2.1 1.7 2 0 3.2-1.6 3.2-4.5"/>',
  reddit: '<circle cx="12" cy="14" r="6"/><circle cx="9.5" cy="13.5" r=".8" fill="currentColor"/><circle cx="14.5" cy="13.5" r=".8" fill="currentColor"/><path d="M9.5 16.5c1.5 1 3.5 1 5 0M12 8l1-4 3.5.8"/><circle cx="17.5" cy="5" r="1"/>',
  twitch: '<path d="M4 3h16v11l-4 4h-4l-3 3v-3H4z"/><path d="M15 8v4M11 8v4"/>',
  discord: '<path d="M7 6.5c1.6-.8 3.2-1.2 5-1.2s3.4.4 5 1.2c1.6 3 2.4 6 2.5 9.5-1.4 1-2.8 1.6-4.2 2l-1-1.7M7 6.5c-1.6 3-2.4 6-2.5 9.5 1.4 1 2.8 1.6 4.2 2l1-1.7"/><circle cx="9.5" cy="12" r="1.2"/><circle cx="14.5" cy="12" r="1.2"/>',
  medium: '<circle cx="7.5" cy="12" r="4.5"/><ellipse cx="16" cy="12" rx="2.2" ry="4.5"/><path d="M21 8v8"/>',
  behance: '<path d="M3 6h5a3 3 0 0 1 0 6H3V6zM3 12h5.5a3 3 0 0 1 0 6H3v-6z"/><path d="M14 7h6"/><path d="M14 14.5h6a3 3 0 1 0-6 0 3 3 0 0 0 5.5 1.6"/>',
  dribbble: '<circle cx="12" cy="12" r="9"/><path d="M5 8.5c4.5 1 9 .5 13.5-2M8.5 4c3 3 5 7 6 13M3.5 13c5-1 11-1 16 1"/>',
  website: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.5 3.5 5.5 3.5 9s-1 6.5-3.5 9c-2.5-2.5-3.5-5.5-3.5-9s1-6.5 3.5-9z"/>',
};

export function parseSocialLinks(body: string): Array<{ platform: StarterSocialPlatform; url: string }> {
  const baseUrls: Record<StarterSocialPlatform, string> = {
    instagram: 'https://instagram.com/',
    facebook: 'https://facebook.com/',
    linkedin: 'https://linkedin.com/in/',
    x: 'https://x.com/',
    youtube: 'https://youtube.com/@',
    whatsapp: 'https://wa.me/',
    github: 'https://github.com/',
    email: 'mailto:',
    tiktok: 'https://tiktok.com/@',
    pinterest: 'https://pinterest.com/',
    snapchat: 'https://snapchat.com/add/',
    telegram: 'https://t.me/',
    threads: 'https://threads.net/@',
    reddit: 'https://reddit.com/u/',
    twitch: 'https://twitch.tv/',
    discord: 'https://discord.gg/',
    medium: 'https://medium.com/@',
    behance: 'https://behance.net/',
    dribbble: 'https://dribbble.com/',
    website: 'https://',
  };
  const detectPlatform = (val: string): StarterSocialPlatform => {
    const low = val.toLowerCase();
    if (low.includes('instagram')) return 'instagram';
    if (low.includes('facebook') || low.includes('fb.com') || low.includes('fb.me')) return 'facebook';
    if (low.includes('linkedin')) return 'linkedin';
    if (low.includes('youtube') || low.includes('youtu.be')) return 'youtube';
    if (low.includes('whatsapp') || low.includes('wa.me')) return 'whatsapp';
    if (low.includes('github')) return 'github';
    if (low.includes('tiktok')) return 'tiktok';
    if (low.includes('pinterest') || low.includes('pin.it')) return 'pinterest';
    if (low.includes('snapchat')) return 'snapchat';
    if (low.includes('t.me/') || low.includes('telegram')) return 'telegram';
    if (low.includes('threads.net') || low.includes('threads.com')) return 'threads';
    if (low.includes('reddit')) return 'reddit';
    if (low.includes('twitch')) return 'twitch';
    if (low.includes('discord')) return 'discord';
    if (low.includes('medium.com')) return 'medium';
    if (low.includes('behance')) return 'behance';
    if (low.includes('dribbble')) return 'dribbble';
    if (low.includes('x.com') || low.includes('twitter')) return 'x';
    return /^https?:\/\//i.test(val) ? 'website' : 'x';
  };
  const out: Array<{ platform: StarterSocialPlatform; url: string }> = [];
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const pipeIdx = line.indexOf('|');
    let platform: StarterSocialPlatform;
    let target: string;
    if (pipeIdx > 0) {
      const pRaw = line.slice(0, pipeIdx).trim().toLowerCase();
      if (pRaw === 'twitter') {
        platform = 'x';
      } else if ((STARTER_SOCIAL_PLATFORMS as readonly string[]).includes(pRaw)) {
        platform = pRaw as StarterSocialPlatform;
      } else {
        continue;
      }
      target = line.slice(pipeIdx + 1).trim();
    } else {
      platform = detectPlatform(line);
      target = line;
    }
    if (!target) continue;
    let url = target;
    if (!/^https?:\/\//i.test(url) && platform !== 'email' && /^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+\/\S*$|^www\.\S+$/i.test(url)) {
      url = `https://${url}`;
    } else if (!/^https?:\/\//i.test(url) && platform === 'website' && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(url)) {
      url = `https://${url}`;
    }
    if (!/^https?:\/\//i.test(url)) {
      const cleanHandle = url.replace(/^@/, '');
      if (platform === 'website') continue;
      url = platform === 'email' ? `mailto:${url}` : platform === 'whatsapp' ? `${baseUrls.whatsapp}${cleanHandle.replace(/[^\d]/g, '')}` : `${baseUrls[platform]}${cleanHandle}`;
    }
    if (isSafeStarterLink(url)) {
      out.push({ platform, url });
    }
  }
  return out;
}

export const STARTER_FONT_FAMILIES = [
  'sans', 'inter', 'poppins', 'montserrat', 'lato', 'opensans', 'raleway', 'geometric', 'humanist', 'grotesk', 'rounded',
  'serif', 'playfair', 'merriweather', 'lora', 'editorial', 'times', 'baskerville', 'slab',
  'mono', 'firacode', 'typewriter', 'display', 'casual',
  'calibri', 'arial', 'verdana', 'tahoma', 'lucida',
] as const;
export type StarterFontFamily = (typeof STARTER_FONT_FAMILIES)[number];

export const STARTER_ANIMATIONS = [
  'none', 'fade', 'slide-up', 'slide-down', 'slide-left', 'slide-right', 'zoom', 'zoom-out', 'flip', 'rotate',
  'pulse', 'float', 'bounce', 'fade-pulse',
] as const;
/** These keep repeating (a gentle loop); the rest play once as the block appears. */
export const STARTER_LOOPING_ANIMATIONS: readonly string[] = ['pulse', 'float', 'bounce', 'fade-pulse'];
export type StarterAnimation = (typeof STARTER_ANIMATIONS)[number];

export const SAFE_STARTER_GRADIENT_RE =
  /^linear-gradient\(\s*(?:\d{1,3}deg|to\s+(?:top|bottom|left|right)(?:\s+(?:left|right))?)\s*,\s*#[0-9a-fA-F]{6}(?:\s+\d{1,3}%)?(?:\s*,\s*#[0-9a-fA-F]{6}(?:\s+\d{1,3}%)?){1,3}\s*\)$/i;

export function isSafeStarterBgColor(v: string): boolean {
  const s = v.trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) || SAFE_STARTER_GRADIENT_RE.test(s);
}

export const StarterBlockStyleSchema = z.object({
  /** Entrance animation for this block. Overrides the page-wide animation; 'none' turns it off. */
  animation: z.enum(STARTER_ANIMATIONS).optional(),
  /** Picture shown behind this block. */
  bgImageDataUrl: z.string().trim().max(160_000).refine(isSafeStarterMediaDataUrl, 'Use a PNG, JPEG, or WebP image under 120 KB').optional(),
  fontSizePx: z.number().int().min(12).max(72).optional(),
  fontFamily: z.enum(STARTER_FONT_FAMILIES).optional(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
  align: z.enum(['left', 'center', 'right']).optional(),
  paddingPx: z.number().int().min(0).max(64).optional(),
  paddingTopPx: z.number().int().min(0).max(500).optional(),
  paddingRightPx: z.number().int().min(0).max(500).optional(),
  paddingBottomPx: z.number().int().min(0).max(500).optional(),
  paddingLeftPx: z.number().int().min(0).max(500).optional(),
  marginTopPx: z.number().int().min(0).max(500).optional(),
  marginRightPx: z.number().int().min(0).max(500).optional(),
  marginBottomPx: z.number().int().min(0).max(500).optional(),
  marginLeftPx: z.number().int().min(0).max(500).optional(),
  color: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  bgColor: z.string().trim().max(240).refine(isSafeStarterBgColor, 'Use a #RRGGBB color or linear-gradient(...)').optional(),
  imageWidthPct: z.number().int().min(20).max(100).optional(),
  imageWidthPx: z.number().int().min(40).max(960).optional(),
  imageHeightPx: z.number().int().min(40).max(800).optional(),
  boxWidthPx: z.number().int().min(120).max(960).optional(),
  boxHeightPx: z.number().int().min(24).max(1200).optional(),
  imageFit: z.enum(['cover', 'contain']).optional(),
  borderRadiusPx: z.number().int().min(0).max(500).optional(),
  shadow: z.boolean().optional(),
  hidden: z.boolean().optional(),
});
export type StarterBlockStyle = z.output<typeof StarterBlockStyleSchema>;

export interface StarterPageSection {
  /** Listed in the header menu under this name. */
  navLabel?: string;
  kind?: StarterWidgetKind;
  placement?: 'before_hero' | 'grid' | 'after_contact';
  title: string;
  body: string;
  icon: string;
  priceLabel?: string;
  ctaLabel?: string;
  linkUrl?: string | null;
  /** A small tag on a card, such as "Popular". */
  badge?: string;
  /** Which palette colour a strip uses. */
  tone?: 'primary' | 'secondary' | 'highlight';
  /** How a gallery's photos are arranged. */
  galleryLayout?: 'grid' | 'feature';
  /** A visitor can click a photo to see it larger. */
  galleryZoom?: boolean;
  /** Placeholder text the customer has not yet replaced or confirmed. Blocks publishing. */
  sample?: boolean;
  imageDataUrl?: string | null;
  /** What the picture shows, for people who cannot see it. */
  imageAlt?: string;
  galleryColumns?: number;
  galleryImages?: Array<{ imageDataUrl: string; caption?: string; alt?: string }>;
  direction?: 'column' | 'row';
  gapPx?: number;
  justifyContent?: 'start' | 'center' | 'end' | 'between';
  alignItems?: 'start' | 'center' | 'end' | 'stretch';
  children?: StarterPageSection[];
}

const StarterImageDataUrlSchema = z
  .preprocess(
    (v) => (v === '' ? null : v),
    z.string().trim().max(160_000).refine(isSafeStarterMediaDataUrl, 'Use a PNG, JPEG, or WebP image under 120 KB').nullable(),
  )
  .optional();

/** How many boxes can sit inside boxes (a box on the page is level 0). */
export const STARTER_MAX_NESTING = 3;
/** Most blocks one page can hold, nested ones included. */
export const STARTER_MAX_BLOCKS = 80;

/**
 * Built one level at a time, so the check never goes deeper than the limit: a draft nested
 * thousands of levels deep is refused with a plain message instead of breaking the save.
 */
function starterSectionSchema(levelsBelow: number): z.ZodType<StarterPageSection> {
  return z.object({
    kind: z.enum(STARTER_WIDGET_KINDS).optional(),
    placement: z.enum(['before_hero', 'grid', 'after_contact']).optional(),
    title: z.string().trim().min(1).max(60),
    body: z.string().trim().max(400),
    icon: z.string().trim().max(30).default('star'),
    priceLabel: z.string().trim().max(30).optional(),
    ctaLabel: z.string().trim().max(30).optional(),
    /** When set, the block is listed in the header menu under this name. */
    navLabel: z
      .string()
      .trim()
      .min(1)
      .max(24)
      .refine((v) => !/[<>]/.test(v), 'Use plain text')
      .optional(),
    badge: z
      .string()
      .trim()
      .max(20)
      .refine((v) => !/[<>]/.test(v), 'Use plain text')
      .optional(),
    sample: z.boolean().optional(),
    tone: z.enum(['primary', 'secondary', 'highlight']).optional(),
    galleryLayout: z.enum(['grid', 'feature']).optional(),
    galleryZoom: z.boolean().optional(),
    linkUrl: z
      .preprocess(
        (v) => (v === '' ? null : v),
        z.string().trim().max(500).refine(isSafeStarterLink, 'Use a web address, an email link or #contact').nullable(),
      )
      .optional(),
    imageDataUrl: StarterImageDataUrlSchema,
    imageAlt: z.string().trim().max(140).refine((v) => !/[<>]/.test(v), 'Use plain text').optional(),
    galleryColumns: z.number().int().min(2).max(4).optional(),
    galleryImages: z
      .array(
        z.object({
          imageDataUrl: z.string().trim().max(160_000).refine(isSafeStarterMediaDataUrl, 'Use a PNG, JPEG, or WebP image under 120 KB'),
          caption: z.string().trim().max(80).optional(),
          alt: z.string().trim().max(140).refine((v) => !/[<>]/.test(v), 'Use plain text').optional(),
        }),
      )
      .max(4)
      .optional(),
    direction: z.enum(['column', 'row']).optional(),
    gapPx: z.number().int().min(0).max(64).optional(),
    justifyContent: z.enum(['start', 'center', 'end', 'between']).optional(),
    alignItems: z.enum(['start', 'center', 'end', 'stretch']).optional(),
    children:
      levelsBelow > 0
        ? z.array(starterSectionSchema(levelsBelow - 1)).max(12).optional()
        : z
            .array(z.any())
            .max(0, `Boxes can only be placed ${STARTER_MAX_NESTING} levels deep. Move this box out of the others.`)
            .optional(),
  }) as unknown as z.ZodType<StarterPageSection>;
}

export const StarterPageSectionSchema: z.ZodType<StarterPageSection> = starterSectionSchema(STARTER_MAX_NESTING);

export function countStarterBlocks(sections: ReadonlyArray<StarterPageSection>): number {
  let n = 0;
  const stack: StarterPageSection[] = [...sections];
  while (stack.length > 0) {
    const s = stack.pop()!;
    n++;
    if (s.children) stack.push(...s.children);
  }
  return n;
}

// ---------------------------------------------------------------- guided questions (intake)

/** Who supplied an intake answer: the customer typed it, or they pressed "Decide for me". */
export const STARTER_INTAKE_SOURCES = ['customer', 'decided'] as const;
export const STARTER_INTAKE_KEYS = ['name', 'location', 'focus', 'audience', 'goal', 'launch'] as const;
export type StarterIntakeKey = (typeof STARTER_INTAKE_KEYS)[number];

/** Plain text only: no markup and no control characters. */
const intakeText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((s) => !/[<>]/.test(s) && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s), 'Use plain text without < or >');

export const StarterIntakeAnswerSchema = z.object({
  key: z.enum(STARTER_INTAKE_KEYS),
  /** Empty when the customer chose "Decide for me". */
  value: intakeText(200).default(''),
  source: z.enum(STARTER_INTAKE_SOURCES).default('customer'),
});

/** A colour like #0a7c78, or empty when the customer left it to the builder. */
const intakeColour = z.string().trim().regex(/^(#[0-9a-fA-F]{6})?$/, 'Use a colour like #0a7c78 or leave it empty').default('');
/** A small inline image (PNG, JPEG or WebP, 120 KB at most), or empty. */
const intakeImage = z
  .string()
  .trim()
  .max(160_000)
  .refine((v) => v === '' || isSafeStarterMediaDataUrl(v), 'Use a PNG, JPEG, or WebP image under 120 KB')
  .default('');
/** A choice from a fixed list, or empty when left to the builder. */
const intakeChoice = <T extends readonly [string, ...string[]]>(values: T) => z.enum(['', ...values] as ['', ...T[number][]]).default('');

/**
 * The look the customer picked before the first build. It speaks the design system's own vocabulary
 * (palette colours, scheme, radius, fonts, preset) and is only a starting point: every field may be empty,
 * and an empty field means "decide for me". The background and surface colours are always worked out by the builder.
 */
export const StarterIntakeBrandingSchema = z.object({
  primary: intakeColour,
  secondary: intakeColour,
  highlight: intakeColour,
  scheme: intakeChoice(['light', 'dark'] as const),
  radius: intakeChoice(STARTER_DESIGN_RADII),
  headingFont: intakeChoice(STARTER_DESIGN_FONT_IDS),
  bodyFont: intakeChoice(STARTER_DESIGN_FONT_IDS),
  presetId: intakeChoice(STARTER_DESIGN_PRESET_IDS),
  logoDataUrl: intakeImage,
  faviconDataUrl: intakeImage,
});
export type StarterIntakeBranding = z.output<typeof StarterIntakeBrandingSchema>;

/**
 * What the customer wants said on the page, from the content step. Every part is optional and never invented:
 * empty means "decide for me". Real testimonials only: the builder never makes one up from this.
 */
export const StarterIntakeContentSchema = z.object({
  tagline: intakeText(140).default(''),
  ctaLabel: intakeText(28).default(''),
  services: z.array(z.object({ title: intakeText(40), body: intakeText(200).default('') }).refine((x) => x.title.length > 0, 'Add a name')).max(8).default([]),
  testimonials: z.array(z.object({ quote: intakeText(160), name: intakeText(40).default('') }).refine((x) => x.quote.length > 0, 'Add the words')).max(4).default([]),
  gallery: z.array(intakeImage.refine((v) => v !== '', 'Add an image')).max(4).default([]),
});
export type StarterIntakeContent = z.output<typeof StarterIntakeContentSchema>;

/** Social profiles, one web address or handle per platform. Empty when not given. */
export const StarterIntakeLinksSchema = z.object({
  instagram: intakeText(120).default(''),
  facebook: intakeText(120).default(''),
  linkedin: intakeText(120).default(''),
  x: intakeText(120).default(''),
  youtube: intakeText(120).default(''),
  whatsapp: intakeText(120).default(''),
  github: intakeText(120).default(''),
  email: intakeText(120).default(''),
  tiktok: intakeText(120).default(''),
  pinterest: intakeText(120).default(''),
  snapchat: intakeText(120).default(''),
  telegram: intakeText(120).default(''),
  threads: intakeText(120).default(''),
  reddit: intakeText(120).default(''),
  twitch: intakeText(120).default(''),
  discord: intakeText(120).default(''),
  medium: intakeText(120).default(''),
  behance: intakeText(120).default(''),
  dribbble: intakeText(120).default(''),
  website: intakeText(120).default(''),
});
export type StarterIntakeLinks = z.output<typeof StarterIntakeLinksSchema>;

export const STARTER_INTAKE_PAGES = ['about', 'services', 'contact', 'gallery', 'blog'] as const;
export type StarterIntakePage = (typeof STARTER_INTAKE_PAGES)[number];
export const STARTER_INTAKE_TONES = ['friendly', 'professional', 'playful', 'luxury', 'bold', 'calm'] as const;
export type StarterIntakeTone = (typeof STARTER_INTAKE_TONES)[number];

/**
 * The last step: which extra pages to start with, the contact form, and the voice of the writing.
 * Home is always there. Every field may be empty, which means "decide for me".
 */
export const StarterIntakeFinishSchema = z.object({
  pages: z.array(z.enum(STARTER_INTAKE_PAGES)).max(STARTER_INTAKE_PAGES.length).default([]),
  contactForm: z.enum(['', 'on', 'off']).default(''),
  tone: z.enum(['', ...STARTER_INTAKE_TONES]).default(''),
});
export type StarterIntakeFinish = z.output<typeof StarterIntakeFinishSchema>;

export const StarterIntakeSchema = z.object({
  version: z.literal(1).default(1),
  answers: z.array(StarterIntakeAnswerSchema).max(6).default([]),
  /** Optional details the customer wants on the page. Never invented. */
  contact: z
    .object({
      phone: intakeText(40).default(''),
      address: intakeText(160).default(''),
      hours: intakeText(160).default(''),
    })
    .optional(),
  /** The look chosen on the brand step. Left out when nothing was chosen. */
  branding: StarterIntakeBrandingSchema.optional(),
  /** Words and pictures from the content step. Left out when nothing was given. */
  content: StarterIntakeContentSchema.optional(),
  /** Social profiles from the content step. Left out when none were given. */
  links: StarterIntakeLinksSchema.optional(),
  /** Pages, contact form and tone from the last step. Left out when nothing was chosen. */
  finish: StarterIntakeFinishSchema.optional(),
});
export type StarterIntake = z.output<typeof StarterIntakeSchema>;
export type StarterIntakeAnswer = z.output<typeof StarterIntakeAnswerSchema>;

export interface StarterIntakeQuestion {
  key: StarterIntakeKey;
  label: string;
  placeholder: string;
  /** Quick-pick answers; the customer can still type their own. */
  choices?: readonly string[];
}

const BUSINESS_QUESTIONS: readonly StarterIntakeQuestion[] = [
  { key: 'name', label: 'What is your business called?', placeholder: 'e.g. Paws & Polish' },
  { key: 'location', label: 'Where are you located?', placeholder: 'e.g. Leeds, UK, or online only' },
  { key: 'audience', label: 'Who are your main customers?', placeholder: 'e.g. busy families, local dog owners' },
  {
    key: 'goal',
    label: 'What is the main goal of your site?',
    placeholder: 'e.g. get more bookings',
    choices: ['Get calls', 'Get bookings', 'Sell online', 'Get enquiries'],
  },
];

/** Questions per website type. Types without their own list use the business questions. */
export const STARTER_INTAKE_QUESTIONS: Partial<Record<StarterPageCategory, readonly StarterIntakeQuestion[]>> = {
  business: BUSINESS_QUESTIONS,
  portfolio: [
    { key: 'name', label: 'Your name or studio name?', placeholder: 'e.g. Maya Rao Studio' },
    { key: 'focus', label: 'What kind of work do you do?', placeholder: 'e.g. wedding photography, brand design' },
    { key: 'audience', label: 'Who do you want to reach?', placeholder: 'e.g. couples, small businesses' },
    {
      key: 'goal',
      label: 'What is the main goal of your site?',
      placeholder: 'e.g. get hired for projects',
      choices: ['Get hired', 'Show my work', 'Sell my work', 'Get enquiries'],
    },
  ],
  blog: [
    { key: 'name', label: 'What is your blog called?', placeholder: 'e.g. The Weekend Cook' },
    { key: 'focus', label: 'What will you write about?', placeholder: 'e.g. home cooking, travel, personal finance' },
    { key: 'audience', label: 'Who is it for?', placeholder: 'e.g. beginners, busy parents' },
    {
      key: 'goal',
      label: 'What is the main goal of your blog?',
      placeholder: 'e.g. grow my readers',
      choices: ['Grow readers', 'Collect subscribers', 'Build authority', 'Share my story'],
    },
  ],
  coming_soon: [
    { key: 'name', label: 'What is your brand called?', placeholder: 'e.g. Northwind Coffee' },
    { key: 'focus', label: 'What are you launching?', placeholder: 'e.g. a coffee subscription' },
    { key: 'launch', label: 'Launch date, if you know it', placeholder: 'e.g. March 2027' },
    {
      key: 'goal',
      label: 'What is the main goal of this page?',
      placeholder: 'e.g. collect interest',
      choices: ['Build interest', 'Get contacts', 'Announce the launch'],
    },
  ],
};

export function starterIntakeQuestions(category: StarterPageCategory): readonly StarterIntakeQuestion[] {
  return STARTER_INTAKE_QUESTIONS[category] ?? BUSINESS_QUESTIONS;
}

/** The most extra pages a site can have besides its home page. */
export const STARTER_MAX_SUBPAGES = 12;

/**
 * One extra page of a site (About, Contact, Privacy...). It shares the site's look, header and footer; it has its own address
 * and its own text and blocks. The home page stays the main content of the site.
 */
export const StarterSubPageSchema = z.object({
  /** Where the page lives, for example /about. Lower case letters, numbers and dashes only. */
  path: z
    .string()
    .trim()
    .toLowerCase()
    .max(40)
    .regex(/^\/[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use a short web address such as /about'),
  /** The name shown in lists and in the browser tab. */
  title: z.string().trim().min(1).max(60),
  headline: z.string().trim().min(1).max(120),
  tagline: z.string().trim().max(200).default(''),
  description: z.string().trim().max(1000).default(''),
  sections: z.array(StarterPageSectionSchema).max(24).default([]),
  styles: z.record(z.string(), StarterBlockStyleSchema).optional(),
  /** The title search engines and browser tabs show. Empty uses the page name and the site name. */
  metaTitle: z.string().trim().max(70).optional(),
  /** The short text search engines show under the title. Empty uses the line under the headline or the introduction. */
  metaDescription: z.string().trim().max(160).optional(),
  /** Show a contact form on this page. Empty follows the site's setting. Messages go to the account owner's email. */
  contactForm: z.boolean().optional(),
});
export type StarterSubPage = z.output<typeof StarterSubPageSchema>;

export const StarterPageContentSchema = z.object({
  category: z.enum(STARTER_PAGE_CATEGORIES),
  siteTitle: z.string().trim().min(1).max(80),
  headline: z.string().trim().min(1).max(120),
  tagline: z.string().trim().max(200).default(''),
  description: z.string().trim().max(1000).default(''),
  contactEmail: z.preprocess((v) => (v === '' ? null : v), z.string().trim().email().max(254).nullable()).default(null),
  ctaLabel: z.string().trim().min(1).max(40),
  ctaUrl: z
    .preprocess(
      (v) => (v === '' ? null : v),
      z.string().trim().max(500).refine(isSafeStarterLink, 'Use a web address, an email link or #contact').nullable(),
    )
    .default(null),
  themePreset: z.string().trim().max(30).default('teal'),
  accentColor: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #0a7c78').default('#0a7c78'),
  gridColumns: z.number().int().min(1).max(4).optional(),
  /** Show a contact form on the page. Messages go to the account owner's email, never to an address on the page. */
  contactForm: z.boolean().optional(),
  /** Picture behind the whole page. */
  backgroundImageDataUrl: z.preprocess(
    (v) => (v === '' ? null : v),
    z.string().trim().max(160_000).refine(isSafeStarterMediaDataUrl, 'Use a PNG, JPEG, or WebP image under 120 KB').nullable(),
  ).optional(),
  /** The small icon shown on the browser tab. */
  faviconDataUrl: z.preprocess(
    (v) => (v === '' ? null : v),
    z.string().trim().max(160_000).refine(isSafeStarterMediaDataUrl, 'Use a PNG, JPEG, or WebP image under 120 KB').nullable(),
  ).optional(),
  /** How much the page colour covers the background picture, 0 (none) to 80. */
  backgroundOverlayPct: z.number().int().min(0).max(80).optional(),
  /** Entrance animation for every block on the page (a block can override it). */
  animation: z.enum(STARTER_ANIMATIONS).optional(),
  mediaDataUrl: z
    .preprocess(
      (v) => (v === '' ? null : v),
      z.string().trim().max(160_000).refine(isSafeStarterMediaDataUrl, 'Use a PNG, JPEG, or WebP image under 120 KB').nullable(),
    )
    .optional(),
  /** What the main picture shows, for people who cannot see it. */
  mediaAlt: z.string().trim().max(140).refine((v) => !/[<>]/.test(v), 'Use plain text').optional(),
  /** What the customer answered in the guided questions. Kept so later edits stay true to it. */
  intake: StarterIntakeSchema.optional(),
  /** The page's look: mood, font pair and five colours. Pages without it keep the original look. */
  design: StarterDesignSchema.optional(),
  /** One font for the whole page (header, menu, footer and all text), chosen by the customer. Fonts set on single blocks still win. */
  siteFont: z.enum(STARTER_FONT_FAMILIES).optional(),
  /** The header and footer. Pages without it keep the original one-line header and footer. */
  chrome: StarterChromeSchema.optional(),
  /** How the page is laid out (hero style). Pages without it keep the original hero. */
  layout: StarterLayoutSchema.optional(),
  sections: z.array(StarterPageSectionSchema).max(24).default([]),
  styles: z.record(z.string(), StarterBlockStyleSchema).optional(),
  /** When the site has its own contact page: the short text and the button label the home page's contact section shows. */
  contactHeading: z.string().trim().max(60).refine((v) => !/[<>]/.test(v), 'Use plain text').optional(),
  contactSummary: z.string().trim().max(200).refine((v) => !/[<>]/.test(v), 'Use plain text').optional(),
  contactButton: z.string().trim().max(24).refine((v) => !/[<>]/.test(v), 'Use plain text').optional(),
  /** Names for the fixed header menu items, and which of them to leave out. */
  menuNames: z
    .object({
      home: z.string().trim().min(1).max(24).refine((v) => !/[<>]/.test(v), 'Use plain text').optional(),
      about: z.string().trim().min(1).max(24).refine((v) => !/[<>]/.test(v), 'Use plain text').optional(),
      contact: z.string().trim().min(1).max(24).refine((v) => !/[<>]/.test(v), 'Use plain text').optional(),
    })
    .optional(),
  menuHidden: z.array(z.enum(['home', 'about', 'contact'])).max(3).optional(),
  /** Extra pages of the site, each at its own address. A site without them is one page, as before. */
  pages: z.array(StarterSubPageSchema).max(STARTER_MAX_SUBPAGES).optional(),
  /** Search title and description for this page. Extra pages set them from their own fields. */
  metaTitle: z.string().trim().max(70).optional(),
  metaDescription: z.string().trim().max(160).optional(),
}).superRefine((c, ctx) => {
  const seen = new Set<string>();
  (c.pages ?? []).forEach((p, i) => {
    if (seen.has(p.path)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['pages', i, 'path'], message: `Two pages use the address ${p.path}. Give each page its own address.` });
    }
    seen.add(p.path);
    if (countStarterBlocks(p.sections) > STARTER_MAX_BLOCKS) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['pages', i, 'sections'], message: `A page can hold up to ${STARTER_MAX_BLOCKS} blocks. Remove some blocks and try again.` });
    }
  });
  if (countStarterBlocks(c.sections) > STARTER_MAX_BLOCKS) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['sections'],
      message: `A page can hold up to ${STARTER_MAX_BLOCKS} blocks. Remove some blocks and try again.`,
    });
  }
});
export type StarterPageContent = z.output<typeof StarterPageContentSchema>;

/** Normalises a request path for matching an extra page: no query, no trailing slash, lower case. "/" for the home page. */
export function normalizeStarterPath(pathAndQuery: string): string {
  const raw = (pathAndQuery.split(/[?#]/)[0] ?? '').toLowerCase();
  const trimmed = raw.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

/** The content of one extra page as a full page: the site's look, header and footer with the page's own text and blocks. */
export function starterSubPageContent(c: StarterPageContent, p: StarterSubPage): StarterPageContent {
  const { pages: _pages, ...site } = c;
  void _pages;
  // Links to a spot on the home page (#about) must lead back to the home page from here (/#about).
  const model = starterChromeModel(c);
  const toHome = (l: StarterChromeLink): StarterChromeLink => (l.href.startsWith('#') ? { ...l, href: `/${l.href}` } : l);
  const chrome =
    c.chrome && model
      ? {
          ...c.chrome,
          header: {
            ...c.chrome.header,
            homeHref: '/' as const,
            ...(c.chrome.header.menu ? { menuLinks: model.header.menu.map(toHome) } : {}),
            ...(model.header.button?.url.startsWith('#') ? { buttonUrl: `/${model.header.button.url}` } : {}),
          },
          footer: { ...c.chrome.footer, ...(c.chrome.footer.links ? { customLinks: model.footer.links.map(toHome) } : {}) },
        }
      : c.chrome;
  return {
    ...site,
    ...(chrome ? { chrome } : {}),
    headline: p.headline,
    tagline: p.tagline,
    description: p.description,
    metaTitle: (p.metaTitle?.trim() || `${p.title} | ${c.siteTitle}`).slice(0, 70),
    metaDescription: (p.metaDescription?.trim() || p.tagline || p.description || p.sections.find((s) => s.body.trim())?.body || '').trim().slice(0, 160) || undefined,
    sections: p.sections,
    styles: p.styles,
    mediaDataUrl: null,
    contactForm: p.contactForm ?? c.contactForm,
    ...(c.contactHeading ? { contactHeading: c.contactHeading } : {}),
    layout: { version: 1, hero: 'minimal' },
  };
}

/** Version of the website rules the customer agrees to before publishing. Change it when the rules change, so everyone is asked again. */
export const STARTER_RULES_VERSION = '2026-12-18';
export const STARTER_RULES_SUMMARY: readonly string[] = [
  'I am responsible for everything my website says and shows.',
  'My website will not imitate a person or company, offer another company\'s login or support, or ask visitors for passwords, card numbers or security codes.',
  'My website will not contain malware, illegal goods or services, or adult or hateful content, and I have the right to use all the text and images on it.',
  'Zoiko Domains may take my website down if it receives a credible report or believes these rules were broken.',
];

export interface StarterPageDto {
  /** The project's own id. For a site made before projects existed it is the same as its domain's id. */
  projectId: string;
  /** The domain the website is attached to, or null while it is only a draft. */
  domainId: string | null;
  /** PUBLISHED once a version has gone live (it may still have a newer draft). */
  status: 'DRAFT' | 'PUBLISHED';
  draft: StarterPageContent;
  /** What visitors currently see, or null when nothing is live. */
  published: StarterPageContent | null;
  hasUnpublishedChanges: boolean;
  publishedAt: string | null;
  draftUpdatedAt: string;
  /** Disabled by Zoiko after a report. The owner is not told why here; they contact support. */
  suspended: boolean;
  /** An earlier live version exists, so "Restore previous version" is possible. */
  hasPreviousVersion: boolean;
  previousPublishedAt: string | null;
  /** The owner has already accepted the current website rules, so publishing does not ask again. */
  rulesAccepted: boolean;
  /** Goes up on every change to the draft. Send it back when saving, so a save from an out-of-date screen is refused. */
  draftVersion: number;
}

/** Where a domain stands in pointing its website traffic at our servers. */
export type SiteConnectionState =
  /** Both hosts point at us. */
  | 'CONNECTED'
  /** Not pointing at us yet (saved records still spreading, or the owner must add them). */
  | 'WAITING_FOR_DNS'
  /** Our web servers are not configured yet; nothing the owner can do. */
  | 'UNAVAILABLE';

export interface SiteConnectionDto {
  state: SiteConnectionState;
  /** DNS is hosted by us, so the records are added for the owner. */
  managedDns: boolean;
  forwardingIp: string | null;
  hosts: Array<{ host: string; fqdn: string; dnsReady: boolean }>;
  /** The records the owner adds at their own DNS provider (only when DNS is not ours and not yet ready). */
  recordsToAdd: Array<{ type: 'A'; name: string; value: string; ttl: number }>;
  message: string;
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
  /** Domain order the invoice is for (null for Zoiko Mail charges). */
  orderId: string | null;
  /** Zoiko Mail charge the invoice is for (null for domain orders). */
  mailChargeId: string | null;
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
        'Step 1: place and pay for the transfer order here FIRST (no authorization code is needed).',
        `Step 2: only after that, ask your current registrar to change the domain's IPS tag to ${OPENPROVIDER_IPS_TAG}. Do not change the tag before ordering here, or the domain arrives without an order and support has to add it to your account.`,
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

export interface ChatbotBundleSuggestion {
  id: 'whois_privacy' | 'zoiko_mail' | 'zoiko_cloud';
  title: string;
  subtitle: string;
  badge: string;
  href?: string;
}

export type ChatbotAction =
  | {
      type: 'navigate';
      label: string;
      href: string;
      autoRedirect: boolean;
    }
  | {
      type: 'add_to_cart';
      label: string;
      autoAdd?: boolean;
      domain: {
        domainName: string;
        displayName: string;
        unitPriceMinor: number;
        currency: string;
        years: number;
        premium: boolean;
      };
      bundles?: ChatbotBundleSuggestion[];
    }
  | {
      type: 'toggle_autorenew';
      label: string;
      domainId: string;
      domainName: string;
      nextValue: boolean;
    }
  | {
      type: 'toggle_domain_setting';
      setting: 'registrarLock' | 'privacyEnabled';
      label: string;
      domainId: string;
      domainName: string;
      nextValue: boolean;
    }
  | {
      type: 'open_ticket_form';
      label: string;
      suggestedSubject?: string;
    }
  | {
      type: 'domain_suggestions';
      domains: Array<{
        domainName: string;
        displayName: string;
        unitPriceMinor: number;
        currency: string;
        years: number;
        premium: boolean;
      }>;
    };

export interface ChatbotAvailabilitySummary {
  domainName: string;
  displayName: string;
  available: boolean;
  premium: boolean;
  unitPriceMinor: number;
  currency: string;
  years: number;
}

export interface ChatbotResponseDto {
  reply: string;
  action?: ChatbotAction;
  suggestions: string[];
}

export interface ChatbotDomainSummary {
  domainId?: string;
  nameULabel: string;
  lifecycleState?: string;
  expiresAt?: string | null;
  autoRenew?: boolean;
  registrarLock?: boolean;
  dnssecEnabled?: boolean;
  privacyEnabled?: boolean;
}

const CHATBOT_ALLOWED_ROUTE_PREFIXES = [
  '/domains/search',
  '/domains',
  '/builder',
  '/zalfie',
  '/cart',
  '/checkout',
  '/dns-security',
  '/connections',
  '/email',
  '/transfers',
  '/renewals',
  '/billing/orders',
  '/bulk',
  '/account',
  '/forgot-password',
  '/support',
  '/docs',
  '/status',
  '/abuse',
];

function isSafeChatbotRoute(href: string): boolean {
  const pathOnly = href.split('?')[0]?.split('#')[0] ?? '';
  return CHATBOT_ALLOWED_ROUTE_PREFIXES.some(
    (prefix) => pathOnly === prefix || pathOnly.startsWith(`${prefix}/`),
  );
}

function formatChatbotUsd(minor: number): string {
  return `$${(minor / 100).toFixed(2)}`;
}

/** Domain names in free text. Handles two-part endings such as .co.uk and .com.au. */
const CHATBOT_DOMAIN_PATTERN = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.(?:(?:co|com|org|net|ac|gov|ltd|plc|me)\\.[a-z]{2}|[a-z]{2,24})';

export function extractChatbotDomainsFromText(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(new RegExp('\\b(' + CHATBOT_DOMAIN_PATTERN + ')\\b', 'gi'))) {
    const d = m[1]!.toLowerCase();
    // ".co.uk" or "org.uk" on its own is an extension, not a domain name to look up.
    const parts = d.split('.');
    if (EXTENSIONS_CATALOG.some((e) => e.tld.slice(1) === d)) continue;
    if (parts.length === 2 && ['co', 'org', 'me', 'ltd', 'plc', 'net', 'com', 'ac', 'gov', 'sch', 'nhs'].includes(parts[0]!) && parts[1]!.length === 2) continue;
    if (!out.includes(d)) out.push(d);
  }
  return out;
}

/** True when the user wants to redirect or forward a domain (not buy one). */
export function isChatbotRedirectRequest(text: string): boolean {
  return /\b(redirect(?:ed|ing|s)?|forward(?:ed|ing|s)?|point(?:ing)? (?:it |them )?to)\b/i.test(text);
}

function extractChatbotDomainCandidate(text: string): string | null {
  return extractChatbotDomainsFromText(text)[0] ?? null;
}

function extractChatbotTldMention(text: string) {
  const sorted = [...EXTENSIONS_CATALOG].sort((a, b) => b.tld.length - a.tld.length);
  for (const ext of sorted) {
    const escaped = ext.tld.replace('.', '\\.');
    if (new RegExp(`(^|[\\s(,"'])${escaped}(\\b|\\s|$|[?!.,)"'])`, 'i').test(text)) {
      return ext;
    }
  }
  return null;
}

/** Every extension named in the text (".com or .tech" -> both), in the order they appear. */
function extractChatbotTldMentions(text: string) {
  const found: Array<{ ext: (typeof EXTENSIONS_CATALOG)[number]; at: number }> = [];
  for (const ext of EXTENSIONS_CATALOG) {
    const escaped = ext.tld.replace('.', '\\.');
    const m = new RegExp(`(^|[\\s(,"'])${escaped}(\\b|\\s|$|[?!.,)"'])`, 'i').exec(text);
    if (m) found.push({ ext, at: m.index });
  }
  // ".co" inside ".co.uk" is part of the longer extension, not a second one.
  const whole = found.filter((x) => !found.some((y) => y !== x && y.at === x.at && y.ext.tld.length > x.ext.tld.length));
  return whole.sort((a, b) => a.at - b.at).map((x) => x.ext);
}

const CHATBOT_DEFAULT_SUGGESTIONS = [
  'How do I buy a domain?',
  'What extensions do you support?',
  'Set up DNS or email',
  'How do transfers and 60-day lock work?',
];

const CHATBOT_CANONICAL_TERMS = [
  // Domain & TLD terms
  'domain',
  'domains',
  'extension',
  'extensions',
  'search',
  'register',
  'registration',
  'purchase',
  'price',
  'pricing',
  'cost',
  'cheap',
  'cheapest',
  'premium',
  'available',
  'availability',
  'suggest',
  'suggestions',
  'ideas',
  'name',
  'names',
  'brand',
  // DNS & Security
  'records',
  'record',
  'cname',
  'nameserver',
  'nameservers',
  'dnssec',
  'whois',
  'privacy',
  'lock',
  'unlock',
  'registrar',
  'security',
  'protection',
  'certificate',
  'forwarding',
  'redirect',
  'subdomain',
  'cloudflare',
  'vercel',
  'workspace',
  'google',
  'email',
  'mail',
  // Transfers & Renewals
  'transfer',
  'transfers',
  'inbound',
  'outbound',
  'auth',
  'code',
  'icann',
  'renewal',
  'renewals',
  'renew',
  'expire',
  'expiring',
  'expiry',
  'auto',
  'autorenew',
  'grace',
  'redemption',
  'enable',
  'disable',
  'toggle',
  'status',
  'manage',
  'check',
  'audit',
  'health',
  // Billing, Cart, Support, Account
  'billing',
  'order',
  'orders',
  'invoice',
  'invoices',
  'receipt',
  'payment',
  'payments',
  'card',
  'cards',
  'refund',
  'currency',
  'currencies',
  'convert',
  'conversion',
  'exchange',
  'rate',
  'rates',
  'rupee',
  'rupees',
  'dollar',
  'dollars',
  'euro',
  'euros',
  'pound',
  'pounds',
  'cart',
  'checkout',
  'coupon',
  'coupons',
  'promo',
  'discount',
  'offer',
  'offers',
  'support',
  'ticket',
  'tickets',
  'help',
  'contact',
  'account',
  'profile',
  'password',
  'login',
  'signin',
  'signup',
  'latest',
  'recent',
  'current',
  'currently',
  'registrar',
  'registrant',
  'registry',
  'rgp',
  'wdrp',
  'udrp',
  'ips',
  'tag',
  'nominet',
  'epp',
  'authcode',
  'authcodes',
  'tld',
  'tlds',
  'gtld',
  'cctld',
  'whois',
  'propagation',
  'aaaa',
  'txt',
  'srv',
  'caa',
  'ttl',
  'spf',
  'dkim',
  'dmarc',
  'ssl',
  'tls',
  'https',
  'webmail',
  'mailbox',
  'mailboxes',
  'alias',
  'aliases',
  'quota',
  'storage',
  '2fa',
  'totp',
  'otp',
  'authenticator',
  'passkey',
  'passkeys',
  'session',
  'sessions',
  'verify',
  'verified',
  'verification',
  'unverified',
  'abuse',
  'phishing',
  'malware',
  'spam',
  'hold',
  'holds',
  'suspended',
  'suspend',
  'restore',
  'recovery',
  'recover',
  'bulk',
  'csv',
  'export',
  'import',
  'tax',
  'vat',
  'gst',
  'exempt',
  'exemption',
  'credit',
  'credits',
  'dispute',
  'disputes',
  'chargeback',
  'partial',
  'receipts',
  'website',
  'websites',
  'connections',
  'year',
  'years',
  // Zoiko Ecosystem & Group
  'zoiko',
  'zoikoid',
  'zoikomail',
  'zoikocloud',
  'zoikogroup',
  'zoikotech',
  'zoikomobile',
  'zoikoorbit',
  'zoikotime',
  'zoikosuite',
  'zoikonex',
  'zoikoshield',
  'zoikoassure',
  'zoikopal',
  'zoikosema',
  'zoikostream',
  'zoikomeds',
  'zoikosupply',
  'ecosystem',
  'subsidiaries',
  'headquarters',
  // Multilingual triggers
  'namaste',
  'kharidna',
  'madad',
  'hola',
  'cuanto',
  'precio',
  'comprar',
  'dominio',
  'ayuda',
  'factura',
  'renovar',
  'transferir',
  'bonjour',
  'salut',
  'combien',
  'acheter',
  'domaine',
  'aide',
  'merci',
  'renouveler',
  'hallo',
  'kaufen',
  'hilfe',
  'rechnung',
  'quanto',
  'ajuda',
  'fatura',
  'hello',
  'morning',
  'afternoon',
  'evening',
] as const;

const CHATBOT_TERM_SET = new Set<string>(CHATBOT_CANONICAL_TERMS);
const CHATBOT_PROTECTED_WORDS = new Set<string>([
  'turn',
  'view',
  'free',
  'open',
  'show',
  'what',
  'when',
  'where',
  'which',
  'with',
  'from',
  'that',
  'this',
  'your',
  'have',
  'does',
  'will',
  'work',
  'works',
  'days',
  'make',
  'find',
  'give',
  'take',
  'want',
  'need',
  'some',
  'another',
  'other',
  'existing',
  'change',
  'switch',
  'move',
  'keep',
  'hide',
  'reveal',
  'copy',
  'upload',
  'download',
  'delete',
  'remove',
  'cancel',
  'active',
  'expired',
  'pending',
  'failed',
  'paused',
  'explore',
  'setup',
  'configure',
  'setting',
  'settings',
  'dark',
  'light',
  'mode',
  'theme',
  'night',
  'inbox',
  'more',
  'many',
  'much',
  'here',
  'there',
  'they',
  'them',
  'then',
  'than',
  'just',
  'only',
  'also',
  'very',
  'good',
  'best',
  'like',
  'know',
  'tell',
  'into',
  'about',
  'after',
  'before',
  'other',
  'start',
  'stop',
]);

function damerauLevenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i]![0] = i;
  for (let j = 0; j <= n; j++) dp[0]![j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(
        dp[i - 1]![j]! + 1,
        dp[i]![j - 1]! + 1,
        dp[i - 1]![j - 1]! + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2]![j - 2]! + 1);
      }
      dp[i]![j] = val;
    }
  }
  return dp[m]![n]!;
}

function fuzzyCorrectChatbotToken(token: string): string {
  if (token.length < 4 || CHATBOT_TERM_SET.has(token) || CHATBOT_PROTECTED_WORDS.has(token)) {
    return token;
  }
  const maxDist = token.length >= 7 ? 2 : 1;
  let bestTerm = token;
  let bestDist = maxDist + 1;

  for (const term of CHATBOT_CANONICAL_TERMS) {
    if (Math.abs(token.length - term.length) > maxDist) continue;
    const dist = damerauLevenshtein(token, term);
    if (dist > maxDist) continue;
    if (dist === 2 && token[0] !== term[0]) continue;
    if (
      dist < bestDist ||
      (dist === bestDist && Math.abs(token.length - term.length) < Math.abs(token.length - bestTerm.length))
    ) {
      bestDist = dist;
      bestTerm = term;
      if (dist === 1) break;
    }
  }
  return bestTerm;
}

function normalizeChatbotQuery(raw: string): string {
  const preNormalized = raw
    .toLowerCase()
    .replace(/\b(zoik|zoikp)\b/g, 'zoiko')
    .replace(/\bzoik(id|mail|cloud|group|tech|mobile|meds|time|suite|nex|shield|sema|stream|orbit|pal)\b/g, 'zoiko$1')
    .replace(/\b(dnss|dnsz)\b/g, 'dns')
    .replace(/\b(tlds)\b/g, 'tld')
    .replace(/\b(bui|byu|buiy)\b/g, 'buy')
    .replace(/\b(renw)\b/g, 'renew');

  return preNormalized
    .split(/(\s+)/)
    .map((part) => {
      if (!part || /^\s+$/.test(part) || /[./@]/.test(part)) {
        return part;
      }
      return part.replace(/[a-z]{4,}/g, (word) => fuzzyCorrectChatbotToken(word));
    })
    .join('');
}

export type ChatbotLanguage = 'en' | 'hi' | 'es' | 'fr' | 'ar' | 'de' | 'pt';

export function detectChatbotLanguage(text: string): ChatbotLanguage {
  if (
    /[\u0900-\u097F]/.test(text) ||
    /\b(namaste|kaise|kya|kitna|kharidna|madad|hindi|डोमेन|कीमत|बिलिंग)\b/i.test(text)
  ) {
    return 'hi';
  }
  if (/[\u0600-\u06FF]/.test(text)) {
    return 'ar';
  }
  if (
    /[¿¡]|\b(hola|cuanto|cuánto|precio|comprar|dominio|ayuda|gracias|espanol|español|factura|renovar|transferir)\b/i.test(
      text,
    )
  ) {
    return 'es';
  }
  if (
    /\b(bonjour|salut|combien|acheter|domaine|aide|merci|francais|français|facture|renouveler|transférer)\b/i.test(
      text,
    )
  ) {
    return 'fr';
  }
  if (/\b(hallo|guten tag|kaufen|wie viel|hilfe|danke|deutsch|rechnung|verlängern)\b/i.test(text)) {
    return 'de';
  }
  if (
    /\b(ola|olá|quanto|comprar|domínio|ajuda|obrigado|obrigada|portugues|português|fatura|renovar)\b/i.test(
      text,
    )
  ) {
    return 'pt';
  }
  return 'en';
}

type LocalizedTopicKey = 'buy' | 'dns' | 'transfers' | 'renewals' | 'billing' | 'coupons' | 'support';

const LOCALIZED_TOPICS: Record<
  Exclude<ChatbotLanguage, 'en'>,
  Record<LocalizedTopicKey, string>
> = {
  hi: {
    buy: `Zoiko Domains पर आप ${EXTENSIONS_CATALOG.length} एक्सटेंशन में डोमेन की उपलब्धता और कीमत देख सकते हैं, मुफ्त WHOIS प्राइवेसी चुन सकते हैं और सुरक्षित भुगतान कर सकते हैं।`,
    dns: 'DNS & Security में आप A, AAAA, CNAME, MX, TXT, SRV, CAA रिकॉर्ड्स, नेमसर्वर, DNSSEC और Google Workspace या Vercel टेम्पलेट्स आसानी से सेट कर सकते हैं।',
    transfers: 'इनबाउंड ट्रांसफर से आपके डोमेन में +1 साल जुड़ता है (अनलॉक और EPP कोड आवश्यक है)। आउटबाउंड ट्रांसफर के लिए Transfers पेज पर कोड देखें।',
    renewals: 'आप 1+ साल के लिए मैन्युअल रिन्यू कर सकते हैं या Auto-Renew चालू कर सकते हैं। समाप्ति से 30, 7 और 1 दिन पहले रिमाइंडर भेजे जाते हैं।',
    billing: 'Billing & Orders में आप ऑर्डर इतिहास देख सकते हैं, PDF चालान डाउनलोड कर सकते हैं, भुगतान कार्ड और टैक्स विवरण मैनेज कर सकते हैं।',
    coupons: 'आप चेकआउट से पहले Your Cart में सक्रिय प्रोमो या कूपन कोड (प्रतिशत या निश्चित छूट) लागू कर सकते हैं।',
    support: 'आप Help & Support पेज या यहीं चैट में सपोर्ट टिकट सबमिट कर सकते हैं।',
  },
  es: {
    buy: `En Zoiko Domains puedes buscar disponibilidad en ${EXTENSIONS_CATALOG.length} extensiones, elegir de 1 a 10 años, añadir privacidad WHOIS gratis y pagar de forma segura.`,
    dns: 'En DNS & Security puedes gestionar registros A, AAAA, CNAME, MX, TXT, SRV y CAA, servidores de nombres, DNSSEC y plantillas de Google Workspace o Vercel.',
    transfers: 'Las transferencias entrantes añaden +1 año al dominio (requiere desbloqueo y código EPP). Puedes iniciar o gestionar transferencias en la página Transfers.',
    renewals: 'Puedes renovar manualmente por 1 o más años o activar Auto-Renew. Enviamos recordatorios 30, 7 y 1 día antes del vencimiento.',
    billing: 'En Billing & Orders puedes ver tu historial de pedidos, descargar facturas en PDF, gestionar tarjetas guardadas y añadir tu NIF/VAT.',
    coupons: 'Puedes aplicar códigos promocionales o cupones activos (descuento porcentual o fijo) en Tu Carrito antes de pagar.',
    support: 'Puedes enviar un ticket de soporte desde Help & Support o directamente desde este chat.',
  },
  fr: {
    buy: `Sur Zoiko Domains, vous pouvez vérifier la disponibilité sur ${EXTENSIONS_CATALOG.length} extensions, choisir une durée de 1 à 10 ans, activer la confidentialité WHOIS gratuite et payer en toute sécurité.`,
    dns: 'Dans DNS & Security, gérez vos enregistrements A, AAAA, CNAME, MX, TXT, SRV et CAA, serveurs de noms, DNSSEC et modèles Google Workspace ou Vercel.',
    transfers: 'Les transferts entrants ajoutent +1 an à votre domaine (déverrouillage et code EPP requis). Gérez vos transferts sur la page Transfers.',
    renewals: 'Vous pouvez renouveler manuellement pour 1 an ou plus, ou activer Auto-Renew. Des rappels sont envoyés 30, 7 et 1 jour avant expiration.',
    billing: 'Dans Billing & Orders, consultez vos commandes, téléchargez vos factures PDF et gérez vos moyens de paiement ou informations fiscales.',
    coupons: 'Vous pouvez appliquer un code promo ou coupon actif dans Votre Panier avant le paiement.',
    support: 'Vous pouvez créer un ticket d’assistance sur la page Help & Support ou directement ici.',
  },
  ar: {
    buy: `في Zoiko Domains يمكنك البحث عن توفر النطاقات عبر ${EXTENSIONS_CATALOG.length} امتداداً، واختيار مدة من 1 إلى 10 سنوات مع خصوصية WHOIS مجانية ودفع آمن.`,
    dns: 'في صفحة DNS & Security يمكنك إدارة سجلات A وAAAA وCNAME وMX وTXT وSRV وCAA وخوادم الأسماء وDNSSEC وقوالب الإعداد السريع.',
    transfers: 'تضيف عمليات النقل الواردة سنة إضافية لنطاقك (يتطلب إلغاء القفل ورمز EPP). يمكنك إدارة النقل من صفحة Transfers.',
    renewals: 'يمكنك التجديد يدوياً لسنة أو أكثر أو تفعيل التجديد التلقائي (Auto-Renew). نرسل تذكيرات قبل الانتهاء بـ 30 و7 و1 يوم.',
    billing: 'في صفحة Billing & Orders يمكنك عرض سجل الطلبات، وتنزيل فواتير PDF، وإدارة بطاقات الدفع والبيانات الضريبية.',
    coupons: 'يمكنك تطبيق رموز الخصم أو الكوبونات الفعالة في سلة التسوق قبل إتمام الدفع.',
    support: 'يمكنك إرسال تذكرة دعم عبر صفحة Help & Support أو مباشرة من داخل هذه المحادثة.',
  },
  de: {
    buy: `Bei Zoiko Domains können Sie die Verfügbarkeit für ${EXTENSIONS_CATALOG.length} Endungen prüfen, 1–10 Jahre wählen, kostenlosen WHOIS-Schutz nutzen und sicher bezahlen.`,
    dns: 'Unter DNS & Security verwalten Sie A-, AAAA-, CNAME-, MX-, TXT-, SRV- und CAA-Einträge, Nameserver, DNSSEC sowie 1-Klick-Vorlagen.',
    transfers: 'Eingehende Transfers verlängern Ihre Domain um +1 Jahr (Entsperrung & EPP-Code erforderlich). Alle Transfers finden Sie auf der Transfers-Seite.',
    renewals: 'Sie können manuell verlängern oder Auto-Renew aktivieren. Erinnerungen werden 30, 7 und 1 Tag vor Ablauf gesendet.',
    billing: 'Unter Billing & Orders sehen Sie Ihre Bestellungen, laden PDF-Rechnungen herunter und verwalten Zahlungsmethoden sowie Steuerdaten.',
    coupons: 'Aktive Gutscheine oder Rabattcodes können direkt im Warenkorb vor dem Bezahlen eingelöst werden.',
    support: 'Sie können ein Support-Ticket über Help & Support oder direkt hier im Chat erstellen.',
  },
  pt: {
    buy: `Na Zoiko Domains você pode pesquisar disponibilidade em ${EXTENSIONS_CATALOG.length} extensões, escolher de 1 a 10 anos, ativar privacidade WHOIS gratuita e pagar com segurança.`,
    dns: 'Em DNS & Security você gerencia registros A, AAAA, CNAME, MX, TXT, SRV e CAA, nameservers, DNSSEC e modelos rápidos.',
    transfers: 'Transferências de entrada adicionam +1 ano ao domínio (desbloqueio e código EPP necessários). Gerencie tudo na página Transfers.',
    renewals: 'Você pode renovar manualmente por 1 ou mais anos ou ativar o Auto-Renew. Enviamos avisos 30, 7 e 1 dia antes do vencimento.',
    billing: 'Em Billing & Orders você acessa o histórico de pedidos, baixa faturas em PDF e gerencia cartões e dados fiscais.',
    coupons: 'Você pode aplicar cupons ou códigos promocionais ativos no Carrinho antes de finalizar a compra.',
    support: 'Você pode abrir um chamado de suporte na página Help & Support ou diretamente por este chat.',
  },
};

const LOCALIZED_GREETINGS: Record<Exclude<ChatbotLanguage, 'en'>, string> = {
  hi: 'नमस्ते! आज मैं आपकी क्या मदद कर सकता हूँ? आप मुझसे डोमेन खरीदने, कीमत, DNS, ट्रांसफर, रिन्यूअल या बिलिंग के बारे में पूछ सकते हैं।',
  es: '¡Hola! ¿En qué puedo ayudarte hoy? Puedo ayudarte a comprar un dominio, ver precios, configurar DNS o correo, gestionar transferencias, renovaciones y facturación.',
  fr: 'Bonjour ! Comment puis-je vous aider aujourd’hui ? Je peux vous aider à acheter un domaine, voir les tarifs, configurer le DNS ou la messagerie, et gérer vos transferts ou factures.',
  ar: 'مرحباً! كيف يمكنني مساعدتك اليوم؟ يمكنني مساعدتك في شراء نطاق، التحقق من الأسعار، إعداد DNS أو البريد، إدارة التحويلات والتجديدات، أو الفواتير.',
  de: 'Hallo! Wie kann ich Ihnen heute helfen? Ich helfe Ihnen beim Domainkauf, bei Preisen, DNS-Einrichtung, Transfers, Verlängerungen und Rechnungen.',
  pt: 'Olá! Como posso ajudar você hoje? Posso ajudar a comprar um domínio, verificar preços, configurar DNS ou e-mail, gerenciar transferências, renovações e faturas.',
};

const LOCALIZED_FALLBACKS: Record<Exclude<ChatbotLanguage, 'en'>, string> = {
  hi: `Zoiko Domains पर आप ${EXTENSIONS_CATALOG.length} एक्सटेंशन के साथ डोमेन खोज और खरीद सकते हैं, मुफ्त WHOIS प्राइवेसी और CORE सुरक्षा पा सकते हैं, DNS, ट्रांसफर, रिन्यूअल और बिलिंग मैनेज कर सकते हैं। किसी भी विषय के बारे में पूछें!`,
  es: `Con Zoiko Domains puedes buscar y registrar ${EXTENSIONS_CATALOG.length} extensiones con protección CORE y privacidad WHOIS gratis, gestionar DNS, transferencias, renovaciones y facturas. ¡Pregúntame lo que necesites!`,
  fr: `Avec Zoiko Domains, vous pouvez rechercher et enregistrer ${EXTENSIONS_CATALOG.length} extensions avec protection CORE et confidentialité WHOIS gratuites, gérer le DNS, les transferts, les renouvellements et les factures.`,
  ar: `مع Zoiko Domains يمكنك البحث عن ${EXTENSIONS_CATALOG.length} امتداداً وتسجيلها مع حماية CORE وخصوصية WHOIS مجاناً، وإدارة DNS والتحويلات والتجديدات والفواتير.`,
  de: `Mit Zoiko Domains können Sie ${EXTENSIONS_CATALOG.length} Endungen mit kostenlosem CORE-Schutz und WHOIS-Datenschutz registrieren sowie DNS, Transfers, Verlängerungen und Rechnungen verwalten.`,
  pt: `Com a Zoiko Domains você pode pesquisar e registrar ${EXTENSIONS_CATALOG.length} extensões com proteção CORE e privacidade WHOIS gratuitas, além de gerenciar DNS, transferências, renovações e faturas.`,
};

export function generateDomainIdeaCandidates(message: string): string[] {
  const cleaned = message
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\b(suggest|domain|domains|name|names|idea|ideas|recommend|generate|for|a|an|the|my|me|some|give|brand|startup|business|website|shop|store|app)\b/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  const baseRaw = cleaned.slice(0, 2).join('') || 'mybrand';
  const base = baseRaw.replace(/[^a-z0-9]/g, '').slice(0, 24) || 'mybrand';
  const candidates = [
    `${base}.com`,
    `${base}.ai`,
    `${base}.io`,
    `get${base}.com`,
    `${base}hq.com`,
    `${base}.co`,
  ];
  return Array.from(new Set(candidates)).slice(0, 5);
}

function resolveCurrencyToken(token: string): DisplayCurrency | null {
  const t = token.trim().toLowerCase();
  if (t === 'usd' || t === '$' || t === 'dollar' || t === 'dollars') return 'USD';
  if (t === 'inr' || t === '₹' || t === 'rs' || t === 'rupee' || t === 'rupees') return 'INR';
  if (t === 'eur' || t === '€' || t === 'euro' || t === 'euros') return 'EUR';
  if (t === 'gbp' || t === '£' || t === 'pound' || t === 'pounds') return 'GBP';
  if (t === 'cad' || t === 'ca$') return 'CAD';
  if (t === 'aud' || t === 'a$') return 'AUD';
  return null;
}

function parseChatbotCurrencyConversion(text: string): {
  from: DisplayCurrency;
  to: DisplayCurrency;
  formattedFrom: string;
  formattedTo: string;
  unitRateText: string;
} | null {
  const symMatch = text.match(
    /(ca\$|a\$|\$|₹|€|£)\s*(\d+(?:[.,]\d+)?)\s*(?:to|in|into|=|as)\s*(usd|inr|eur|gbp|cad|aud|dollars?|rupees?|euros?|pounds?)\b/i,
  );
  const wordMatch = text.match(
    /\b(\d+(?:[.,]\d+)?)\s*(usd|inr|eur|gbp|cad|aud|dollars?|rupees?|euros?|pounds?|rs)\s*(?:to|in|into|=|as)\s*(usd|inr|eur|gbp|cad|aud|dollars?|rupees?|euros?|pounds?|rs)\b/i,
  );

  let amount = 0;
  let from: DisplayCurrency | null = null;
  let to: DisplayCurrency | null = null;

  if (symMatch) {
    amount = Number.parseFloat(symMatch[2]!.replace(',', '.'));
    from = resolveCurrencyToken(symMatch[1]!);
    to = resolveCurrencyToken(symMatch[3]!);
  } else if (wordMatch) {
    amount = Number.parseFloat(wordMatch[1]!.replace(',', '.'));
    from = resolveCurrencyToken(wordMatch[2]!);
    to = resolveCurrencyToken(wordMatch[3]!);
  }

  if (!from || !to || !Number.isFinite(amount) || amount <= 0) {
    return null;
  }

  const fromRate = USD_DISPLAY_RATES[from] ?? 1;
  const toRate = USD_DISPLAY_RATES[to] ?? 1;
  const converted = (amount / fromRate) * toRate;
  const unitRate = toRate / fromRate;

  return {
    from,
    to,
    formattedFrom: formatMoneyMinor(Math.round(amount * 100), from),
    formattedTo: formatMoneyMinor(Math.round(converted * 100), to),
    unitRateText: `1 ${from} = ${unitRate >= 10 ? unitRate.toFixed(2) : unitRate.toFixed(4)} ${to}`,
  };
}

function extractChatbotTargetCurrency(q: string): DisplayCurrency | null {
  const m = q.match(
    /\b(?:in|to|into|about)\s+(usd|inr|eur|gbp|cad|aud|dollars?|rupees?|euros?|pounds?)\b/i,
  );
  if (m) return resolveCurrencyToken(m[1]!);
  const trimmed = q.replace(/[?!.,]/g, '').trim();
  if (/^(usd|inr|eur|gbp|cad|aud|dollars?|rupees?|euros?|pounds?)$/i.test(trimmed)) {
    return resolveCurrencyToken(trimmed);
  }
  return null;
}

export function buildChatbotReply(input: {
  message: string;
  currentPath?: string;
  authenticated?: boolean;
  customerId?: string | null;
  userEmail?: string | null;
  language?: ChatbotLanguage | 'auto';
  domains?: ChatbotDomainSummary[];
  orders?: OrderDto[];
  introOffers?: IntroOfferDto[];
  availabilityCheck?: ChatbotAvailabilitySummary | null;
  suggestedDomains?: ChatbotAvailabilitySummary[];
  dnsPreview?: Array<{ type: string; name: string; value: string; ttl: number }>;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
}): ChatbotResponseDto {
  const raw = input.message.trim();
  const q = normalizeChatbotQuery(raw);
  const lang: ChatbotLanguage =
    input.language && input.language !== 'auto'
      ? input.language
      : detectChatbotLanguage(q);
  const authenticated = input.authenticated ?? true;
  const currentPath = input.currentPath ?? '';
  let domainMention = extractChatbotDomainCandidate(q);
  let tldMention = extractChatbotTldMention(q);
  const history = input.history ?? [];
  const targetCurrency = extractChatbotTargetCurrency(q);
  let isCurrencyFollowUp = false;

  // Follow-up memory: if user asks "what about .io?" or "how much to renew it?" without repeating domain/label
  if (!domainMention && tldMention && /\b(what about|how about|try|instead|check)\b/.test(q)) {
    for (let i = history.length - 1; i >= 0; i--) {
      const prevDomain = extractChatbotDomainCandidate(history[i]!.text.toLowerCase());
      if (prevDomain) {
        const sld = prevDomain.split('.')[0];
        if (sld) {
          domainMention = `${sld}${tldMention.tld}`;
          break;
        }
      }
    }
  } else if (!domainMention && !tldMention && targetCurrency && q.split(/\s+/).length <= 6) {
    for (let i = history.length - 1; i >= 0; i--) {
      const prevTld = extractChatbotTldMention(history[i]!.text.toLowerCase());
      if (prevTld) {
        tldMention = prevTld;
        isCurrencyFollowUp = true;
        break;
      }
    }
  } else if (!domainMention && !tldMention && /\b(it|that domain|same|renew it|transfer it|price)\b/.test(q) && q.split(/\s+/).length <= 7) {
    for (let i = history.length - 1; i >= 0; i--) {
      const prevDomain = extractChatbotDomainCandidate(history[i]!.text.toLowerCase());
      if (prevDomain) {
        domainMention = prevDomain;
        break;
      }
    }
  }

  const domains = input.domains ?? [];
  const orders = input.orders ?? [];
  const activeOffers = (input.introOffers ?? []).filter((o) => o.active);
  const makeChatbotResult = (res: ChatbotResponseDto) =>
    finalizeChatbotResult(res, authenticated, currentPath);

  const ownedDomain = domainMention
    ? domains.find((d) => d.nameULabel.toLowerCase() === domainMention)
    : undefined;

  if (/^(hi|hello|hey|good morning|good afternoon|good evening|namaste|नमस्ते|hola|bonjour|salut|hallo|ola|olá|مرحبا|السلام عليكم)(?:$|\s|[!,.?])/i.test(q) && q.split(/\s+/).length <= 4) {
    return {
      reply:
        lang === 'en'
          ? 'Hi! How may I help you today? I can help you buy a domain, check extension pricing, set up DNS or email, manage transfers and renewals, or view billing and invoices — just ask and I will take you straight there.'
          : LOCALIZED_GREETINGS[lang],
      suggestions: CHATBOT_DEFAULT_SUGGESTIONS,
    };
  }

  // Zalfie (the website builder). Read from the customer's own words: the spelling correction above turns words such
  // as "sections" into "sessions", which sent builder questions to Account Security.
  {
    const own = raw.toLowerCase();
    const builderTopic = /\b(zalfie|website builder|page builder|guided builder|ai builder|ai chat builder|starter (?:website|page)|edit fields)\b|\bthe builder\b/.test(own) && !/\b(?:domain|email|dns)\s+builder\b/.test(own);
    const publishTopic = /\b(publish|go live|unpublish|rollback|restore previous)\b[\w\s]{0,20}\b(website|site|page|it)\b|\b(website|site|page)\b[\w\s]{0,20}\b(publish|go live|unpublish|rollback|restore)\b/.test(own);
    if (builderTopic || publishTopic) {
      const open = { type: 'navigate' as const, label: 'Open Zalfie', href: '/zalfie', autoRedirect: false };
      const asksWidgets = /\bwidgets?\b|\bblocks?\b available/.test(own);
      const asksPublish = publishTopic || /\b(publish|go live|unpublish|put (?:it|my (?:site|website)) live)\b/.test(own);
      const asksPages = /\b(pages?|subpages?|about page|contact page|multi-?page)\b/.test(own);
      const asksPricing = /\b(cost|price|pricing|plan|plans|free|paid|credit|credits|billing|subscription)\b/.test(own);
      const asksHeaderFooter = /\b(header|footer|logo|nav|navigation|menu|social links?|copyright)\b/.test(own);
      const asksUndoRollback = /\b(undo|redo|reset|revert|rollback|restore|previous version)\b/.test(own);
      const asksPreviewMobile = /\b(preview|mobile|desktop|share link|shareable)\b/.test(own);
      const asksWizard = /\b(wizard|steps?|start|create|setup|brand|branding|decide for me|first build)\b/.test(own);
      const asksEdit = /\b(edit|change|align|alignment|centre|center|section|sections|outer section|style|colou?rs?|fonts?|move|reorder|resize|spacing|padding|margin|apply to all)\b/.test(own);
      if (asksWidgets) {
        return makeChatbotResult({
          reply: 'In Zalfie, open Edit Fields and use the drag-and-drop widgets: Heading, Text, Image, Image Card, Button, Divider, Spacer, Bullets, Points, Quote, Accordion (FAQ), Gallery, Social Links, Pricing Card, Stats, Price list and Reviews. Drag one into the page, then style it under Style.',
          action: open,
          suggestions: ['How do I edit sections and alignment?', 'How do I publish my website?'],
        });
      }
      if (asksUndoRollback && !asksPublish) {
        return makeChatbotResult({
          reply: 'In Zalfie, use Undo/Redo (Ctrl+Z / Ctrl+Y) in the top bar, click Reset Field to clear an element or Outer Section style, or click "Reset to before this message" on a Guided Builder chat turn. For live sites, you can also restore the previous published version.',
          action: open,
          suggestions: ['How do I publish my website?', 'How do I edit sections and alignment?'],
        });
      }
      if (asksPublish) {
        return makeChatbotResult({
          reply: 'Open Zalfie for your domain, check the preview, then click Publish Live at the top right (or Unpublish / Restore previous version if already live). Save Draft keeps your changes without publishing. Replace any block marked SAMPLE first, because those block publishing.',
          action: open,
          suggestions: ['What widgets are in Zalfie?', 'How do I edit sections and alignment?'],
        });
      }
      if (asksPages) {
        return makeChatbotResult({
          reply: 'In Zalfie, open the Pages tab on the left to add pages like About us, Services, Contact, Privacy Policy, Terms of Use, or a Blank page. Each page can have its own introduction and content blocks, and you can link them in your header or footer.',
          action: open,
          suggestions: ['How do I edit sections and alignment?', 'How do I publish my website?'],
        });
      }
      if (asksPricing) {
        return makeChatbotResult({
          reply: 'You can view current Zalfie plans and credit details on the Zalfie Pricing page (/zalfie/pricing) or manage your plan in Zalfie Billing (/zalfie/billing). For custom plan questions, contact Support at /support.',
          action: { type: 'navigate' as const, label: 'View Zalfie Pricing', href: '/zalfie/pricing', autoRedirect: false },
          suggestions: ['What is Zalfie?', 'How do I publish my website?'],
        });
      }
      if (asksHeaderFooter) {
        return makeChatbotResult({
          reply: 'In Zalfie, click the Header or Footer in the preview (or use Outer Section) to upload your logo, edit menu links, header button, contact details, social links, and copyright text, or adjust alignment and background styling.',
          action: open,
          suggestions: ['How do I edit sections and alignment?', 'How do I add pages in Zalfie?'],
        });
      }
      if (asksPreviewMobile) {
        return makeChatbotResult({
          reply: 'Use the Desktop and Mobile toggles at the top of the Zalfie editor to preview and style each layout separately, or click Full Preview to inspect the rendered site and share a preview link before publishing.',
          action: open,
          suggestions: ['How do I edit sections and alignment?', 'How do I publish my website?'],
        });
      }
      if (asksEdit) {
        return makeChatbotResult({
          reply: 'In Zalfie, click any section or block in the preview (or click Outer Section to select the outer wrapper), then use Content, Style, and Advanced in Edit Fields to set Alignment, colours, fonts, padding, and margin—or click Apply to all on cards. You can also ask the Guided Builder chat (e.g. "centre the headline").',
          action: open,
          suggestions: ['What widgets are in Zalfie?', 'How do I publish my website?'],
        });
      }
      if (asksWizard) {
        return makeChatbotResult({
          reply: 'To start in Zalfie (/zalfie), click + Create Project → Create with Zalfie and walk through the 5-step setup: Category, About, Look & Brand (colours, fonts, logo), Content & Links, and Pages & Finish. Every field is optional with "Decide for me", and you can refine everything afterward in Guided Builder or Edit Fields.',
          action: open,
          suggestions: ['What widgets are in Zalfie?', 'How do I publish my website?'],
        });
      }
      return makeChatbotResult({
        reply: 'Zalfie is the Zoiko Website Builder. Open it at /zalfie, choose your domain, and complete the 5-step setup (or let AI decide for you). Then refine your site using the Guided Builder AI chat, Edit Fields (widgets, Outer Section styling, Desktop/Mobile overrides), and Pages tab—and use Save Draft or Publish Live when ready.',
        action: open,
        suggestions: ['What widgets are in Zalfie?', 'How do I edit sections and alignment?', 'How do I publish my website?'],
      });
    }
  }

  if (input.suggestedDomains && input.suggestedDomains.length > 0) {
    const avail = input.suggestedDomains.filter((d) => d.available);
    if (avail.length > 0) {
      return makeChatbotResult({
        reply: `Here are ${avail.length} available domain ideas you can add to your cart right now:`,
        action: {
          type: 'domain_suggestions',
          domains: avail.map((d) => ({
            domainName: d.domainName,
            displayName: d.displayName,
            unitPriceMinor: d.unitPriceMinor,
            currency: d.currency,
            years: d.years,
            premium: d.premium,
          })),
        },
        suggestions: ['Open Cart', 'How do coupons work?', 'Free WHOIS privacy?'],
      });
    }
  }

  // "Redirect a.com to b.com" is a forwarding setup, not a purchase.
  if (isChatbotRedirectRequest(q) && domainMention) {
    const found = extractChatbotDomainsFromText(q);
    // The destination is the domain right after "to" ("redirect A to B", "redirect to B for A").
    const to = found.find((d) => new RegExp('\\bto\\s+(?:https?://)?(?:www\\.)?' + d.replace(/\./g, '\\.') + '\\b').test(q)) ?? (found.length > 1 ? found[1] : undefined);
    const from = found.find((d) => d !== to) ?? found[0]!;
    const temporary = /\b(temporar(?:y|ily)|302|for now|short[- ]term)\b/.test(q);
    const permanent = /\b(permanent(?:ly)?|301)\b/.test(q);
    const typeLabel = temporary || !permanent ? '302 (temporary)' : '301 (permanent)';
    const owned = domains.some((d) => d.nameULabel.toLowerCase() === from);
    const steps = [
      '1. Open Connections → Domain Forwarding (button below).',
      `2. Pick ${from} in the domain list.`,
      `3. Add URL forwarding${to ? ` to https://${to}` : ' and enter the destination address'}.`,
      `4. Set the type to ${typeLabel} and save.`,
    ].join('\n');
    const warn = authenticated
      ? owned
        ? ''
        : `\n\nNote: ${from} is not in your Zoiko workspace, so forwarding can only be set once the domain is added to your account (register it or transfer it in).`
      : '';
    return makeChatbotResult({
      reply: `Yes, I can help you set up a ${temporary || !permanent ? 'temporary (302)' : 'permanent (301)'} redirect${to ? ` from ${from} to ${to}` : ` for ${from}`}. I cannot change it for you from chat, but it takes a minute:\n${steps}\n\nVisitors who open ${from} will then land on ${to ?? 'your destination'}. The domain needs to use Zoiko nameservers (or point its DNS as shown on that page) for the redirect to work.${warn}`,
      action: { type: 'navigate', label: 'Open Domain Forwarding', href: '/connections?tab=domain-forwarding', autoRedirect: false },
      suggestions: ['What is a 301 vs 302 redirect?', 'Manage DNS records'],
    });
  }

  // Questions about things that are not part of this website get a polite, short refusal.
  const siteWords =
    /\b(zoiko|domains?|dns|nameservers?|email|e-mail|mail|mailbox(?:es)?|webmail|billing|invoices?|receipts?|accounts?|renew\w*|transfers?|checkout|cart|support|tickets?|ssl|whois|privacy|login|log in|sign ?in|sign ?up|password|2fa|two[- ]factor|authenticator|orders?|pric\w*|cost|extensions?|tlds?|websites?|hosting|forward\w*|redirect\w*|coupons?|promo|refunds?|currency|status|abuse|bulk|dnssec|subdomains?|parking|connections?|notifications?|docs|help|pay\w*|card|stripe)\b|\.[a-z]{2,}\b/i;
  const offTopic =
    /\b(weather|forecast|joke|riddle|movies?|films?|songs?|lyrics|poems?|cricket|football|soccer|score|match|recipes?|cook(?:ing)?|prime minister|president|capital of|stock price|bitcoin|crypto|horoscope|celebrity|news|python|javascript|java|c\+\+|sql query|homework|essay|translate|math problem|solve)\b/i;
  const rawLower = raw.toLowerCase();
  if (offTopic.test(rawLower) && !siteWords.test(rawLower)) {
    return makeChatbotResult({
      reply: 'I can only help with the Zoiko Domains website: finding and buying domains, DNS, email, transfers, renewals, billing and account settings. What would you like to do?',
      action: { type: 'navigate', label: 'Open Help Guides', href: '/docs', autoRedirect: false },
      suggestions: ['How do I buy a domain?', 'Set up DNS or email'],
    });
  }

  {
    // Plain-language definitions of common terms. Only for "what is / means / explain" style questions
    // or a bare term, never for "how do I ..." requests, which have their own step-by-step answers.
    const GLOSSARY: Array<{ re: RegExp; reply: string; label?: string; href?: string; next?: string[] }> = [
      {
        re: /\b(authenticator|totp|google authenticator|microsoft authenticator|authy)\b/,
        reply:
          'An authenticator app (for example Google Authenticator, Microsoft Authenticator or Authy) is a phone app that shows a 6-digit code which changes every 30 seconds. With two-factor authentication (2FA) turned on, you enter that code as well as your password when you sign in, so a stolen password alone cannot open your account. You can pair an authenticator app in Account → Security.',
        label: 'Open Account Security',
        href: '/account?tab=security',
        next: ['How do I enable 2FA?', 'What is step-up verification?'],
      },
      {
        re: /\b(2fa|two[- ]?factor|two[- ]?step|2[- ]?step|mfa|multi[- ]?factor)\b/,
        reply:
          'Two-factor authentication (2FA) adds a second check after your password: a 6-digit code from an authenticator app on your phone, or a code sent to your email. Even if someone learns your password, they cannot sign in without that code. You can turn it on in Account → Security.',
        label: 'Open Account Security',
        href: '/account?tab=security',
        next: ['What is an authenticator app?', 'How do I enable 2FA?'],
      },
      {
        re: /\bstep[- ]?up\b/,
        reply:
          'Step-up verification is an extra check asked before a sensitive action, such as removing a saved card or changing security settings. You confirm with a fresh 6-digit verification code, even though you are already signed in.',
        label: 'Open Account Security',
        href: '/account?tab=security',
        next: ['What is 2FA?', 'How do I enable 2FA?'],
      },
      {
        re: /\bpass ?keys?\b/,
        reply:
          'Passkeys are not available on Zoiko Domains yet. To protect your account you can use two-factor authentication with an authenticator app, and review or end your active sign-in sessions in Account → Security.',
        label: 'Open Account Security',
        href: '/account?tab=security',
        next: ['What is 2FA?', 'How do I enable 2FA?'],
      },
      {
        re: /\b(auto[- ]?renew(?:al)?)\b/,
        reply:
          'Auto-renew renews a domain automatically before it expires, charging your saved card (the one marked "Used for auto-renew") about 14 days before expiry, so you do not lose the domain by forgetting. You can switch it on or off for each domain in Renewals → Auto-renewal.',
        label: 'Open Auto-renew',
        href: '/renewals?tab=auto',
        next: ['How do I turn on auto-renew?', 'How do I add a card?'],
      },
      {
        re: /\b(grace period|redemption|expired domain|domain expir(?:y|ation|es))\b/,
        reply:
          'When a domain passes its expiry date it is not deleted straight away. There is usually a short grace period when you can still renew normally, then a redemption period when it can still be restored for an extra fee. Exact timing depends on the extension. Turning on auto-renew avoids all of this.',
        label: 'Open Renewals',
        href: '/renewals',
        next: ['What is auto-renew?', 'How do I renew a domain?'],
      },
      {
        re: /\b(domain lock|transfer lock|registrar lock)\b/,
        reply:
          'A domain lock (transfer lock) stops your domain from being transferred to another registrar without your approval. Zoiko Domains includes the registrar transfer lock free with CORE protection. To move a domain away you first unlock it and get its authorization (EPP) code.',
        label: 'Open My Domains',
        href: '/domains',
        next: ['What is an EPP code?', 'How do I transfer a domain?'],
      },
      {
        re: /\bregistrant\b/,
        reply:
          'The registrant is the legal owner of a domain: the person or company whose contact details are on the registration. Keep these details accurate and verify your email, because registries can suspend domains with unverified contact details.',
        label: 'Open Account',
        href: '/account',
        next: ['Is WHOIS privacy free?', 'What is a registrar?'],
      },
      {
        re: /\bregistrar\b/,
        reply:
          'A registrar is a company authorised to register and manage domain names for customers. Here you search, buy, renew and transfer your domains through Zoiko Domains.',
        label: 'Search for a domain',
        href: '/domains/search',
        next: ['What is a registrant?', 'How do I buy a domain?'],
      },
      {
        re: /\bttl\b|\btime to live\b/,
        reply:
          'TTL (time to live) is how many seconds DNS servers keep a record before checking for changes. A low TTL such as 300 makes changes show up faster; a higher one such as 3600 means fewer lookups. You set it on each record in DNS & Security.',
        label: 'Open DNS & Security',
        href: '/dns-security',
        next: ['What is DNS propagation?', 'What are nameservers?'],
      },
      {
        re: /\bpropagation\b|\bpropagate\b/,
        reply:
          'DNS propagation is the time it takes for a DNS change to be seen everywhere on the internet. Record changes usually show within minutes, up to the record’s TTL. Changing nameservers can take longer, up to 24–48 hours in some cases.',
        label: 'Open DNS & Security',
        href: '/dns-security',
        next: ['What is TTL?', 'What are nameservers?'],
      },
      {
        re: /\bspf\b/,
        reply:
          'SPF (Sender Policy Framework) is a TXT record that lists which servers are allowed to send email for your domain. It helps stop others from sending mail pretending to be you, and helps your own mail avoid spam folders.',
        label: 'Open DNS & Security',
        href: '/dns-security',
        next: ['What is DKIM?', 'What is DMARC?'],
      },
      {
        re: /\bdkim\b/,
        reply:
          'DKIM adds a digital signature to your outgoing email. A public key published in a DNS TXT record lets receiving servers check the message really came from your domain and was not changed on the way.',
        label: 'Open DNS & Security',
        href: '/dns-security',
        next: ['What is SPF?', 'What is DMARC?'],
      },
      {
        re: /\bdmarc\b/,
        reply:
          'DMARC is a DNS TXT record that tells receiving mail servers what to do when an email fails SPF or DKIM checks (nothing, send to spam, or reject), and where to send reports about it.',
        label: 'Open DNS & Security',
        href: '/dns-security',
        next: ['What is SPF?', 'What is DKIM?'],
      },
      {
        re: /\b(child (?:ns|nameservers?)|glue records?|glue)\b/,
        reply:
          'A child nameserver (glue record) is a nameserver under your own domain, such as ns1.yourdomain.com, with its IP address registered at the registry. You need one when your domain acts as its own nameserver. Create them in DNS & Security → Child NS.',
        label: 'Open Child NS',
        href: '/dns-security?tab=child_ns',
        next: ['What are nameservers?', 'Manage DNS records'],
      },
      {
        re: /\b(zalfie|ai chat builder|guided builder|ai builder|website builder|starter website|starter page|edit fields|page builder)\b/,
        reply:
          'Zalfie is the Zoiko Website Builder (/zalfie): the AI website builder for your Zoiko domain. For pricing and plan availability, please contact Support. Its Guided Builder (AI chat builder) lets you generate and refine your site with plain-English prompts (with dynamic suggestions, Copy, and Reset-to-turn), while Edit Fields gives you 12 drag-and-drop widgets, separate Box/Title/Description styling, independent Desktop & Mobile overrides, Navigator reordering, Undo/Redo, Full Preview, Save Draft, and Publish Live.',
        label: 'Open Zalfie',
        href: '/zalfie',
        next: ['What widgets are in Website Builder?', 'How do Desktop and Mobile styles work?'],
      },
      {
        re: /\b(widgets?|navigator|undo|redo|style target|full preview|publish live|save draft)\b/,
        reply:
          'In Zalfie, the Website Builder (/zalfie), Edit Fields includes drag-and-drop widgets (such as Heading, Text, Image, Button, Divider, Spacer, Image Card, Bullets, Points, Quote, Accordion, Gallery, Social Links, Pricing Card), a Style Target switcher (Box, Title, Description), independent Desktop & Mobile style modes, drag-and-drop Navigator reordering, Undo/Redo (Ctrl+Z / Ctrl+Y), Full Preview, Save Draft, and Publish Live.',
        label: 'Open Zalfie',
        href: '/zalfie',
        next: ['What is Guided Builder?', 'How do I publish my website?'],
      },
      {
        re: /\b(301|302|permanent redirect|temporary redirect)\b/,
        reply:
          'A 301 redirect tells browsers and search engines a page has moved permanently, so they remember the new address. A 302 is temporary, so the original address stays the main one. Set up domain forwarding in Websites & Email → Domain Forwarding.',
        label: 'Open Domain Forwarding',
        href: '/connections?tab=domain-forwarding',
        next: ['How do I forward my domain?'],
      },
      {
        re: /\b(subdomains?)\b/,
        reply:
          'A subdomain is a prefix added to your domain, such as blog.example.com or shop.example.com. Each one can point to a different server or service. You create them in DNS & Security.',
        label: 'Open Subdomains',
        href: '/dns-security?tab=subdomains',
        next: ['What is a CNAME record?', 'Manage DNS records'],
      },
      {
        re: /\b(dns zone|zone file)\b|^zone$/,
        reply:
          'A DNS zone is the collection of DNS records for your domain (A, MX, TXT and so on). It is stored on your domain’s nameservers and tells the internet where your website and email live.',
        label: 'Open DNS & Security',
        href: '/dns-security',
        next: ['What is DNS?', 'What are nameservers?'],
      },
      {
        re: /\b(ip address|ipv4|ipv6)\b/,
        reply:
          'An IP address is the numeric address of a server on the internet. IPv4 looks like 203.0.113.10 and IPv6 looks like 2001:db8::1. DNS A and AAAA records connect your domain name to these addresses.',
        label: 'Open DNS & Security',
        href: '/dns-security',
        next: ['What is an A record?', 'What is DNS?'],
      },
      {
        re: /\b(cctld|country code)\b/,
        reply:
          'A ccTLD is a country-code extension such as .uk, .in or .de. Some require you to live in, or have a presence in, that country, and some need extra registration details at checkout.',
        label: 'Search for a domain',
        href: '/domains/search',
        next: ['What extensions do you support?', 'What is a TLD?'],
      },
      {
        re: /\bicann\b/,
        reply:
          'ICANN is the organisation that coordinates the domain name system worldwide and sets the rules registrars follow. One rule is that new registrants must verify their email address, which is why Zoiko Domains asks you to confirm yours.',
        label: 'Open Account',
        href: '/account',
        next: ['What is a registrar?', 'What is a TLD?'],
      },
      {
        re: /\bpremium domains?\b/,
        reply:
          'A premium domain is a short or popular name that the registry prices higher than a normal domain, for registration and often for renewal too. The price is shown in domain search before you add it to the cart.',
        label: 'Search for a domain',
        href: '/domains/search',
        next: ['How do I buy a domain?'],
      },
      {
        re: /\b(authorize[- ]first|authorization hold|card hold|authorise[- ]first)\b/,
        reply:
          'With authorize-first, your card is only authorized (held) at checkout. The money is captured after the registry confirms your domain registration. If the registration fails, the hold is released and you are not charged.',
        label: 'Open Billing',
        href: '/billing/orders',
        next: ['Do you offer refunds?', 'How do I add a card?'],
      },
    ];

    const FAQ: Array<{ re: RegExp; reply: string; label: string; href: string; next: string[] }> = [
      {
        re: /\b(forgot|forgotten|forget|lost|reset|recover)\b.*\bpassword\b|\bpassword\b.*\b(forgot|forgotten|reset|recover)\b/,
        reply:
          'To reset a forgotten password: open the sign-in page, choose Reset Password (or Forgot password?), enter your account email and follow the link we send you to set a new one. If you are already signed in, you can change it in Account → Security.',
        label: 'Open Reset Password',
        href: '/forgot-password',
        next: ['How do I enable 2FA?', 'Contact support'],
      },
      {
        re: /\brefund (?:policy|rules?|terms)\b|\bmoney back\b|\b(?:are|is) (?:domain )?(?:purchases|orders?|domains?) (?:refundable|final)\b|\bcan i (?:get )?(?:a )?refund\b/,
        reply:
          'Domain purchases are final and non-refundable once the registration completes. Your card is only authorized at checkout, so if a registration fails the hold is released and you are not charged. Released authorizations and any credits appear in Billing → Refunds & Credits.',
        label: 'Open Refunds & Credits',
        href: '/billing/orders?tab=refunds',
        next: ['What is authorize-first?', 'Contact support'],
      },
    ];
    const faqHit = FAQ.find((g) => g.re.test(raw.toLowerCase()));
    if (faqHit) {
      return makeChatbotResult({
        reply: faqHit.reply,
        action: { type: 'navigate', label: faqHit.label, href: faqHit.href, autoRedirect: false },
        suggestions: faqHit.next,
      });
    }
    const asksHow = /\b(how (?:do|can|to|would)|steps|enable|disable|turn (?:on|off)|set ?up|change|reset|remove|delete|add|create|connect|cancel)\b/.test(q);
    const asksDefinition =
      /^(what|whats|what's|define|explain|meaning|tell me about)\b/.test(q) ||
      /\b(means?|mens|meaning|definition|stands? for|full form|stand for)\b/.test(q);
    const bareTerm = q.split(/\s+/).filter(Boolean).length <= 3;
    if (!asksHow && (asksDefinition || bareTerm)) {
      const rawQ = raw.toLowerCase();
      const hit = GLOSSARY.find((g) => g.re.test(rawQ)) ?? GLOSSARY.find((g) => g.re.test(q));
      if (hit) {
        return makeChatbotResult({
          reply: hit.reply,
          action: hit.href ? { type: 'navigate', label: hit.label ?? 'Open', href: hit.href, autoRedirect: false } : undefined,
          suggestions: hit.next ?? ['What is DNS?', 'How do I buy a domain?'],
        });
      }
    }
  }

  // Verified how-to answers for the main parts of the website.
  if (/^(how|where|what|can|could|is|are|does|do|why|which|i want|i need|help|steps)\b|\?\s*$/.test(q)) {
    const kb: Array<{ test: RegExp; reply: string; label: string; href: string; suggestions: string[] }> = [
      {
        test: /\b(2fa|two[- ]?factor|two[- ]?step|authenticator|verification code at login)\b/,
        reply: 'To turn on two-factor login: open Account Settings, go to the Security tab, and choose Authenticator app or Email code. For the authenticator app, scan the QR code and enter the 6-digit code to confirm. Sensitive changes later ask for a fresh code.',
        label: 'Open Security settings',
        href: '/account?tab=security',
        suggestions: ['How do I change my password?', 'Contact support'],
      },
      {
        test: /\b(email forward\w*|forward (?:my |an )?emails?|forward mail)\b/,
        reply: 'To forward email: open Connections, choose the Email Forwarding tab, pick your domain, then add the address to receive mail (for example info@yourdomain.com to your Gmail). Save it and the forward is active.',
        label: 'Open Email Forwarding',
        href: '/connections?tab=email-forwarding',
        suggestions: ['How do I forward my domain?', 'Open webmail'],
      },
      {
        test: /\b(forward\w*|redirect\w*|point)\b.*\b(domain|website|site|url|another)\b|\b(domain|url) (forward\w*|redirect\w*)\b/,
        reply: 'To forward your domain to another website: open Connections, choose Domain Forwarding, pick your domain, enter the destination address (https://...), choose 301 (permanent) or 302 (temporary) and save. The domain must use Zoiko nameservers, or point its DNS as shown on that page.',
        label: 'Open Domain Forwarding',
        href: '/connections?tab=domain-forwarding',
        suggestions: ['What is 301 vs 302?', 'Change nameservers'],
      },
      {
        test: /\b(mailbox(?:es)?|zoiko mail|business email|professional email|webmail|email account)\b/,
        reply: 'To get a mailbox on your own domain: open Email, choose Add email to a domain, pick the domain, the number of mailboxes and monthly or yearly billing, then pay by card. After that, create the mailboxes under Email Users and read your mail in webmail. Current prices are shown under Plan & Billing.',
        label: 'Open Email',
        href: '/email',
        suggestions: ['Open webmail', 'How do I forward email?'],
      },
      {
        test: /\b(auto[- ]?renew\w*|automatic renewal)\b/,
        reply: 'Auto-renewal can be switched on per domain: open Renewals & Recovery, go to the Auto-Renewal tab, and toggle it for the domain. It renews about 14 days before expiry using your saved card.',
        label: 'Open Auto-Renewal',
        href: '/renewals?tab=auto',
        suggestions: ['What if a domain expires?', 'Update payment method'],
      },
      {
        test: /\b(notification (?:settings|preferences)|email preferences|unsubscribe|stop (?:the )?emails)\b/,
        reply: 'You can choose which emails you get in Account Settings under Notification Preferences. Security and billing emails are always sent.',
        label: 'Open Notification Preferences',
        href: '/account?tab=notifications',
        suggestions: ['Turn on two-factor login', 'Contact support'],
      },
    ];
    const hit = kb.find((k) => k.test.test(q));
    if (hit) {
      return makeChatbotResult({
        reply: hit.reply,
        action: { type: 'navigate', label: hit.label, href: hit.href, autoRedirect: false },
        suggestions: hit.suggestions,
      });
    }
  }

  if ((input.customerId || input.userEmail) && /\b(who am i|my email|my account email|what is my email)\b/i.test(q)) {
    const parts = [
      input.userEmail ? `email ${input.userEmail}` : null,
      input.customerId ? `Customer ID ${input.customerId}` : null,
    ].filter(Boolean);
    return makeChatbotResult({
      reply: `You are signed in with ${parts.join(' and ')}. You can view or update your profile and security settings in Account Settings.`,
      action: {
        type: 'navigate',
        label: 'Open Account Settings',
        href: '/account',
        autoRedirect: false,
      },
      suggestions: ['What is my customer ID?', 'Open Support'],
    });
  }

  if (/\b(dark mode|light mode|theme|night mode)\b/i.test(q)) {
    return makeChatbotResult({
      reply: 'You can switch between Dark Mode and Light Mode anytime using the Moon/Sun icon in the top-right header bar.',
      suggestions: ['Open Account Settings', 'How do I buy a domain?'],
    });
  }

  if (/\b(webmail|mail\.zoikodomains\.com|check my email|email login|inbox)\b/i.test(q)) {
    return makeChatbotResult({
      reply: 'You can open Zoiko Webmail from the Email section in the sidebar or visit mail.zoikodomains.com to sign in with your mailbox email and password.',
      action: {
        type: 'navigate',
        label: 'Open Email',
        href: '/email',
        autoRedirect: false,
      },
      suggestions: ['What is Zoiko Mail?', 'Open Account Security'],
    });
  }

  if (/\b(my tickets|ticket status|support requests|check ticket|view ticket)\b/i.test(q)) {
    return makeChatbotResult({
      reply: 'You can view all of your submitted support tickets, replies, and full activity logs under My Support Requests in Help & Support.',
      action: {
        type: 'navigate',
        label: 'View Support Requests',
        href: '/support?tab=requests',
        autoRedirect: false,
      },
      suggestions: ['Create a support ticket', 'What is my customer ID?'],
    });
  }

  if (/^\s*otp\s*$/i.test(raw) || /\b(otp|one[- ]?time|verification code)\b/i.test(q)) {
    return makeChatbotResult({
      reply: 'Zoiko Domains uses 6-digit one-time verification codes (OTP) via your authenticator app or email for 2FA sign-in and sensitive actions. You can manage 2FA in Account Security.',
      action: {
        type: 'navigate',
        label: 'Open Account Security',
        href: '/account?tab=security',
        autoRedirect: false,
      },
      suggestions: ['What is 2FA?', 'How do I enable 2FA?'],
    });
  }

  if (input.customerId && (raw === input.customerId || /\b(my\s+customer\s*id|customer\s*id)\b/i.test(q))) {
    return makeChatbotResult({
      reply: `Your Zoiko Domains Customer ID is ${input.customerId}. Use this unique ID when contacting support or referencing your support tickets and orders.`,
      action: {
        type: 'navigate',
        label: 'Open Account Security',
        href: '/account?tab=security',
        autoRedirect: false,
      },
      suggestions: ['Open Support', 'View my domains'],
    });
  }

  if (/^#?[0-9][0-9-]{3,19}$/.test(raw)) {
    return makeChatbotResult({
      reply: `I can't look up or create a support ticket from "${raw}" directly in chat. You can view or submit support tickets in Help & Support, or check your Customer ID in Account Security.`,
      action: {
        type: 'navigate',
        label: 'Open Help & Support',
        href: '/support?tab=requests',
        autoRedirect: false,
      },
      suggestions: ['What is my customer ID?', 'Create a support ticket'],
    });
  }

  if (input.availabilityCheck && domainMention && !ownedDomain && !/\btransfer\b/i.test(q)) {
    const chk = input.availabilityCheck;
    const wantsAddToCart = /\b(add|put|place)\b.*\bcart\b|\bto\s+(?:my\s+)?cart\b/i.test(q);
    if (chk.available) {
      const bundleItems: ChatbotBundleSuggestion[] = [
        {
          id: 'whois_privacy',
          title: 'WHOIS Privacy Protection',
          subtitle: 'Hide personal details from public WHOIS',
          badge: 'Free',
        },
        {
          id: 'zoiko_mail',
          title: 'Zoiko Mail',
          subtitle: `Custom @${chk.displayName} business email`,
          badge: 'Bundle',
          href: 'https://zoikomail.com',
        },
        {
          id: 'zoiko_cloud',
          title: 'Zoiko Cloud',
          subtitle: 'Fast cloud hosting for your website',
          badge: 'Bundle',
          href: 'https://zoikocloud.com',
        },
      ];
      return makeChatbotResult({
        reply: wantsAddToCart
          ? `Added ${chk.displayName} (${formatChatbotUsd(chk.unitPriceMinor)} for ${chk.years} yr${chk.years > 1 ? 's' : ''}${chk.premium ? ', Premium' : ''}, including free CORE security and WHOIS privacy) to your cart.`
          : `${chk.displayName} is available for ${formatChatbotUsd(chk.unitPriceMinor)} (${chk.years} yr${chk.years > 1 ? 's' : ''})${chk.premium ? ' [Premium]' : ''}, including free CORE security and WHOIS privacy. You can add it to your cart below or bundle it with Zoiko Mail & Zoiko Cloud.`,
        action: {
          type: 'add_to_cart',
          autoAdd: wantsAddToCart,
          label: `Add ${chk.displayName} to Cart`,
          domain: {
            domainName: chk.domainName,
            displayName: chk.displayName,
            unitPriceMinor: chk.unitPriceMinor,
            currency: chk.currency,
            years: chk.years,
            premium: chk.premium,
          },
          bundles: bundleItems,
        },
        suggestions: ['Open Cart', 'What extensions do you support?', 'Is WHOIS privacy free?'],
      });
    }
    const sld = chk.displayName.split('.')[0] ?? chk.displayName;
    return makeChatbotResult({
      reply: `${chk.displayName} is not available — it is already registered. You can search alternative extensions or transfer it if you already own it.`,
      action: {
        type: 'navigate',
        label: `Search alternatives for ${sld}`,
        href: `/domains/search?q=${encodeURIComponent(sld)}`,
        autoRedirect: false,
      },
      suggestions: ['How do transfers work?', 'What extensions do you support?'],
    });
  }

  if (domainMention && /\b(add|put|place)\b.*\bcart\b|\bto\s+(?:my\s+)?cart\b/i.test(q)) {
    if (ownedDomain) {
      return makeChatbotResult({
        reply: `You already own ${ownedDomain.nameULabel}, so it doesn't need to be added as a new registration. You can manage or renew it from My Domains.`,
        action: {
          type: 'navigate',
          label: `Open ${ownedDomain.nameULabel}`,
          href: `/domains/${ownedDomain.domainId}`,
          autoRedirect: false,
        },
        suggestions: ['Renew my domain', 'Open Cart'],
      });
    }
    return makeChatbotResult({
      reply: `I couldn't verify live availability for ${domainMention} right now, so I didn't add it to your cart yet. You can check and add it directly on Domain Search.`,
      action: {
        type: 'navigate',
        label: `Check ${domainMention}`,
        href: `/domains/search?q=${encodeURIComponent(domainMention)}`,
        autoRedirect: false,
      },
      suggestions: [`Is ${domainMention} available?`, 'Open Domain Search'],
    });
  }

  if (
    ownedDomain &&
    /\b(dns|records?|a record|cname|mx|txt)\b/.test(q) &&
    input.dnsPreview
  ) {
    const previewLines =
      input.dnsPreview.length > 0
        ? input.dnsPreview
            .slice(0, 5)
            .map((r) => `${r.type} ${r.name} -> ${r.value}`)
            .join(' · ')
        : 'No DNS records found yet.';
    const href = ownedDomain.domainId
      ? `/dns-security?domainId=${encodeURIComponent(ownedDomain.domainId)}`
      : '/dns-security';
    return makeChatbotResult({
      reply: `DNS records for ${ownedDomain.nameULabel} (${input.dnsPreview.length} total): ${previewLines}`,
      action: {
        type: 'navigate',
        label: `Manage ${ownedDomain.nameULabel} DNS`,
        href,
        autoRedirect: false,
      },
      suggestions: ['Set up Google Workspace', 'Check renewals', 'View my domains'],
    });
  }

  if (
    orders.length > 0 &&
    /\b(latest|last|recent)\b/.test(q) &&
    /\b(order|invoice|receipt)\b/.test(q)
  ) {
    const latest = orders[0]!;
    const total = formatChatbotUsd(latest.totalMinor);
    const dateStr = new Date(latest.createdAt).toLocaleDateString();
    return makeChatbotResult({
      reply: `Your latest order (${latest.orderId.slice(0, 8)}…) from ${dateStr} is ${latest.fulfillmentState} for ${total} (${latest.currency}). You can view or download its PDF invoice on Billing & Orders.`,
      action: {
        type: 'navigate',
        label: 'Open Latest Invoice',
        href: `/billing/orders/${encodeURIComponent(latest.orderId)}`,
        autoRedirect: false,
      },
      suggestions: ['View all orders', 'Check renewals', 'Create support ticket'],
    });
  }

  if (
    ownedDomain &&
    ownedDomain.domainId &&
    /\b(lock|unlock|registrar lock|transfer lock)\b/.test(q) &&
    /\b(enable|turn on|lock|disable|turn off|unlock)\b/.test(q)
  ) {
    const wantsUnlock = /\b(unlock|disable|turn off)\b/.test(q);
    const nextValue = !wantsUnlock;
    return makeChatbotResult({
      reply: `Ready to ${nextValue ? 'lock' : 'unlock'} ${ownedDomain.nameULabel}. Click below to update Registrar Lock right now.`,
      action: {
        type: 'toggle_domain_setting',
        setting: 'registrarLock',
        label: nextValue ? `Lock ${ownedDomain.nameULabel}` : `Unlock ${ownedDomain.nameULabel}`,
        domainId: ownedDomain.domainId,
        domainName: ownedDomain.nameULabel,
        nextValue,
      },
      suggestions: ['View my domains', 'Transfer out', 'Manage DNS records'],
    });
  }

  if (
    ownedDomain &&
    ownedDomain.domainId &&
    /\b(privacy|whois privacy|whois)\b/.test(q) &&
    /\b(enable|turn on|activate|start|disable|turn off|stop|toggle)\b/.test(q)
  ) {
    const wantsOff = /\b(disable|turn off|stop)\b/.test(q);
    const wantsOn = /\b(enable|turn on|activate|start)\b/.test(q);
    const nextValue = wantsOff ? false : wantsOn ? true : !ownedDomain.privacyEnabled;
    return makeChatbotResult({
      reply: `Ready to ${nextValue ? 'enable' : 'disable'} free WHOIS Privacy for ${ownedDomain.nameULabel}. Click below to apply it right now.`,
      action: {
        type: 'toggle_domain_setting',
        setting: 'privacyEnabled',
        label: `${nextValue ? 'Enable' : 'Disable'} WHOIS Privacy`,
        domainId: ownedDomain.domainId,
        domainName: ownedDomain.nameULabel,
        nextValue,
      },
      suggestions: ['View my domains', 'Manage DNS records'],
    });
  }

  if (
    ownedDomain &&
    ownedDomain.domainId &&
    /\b(auto-renew|autorenew|auto renew)\b/.test(q) &&
    /\b(enable|turn on|activate|start|disable|turn off|stop|toggle)\b/.test(q)
  ) {
    const wantsOff = /\b(disable|turn off|stop)\b/.test(q);
    const wantsOn = /\b(enable|turn on|activate|start)\b/.test(q);
    const nextValue = wantsOff ? false : wantsOn ? true : !ownedDomain.autoRenew;
    return makeChatbotResult({
      reply: `Ready to ${nextValue ? 'enable' : 'disable'} Auto-Renew for ${ownedDomain.nameULabel}. Click below to apply it right now.`,
      action: {
        type: 'toggle_autorenew',
        label: `${nextValue ? 'Enable' : 'Disable'} Auto-Renew`,
        domainId: ownedDomain.domainId,
        domainName: ownedDomain.nameULabel,
        nextValue,
      },
      suggestions: ['View my domains', 'Check renewals', 'Manage DNS records'],
    });
  }

  if (
    ownedDomain &&
    /\b(dns|records?|a record|cname|mx|txt)\b/.test(q) &&
    input.dnsPreview
  ) {
    const previewLines =
      input.dnsPreview.length > 0
        ? input.dnsPreview
            .slice(0, 5)
            .map((r) => `${r.type} ${r.name} -> ${r.value}`)
            .join(' · ')
        : 'No DNS records found yet.';
    const href = ownedDomain.domainId
      ? `/dns-security?domainId=${encodeURIComponent(ownedDomain.domainId)}`
      : '/dns-security';
    return makeChatbotResult({
      reply: `DNS records for ${ownedDomain.nameULabel} (${input.dnsPreview.length} total): ${previewLines}`,
      action: {
        type: 'navigate',
        label: `Manage ${ownedDomain.nameULabel} DNS`,
        href,
        autoRedirect: false,
      },
      suggestions: ['Set up Google Workspace', 'Check renewals', 'View my domains'],
    });
  }

  if (
    orders.length > 0 &&
    /\b(latest|last|recent)\b/.test(q) &&
    /\b(order|invoice|receipt)\b/.test(q)
  ) {
    const latest = orders[0]!;
    const total = formatChatbotUsd(latest.totalMinor);
    const dateStr = new Date(latest.createdAt).toLocaleDateString();
    return makeChatbotResult({
      reply: `Your latest order (${latest.orderId.slice(0, 8)}…) from ${dateStr} is ${latest.fulfillmentState} for ${total} (${latest.currency}). You can view or download its PDF invoice on Billing & Orders.`,
      action: {
        type: 'navigate',
        label: 'Open Latest Invoice',
        href: `/billing/orders/${encodeURIComponent(latest.orderId)}`,
        autoRedirect: false,
      },
      suggestions: ['View all orders', 'Check renewals', 'Create support ticket'],
    });
  }

  if (
    ownedDomain &&
    /\b(status|expire|expiring|expiry|lock|locked|auto-renew|autorenew|dnssec|privacy|whois|manage|check)\b/.test(
      q,
    )
  ) {
    const exp = ownedDomain.expiresAt
      ? new Date(ownedDomain.expiresAt).toLocaleDateString()
      : 'unknown';
    const lockText = ownedDomain.registrarLock ? 'Locked' : 'Unlocked';
    const autoText = ownedDomain.autoRenew ? 'Auto-renew On' : 'Auto-renew Off';
    const privText = ownedDomain.privacyEnabled ? 'WHOIS Privacy On' : 'WHOIS Privacy Off';
    const dnssecText = ownedDomain.dnssecEnabled ? 'DNSSEC On' : 'DNSSEC Off';
    const href = ownedDomain.domainId ? `/domains/${ownedDomain.domainId}` : '/domains';
    return makeChatbotResult({
      reply: `${ownedDomain.nameULabel} is ${ownedDomain.lifecycleState ?? 'ACTIVE'} (expires ${exp} · ${lockText} · ${autoText} · ${privText} · ${dnssecText}). Opening its management page now.`,
      action: {
        type: 'navigate',
        label: `Manage ${ownedDomain.nameULabel}`,
        href,
        autoRedirect: true,
      },
      suggestions: ['Manage DNS records', 'Check renewals', 'Transfer out'],
    });
  }

  if (
    /\b(zoikogroup|zoiko\s*group|zoikotech|zoiko\s*tech|zoiko\s*communications|zoikocomm|zoiko\s*mobile|zoiko\s*telecom|zoiko\s*orbit|zoikotime|zoikosuite|zoiko\s*payroll|zoiko\s*hr|zoikonex|zoikoshield|zoikoassure|bookingorbit|zoikopal|zoikosema|zoikostream|zoikomeds|zoiko\s*healthcare|zoikosupply|zoiko\s*supply|golite\s*mobile|driverx\s*mobile|subsidiaries|parent company|headquarters)\b/.test(
      q,
    )
  ) {
    if (/\b(zoiko\s*communications|zoikocomm|zoiko\s*mobile|zoiko\s*telecom|zoiko\s*orbit|golite\s*mobile|driverx\s*mobile)\b/.test(q)) {
      return makeChatbotResult({
        reply:
          'Zoiko Communications Group Inc. (zoikocomm.com) is Zoiko Group’s global telecom division. It operates Zoiko Mobile (USA & UK), Zoiko Orbit (travel eSIM/SIM across 200+ countries), Zoiko Telecom Ltd (UK broadband & SIP trunking), and lifestyle MVNOs including GoLite Mobile, DriverX Mobile, Sable Mobile, Avivo Mobile, Raíces Mobile, EverGuard Mobile, and HavenZ Mobile.',
        action: {
          type: 'navigate',
          label: 'Open Help Guides',
          href: '/docs',
          autoRedirect: false,
        },
        suggestions: ['What is Zoiko Group?', 'What is ZoikoTech?', 'What is Zoiko iD?'],
      });
    }
    if (/\b(zoikotech|zoiko\s*tech|zoikotime|zoikosuite|zoiko\s*payroll|zoiko\s*hr|zoikonex|zoikoshield|zoikoassure|bookingorbit|zoikopal|zoikosema|zoikostream)\b/.test(q)) {
      return makeChatbotResult({
        reply:
          'ZoikoTech Inc. is Zoiko Group’s technology & software division. Its platforms include Zoiko Domains, Zoiko Mail, Zoiko Cloud, Zoiko iD, ZoikoTime (workforce & time tracking), ZoikoSuite / Zoiko Payroll / Zoiko HR (accounting, payroll & automation), ZoikoNex (telecom billing), ZoikoShield / ZoikoAssure (cybersecurity & compliance), BookingOrbit (scheduling & payments), ZoikoPal (care companion), ZoikoSema (business communication), and ZoikoStream (digital streaming).',
        action: {
          type: 'navigate',
          label: 'Go to Domain Search',
          href: '/domains/search',
          autoRedirect: false,
        },
        suggestions: ['What is Zoiko Group?', 'What is Zoiko Mobile?', 'What is Zoiko iD?'],
      });
    }
    if (/\b(zoikomeds|zoiko\s*healthcare)\b/.test(q)) {
      return makeChatbotResult({
        reply:
          'Zoiko Healthcare Inc. operates ZoikoMeds (zoikomeds.com), a governed healthcare information network for medicine availability, verification tracking, and pharmacy search.',
        suggestions: ['What is Zoiko Group?', 'What is ZoikoTech?'],
      });
    }
    if (/\b(zoikosupply|zoiko\s*supply)\b/.test(q)) {
      return makeChatbotResult({
        reply:
          'Zoiko Supply Group Inc. (zoikosupply.com) manages international FMCG supply chain distribution, private-label packaging, and compliance-driven logistics (HACCP/ISO) across global hubs.',
        suggestions: ['What is Zoiko Group?', 'What is ZoikoTech?'],
      });
    }
    return makeChatbotResult({
      reply:
        'Zoiko Group Inc. (zoikogroup.com) is a U.S.-headquartered (Sacramento, CA; European HQ in London, UK) multinational technology-led holding company. Its divisions include: (1) ZoikoTech Inc. (Zoiko Domains, Zoiko Mail, Zoiko Cloud, Zoiko iD, ZoikoTime, ZoikoSuite/Payroll/HR, ZoikoNex, ZoikoShield/Assure, BookingOrbit, ZoikoSema, ZoikoPal, ZoikoStream), (2) Zoiko Communications Group (Zoiko Mobile USA/UK, Zoiko Orbit eSIM, Zoiko Telecom UK, GoLite Mobile, DriverX Mobile), (3) Zoiko Healthcare (ZoikoMeds), (4) Zoiko Supply Group, and (5) Financial Services & Fintech.',
      action: {
        type: 'navigate',
        label: 'Go to Domain Search',
        href: '/domains/search',
        autoRedirect: false,
      },
      suggestions: ['What is ZoikoTech?', 'What is Zoiko Mobile?', 'What is Zoiko iD?'],
    });
  }

  if (/\b(zoikoid|zoiko\s*id|zoikomail|zoiko\s*mail|zoikocloud|zoiko\s*cloud|zoiko\s*ecosystem|ecosystem)\b/.test(q)) {
    if (/\b(zoikoid|zoiko\s*id)\b/.test(q)) {
      return makeChatbotResult({
        reply:
          'Zoiko iD (zoikoid.com) is Zoiko’s unified identity and access platform — it provides single sign-on, account security, 2FA, and session management across Zoiko Domains, Zoiko Mail, and Zoiko Cloud. You can manage your security and connected login settings in Account Settings.',
        action: {
          type: 'navigate',
          label: 'Open Account Security',
          href: '/account?tab=security',
          autoRedirect: false,
        },
        suggestions: ['What is Zoiko Ecosystem?', 'Open Account Settings', 'How do I buy a domain?'],
      });
    }
    if (/\b(zoikomail|zoiko\s*mail)\b/.test(q)) {
      return makeChatbotResult({
        reply:
          'Zoiko Mail (zoikomail.com) is Zoiko’s business email and calendar platform in the Zoiko Ecosystem. You can also connect email or set up email forwarding for your domains on the Websites & Email page.',
        action: {
          type: 'navigate',
          label: 'Open Websites & Email',
          href: '/connections',
          autoRedirect: false,
        },
        suggestions: ['What is Zoiko iD?', 'Set up DNS or email'],
      });
    }
    if (/\b(zoikocloud|zoiko\s*cloud)\b/.test(q)) {
      return makeChatbotResult({
        reply:
          'Zoiko Cloud (zoikocloud.com) is Zoiko’s cloud infrastructure and hosting platform in the Zoiko Ecosystem. You can point your domains to Zoiko Cloud or other hosts from DNS & Security or Websites & Email.',
        action: {
          type: 'navigate',
          label: 'Open Websites & Email',
          href: '/connections',
          autoRedirect: false,
        },
        suggestions: ['What is Zoiko iD?', 'Manage DNS records'],
      });
    }
    return makeChatbotResult({
      reply:
        'The Zoiko Ecosystem connects Zoiko Domains with Zoiko Mail (zoikomail.com — business email & calendar), Zoiko Cloud (zoikocloud.com — cloud infrastructure & hosting), and Zoiko iD (zoikoid.com — identity & access). You can switch between them anytime from the 9-dots Ecosystem menu in the top bar.',
      action: {
        type: 'navigate',
        label: 'Open Account Settings',
        href: '/account',
        autoRedirect: false,
      },
      suggestions: ['What is Zoiko iD?', 'Set up DNS or email'],
    });
  }

  if (/^(what is|what's|whats|define|explain|meaning of)\b/.test(q)) {
    if (/\b(domain|domain name)\b/.test(q) && !/\b(zoiko|lock|transfer|privacy|forwarding)\b/.test(q)) {
      return makeChatbotResult({
        reply:
          `A domain name (like example.com) is your unique, human-readable address on the internet. Instead of remembering numeric IP addresses, people type your domain name to visit your website or send you email. On Zoiko Domains, you can search and register across ${EXTENSIONS_CATALOG.length} extensions with free WHOIS privacy and CORE security.`,
        action: {
          type: 'navigate',
          label: 'Search for a domain',
          href: '/domains/search',
          autoRedirect: false,
        },
        suggestions: ['How do I buy a domain?', 'What extensions do you support?', 'What is DNS?'],
      });
    }
    if (/\b(dns)\b/.test(q) && !/\b(dnssec)\b/.test(q)) {
      return makeChatbotResult({
        reply:
          'DNS (Domain Name System) is the internet’s phonebook — it translates your domain name into the server IP addresses and mail servers that host your website (A/AAAA/CNAME records) and email (MX/TXT records). You can manage all DNS records or apply one-click templates in DNS & Security.',
        action: {
          type: 'navigate',
          label: 'Open DNS & Security',
          href: '/dns-security',
          autoRedirect: false,
        },
        suggestions: ['Set up DNS or email', 'What are nameservers?', 'What is DNSSEC?'],
      });
    }
    if (/\b(dnssec)\b/.test(q)) {
      return makeChatbotResult({
        reply:
          'DNSSEC (DNS Security Extensions) adds cryptographic signatures to your DNS records so visitors cannot be spoofed or redirected to fake servers. It is included free with CORE Domain Protection on Zoiko Domains.',
        action: {
          type: 'navigate',
          label: 'Open DNSSEC Settings',
          href: '/dns-security?tab=dnssec',
          autoRedirect: false,
        },
        suggestions: ['Is WHOIS privacy free?', 'Manage DNS records'],
      });
    }
    if (/\b(nameserver|nameservers)\b/.test(q)) {
      return makeChatbotResult({
        reply:
          'Nameservers are the authoritative servers that hold and answer DNS queries for your domain. You can use Zoiko’s built-in authoritative nameservers or point your domain to custom nameservers (such as Cloudflare) in DNS & Security.',
        action: {
          type: 'navigate',
          label: 'Open Nameservers',
          href: '/dns-security?tab=nameservers',
          autoRedirect: false,
        },
        suggestions: ['Manage DNS records', 'What is DNS?'],
      });
    }
    if (/\b(whois|privacy)\b/.test(q)) {
      return makeChatbotResult({
        reply:
          'WHOIS is the public directory of domain registration details. Free WHOIS Privacy hides your personal name, email, phone, and address from public WHOIS lookups to protect you from spam and unwanted contact.',
        action: {
          type: 'navigate',
          label: 'Open Security Settings',
          href: '/dns-security?tab=dnssec',
          autoRedirect: false,
        },
        suggestions: ['How do I buy a domain?', 'What is CORE protection?'],
      });
    }
    if (/\b(tld|extension|extensions)\b/.test(q)) {
      return makeChatbotResult({
        reply:
          `A TLD (Top-Level Domain) or extension is the ending of a domain name, such as .com, .ai, .io, or .org. Zoiko Domains supports ${EXTENSIONS_CATALOG.length} extensions with transparent registration, renewal, and transfer pricing.`,
        action: {
          type: 'navigate',
          label: 'Browse Extensions',
          href: '/domains/search',
          autoRedirect: false,
        },
        suggestions: ['How much is .com?', 'How much is .ai?'],
      });
    }
    if (/\b(epp|auth code|authcode)\b/.test(q)) {
      return makeChatbotResult({
        reply:
          'An EPP / Authorization code is a secret transfer key issued by your current registrar to prove you own the domain when moving it to another registrar. You can enter one for inbound transfers or reveal yours (after step-up verification) on the Transfers page.',
        action: {
          type: 'navigate',
          label: 'Open Transfers',
          href: '/transfers',
          autoRedirect: false,
        },
        suggestions: ['How do transfers and 60-day lock work?', 'Check renewals'],
      });
    }
    if (/\b(zoiko|core protection)\b/.test(q)) {
      return makeChatbotResult({
        reply:
          'Zoiko Domains is an all-in-one domain registrar and DNS management platform. Every domain includes free CORE Domain Protection (registrar transfer lock, DNSSEC, and authoritative DNS) plus free WHOIS privacy, one-click DNS templates, transfers, renewals, and billing.',
        action: {
          type: 'navigate',
          label: 'Go to Domain Search',
          href: '/domains/search',
          autoRedirect: false,
        },
        suggestions: ['How do I buy a domain?', 'What extensions do you support?'],
      });
    }
    if (/\b(a record|aaaa|cname|mx|txt|srv|caa|ttl|spf|dkim|dmarc)\b/.test(q)) {
      return makeChatbotResult({
        reply:
          'Common DNS records: A points a domain to an IPv4 address; AAAA points to IPv6; CNAME aliases one hostname to another; MX routes email to your mail servers; TXT stores verification, SPF, DKIM, and DMARC policies; SRV defines service ports; CAA controls which SSL authorities can issue certificates; and TTL sets how many seconds resolvers cache a record.',
        action: {
          type: 'navigate',
          label: 'Open DNS & Security',
          href: '/dns-security',
          autoRedirect: false,
        },
        suggestions: ['Set up DNS or email', 'What is DNS?'],
      });
    }
    if (/\b(subdomain|subdomains)\b/.test(q)) {
      return makeChatbotResult({
        reply:
          'A subdomain is a prefix added to your main domain (like blog.yourdomain.com or shop.yourdomain.com). You can create and point subdomains to separate servers or apps in the Subdomains tab of DNS & Security.',
        action: {
          type: 'navigate',
          label: 'Open Subdomains',
          href: '/dns-security?tab=subdomains',
          autoRedirect: false,
        },
        suggestions: ['Manage DNS records', 'Domain forwarding'],
      });
    }
    if (/\b(lifecycle|grace period|redemption|rgp|pending delete)\b/.test(q)) {
      return makeChatbotResult({
        reply:
          'Domain lifecycle: Active -> Expired Grace Period (usually ~30 days, renewable at standard rate) -> Redemption Grace Period / RGP (usually ~30 days, requires a restore fee) -> Pending Delete -> Released for anyone to register. Turning on Auto-Renew prevents accidental expiry.',
        action: {
          type: 'navigate',
          label: 'Open Renewals',
          href: '/renewals',
          autoRedirect: false,
        },
        suggestions: ['Check renewals', 'How do I buy a domain?'],
      });
    }
    if (/\b(wdrp|whois data reminder|registrant verification)\b/.test(q)) {
      return makeChatbotResult({
        reply:
          'ICANN requires registrants to verify their contact email within 15 days of registration or contact changes, and sends an annual WDRP (WHOIS Data Reminder Policy) email to confirm details are accurate. Unverified domains can be placed on hold until confirmed.',
        action: {
          type: 'navigate',
          label: 'Open My Domains',
          href: '/domains',
          autoRedirect: false,
        },
        suggestions: ['What is WHOIS privacy?', 'What is a domain hold?'],
      });
    }
    if (/\b(ips tag|nominet)\b/.test(q)) {
      return makeChatbotResult({
        reply:
          `UK domains (.uk, .co.uk, .org.uk) transfer via Nominet IPS tag instead of an EPP code: place your transfer order at Zoiko Domains first, then ask your current registrar to set the IPS tag to ${OPENPROVIDER_IPS_TAG}.`,
        action: {
          type: 'navigate',
          label: 'Open Transfers',
          href: '/transfers',
          autoRedirect: false,
        },
        suggestions: ['Start Inbound Transfer', 'What is an EPP code?'],
      });
    }
    if (/\b(clienthold|serverhold|domain hold|udrp)\b/.test(q)) {
      return makeChatbotResult({
        reply:
          'A domain hold (clientHold or serverHold) temporarily pauses DNS resolution so the site and email stop working—typically due to unverified registrant email, billing issues, or abuse. A UDRP lock freezes transfers/changes during a trademark or ownership dispute.',
        action: {
          type: 'navigate',
          label: 'Contact Support',
          href: '/support',
          autoRedirect: false,
        },
        suggestions: ['What is registrant verification?', 'Open Transfers'],
      });
    }
    if (/\b(ssl|https|certificate|tls)\b/.test(q)) {
      return makeChatbotResult({
        reply:
          'SSL/TLS encrypts traffic to your website (HTTPS). When you connect your domain to hosts like Vercel, Netlify, Shopify, or Cloudflare via DNS & Security, they automatically provision free SSL certificates once your A/CNAME records point to them.',
        action: {
          type: 'navigate',
          label: 'Open One-click DNS Setup',
          href: '/dns-security?tab=templates',
          autoRedirect: false,
        },
        suggestions: ['Set up DNS or email', 'Manage DNS records'],
      });
    }
  }

  if (/\b(propagation|how long does dns|dns take|how long.*register|how many years|maximum term|min years|idn|punycode)\b/.test(q)) {
    if (/\b(propagation|how long does dns|dns take)\b/.test(q)) {
      return makeChatbotResult({
        reply:
          'DNS record updates usually propagate within a few minutes to 1 hour (based on your record TTL, e.g. 300–3600s), though global nameserver changes can take up to 24–48 hours.',
        action: {
          type: 'navigate',
          label: 'Open DNS & Security',
          href: '/dns-security',
          autoRedirect: false,
        },
        suggestions: ['Manage DNS records', 'Change nameservers'],
      });
    }
    if (/\b(idn|punycode)\b/.test(q)) {
      return makeChatbotResult({
        reply:
          'Zoiko Domains supports Internationalized Domain Names (IDNs) with non-ASCII characters — they are automatically handled in both Unicode (U-label) and Punycode (xn-- A-label) formats.',
        action: {
          type: 'navigate',
          label: 'Search Domains',
          href: '/domains/search',
          autoRedirect: false,
        },
        suggestions: ['What extensions do you support?', 'How do I buy a domain?'],
      });
    }
    return makeChatbotResult({
      reply:
        'Most domains can be registered for 1 to 10 years at a time (some extensions like .ai require a 2-year minimum) and activate immediately after checkout.',
      action: {
        type: 'navigate',
        label: 'Search Domains',
        href: '/domains/search',
        autoRedirect: false,
      },
      suggestions: ['What extensions do you support?', 'How much is .ai?'],
    });
  }

  const conversion = parseChatbotCurrencyConversion(raw) ?? parseChatbotCurrencyConversion(q);
  if (conversion) {
    return makeChatbotResult({
      reply: `${conversion.formattedFrom} (${conversion.from}) is approximately ${conversion.formattedTo} (${conversion.to}) at our display rate (${conversion.unitRateText}). Note: you can browse prices in ${DISPLAY_CURRENCIES.join(', ')}, while card checkout settles in USD via Stripe.`,
      ...(authenticated
        ? {
            action: {
              type: 'navigate' as const,
              label: 'Open Currency Settings',
              href: '/account',
              autoRedirect: false,
            },
          }
        : {}),
      suggestions: ['How much is .com in INR?', 'What currencies do you support?', 'How do I buy a domain?'],
    });
  }

  if (!tldMention && targetCurrency && targetCurrency !== 'USD' && q.split(/\s+/).length <= 6 && history.length > 0) {
    for (let i = history.length - 1; i >= 0; i--) {
      const priceMatch = history[i]!.text.match(/\$(\d+(?:\.\d{1,2})?)/);
      if (priceMatch) {
        const usdMinor = Math.round(Number.parseFloat(priceMatch[1]!) * 100);
        if (usdMinor > 0) {
          const converted = formatDisplayMoneyMinor(usdMinor, 'USD', targetCurrency);
          return makeChatbotResult({
            reply: `${formatChatbotUsd(usdMinor)} (USD) is approximately ${converted} (${targetCurrency}) at our display rate (1 USD = ${USD_DISPLAY_RATES[targetCurrency]} ${targetCurrency}).`,
            ...(authenticated
              ? {
                  action: {
                    type: 'navigate' as const,
                    label: 'Open Currency Settings',
                    href: '/account',
                    autoRedirect: false,
                  },
                }
              : {}),
            suggestions: ['How much is .com in INR?', 'Open Cart', 'How do I buy a domain?'],
          });
        }
      }
    }
  }

  const mentionedTlds = extractChatbotTldMentions(q);
  if (mentionedTlds.length >= 2 && !domainMention) {
    const shown = mentionedTlds.slice(0, 3);
    const money = (minor: number) =>
      targetCurrency && targetCurrency !== 'USD'
        ? `${formatDisplayMoneyMinor(minor, 'USD', targetCurrency)} (~${formatChatbotUsd(minor)})`
        : formatChatbotUsd(minor);
    const lines = shown.map(
      (e) => `${e.tld} (${e.category}): registration ${money(e.registrationMinor)}, renewal ${money(e.renewalMinor)}/yr, transfer ${money(e.transferMinor)}.`,
    );
    const hasCom = shown.some((e) => e.tld === '.com');
    const others = shown.filter((e) => e.tld !== '.com');
    const advice = hasCom
      ? `For a business brand, .com is the most recognised and trusted extension, so it is usually the safest professional choice. ${others
          .map((e) => (e.renewalMinor > (shown.find((x) => x.tld === '.com')?.renewalMinor ?? 0) * 2 ? `${e.tld} can look modern for ${e.category.toLowerCase()} brands, but check its renewal price (${money(e.renewalMinor)}/yr) before you commit.` : `${e.tld} suits ${e.category.toLowerCase()} brands well and is a fine second choice.`))
          .join(' ')}`
      : 'Compare the renewal price as well as the first-year price, and pick the extension that best matches your brand.';
    return makeChatbotResult({
      reply: `${lines.join(' ')} ${advice}`,
      suggestions: ['Search a .com domain', 'What extensions do you support?', 'How do coupons work?'],
    });
  }

  // "How do I transfer a .co.uk domain to Zoiko?": the steps, not the price list, and never a Domain Search redirect.
  if (tldMention && !domainMention && /\b(?:how|steps?|process)\b[^?]*\b(?:transfer|move)\b|\b(?:transfer|move)\b[^?]*\b(?:to|into|over to)\s+zoiko\b/.test(q)) {
    const uk = /^\.(?:uk|co\.uk|org\.uk|me\.uk|ltd\.uk|plc\.uk)$/.test(tldMention.tld);
    return makeChatbotResult({
      reply: uk
        ? `${tldMention.tld} is a UK extension, so it moves with a Nominet IPS tag, not an EPP code. Place your transfer order at Zoiko Domains first (Transfers), then ask your current registrar to change the domain's IPS tag to ${OPENPROVIDER_IPS_TAG}. The transfer completes once they do.`
        : `To transfer a ${tldMention.tld} domain to Zoiko: unlock it at your current registrar, get its EPP (auth) code, then open Transfers and enter the domain and code. A successful transfer adds one year, and the standard 60-day lock applies afterwards.`,
      action: { type: 'navigate', label: 'Open Transfers', href: '/transfers', autoRedirect: false },
      suggestions: ['How do transfers and 60-day lock work?', 'What is an IPS tag?', 'Check transfer price'],
    });
  }

  if (tldMention && !domainMention) {
    const intro = activeOffers.find((o) => o.tld.toLowerCase() === tldMention.tld.toLowerCase());
    const fmtPrice = (minor: number) =>
      targetCurrency && targetCurrency !== 'USD'
        ? `${formatDisplayMoneyMinor(minor, 'USD', targetCurrency)} (~${formatChatbotUsd(minor)})`
        : formatChatbotUsd(minor);
    const introText = intro
      ? ` Active intro offer: ${fmtPrice(intro.firstYearMinor)} for year 1 (min ${intro.minYears} yrs).`
      : '';
    return makeChatbotResult({
      reply: `${tldMention.tld} (${tldMention.category}): Registration starts at ${fmtPrice(tldMention.registrationMinor)} (${tldMention.registrationTerm}), renewal is ${fmtPrice(tldMention.renewalMinor)}/yr, and transfer is ${fmtPrice(tldMention.transferMinor)}. Minimum term: ${tldMention.minYears} year${tldMention.minYears === 1 ? '' : 's'}. ${tldMention.requirementSummary}${introText}${isCurrencyFollowUp ? '' : ` Taking you to Domain Search so you can search a ${tldMention.tld} name.`}`,
      action: {
        type: 'navigate',
        label: `Search ${tldMention.tld} domains`,
        href: `/domains/search?q=${encodeURIComponent(tldMention.tld)}`,
        autoRedirect: !isCurrencyFollowUp && !targetCurrency,
      },
      suggestions: ['What extensions do you support?', 'How do coupons work?', 'Free WHOIS privacy?'],
    });
  }

  if (/\b(extensions|tlds|supported|catalog|intro offer|offers|cheapest|popular)\b/.test(q)) {
    const sample = EXTENSIONS_CATALOG.slice(0, 8)
      .map((e) => `${e.tld} (${formatChatbotUsd(e.registrationMinor)})`)
      .join(', ');
    const offerNote =
      activeOffers.length > 0
        ? ` Current intro offers: ${activeOffers.map((o) => `${o.tld} at ${formatChatbotUsd(o.firstYearMinor)}`).join(', ')}.`
        : '';
    return makeChatbotResult({
      reply: `Zoiko Domains supports ${EXTENSIONS_CATALOG.length} extensions including ${sample}, and more.${offerNote} All registrations include free CORE security (registrar lock, DNSSEC, and authoritative DNS) plus free WHOIS privacy. Taking you to the Extension Directory now.`,
      action: {
        type: 'navigate',
        label: 'Browse Extensions',
        href: '/domains/search',
        autoRedirect: true,
      },
      suggestions: ['How much is .com?', 'How much is .ai?', 'How do coupons work?'],
    });
  }

  if (/\b(currency|currencies|inr|usd|eur|gbp|exchange rate)\b/.test(q)) {
    return makeChatbotResult({
      reply:
        'You can switch your display currency (USD, INR, EUR, GBP, and more) in Account Settings or from the currency selector, while final card checkout settles transparently in USD via Stripe. Taking you to Account Settings now.',
      action: {
        type: 'navigate',
        label: 'Open Account Settings',
        href: '/account',
        autoRedirect: true,
      },
      suggestions: ['How do I buy a domain?', 'View my invoices'],
    });
  }

  if (/\b(whois|privacy|core protection|domain lock|registrar lock|icann|contact verification|change owner|ownership)\b/.test(q)) {
    if (/\b(change owner|ownership|icann|contact verification|verify email)\b/.test(q)) {
      return makeChatbotResult({
        reply:
          'New domain registrations and contact email updates require ICANN email verification within 15 days. Changing the registrant/owner triggers a 60-day ICANN transfer lock and sends confirmation notices. You can manage contacts and verification in Account Settings. Taking you there now.',
        action: {
          type: 'navigate',
          label: 'Open Account & Contacts',
          href: '/account',
          autoRedirect: true,
        },
        suggestions: ['How do transfers work?', 'Is WHOIS privacy free?'],
      });
    }
    return makeChatbotResult({
      reply:
        'CORE Domain Protection is included at $0 with every registration (registrar transfer lock on by default, DNSSEC, and authoritative DNS). WHOIS privacy protection is also free — select it in your cart or toggle it anytime under DNS & Security. Taking you to DNS & Security now.',
      action: {
        type: 'navigate',
        label: 'Open Security Settings',
        href: '/dns-security?tab=dnssec',
        autoRedirect: true,
      },
      suggestions: ['How do I buy a domain?', 'How do transfers work?'],
    });
  }

  if (/\b(bulk|multiple domains|many domains)\b/.test(q)) {
    return makeChatbotResult({
      reply:
        'Bulk Tools lets you search availability, register, transfer, or apply DNS changes across multiple domains in one batch, and track every bulk job in Bulk History. Taking you to Bulk Tools now.',
      action: {
        type: 'navigate',
        label: 'Open Bulk Tools',
        href: '/bulk',
        autoRedirect: true,
      },
      suggestions: ['How do I buy a domain?', 'View my domains'],
    });
  }

  if (
    /\b(buy|purchase|register|search|find|check availability|get a domain|new domain|price|pricing|cost|how to buy|premium|comprar|acheter|kaufen|شراء|डोमेन|खरीदना|कीमत|سعر)\b/i.test(
      q,
    ) &&
    !/\b(transfers?|epp|auth codes?|authcodes?)\b/i.test(q)
  ) {
    const href = domainMention
      ? `/domains/search?q=${encodeURIComponent(domainMention)}`
      : '/domains/search';
    const reply =
      lang !== 'en'
        ? LOCALIZED_TOPICS[lang].buy
        : domainMention
          ? `Let's check live availability and pricing for ${domainMention}. Taking you to Domain Search now — select your term, choose free WHOIS privacy, and check out.`
          : `Zoiko Domains lets you search live availability across ${EXTENSIONS_CATALOG.length} extensions, choose 1–10 year terms, add free WHOIS privacy, apply coupons, and pay securely. Taking you to Domain Search now!`;
    return makeChatbotResult({
      reply,
      action: {
        type: 'navigate',
        label: domainMention ? `Search ${domainMention}` : 'Go to Domain Search',
        href,
        autoRedirect: true,
      },
      suggestions: ['How do coupons work?', 'Free WHOIS privacy?', 'Bulk domain search'],
    });
  }

  if (/\b(coupons?|promos?|promo codes?|discounts?|cupón|cupon|descuento|rabatt|خصم|कूपन)\b/i.test(q)) {
    return makeChatbotResult({
      reply:
        lang !== 'en'
          ? LOCALIZED_TOPICS[lang].coupons
          : 'You can apply active promo or coupon codes in Your Cart before checkout. Zoiko Domains supports both percentage discounts (e.g. 15% off) and fixed-amount discounts, with automatic validation for expiry dates, minimum order totals, and eligible extensions. One coupon can be applied per order. Taking you to Your Cart now.',
      action: {
        type: 'navigate',
        label: 'Open Cart to Apply Coupon',
        href: '/cart',
        autoRedirect: true,
      },
      suggestions: ['How do I buy a domain?', 'What extensions do you support?', 'View my invoices'],
    });
  }

  if (/\b(cart|checkout)\b/.test(q)) {
    return makeChatbotResult({
      reply:
        'In Your Cart, you can adjust registration years, turn auto-renew on/off, enable free WHOIS privacy, and apply promo or coupon codes (percentage or fixed-amount) before paying with Stripe. Taking you to Your Cart now.',
      action: {
        type: 'navigate',
        label: 'Open Cart',
        href: '/cart',
        autoRedirect: true,
      },
      suggestions: ['How do I buy a domain?', 'View my invoices'],
    });
  }

  if (/\b(renew|renewal|renewals|expire|expiring|expired|auto-renew|autorenew|restore|grace|redemption|renovar|renouveler|verlängern|تجديد|रिन्यू)\b/i.test(q)) {
    const now = Date.now();
    const soon = domains.filter((d) => {
      if (!d.expiresAt) return false;
      const ms = new Date(d.expiresAt).getTime() - now;
      return ms > 0 && ms <= 30 * 24 * 60 * 60 * 1000;
    });
    const personalNote =
      domains.length > 0
        ? soon.length > 0
          ? ` You have ${soon.length} domain${soon.length === 1 ? '' : 's'} expiring within 30 days (${soon.map((d) => d.nameULabel).slice(0, 3).join(', ')}).`
          : ` All ${domains.length} of your domains are active with none expiring in the next 30 days.`
        : '';
    return makeChatbotResult({
      reply:
        lang !== 'en'
          ? LOCALIZED_TOPICS[lang].renewals
          : `You can renew manually for 1+ years, toggle auto-renew (runs ~14 days before expiry), or restore expired domains during the grace/redemption period (typically 30 days grace + 30 days redemption). We also send reminders 30, 7, and 1 day before expiry.${personalNote} Taking you to Renewals now.`,
      action: {
        type: 'navigate',
        label: 'Open Renewals',
        href: '/renewals',
        autoRedirect: true,
      },
      suggestions: ['View my domains', 'Update payment method'],
    });
  }

  if (/\b(godaddy|namecheap|cloudflare|hostinger|bluehost|another registrar|other registrar)\b/.test(q) && /\b(transfer|move|bring|switch)\b/.test(q)) {
    return makeChatbotResult({
      reply:
        'To transfer a domain to Zoiko Domains: (1) Unlock the domain at your current registrar; (2) Disable WHOIS privacy temporarily if your old registrar requires it; (3) Copy the EPP/Auth code; (4) Start the transfer on our Transfers page (adds +1 year to your expiry).',
      action: {
        type: 'navigate',
        label: 'Start Inbound Transfer',
        href: '/transfers',
        autoRedirect: false,
      },
      suggestions: ['What is an EPP code?', 'How do transfers and 60-day lock work?', 'Create support ticket'],
    });
  }

  if (/\b(transfers?|epp|auth codes?|authcodes?|move domain|60-day|unlock|transferir|transférer|نقل|ट्रांसफर)\b/i.test(q)) {
    return makeChatbotResult({
      reply:
        lang !== 'en'
          ? LOCALIZED_TOPICS[lang].transfers
          : 'Inbound transfers add +1 year to your domain and require the domain to be unlocked with an EPP auth code. Outbound transfers require unlocking the domain, passing step-up verification, and viewing the auth code on the Transfers page (ICANN enforces a 60-day transfer lock after new registrations or owner changes). Taking you to Transfers now.',
      action: {
        type: 'navigate',
        label: 'Open Transfers',
        href: '/transfers',
        autoRedirect: true,
      },
      suggestions: ['Check renewals', 'Contact support'],
    });
  }

  if (/\b(google workspace|microsoft 365|vercel|netlify|shopify|wordpress|connect website|connect email|forwarding|redirects?|park|parking|zoiko mail|zoiko cloud)\b/.test(q)) {
    const isForwarding = /\b(forwarding|redirects?|connect website|connect email|park|parking|zoiko mail|zoiko cloud)\b/.test(q);
    return makeChatbotResult({
      reply: isForwarding
        ? 'You can set up 301/302 domain URL forwarding (keeping paths and query strings), email forwarding, or connect your website on the Websites & Email page. Taking you there now.'
        : 'Our One-click DNS Setup configures Google Workspace, Microsoft 365, Vercel, or Netlify records safely in seconds without overwriting unrelated records. Taking you there now.',
      action: {
        type: 'navigate',
        label: isForwarding ? 'Open Websites & Email' : 'Open One-click DNS Setup',
        href: isForwarding ? '/connections' : '/dns-security?tab=templates',
        autoRedirect: true,
      },
      suggestions: ['Manage DNS records', 'Change nameservers'],
    });
  }

  {
    const recordInfo: Record<string, { what: string; example: string }> = {
      A: { what: 'An A record points a domain or subdomain to an IPv4 address, which is how your domain finds your website server.', example: 'Host @ (or www), Value 203.0.113.10' },
      AAAA: { what: 'An AAAA record is like an A record but points to an IPv6 address.', example: 'Host @ (or www), Value 2001:db8::1' },
      CNAME: { what: 'A CNAME record makes one hostname an alias of another, so it follows wherever the target points. It is used for subdomains such as www, and cannot be set on the bare domain (@).', example: 'Host www, Value yourapp.example.com' },
      MX: { what: 'An MX record tells the internet which mail servers receive email for your domain. The priority number decides which server is tried first (lower is first).', example: 'Host @, Value mail.example.com, Priority 10' },
      TXT: { what: 'A TXT record stores text for your domain. It is mostly used to prove you own the domain (for Google, Microsoft and similar services) and for email security settings such as SPF, DKIM and DMARC.', example: 'Host @, Value v=spf1 include:_spf.google.com ~all' },
      SRV: { what: 'An SRV record says which server and port a particular service uses, for example chat, calling or other services that need a port number.', example: 'Host _sip._tcp, Priority 10, Value 5 5060 sip.example.com' },
      CAA: { what: 'A CAA record controls which certificate authorities are allowed to issue SSL certificates for your domain.', example: 'Host @, Value 0 issue "letsencrypt.org"' },
      NS: { what: 'An NS record names the nameservers that answer DNS questions for a domain or subdomain. To change the nameservers of the whole domain, use the Nameservers tab instead.', example: 'Host sub, Value ns1.example.com' },
    };
    const typeMatch = /\b(aaaa|cname|mx|txt|srv|caa)\b/.exec(q) ?? /\b(a|ns) records?\b/.exec(q);
    if (typeMatch && !/\b(nameservers?|dnssec|child ns|glue)\b/.test(q)) {
      const type = typeMatch[1]!.toUpperCase();
      const info = recordInfo[type]!;
      const isHowTo = /\b(add|create|set|setup|set up|configure|make|enter|how)\b/.test(q);
      const isExplain = /\b(what|whats|explain|meaning|mean|define|use|used|purpose|why)\b/.test(q);
      const bare = q.replace(/\b(records?|dns|type|the|a|an|of)\b/g, '').replace(/[^a-z]/g, '') === type.toLowerCase();
      if (isHowTo) {
        return makeChatbotResult({
          reply: `To add a ${type} record: open DNS & Security, choose your domain, stay on the DNS Records tab, and under "Add DNS Record" pick type ${type}, fill in Host, Value and TTL, then press Add Record. Example: ${info.example}. Changes usually show within a few minutes, up to the TTL.`,
          action: { type: 'navigate', label: 'Open DNS & Security', href: '/dns-security', autoRedirect: true },
          suggestions: ['What is a TXT record?', 'Set up Google Workspace'],
        });
      }
      if (isExplain || bare) {
        return makeChatbotResult({
          reply: `${info.what} Example: ${info.example}. You can add or edit ${type} records in DNS & Security.`,
          action: { type: 'navigate', label: 'Open DNS & Security', href: '/dns-security', autoRedirect: true },
          suggestions: [`How to add a ${type} record`, 'What is DNS?'],
        });
      }
    }
  }

  if (/\b(dns|nameservers?|cname|mx|txt|aaaa|srv|caa|dnssec|subdomains?|child ns|glue|zone|rollback|undo)\b/.test(q)) {
    const isNs = /\b(nameservers?)\b/.test(q);
    const isChild = /\b(child ns|glue)\b/.test(q);
    const isSec = /\b(dnssec)\b/.test(q);
    const isHist = /\b(rollback|undo|history)\b/.test(q);
    const href = isChild
      ? '/dns-security?tab=child_ns'
      : isNs
        ? '/dns-security?tab=nameservers'
        : isSec
          ? '/dns-security?tab=dnssec'
          : isHist
            ? '/dns-security?tab=history'
            : '/dns-security';
    return makeChatbotResult({
      reply:
        lang !== 'en'
          ? LOCALIZED_TOPICS[lang].dns
          : 'In DNS & Security, you can manage A, AAAA, CNAME, MX, TXT, SRV, CAA, and NS records with validation and TTL control, switch between Zoiko and custom nameservers, create child nameservers (glue), enable DNSSEC, or roll back past DNS changes. Taking you there now.',
      action: {
        type: 'navigate',
        label: 'Open DNS & Security',
        href,
        autoRedirect: true,
      },
      suggestions: ['Set up Google Workspace', 'Domain forwarding'],
    });
  }

  if (/\b(billing|orders?|invoices?|receipts?|cards?|payments?|refunds?|tax|vat|gst|factura|facture|fatura|rechnung|فواتير|فاتورة|बिलिंग|चालान)\b/i.test(q)) {
    const href = /\b(cards?|payment methods?)\b/.test(q)
      ? '/billing/orders?tab=payment-methods'
      : /\b(refunds?)\b/.test(q)
        ? '/billing/orders?tab=refunds'
        : /\b(tax|vat|gst)\b/.test(q)
          ? '/billing/orders?tab=tax-details'
          : '/billing/orders';
    const orderNote =
      orders.length > 0
        ? ` You have ${orders.length} order${orders.length === 1 ? '' : 's'} on file (latest: ${orders[0]!.fulfillmentState}).`
        : '';
    return makeChatbotResult({
      reply:
        lang !== 'en'
          ? LOCALIZED_TOPICS[lang].billing
          : `In Billing & Orders, you can view order history, download numbered PDF invoices, manage saved payment cards for auto-renew, add VAT/GST tax IDs, and request refunds.${orderNote} Taking you there now.`,
      action: {
        type: 'navigate',
        label: 'Open Billing & Orders',
        href,
        autoRedirect: true,
      },
      suggestions: ['Check renewals', 'Contact support'],
    });
  }

  if (/\b(2fa|two-factor|authenticator|password|profile|account|session|sessions|notifications|email preferences)\b/.test(q)) {
    const isSec = /\b(2fa|two-factor|authenticator|password|session|sessions|security)\b/.test(q);
    const isNotif = /\b(notifications|email preferences)\b/.test(q);
    const href = isSec
      ? '/account?tab=security'
      : isNotif
        ? '/account?tab=notifications'
        : '/account';
    return makeChatbotResult({
      reply: isSec
        ? 'In Account Security, you can pair an authenticator app for 2FA, change your password, and view or revoke active login sessions. Sensitive actions use step-up verification to keep your account safe. Taking you there now.'
        : 'In Account Settings, you can edit your profile, contact details, default display currency, and optional email notification preferences. Taking you there now.',
      action: {
        type: 'navigate',
        label: isSec ? 'Open Account Security' : 'Open Account Settings',
        href,
        autoRedirect: true,
      },
      suggestions: ['View my domains', 'Contact support'],
    });
  }

  if (/\b(audit|domain health|security check|security score|portfolio check|expiring soon)\b/.test(q)) {
    if (!authenticated) {
      return makeChatbotResult({
        reply: 'Please login first to run a live security and expiry audit on your domains.',
        action: { type: 'navigate', label: 'Login', href: '/login', autoRedirect: false },
        suggestions: ['How do I buy a domain?', 'Is WHOIS privacy free?'],
      });
    }
    if (domains.length === 0) {
      return makeChatbotResult({
        reply: 'You do not have any registered domains in your workspace yet. Search for a domain to register one with free CORE security and WHOIS privacy.',
        action: { type: 'navigate', label: 'Search Domains', href: '/domains/search', autoRedirect: false },
        suggestions: ['How do I buy a domain?', 'What extensions do you support?'],
      });
    }
    const unlocked = domains.filter((d) => !d.registrarLock).map((d) => d.nameULabel);
    const noPrivacy = domains.filter((d) => !d.privacyEnabled).map((d) => d.nameULabel);
    const noDnssec = domains.filter((d) => !d.dnssecEnabled).map((d) => d.nameULabel);
    const noAuto = domains.filter((d) => !d.autoRenew).map((d) => d.nameULabel);
    const soonCutoff = Date.now() + 30 * 24 * 60 * 60 * 1000;
    const expiringSoon = domains
      .filter((d) => d.expiresAt && new Date(d.expiresAt).getTime() <= soonCutoff)
      .map((d) => d.nameULabel);

    const issues: string[] = [];
    if (expiringSoon.length > 0) issues.push(`**Expiring within 30 days:** ${expiringSoon.join(', ')}`);
    if (unlocked.length > 0) issues.push(`**Transfer Lock OFF:** ${unlocked.join(', ')}`);
    if (noPrivacy.length > 0) issues.push(`**WHOIS Privacy OFF:** ${noPrivacy.join(', ')}`);
    if (noDnssec.length > 0) issues.push(`**DNSSEC OFF:** ${noDnssec.join(', ')}`);
    if (noAuto.length > 0) issues.push(`**Auto-Renew OFF:** ${noAuto.join(', ')}`);

    const summary =
      issues.length === 0
        ? `**Domain Health Audit (${domains.length} domain${domains.length === 1 ? '' : 's'}): 100% Protected** — All domains have Registrar Lock, WHOIS Privacy, DNSSEC, and Auto-Renew enabled with none expiring in the next 30 days.`
        : `**Domain Health Audit (${domains.length} domain${domains.length === 1 ? '' : 's'}):**\n- ${issues.join('\n- ')}`;

    return makeChatbotResult({
      reply: summary,
      action: {
        type: 'navigate',
        label: 'Open My Domains',
        href: '/domains',
        autoRedirect: false,
      },
      suggestions: ['View my domains', 'Check renewals', 'Manage DNS records'],
    });
  }

  if (/\b(my domain|my domains|domain list|manage domain|how many domains|overview|dashboard)\b/.test(q)) {
    const namesSample =
      domains.length > 0
        ? ` (${domains
            .slice(0, 5)
            .map((d) => d.nameULabel)
            .join(', ')}${domains.length > 5 ? ', …' : ''})`
        : '';
    const countText =
      input.domains !== undefined
        ? ` You currently have ${domains.length} domain${domains.length === 1 ? '' : 's'} in your workspace${namesSample}.`
        : '';
    return makeChatbotResult({
      reply: `You can view all of your registered domains, expiry dates, auto-renew status, and lock/DNSSEC settings on the My Domains page.${countText} Taking you there now.`,
      action: {
        type: 'navigate',
        label: 'Open My Domains',
        href: '/domains',
        autoRedirect: true,
      },
      suggestions: ['How do I buy a domain?', 'Set up DNS or email'],
    });
  }

  if (/\b(abuse|phishing|spam|malware|report)\b/.test(q)) {
    return makeChatbotResult({
      reply:
        'You can report phishing, malware, spam, or other domain abuse on our public Abuse Reporting page (law enforcement requests are prioritized within 24 hours). Taking you there now.',
      action: {
        type: 'navigate',
        label: 'Report Abuse',
        href: '/abuse',
        autoRedirect: true,
      },
      suggestions: ['Contact support', 'Service status'],
    });
  }

  if (/\b(status|uptime|down|outage)\b/.test(q)) {
    return makeChatbotResult({
      reply:
        'Our Service Status page shows live health checks and latency for the platform API, database, registrar connection, DNS, and billing systems. Taking you there now.',
      action: {
        type: 'navigate',
        label: 'Check Service Status',
        href: '/status',
        autoRedirect: true,
      },
      suggestions: ['Contact support', 'Help guides'],
    });
  }

  if (/\b(doc|docs|guide|guides|documentation|faq)\b/.test(q)) {
    return makeChatbotResult({
      reply:
        'Our Help Center & Guides explain domain registration, DNS record types, nameservers, transfers, billing, and security step-by-step. Taking you there now.',
      action: {
        type: 'navigate',
        label: 'Open Documentation',
        href: '/docs',
        autoRedirect: true,
      },
      suggestions: ['Contact support', 'How do I buy a domain?'],
    });
  }

  if (/\b(not loading|site down|website down|domain not working|not resolving|dns error|cant reach|cannot reach)\b/.test(q)) {
    return makeChatbotResult({
      reply:
        'Troubleshooting checklist when your site is not loading: (1) Confirm your domain is Active (not expired) on My Domains; (2) Verify your Nameservers point to Zoiko or your host; (3) Check A/CNAME records in DNS & Security (changes take a few minutes up to TTL to propagate).',
      action: {
        type: 'navigate',
        label: 'Open DNS & Security',
        href: '/dns-security',
        autoRedirect: false,
      },
      suggestions: ['View my domains', 'How long does DNS propagation take?', 'Create support ticket'],
    });
  }

  if (/\b(godaddy|namecheap|cloudflare|hostinger|bluehost|another registrar|other registrar)\b/.test(q) && /\b(transfer|move|bring|switch)\b/.test(q)) {
    return makeChatbotResult({
      reply:
        'To transfer a domain to Zoiko Domains: (1) Unlock the domain at your current registrar; (2) Disable WHOIS privacy temporarily if your old registrar requires it; (3) Copy the EPP/Auth code; (4) Start the transfer on our Transfers page (adds +1 year to your expiry).',
      action: {
        type: 'navigate',
        label: 'Start Inbound Transfer',
        href: '/transfers',
        autoRedirect: false,
      },
      suggestions: ['What is an EPP code?', 'How do transfers and 60-day lock work?', 'Create support ticket'],
    });
  }

  if (/\b(create.*ticket|open.*ticket|support ticket|submit.*ticket|human|agent|talk to someone)\b/.test(q) && authenticated) {
    return makeChatbotResult({
      reply:
        'You can create a support ticket right here and our team will follow up with you shortly.',
      action: {
        type: 'open_ticket_form',
        label: 'Create Support Ticket',
        suggestedSubject: domainMention ? `Help with ${domainMention}` : 'Support request from Zoiko Assistant',
      },
      suggestions: ['Open Help Guides', 'Check Service Status'],
    });
  }

  if (/\b(human|agent|ticket|support|help|talk to someone|ayuda|aide|hilfe|ajuda|مساعدة|मदद)\b/i.test(q)) {
    return makeChatbotResult({
      reply:
        lang !== 'en'
          ? LOCALIZED_TOPICS[lang].support
          : 'You can submit a support ticket and track replies directly from our Help & Support page. Taking you to Contact Support now.',
      action: {
        type: 'navigate',
        label: 'Contact Support',
        href: '/support?tab=contact',
        autoRedirect: true,
      },
      suggestions: ['Help guides', 'How do I buy a domain?'],
    });
  }

  if (domainMention) {
    return makeChatbotResult({
      reply: `Let's check availability and pricing for ${domainMention}. Taking you to Domain Search now.`,
      action: {
        type: 'navigate',
        label: `Search ${domainMention}`,
        href: `/domains/search?q=${encodeURIComponent(domainMention)}`,
        autoRedirect: true,
      },
      suggestions: ['View my domains', 'Contact support'],
    });
  }

  return makeChatbotResult({
    reply:
      lang === 'en'
        ? `I'm focused on helping with the Zoiko Domains website — including searching and registering ${EXTENSIONS_CATALOG.length} extensions with free CORE protection and WHOIS privacy, DNS & email setup, transfers, renewals, currency conversion, PDF invoices, and 2FA security. Ask me about any Zoiko Domains feature or browse our Help Guides below.`
        : LOCALIZED_FALLBACKS[lang],
    action: {
      type: 'navigate',
      label: 'Open Help Guides',
      href: '/docs',
      autoRedirect: false,
    },
    suggestions: CHATBOT_DEFAULT_SUGGESTIONS,
  });
}

function isPublicChatbotRoute(href: string): boolean {
  const pathOnly = href.split('?')[0]?.split('#')[0] ?? '';
  const publicPrefixes = ['/domains/search', '/docs', '/status', '/abuse', '/support', '/login', '/signup'];
  return publicPrefixes.some(
    (prefix) => pathOnly === prefix || pathOnly.startsWith(`${prefix}/`),
  );
}

function finalizeChatbotResult(
  res: ChatbotResponseDto,
  authenticated = true,
  currentPath = '',
): ChatbotResponseDto {
  if (res.action && res.action.type === 'navigate' && !isSafeChatbotRoute(res.action.href)) {
    return { reply: res.reply, suggestions: res.suggestions };
  }
  const onAuthPage =
    currentPath === '/login' ||
    currentPath === '/signup' ||
    currentPath === '/forgot-password' ||
    currentPath === '/reset-password';
  if (
    (!authenticated || onAuthPage) &&
    res.action &&
    res.action.type === 'navigate' &&
    !isPublicChatbotRoute(res.action.href)
  ) {
    const cleanReply = res.reply
      .replace(/\s*(Taking you there now\.|Taking you to [^.!?]+\.|Opening [^.!?]+\.)\s*$/i, '')
      .trim();
    if (onAuthPage) {
      return {
        reply: `Please login first to open that page. ${cleanReply}`,
        suggestions: res.suggestions,
      };
    }
    return {
      reply: `Please login first to access this page. ${cleanReply}`,
      action: {
        type: 'navigate',
        label: 'Login',
        href: '/login',
        autoRedirect: false,
      },
      suggestions: res.suggestions,
    };
  }
  return res;
}

// ---------------------------------------------------------------------------------------------
// Zoiko Mail contracts
// ---------------------------------------------------------------------------------------------
// Zoiko Mail: shared contracts for the email service built into ZoikoDomains.

export type MailBillingInterval = 'MONTH' | 'YEAR';
export type MailSubscriptionStatus = 'ACTIVE' | 'PAST_DUE' | 'SUSPENDED' | 'CANCELED';
/** PENDING_VERIFICATION: a domain registered elsewhere whose ownership is not yet verified. */
export type MailDomainStatus = 'PENDING_VERIFICATION' | 'PENDING_DNS' | 'ACTIVE' | 'SUSPENDED';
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

/** Zone = the domain's Zoiko DNS records; live = what public DNS answers right now. */
export interface MailDnsRecordStatusDto {
  record: MailDnsRecordDto;
  zone: 'OK' | 'MISSING' | 'CONFLICT';
  live: 'OK' | 'MISSING' | 'MISMATCH' | 'UNKNOWN';
}

export interface MailDnsCheckDto {
  records: MailDnsRecordStatusDto[];
  /** MX hosts in the zone that point to another email service. */
  otherMx: string[];
  /** MX and SPF are live: mail can be received and sent. */
  receivingReady: boolean;
  allLive: boolean;
  /** Problems found in live DNS, each with the reason and what to do. */
  issues?: string[];
  checkedAt: string;
}

export const ApplyMailDnsSchema = z.object({ replaceMx: z.boolean().default(false) });
export type ApplyMailDnsInput = z.infer<typeof ApplyMailDnsSchema>;

export interface MailDomainDto {
  mailDomainId: string;
  domainId: string | null;
  domainName: string;
  dnsMode: MailDnsMode;
  status: MailDomainStatus;
  mailboxCount: number;
  createdAt: string;
  /** Registered at another registrar: the customer edits its DNS there. */
  registeredElsewhere?: boolean;
  /**
   * Ownership check for a domain registered elsewhere, while it is PENDING_VERIFICATION.
   * `value` is null until our team has issued the code.
   */
  verification?: { host: string; value: string | null } | null;
}

/** A DNS record the customer adds at their own DNS provider. */
export interface ExternalDnsRecordDto {
  type: 'TXT';
  /** Name relative to the domain, for providers that add the domain themselves. */
  name: string;
  /** Full name. */
  fqdn: string;
  /** null until it is ready (our team prepares the activation record). */
  value: string | null;
}

/**
 * Where an own domain is:
 * OWNERSHIP (prove control) → ACTIVATION (mail service record, finished by our team) →
 * DNS (add the mail records) → READY. CONFLICT: another account has it. CLOSED: cancelled/expired.
 */
export type ExternalDomainStage = 'OWNERSHIP' | 'ACTIVATION' | 'DNS' | 'READY' | 'CONFLICT' | 'CLOSED';
export type ExternalDomainClaimStatus = 'PENDING' | 'VERIFIED' | 'CONFLICT' | 'CANCELED' | 'EXPIRED';

/** A domain registered elsewhere that this account uses (or wants to use) for email. */
export interface ExternalDomainDto {
  claimId: string;
  domainName: string;
  status: ExternalDomainClaimStatus;
  stage: ExternalDomainStage;
  ownershipRecord: ExternalDnsRecordDto;
  /** The ownership record is live (null: not checked yet). */
  ownershipFound: boolean | null;
  /** After verification: still in place at the last daily check. */
  ownershipOk: boolean | null;
  lastCheckedAt: string | null;
  verifiedAt: string | null;
  mailDomainId: string | null;
  mailStatus: MailDomainStatus | null;
  mailboxCount: number;
  activationRecord: ExternalDnsRecordDto | null;
  activationFound: boolean | null;
  closedReason: string | null;
  createdAt: string;
}

/** Admin view of an own domain, with the customer who asked for it. */
export interface AdminExternalDomainDto extends ExternalDomainDto {
  tenantId: string;
  customer: { customerId: string; name: string; email: string } | null;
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
  /** Webmail two-factor turned on by the user (direct sign-in asks for a code). */
  twoFactorEnabled?: boolean;
  /** Cancelled at the next renewal: works until then, then deleted and not charged. */
  cancelAtRenewal?: boolean;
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
  /** false when the email provider cannot forward to outside addresses. */
  forwardingAvailable: boolean;
  /**
   * false when the provider deletes a mailbox outright with no reusable empty seat (Openprovider):
   * deleting one reduces the seat count immediately instead of holding a paid empty slot.
   */
  reusableSeats: boolean;
  /** Mail domains registered with us that expire within 14 days or have expired (email stops with them). */
  domainWarnings?: { domainName: string; expiresAt: string; expired: boolean }[];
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

/** A domain name we can put email on: letters, digits, hyphens, at least one dot. */
const MAIL_DOMAIN_NAME_RE = /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

export const RequestExternalMailDomainSchema = z.object({
  domainName: z
    .string()
    .trim()
    .toLowerCase()
    .transform((v) => v.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/.]+$/, ''))
    .refine((v) => MAIL_DOMAIN_NAME_RE.test(v), 'Enter a domain name like example.com'),
});
export type RequestExternalMailDomainInput = z.infer<typeof RequestExternalMailDomainSchema>;

/** The code shown in the Openprovider control panel when the domain is added there. */
export const SetMailVerificationCodeSchema = z.object({
  code: z
    .string()
    .trim()
    .min(4, 'Paste the full code from the Openprovider panel')
    .max(255)
    .regex(/^[A-Za-z0-9._=:+\/-]+$/, 'The code has unexpected characters: paste only the code, without quotes or spaces'),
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

/** Problems found before an inbound transfer is paid for (public registry data, RDAP). */
export type TransferCheckCode =
  | 'NOT_REGISTERED'
  | 'ALREADY_HERE'
  | 'TAG_CHANGED_FIRST'
  | 'TRANSFER_LOCKED'
  | 'REGISTRY_LOCKED'
  | 'PENDING_TRANSFER'
  | 'PENDING_DELETE'
  | 'TOO_NEW'
  | 'RECENTLY_TRANSFERRED'
  | 'EXPIRED';

export interface TransferCheckIssue {
  code: TransferCheckCode;
  message: string;
}

export interface TransferCheckDto {
  domainName: string;
  /** False when the registry could not be asked; then nothing is blocked. */
  checked: boolean;
  registered: boolean | null;
  registrar: string | null;
  createdAt: string | null;
  lastTransferredAt: string | null;
  expiresAt: string | null;
  /** Transfer would be refused: fix these before paying. */
  blockers: TransferCheckIssue[];
  /** Worth knowing, does not stop the transfer. */
  warnings: TransferCheckIssue[];
}

/** Shown wherever a suspended mailbox tries to sign in or recover its password. */
export const MAILBOX_SUSPENDED_MESSAGE = 'This mailbox has been suspended. Contact your domain admin to restore access.';

/** Result of "Verify" on DNS records: what is live on the internet compared with what was saved. */
export type DnsRecordVerifyStatus = 'OK' | 'WARNING' | 'MISMATCH' | 'MISSING' | 'CONFLICT' | 'NOT_USED' | 'UNKNOWN';
export interface DnsRecordVerifyDto {
  recordId: string;
  status: DnsRecordVerifyStatus;
  live: string[];
  reason: string;
}
export interface DnsVerifyResultDto {
  domainName: string;
  /** Set when the domain's nameservers do not serve this zone, so no record here is in use. */
  delegationProblem: string | null;
  results: DnsRecordVerifyDto[];
  checkedAt: string;
}

export type DomainHoldType = 'CLIENT_HOLD' | 'SERVER_HOLD' | 'UDRP_LOCK';

export interface AdminIcannDomainDto {
  domainId: string;
  tenantId: string;
  nameALabel: string;
  nameULabel: string;
  lifecycleState: string;
  expiresAt: string | null;
  registrarLock: boolean;
  transferLockUntil: string | null;
  registrantEmail: string | null;
  ownerEmail: string | null;
  holdType: DomainHoldType | null;
  holdReason: string | null;
  holdBy: string | null;
  holdAt: string | null;
  verificationStatus: 'VERIFIED' | 'PENDING' | 'FAILED' | 'UNKNOWN';
  verificationDeadline: string | null;
  lastWdrpSentAt: string | null;
}

// ---- Header and footer content, shared by the published page and the editor so they always agree ----

/** Where the header menu links point. The published page and the editor both put these ids on the page. */
export const STARTER_ANCHORS = { home: 'home', about: 'about', main: 'services', contact: 'contact' } as const;

const MAIN_SECTION_LABEL: Record<string, string> = {
  business: 'Services',
  store: 'Products',
  portfolio: 'Work',
  blog: 'Posts',
};

export interface StarterChromeLink {
  label: string;
  href: string;
}
export interface StarterChromeContactRow {
  kind: 'email' | 'phone' | 'address' | 'hours';
  value: string;
  /** A link the visitor can follow (phone only). Email is shown with the page's own protected link. */
  href?: string;
}
export interface StarterChromeModel {
  header: {
    layout: 'left' | 'center' | 'stacked';
    sticky: boolean;
    menu: StarterChromeLink[];
    button: { label: string; url: string } | null;
    /** Where the logo or site name leads: the top of this page, or the home page when this is a separate page. */
    home: string;
    logo?: { src: string; alt: string; height: number };
  };
  footer: {
    layout: 'simple' | 'columns' | 'dark';
    hideBrand?: boolean;
    location?: { title: string; address: string; href: string };
    logo?: { src: string; alt: string; height: number };
    name: string;
    about: string;
    exploreTitle: string;
    links: StarterChromeLink[];
    contactTitle: string;
    contact: StarterChromeContactRow[];
    followTitle: string;
    social: Array<{ platform: StarterSocialPlatform; url: string }>;
    copyright?: string;
  };
}

export const STARTER_PAGE_TEMPLATES = ['about', 'services', 'contact', 'privacy', 'terms', 'blank'] as const;
export type StarterPageTemplateKind = (typeof STARTER_PAGE_TEMPLATES)[number];

export const STARTER_PAGE_TEMPLATE_LABELS: Record<StarterPageTemplateKind, string> = {
  about: 'About us',
  services: 'Services',
  contact: 'Contact',
  privacy: 'Privacy Policy',
  terms: 'Terms of Use',
  blank: 'Blank page',
};

const TEMPLATE_PATH: Record<StarterPageTemplateKind, string> = {
  about: '/about',
  services: '/services',
  contact: '/contact',
  privacy: '/privacy',
  terms: '/terms',
  blank: '/page',
};

const clip = (v: string, max: number) => (v.length <= max ? v : `${v.slice(0, max - 1).trimEnd()}…`);

/** An address that no other page of the site uses: /about, then /about-2, /about-3... */
export function uniqueStarterPagePath(site: StarterPageContent, wanted: string): string {
  const taken = new Set((site.pages ?? []).map((p) => p.path));
  if (!taken.has(wanted)) return wanted;
  for (let n = 2; n < 100; n++) {
    const next = `${wanted}-${n}`;
    if (!taken.has(next)) return next;
  }
  return `${wanted}-${Date.now() % 100000}`;
}

/**
 * A starting page for the site, made from what the customer already gave: their description, contact details and blocks.
 * The privacy and terms pages are plain starting text with the business name filled in; the customer must read and own them.
 */
export function starterPageTemplate(kind: StarterPageTemplateKind, site: StarterPageContent): StarterSubPage {
  const name = site.siteTitle;
  const email = site.contactEmail;
  const text = (title: string, body: string) => ({ kind: 'text' as const, title: clip(title, 60), body: clip(body, 400), icon: 'star' as const });
  const path = uniqueStarterPagePath(site, TEMPLATE_PATH[kind]);
  const label = STARTER_PAGE_TEMPLATE_LABELS[kind];
  const emailLine = email ? `Write to us at ${email}.` : 'Use the contact details on this website.';

  if (kind === 'about') {
    return {
      path,
      title: label,
      headline: clip(`About ${name}`, 120),
      tagline: '',
      description: '',
      sections: [text('Our story', site.description || 'Tell visitors who you are, what you do and why you do it.')],
    };
  }
  if (kind === 'services') {
    const main = site.sections.filter((s) => (!s.placement || s.placement === 'grid') && (s.kind ?? 'card') !== 'divider');
    return {
      path,
      title: MAIN_SECTION_LABEL[site.category] ?? label,
      headline: clip(MAIN_SECTION_LABEL[site.category] ?? label, 120),
      tagline: '',
      description: '',
      sections: JSON.parse(JSON.stringify(main)) as StarterPageSection[],
    };
  }
  if (kind === 'contact') {
    const k = site.intake?.contact;
    const rows = [
      k?.phone ? text('Phone', k.phone) : null,
      k?.address ? text('Address', k.address) : null,
      k?.hours ? text('Opening hours', k.hours) : null,
    ].filter((x): x is ReturnType<typeof text> => x !== null);
    return { path, title: label, headline: 'Contact us', tagline: 'We would love to hear from you.', description: '', sections: rows, contactForm: true };
  }
  if (kind === 'privacy') {
    return {
      path,
      title: label,
      headline: 'Privacy Policy',
      tagline: `How ${name} treats your information.`,
      description: '',
      sections: [
        text('About this policy', `This policy explains what ${name} does with information you share through this website. By using the website you accept it.`),
        text('What we collect', 'Only what you send us: for example your name, email address and message when you use the contact form or write to us. This website does not use cookies or tracking scripts.'),
        text('How we use it', 'To reply to you and to run our business. We do not sell your information.'),
        text('Who sees it', 'The people at our business who need it to reply, and the service providers who host this website and deliver email for us. We share it with others only when the law requires it.'),
        text('How long we keep it', 'Only as long as we need it for the reason you gave it to us, or as the law requires.'),
        text('Your choices', `You can ask us to show, correct or delete what we hold about you. ${emailLine}`),
        text('Changes', 'We may update this policy. The current version is always on this page.'),
      ],
    };
  }
  if (kind === 'terms') {
    return {
      path,
      title: label,
      headline: 'Terms of Use',
      tagline: `The rules for using the ${name} website.`,
      description: '',
      sections: [
        text('Using this website', `By using the ${name} website you agree to these terms. If you do not agree, please do not use it.`),
        text('What you may do', 'Read and share the pages for your own, lawful use. Do not misuse the website, try to break it, or copy it to pass off as your own.'),
        text('Our content', `The text, images and design on this website belong to ${name} or are used with permission. You may not reuse them without asking first.`),
        text('Information on the website', 'We take care to keep the website accurate, but it is provided as it is. Prices, times and details may change.'),
        text('Our responsibility', 'To the extent the law allows, we are not responsible for losses that come from using this website or from links to other websites.'),
        text('Changes', 'We may update these terms. The current version is always on this page.'),
        text('Questions', emailLine),
      ],
    };
  }
  return { path, title: label, headline: 'New page', tagline: '', description: '', sections: [] };
}

/**
 * Adds a standard page to the site and makes sure visitors can reach it: the site gets the standard header and footer if it
 * had none, and the page is linked from them (it replaces the matching link to a spot on the page, such as "Contact").
 */
export function addStarterPageToSite(site: StarterPageContent, kind: StarterPageTemplateKind): { site: StarterPageContent; page: StarterSubPage } {
  const page = starterPageTemplate(kind, site);
  const withPage: StarterPageContent = { ...site, pages: [...(site.pages ?? []), page] };
  const chrome = withPage.chrome ?? defaultStarterChrome(withPage.category);
  const model = starterChromeModel({ ...withPage, chrome })!;
  const anchor = kind === 'about' ? '#about' : kind === 'contact' ? '#contact' : kind === 'services' ? `#${STARTER_ANCHORS.main}` : null;
  const link = (list: StarterChromeLink[]): StarterChromeLink[] => {
    if (list.some((l) => l.href === page.path)) return list;
    const i = anchor ? list.findIndex((l) => l.href === anchor) : -1;
    if (i >= 0) return list.map((l, j) => (j === i ? { ...l, href: page.path } : l));
    return list.length < 8 ? [...list, { label: page.title.slice(0, 40), href: page.path }] : list;
  };
  const legal = kind === 'privacy' || kind === 'terms';
  const header = chrome.header.menu && !legal ? { ...chrome.header, menuLinks: link(chrome.header.menuLinks ?? model.header.menu) } : chrome.header;
  const footer = chrome.footer.links ? { ...chrome.footer, customLinks: link(chrome.footer.customLinks ?? model.footer.links) } : chrome.footer;
  return { site: { ...withPage, chrome: { ...chrome, header, footer } }, page };
}

export interface StarterPageWarning {
  path: string;
  title: string;
  message: string;
}

/** Things worth fixing on the extra pages before publishing. They do not stop publishing. */
export function starterPageWarnings(c: StarterPageContent): StarterPageWarning[] {
  const out: StarterPageWarning[] = [];
  const linked = new Set(
    [
      ...(c.chrome?.header.menu ? (c.chrome.header.menuLinks ?? []) : []),
      ...(c.chrome?.footer.links ? (c.chrome.footer.customLinks ?? []) : []),
    ]
      .map((l) => starterLinkPagePath(l.href))
      .filter((p): p is string => p !== null),
  );
  for (const p of c.pages ?? []) {
    const hasText = p.description.trim() !== '' || p.sections.some((s) => s.title.trim() !== '' && (s.body.trim() !== '' || s.kind !== 'text'));
    if (!hasText) out.push({ path: p.path, title: p.title, message: 'has no text yet. Add a block or an introduction.' });
    if (c.chrome && !linked.has(p.path)) out.push({ path: p.path, title: p.title, message: 'is not linked from the header or footer, so visitors may not find it.' });
  }
  return out;
}

/**
 * The question the chat asks before adding standard pages. It names the pages, so the answer ("separate page") can be
 * understood from the question alone, however many messages came in between.
 */
export function pageScopeQuestion(kinds: readonly StarterPageTemplateKind[]): string {
  const names = kinds.map((k) => STARTER_PAGE_TEMPLATE_LABELS[k]);
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : (names[0] ?? 'page');
  return `Should the ${list} ${names.length > 1 ? 'pages' : 'page'} go on the home page only, or on a separate page of its own? Reply "home page" or "separate page".`;
}

export function isPageScopeQuestion(text: string): boolean {
  // "Should this go..." is the first wording of the question, still found in chats that were started with it.
  return /^Should (the .+|this) go on the home page only, or on a separate page of its own\?/.test(text);
}

/** The standard pages a scope question is about. */
export function starterPageKindsInQuestion(text: string): StarterPageTemplateKind[] {
  const head = text.split(' go on the home page only')[0]!.toLowerCase();
  return STARTER_PAGE_TEMPLATES.filter((k) => k !== 'blank' && head.includes(STARTER_PAGE_TEMPLATE_LABELS[k].toLowerCase()));
}

export type StarterLinkKind = 'section' | 'page' | 'external' | 'invalid';

const PAGE_LINK = /^(\/(?:[a-z0-9]+(?:-[a-z0-9]+)*)?)(#[A-Za-z0-9_-]+)?$/;

/** What a header or footer link points to: a spot on this page (#about), a page of the site (/about, or / for home), or a web address. */
export function classifyStarterLink(href: string): StarterLinkKind {
  const v = href.trim();
  if (!v) return 'invalid';
  if (/^#[A-Za-z0-9_-]+$/.test(v)) return 'section';
  if (PAGE_LINK.test(v)) return 'page';
  if (isSafeStarterLink(v) || /^tel:\+?[\d][\d\s-]{2,30}$/i.test(v)) return 'external';
  return 'invalid';
}

/** The page address inside a page link ("/about"), or null when the link is not a page link. */
export function starterLinkPagePath(href: string): string | null {
  const m = PAGE_LINK.exec(href.trim());
  return m ? m[1]! : null;
}

/** A link that is safe to put in a page; anything else becomes a plain "#". */
export function safeStarterChromeHref(href: string): string {
  return classifyStarterLink(href) === 'invalid' ? '#' : href.trim();
}

export interface StarterBrokenLink {
  where: 'header menu' | 'footer links' | 'header button';
  label: string;
  href: string;
}

function chromeLinkRefs(c: StarterPageContent): Array<{ where: StarterBrokenLink['where']; label: string; href: string }> {
  const ch = c.chrome;
  if (!ch) return [];
  return [
    ...(ch.header.menu ? (ch.header.menuLinks ?? []).map((l) => ({ where: 'header menu' as const, label: l.label, href: l.href })) : []),
    ...(ch.footer.links ? (ch.footer.customLinks ?? []).map((l) => ({ where: 'footer links' as const, label: l.label, href: l.href })) : []),
    ...(ch.header.button && ch.header.buttonUrl ? [{ where: 'header button' as const, label: ch.header.buttonLabel ?? c.ctaLabel, href: ch.header.buttonUrl }] : []),
  ];
}

/** Header and footer links that point to a page the site does not have. Publishing waits until these are fixed. */
export function starterBrokenLinks(c: StarterPageContent): StarterBrokenLink[] {
  const known = new Set((c.pages ?? []).map((p) => p.path));
  return chromeLinkRefs(c).filter((l) => {
    const path = starterLinkPagePath(l.href);
    return path !== null && path !== '/' && !known.has(path);
  });
}

/** Points every header and footer link that used the old address of a page at its new address. */
export function renamePageLinks(c: StarterPageContent, from: string, to: string): StarterPageContent {
  const ch = c.chrome;
  if (!ch) return c;
  const fix = (href: string) => {
    const m = PAGE_LINK.exec(href.trim());
    return m && m[1] === from ? `${to}${m[2] ?? ''}` : href;
  };
  const fixList = (links?: StarterChromeLink[]) => links?.map((l) => ({ ...l, href: fix(l.href) }));
  return {
    ...c,
    chrome: {
      ...ch,
      header: {
        ...ch.header,
        ...(ch.header.menuLinks ? { menuLinks: fixList(ch.header.menuLinks) } : {}),
        ...(ch.header.buttonUrl ? { buttonUrl: fix(ch.header.buttonUrl) } : {}),
      },
      footer: { ...ch.footer, ...(ch.footer.customLinks ? { customLinks: fixList(ch.footer.customLinks) } : {}) },
    },
  };
}

/** The id a headed home-page section carries, so the header menu can jump to it. */
export const starterSectionAnchor = (idx: number) => `sec-${idx}`;
/** Top-level blocks the customer ticked for the header menu, listed under the name they chose (up to 6). */
export function starterHeadedSections(c: StarterPageContent): { idx: number; title: string }[] {
  const out: { idx: number; title: string }[] = [];
  c.sections.forEach((s, idx) => {
    if (s.navLabel?.trim() && (!s.placement || s.placement === 'grid') && (s.kind ?? 'card') !== 'divider' && out.length < 6) {
      out.push({ idx, title: s.navLabel.trim() });
    }
  });
  return out;
}

/**
 * Keeps a hand-edited (saved) header menu in step with the "Show in the header menu" options: adds, renames or
 * removes the one link. A page whose menu is automatic needs nothing, because the menu is built from the options.
 */
export function syncStarterMenuLink(
  c: StarterPageContent,
  href: string,
  label: string | null,
  where: 'home' | 'about' | 'section' | 'contact',
): StarterPageContent {
  const ch = c.chrome;
  const links = ch?.header.menuLinks;
  if (!ch || !links) return c;
  let next: StarterChromeLink[];
  if (label === null) next = links.filter((l) => l.href !== href);
  else if (links.some((l) => l.href === href)) next = links.map((l) => (l.href === href ? { ...l, label } : l));
  else {
    const item = { label, href };
    const contactAt = links.findIndex((l) => l.href === `#${STARTER_ANCHORS.contact}` || /^\/contact\/?$/.test(l.href));
    if (where === 'home') next = [item, ...links];
    else if (where === 'about') {
      const homeAt = links.findIndex((l) => l.href === `#${STARTER_ANCHORS.home}`);
      next = [...links.slice(0, homeAt + 1), item, ...links.slice(homeAt + 1)];
    } else if (where === 'contact') next = [...links, item];
    else next = contactAt >= 0 ? [...links.slice(0, contactAt), item, ...links.slice(contactAt)] : [...links, item];
  }
  if (next.length > 8) return c;
  return { ...c, chrome: { ...ch, header: { ...ch.header, menuLinks: next } } };
}

export const STARTER_CONTACT_SUMMARY = 'Questions, ideas or a special request? Send us a message and we will get back to you.';
export const STARTER_CONTACT_BUTTON = 'Contact us';
/** True when the site has a separate contact page, so the home page's contact section points to it. */
export const starterHasContactPage = (c: Pick<StarterPageContent, 'pages'>): boolean => (c.pages ?? []).some((p) => p.path === '/contact');

/** Everything the header and footer show, or null when the page has no header and footer settings. */
export function starterChromeModel(c: StarterPageContent): StarterChromeModel | null {
  const ch = c.chrome;
  if (!ch) return null;
  const hasMain = c.sections.some((s) => (!s.placement || s.placement === 'grid') && (s.kind ?? 'card') !== 'divider');
  const nm = c.menuNames ?? {};
  const hid = new Set(c.menuHidden ?? []);
  const nav: StarterChromeLink[] = [];
  if (!hid.has('home')) nav.push({ label: nm.home || 'Home', href: `#${STARTER_ANCHORS.home}` });
  if (c.description && !hid.has('about')) nav.push({ label: nm.about || 'About', href: `#${STARTER_ANCHORS.about}` });
  const headed = starterHeadedSections(c);
  if (headed.length > 0) for (const h of headed) nav.push({ label: h.title.slice(0, 24), href: `#${starterSectionAnchor(h.idx)}` });
  else if (hasMain) nav.push({ label: MAIN_SECTION_LABEL[c.category] ?? 'Highlights', href: `#${STARTER_ANCHORS.main}` });
  if (!hid.has('contact')) nav.push({ label: nm.contact || 'Contact', href: `#${STARTER_ANCHORS.contact}` });
  // The header menu only jumps to spots on the home page. The footer links go to the separate pages (/about, /contact...),
  // built below from a copy of the same list.
  const homeNav: StarterChromeLink[] = nav.map((l) => ({ ...l }));
  // Separate pages: a page with the same name replaces that spot of the home page, the rest follow Contact.
  for (const p of c.pages ?? []) {
    if (/^\/(privacy|terms)/.test(p.path)) continue;
    // The About, Services and Contact pages take over the matching spot of the home page ("About" -> the About us page),
    // so the menu never lists the same thing twice.
    const spot = p.path === '/about' ? STARTER_ANCHORS.about : p.path === '/contact' ? STARTER_ANCHORS.contact : p.path === '/services' ? STARTER_ANCHORS.main : null;
    const byAnchor = spot ? nav.findIndex((l) => l.href === `#${spot}`) : -1;
    const same = byAnchor >= 0 ? byAnchor : nav.findIndex((l) => l.label.toLowerCase() === p.title.trim().toLowerCase());
    if (same >= 0) nav[same] = { label: nav[same]!.label, href: p.path };
    else if (nav.length < 8) nav.push({ label: p.title.trim().slice(0, 24), href: p.path });
  }

  const contact: StarterChromeContactRow[] = [];
  if (ch.footer.contact) {
    if (c.contactEmail) contact.push({ kind: 'email', value: c.contactEmail });
    const k = c.intake?.contact;
    if (k?.phone) {
      const digits = k.phone.replace(/[^+\d]/g, '');
      contact.push({ kind: 'phone', value: k.phone, ...(digits.replace(/\D/g, '').length >= 5 ? { href: `tel:${digits}` } : {}) });
    }
    if (k?.address) contact.push({ kind: 'address', value: k.address });
    if (k?.hours) contact.push({ kind: 'hours', value: k.hours });
  }
  const btnLabel = (ch.header.buttonLabel ?? c.ctaLabel ?? '').trim();
  const btnUrl = (ch.header.buttonUrl ?? c.ctaUrl ?? '').trim();
  const safeBtnUrl = btnUrl && (btnUrl.startsWith('#') || classifyStarterLink(btnUrl) !== 'invalid') ? btnUrl : null;
  const socialSection = c.sections.find((s) => s.kind === 'social_links');
  const footerSocialBody = ch.footer.socialLinksBody !== undefined ? ch.footer.socialLinksBody : socialSection?.body;
  return {
    header: {
      layout: ch.header.layout,
      sticky: ch.header.sticky,
      menu: ch.header.menu ? (ch.header.menuLinks ?? homeNav).map((l) => ({ ...l, href: safeStarterChromeHref(l.href) })) : [],
      button: ch.header.button && btnLabel && safeBtnUrl ? { label: btnLabel, url: safeBtnUrl } : null,
      home: ch.header.homeHref ?? `#${STARTER_ANCHORS.home}`,
      ...(ch.header.brand === 'logo' && ch.header.logo ? { logo: { src: ch.header.logo, alt: ch.header.logoAlt || c.siteTitle, height: ch.header.logoHeight ?? 40 } } : {}),
    },
    footer: {
      layout: ch.footer.layout,
      ...(ch.footer.hideBrand ? { hideBrand: true } : {}),
      ...(ch.footer.location && ch.footer.locationAddress?.trim()
        ? {
            location: {
              title: (ch.footer.locationTitle || 'Find us').trim(),
              address: ch.footer.locationAddress.trim(),
              href: starterMapHref(ch.footer.locationAddress, ch.footer.mapUrl),
            },
          }
        : {}),
      ...(ch.footer.brand === 'logo' && ch.footer.logo ? { logo: { src: ch.footer.logo, alt: ch.footer.logoAlt || c.siteTitle, height: ch.footer.logoHeight ?? 40 } } : {}),
      name: c.siteTitle,
      about: (ch.footer.about || c.tagline || '').slice(0, 200),
      exploreTitle: (ch.footer.exploreTitle || 'Explore').trim(),
      links: ch.footer.links ? (ch.footer.customLinks ?? nav).map((l) => ({ ...l, href: safeStarterChromeHref(l.href) })) : [],
      contactTitle: (ch.footer.contactTitle || 'Contact').trim(),
      contact,
      followTitle: (ch.footer.followTitle || 'Follow').trim(),
      social: ch.footer.social && footerSocialBody ? parseSocialLinks(footerSocialBody).slice(0, 20) : [],
      ...(ch.footer.copyright ? { copyright: ch.footer.copyright } : {}),
    },
  };
}

