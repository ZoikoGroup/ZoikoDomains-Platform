/**
 * Removes upstream provider names from free text shown to customers (error details, operation
 * reasons, verification messages). DNS record values are data and are never passed through this.
 */
const NS_HOSTS = /\bns[1-3]\.openprovider\.(?:nl|be|eu)\b(?:\s*,\s*ns[1-3]\.openprovider\.(?:nl|be|eu)\b)*/gi;
const PROVIDERS = /\b(?:openprovider(?:\.com|\.nl)?|registrar\.eu|hosting\.eu|mailcow|sogo|opensrs|tucows|hostedemail)\b/gi;

export function whiteLabel(text: string): string;
export function whiteLabel(text: string | null): string | null;
export function whiteLabel(text: string | null): string | null {
  if (!text) return text;
  return text
    // Provider help links and "see our knowledge base" sentences mean nothing to our customers.
    .replace(/\s*For more information,? please (?:check|see|visit|refer to)\s+(?:https?:\/\/)?(?:Zoiko Domains)?\S*/gi, '')
    .replace(/(?:https?:\/\/)?(?:Zoiko Domains|[\w.-]*openprovider|registrar\.eu)[\w.-]*\.(?:help|eu|nl|com)\/\S*/gi, '')
    .replace(/(?:^|\s)Domains\.help\/\S*/gi, '')
    .replace(/ {2,}/g, ' ').replace(NS_HOSTS, 'Zoiko DNS nameservers').replace(PROVIDERS, 'Zoiko Domains');
}
