/**
 * The nameservers a domain gets when the customer chooses "Zoiko default".
 *
 * Until Zoiko runs its own authoritative DNS (PowerDNS on GCP, see
 * docs/notes/openprovider-whitelabel-checklist.md), these must be the registrar's real
 * nameservers: pointing a domain at names that do not serve its zone takes it offline.
 * Once ns1/ns2/ns3.zoikodomains.com serve customer zones, set
 *   DEFAULT_NAMESERVERS=ns1.zoikodomains.com,ns2.zoikodomains.com,ns3.zoikodomains.com
 *   OPENPROVIDER_NS_GROUP=dns-zoiko
 * and no code change is needed.
 */
export const OPENPROVIDER_NAMESERVERS = ['ns1.openprovider.nl', 'ns2.openprovider.be', 'ns3.openprovider.eu'];

export function defaultNameservers(): string[] {
  const configured = (process.env.DEFAULT_NAMESERVERS ?? '')
    .split(',')
    .map((n) => n.trim().toLowerCase().replace(/\.$/, ''))
    .filter(Boolean);
  return configured.length >= 2 ? configured : [...OPENPROVIDER_NAMESERVERS];
}

/**
 * How a domain's nameservers are stored and shown to customers: an empty list means
 * "Zoiko default", so the registrar's hostnames never appear in the customer portal.
 */
export function presentNameservers(actual: string[]): string[] {
  return isDefaultNameservers(actual) ? [] : actual;
}

/** True when `nameservers` is exactly the default set (order and case ignored). */
export function isDefaultNameservers(nameservers: string[] | null | undefined): boolean {
  if (!nameservers || nameservers.length === 0) return false;
  const norm = (list: string[]) => [...new Set(list.map((n) => n.trim().toLowerCase().replace(/\.$/, '')))].sort().join(',');
  return norm(nameservers) === norm(defaultNameservers());
}

/**
 * The default nameserver names a customer may see: Zoiko's own (DEFAULT_NAMESERVERS), or an
 * empty list while the default is still the registrar's, so registrar hostnames never leak.
 */
export function brandedDefaultNameservers(): string[] {
  const list = defaultNameservers();
  return list.some((n) => OPENPROVIDER_NAMESERVERS.includes(n) || /openprovider/i.test(n)) ? [] : list;
}

/**
 * True when the domain's DNS is served by the zone Zoiko manages (so Zoiko can write records):
 * no custom nameservers stored, the configured default set, or the registrar's own nameservers.
 */
export function usesZoikoDns(nameservers: string[] | null | undefined): boolean {
  if (!nameservers || nameservers.length === 0) return true;
  if (isDefaultNameservers(nameservers)) return true;
  const norm = (n: string) => n.trim().toLowerCase().replace(/\.$/, '');
  return nameservers.every((n) => OPENPROVIDER_NAMESERVERS.includes(norm(n)));
}
