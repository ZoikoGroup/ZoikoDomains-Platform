import { domainToASCII, domainToUnicode } from 'node:url';

export interface NormalizedName {
  /** Canonical A-label form, lowercase, no trailing dot. Used as the database key. */
  aLabel: string;
  /** Unicode display form. */
  uLabel: string;
  sld: string;
  tld: string;
}

export class InvalidDomainNameError extends Error {}

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

/**
 * Normalize a user-entered domain name (ARCH DATA-01).
 * Note: Node's domainToASCII uses UTS-46 processing. Full IDNA2008 plus per-registry
 * IDN tables must be added before IDNs are sold.
 */
export function normalizeDomainName(input: string): NormalizedName {
  const trimmed = input.trim().toLowerCase().replace(/\.$/, '');
  const aLabel = domainToASCII(trimmed);
  if (!aLabel) throw new InvalidDomainNameError(`Invalid domain name: ${input}`);
  if (aLabel.length > 253) throw new InvalidDomainNameError('Domain name too long');

  const labels = aLabel.split('.');
  if (labels.length < 2) throw new InvalidDomainNameError('Domain name must include a TLD');
  for (const label of labels) {
    if (!LABEL.test(label)) throw new InvalidDomainNameError(`Invalid label: ${label}`);
  }
  const tld = labels[labels.length - 1]!;
  if (/^\d+$/.test(tld)) throw new InvalidDomainNameError('TLD cannot be numeric');

  return {
    aLabel,
    uLabel: domainToUnicode(aLabel),
    sld: labels.slice(0, -1).join('.'),
    tld,
  };
}
