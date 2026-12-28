import type { AddonAvailabilityDto, AddonCategory, AddonKey, PricingRoundingMode } from '@zoiko/shared';
import type { RegistrarAdapter } from '../registrar/types.js';

/** Stored add-on pricing rule (retail is computed, never stored). */
export interface AddonPricingRuleRecord {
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
  updatedAt: string;
}

/** Same defaults as database/migrations/016_addon_services.sql (used by the in-memory store). */
export const DEFAULT_ADDON_RULES: AddonPricingRuleRecord[] = [
  {
    addonKey: 'whois_privacy',
    displayName: 'WHOIS Privacy Protection',
    description: 'Hides your personal contact details from the public WHOIS directory. Included free.',
    category: 'PRIVACY',
    wholesaleMinor: 0,
    commissionBps: 0,
    minMarginMinor: 0,
    roundingMode: 'EXACT',
    currency: 'USD',
    active: true,
    updatedAt: new Date(0).toISOString(),
  },
];

/** Domain ending without the dot: everything after the first label ("example.co.uk" -> "co.uk"). */
export function tldOf(domainName: string): string {
  return domainName.toLowerCase().replace(/\.$/, '').split('.').slice(1).join('.');
}

/**
 * ICANN registrant email verification (and Openprovider's gTLD verify/restart endpoints) applies to
 * gTLDs only. ccTLDs (a 2-letter top-level label, e.g. .uk in zoikodomains.co.uk) are exempt and must
 * never be flagged as "needs verification" or sent a verification email.
 */
export function requiresRegistrantVerification(domainName: string): boolean {
  const labels = domainName.toLowerCase().replace(/\.$/, '').split('.').filter(Boolean);
  const topLabel = labels[labels.length - 1] ?? '';
  return topLabel.length !== 2;
}

/**
 * TLDs where a registrant (owner) change is a formal "trade" with its own registry procedure/fee,
 * not a simple contact update. For these we cannot reliably complete an owner change via a plain
 * owner-handle PUT, so we refuse the registrant-update path and let the user transfer without it
 * (or contact support). Matched on the full ending ("co.uk") and the top label ("eu").
 */
const TRADE_REQUIRED_TLDS = new Set<string>([
  'eu', 'be', 'fr', 'nl', 'it', 'es', 'de', 'dk', 'se', 'no', 'fi', 'pt',
  'ch', 'li', 'at', 'pl', 'cz', 'sk', 'hu', 'lt', 'lv', 'ee', 'nz',
  'com.au', 'net.au', 'org.au',
]);

export function requiresRegistrantTrade(domainName: string): boolean {
  const ending = tldOf(domainName);
  if (TRADE_REQUIRED_TLDS.has(ending)) return true;
  const topLabel = ending.split('.').pop() ?? '';
  return TRADE_REQUIRED_TLDS.has(topLabel);
}

export function privacyUnavailableReason(tld: string): string {
  return `WHOIS privacy is not available for .${tld} domains. The registry for this domain type does not allow it.`;
}

/**
 * Whether WHOIS privacy can be used for `domainName`. Returns null when the registrar cannot
 * answer right now: callers then allow it, because provisioning re-checks with the registrar
 * and a refused add-on is never charged.
 */
export async function isPrivacyAllowed(
  registrar: Pick<RegistrarAdapter, 'isPrivateWhoisAllowed'>,
  domainName: string,
): Promise<boolean | null> {
  const tld = tldOf(domainName);
  if (!tld || !registrar.isPrivateWhoisAllowed) return null;
  try {
    return await registrar.isPrivateWhoisAllowed(tld);
  } catch {
    return null;
  }
}

export async function addonAvailability(
  registrar: Pick<RegistrarAdapter, 'isPrivateWhoisAllowed'>,
  domainName: string,
): Promise<AddonAvailabilityDto> {
  const tld = tldOf(domainName);
  const unavailable: AddonAvailabilityDto['unavailable'] = [];
  if ((await isPrivacyAllowed(registrar, domainName)) === false) {
    unavailable.push({ addonKey: 'whois_privacy', reason: privacyUnavailableReason(tld) });
  }
  return { domainName, tld, unavailable };
}
