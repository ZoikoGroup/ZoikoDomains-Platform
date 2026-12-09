/**
 * Turn DNS records into a self-contained instruction someone else (a teammate, an IT
 * provider or an AI assistant) can follow at any DNS host, without access to our app.
 */

export interface PromptRecord {
  type: string;
  /** '@' for the domain itself, otherwise a subdomain label. */
  name: string;
  value: string;
  ttl?: number | null;
  priority?: number | null;
}

export interface PromptChange extends PromptRecord {
  action: 'ADD' | 'UPDATE' | 'REMOVE' | 'KEEP';
  previousValue?: string;
}

const fqdn = (name: string, domain: string) => (name === '@' ? domain : `${name}.${domain}`);

function line(r: PromptRecord, domain: string): string {
  const parts = [
    `Type: ${r.type}`,
    `Host: ${r.name} (${fqdn(r.name, domain)})`,
    `Value: ${r.value}`,
  ];
  if (r.type === 'MX' || r.type === 'SRV') parts.push(`Priority: ${r.priority ?? 0}`);
  parts.push(`TTL: ${r.ttl ?? 3600}`);
  return `- ${parts.join(' | ')}`;
}

const NOTES = [
  'Notes:',
  '- "@" means the domain itself (some DNS hosts want it left blank or written as the full domain).',
  '- Enter values exactly as written. For TXT records, do not add extra quotes unless your DNS host requires them.',
  '- A domain may have only ONE SPF record (TXT starting with "v=spf1"): merge into an existing one instead of adding a second.',
  '- Changes can take up to an hour (occasionally 48 hours) to reach every network.',
];

/** Current zone: "make the DNS look exactly like this". */
export function buildZonePrompt(domain: string, records: PromptRecord[]): string {
  const sorted = [...records].sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
  return [
    `Please make sure the DNS for ${domain} contains these records.`,
    '',
    `DNS records for ${domain} (${sorted.length}):`,
    ...(sorted.length ? sorted.map((r) => line(r, domain)) : ['- (no records)']),
    '',
    ...NOTES,
    '',
    'When done, reply with which records were added or changed, and any you could not set.',
  ].join('\n');
}

/** A setup (e.g. "Google Workspace"): what to add, change and remove. */
export function buildChangesPrompt(domain: string, purpose: string, changes: PromptChange[], docsUrl?: string): string {
  const of = (a: PromptChange['action']) => changes.filter((c) => c.action === a);
  let step = 0;
  const section = (title: string, items: PromptChange[], render: (c: PromptChange) => string, numbered = true) =>
    items.length ? ['', numbered ? `${++step}. ${title}` : title, ...items.map(render)] : [];
  const out = [
    `Please update the DNS for ${domain} to set up ${purpose}.`,
    ...section('Remove these records:', of('REMOVE'), (c) => line(c, domain)),
    ...section('Change these records:', of('UPDATE'), (c) =>
      `${line(c, domain)}\n    (currently: ${c.previousValue ?? 'unknown'})`,
    ),
    ...section('Add these records:', of('ADD'), (c) => line(c, domain)),
    ...section('Already correct, no action needed:', of('KEEP'), (c) => line(c, domain), false),
    '',
    ...NOTES,
  ];
  if (docsUrl) out.push('', `Official setup guide: ${docsUrl}`);
  out.push('', 'When done, reply with which records were changed, and any you could not set.');
  return out.join('\n');
}

/** Copy text; falls back to a hidden textarea where the Clipboard API is unavailable (http, old browsers). */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
