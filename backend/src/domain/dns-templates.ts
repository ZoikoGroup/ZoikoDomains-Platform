import type { DnsRecordDto, DnsRecordType } from '@zoiko/shared';

/**
 * One-click DNS templates for common services. Values come from each provider's official
 * setup docs (checked Dec 2026). Values that differ per customer are parameters.
 */

export interface TemplateRecord {
  type: DnsRecordType;
  name: string;
  value: string;
  ttl: number;
  priority: number | null;
}

export interface DnsTemplateParam {
  key: string;
  label: string;
  placeholder: string;
  required: boolean;
  defaultValue?: string;
  help: string;
}

export interface DnsTemplateDefinition {
  id: 'google-workspace' | 'microsoft-365' | 'shopify' | 'vercel';
  name: string;
  category: 'Email' | 'Website';
  description: string;
  docsUrl: string;
  params: DnsTemplateParam[];
}

/** SPF: one record per domain; templates merge their include into it. */
interface SpfPart {
  include: string;
  /** Qualifier for "all" when we create a new SPF record. */
  all: '~all' | '-all';
}

interface TemplateSpec {
  records: TemplateRecord[];
  spf?: SpfPart;
  /** Hosts whose web records (A/AAAA/CNAME) this template takes over. */
  webHosts: string[];
  /** Takes over mail delivery: other MX records at @ are removed. */
  ownsMx: boolean;
}

export const DNS_TEMPLATES: DnsTemplateDefinition[] = [
  {
    id: 'google-workspace',
    name: 'Google Workspace',
    category: 'Email',
    description: 'Gmail for your domain: mail delivery (MX), SPF and optional verification / DKIM.',
    docsUrl: 'https://support.google.com/a/answer/9174449',
    params: [
      {
        key: 'verification',
        label: 'Verification TXT (optional)',
        placeholder: 'google-site-verification=…',
        required: false,
        help: 'Shown in the Google Admin console when you add your domain.',
      },
      {
        key: 'dkim',
        label: 'DKIM key (optional)',
        placeholder: 'v=DKIM1; k=rsa; p=…',
        required: false,
        help: 'Admin console > Apps > Gmail > Authenticate email. Published at google._domainkey.',
      },
    ],
  },
  {
    id: 'microsoft-365',
    name: 'Microsoft 365',
    category: 'Email',
    description: 'Outlook / Exchange Online: mail delivery (MX), Autodiscover, SPF and verification.',
    docsUrl: 'https://learn.microsoft.com/en-us/microsoft-365/enterprise/external-domain-name-system-records',
    params: [
      {
        key: 'mxHost',
        label: 'MX "points to" address',
        placeholder: 'yourdomain-com.mail.protection.outlook.com',
        required: true,
        help: 'Copy it from Microsoft 365 admin center > Settings > Domains > your domain > DNS records.',
      },
      {
        key: 'verification',
        label: 'Verification TXT (optional)',
        placeholder: 'MS=ms12345678',
        required: false,
        help: 'Shown when you add the domain in the Microsoft 365 admin center.',
      },
    ],
  },
  {
    id: 'shopify',
    name: 'Shopify',
    category: 'Website',
    description: 'Point your domain and www to your Shopify store.',
    docsUrl: 'https://help.shopify.com/en/manual/domains/add-a-domain/connecting-domains/connect-domain-manual',
    params: [],
  },
  {
    id: 'vercel',
    name: 'Vercel',
    category: 'Website',
    description: 'Point your domain and www to a Vercel project.',
    docsUrl: 'https://vercel.com/docs/domains/set-up-custom-domain',
    params: [
      {
        key: 'apexIp',
        label: 'A record IP',
        placeholder: '76.76.21.21',
        required: true,
        defaultValue: '76.76.21.21',
        help: 'Use the IP shown in your Vercel project > Settings > Domains (newer projects may differ).',
      },
      {
        key: 'wwwTarget',
        label: 'www CNAME target',
        placeholder: 'cname.vercel-dns.com',
        required: true,
        defaultValue: 'cname.vercel-dns.com',
        help: 'Use the value Vercel shows for your project (e.g. …vercel-dns-017.com) if it differs.',
      },
    ],
  },
];

export class TemplateParamError extends Error {}

const clean = (v: string | undefined) => (v ?? '').trim();
const hostRe = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+\.?$/i;
const ipv4Re = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

function buildSpec(id: DnsTemplateDefinition['id'], params: Record<string, string>): TemplateSpec {
  const p = (k: string) => clean(params[k]);
  if (id === 'google-workspace') {
    const records: TemplateRecord[] = [{ type: 'MX', name: '@', value: 'smtp.google.com', ttl: 3600, priority: 1 }];
    const verification = p('verification');
    if (verification) {
      if (!/^google-site-verification=[A-Za-z0-9_-]{10,}$/.test(verification)) {
        throw new TemplateParamError('Verification must look like google-site-verification=…');
      }
      records.push({ type: 'TXT', name: '@', value: verification, ttl: 3600, priority: null });
    }
    const dkim = p('dkim');
    if (dkim) {
      if (!/^v=DKIM1;/i.test(dkim) || !/p=[A-Za-z0-9+/=]{20,}/.test(dkim.replace(/\s+/g, ''))) {
        throw new TemplateParamError('DKIM key must start with v=DKIM1; and contain p=…');
      }
      records.push({ type: 'TXT', name: 'google._domainkey', value: dkim, ttl: 3600, priority: null });
    }
    return { records, spf: { include: '_spf.google.com', all: '~all' }, webHosts: [], ownsMx: true };
  }
  if (id === 'microsoft-365') {
    const mx = p('mxHost').toLowerCase().replace(/\.$/, '');
    if (!hostRe.test(mx) || !/\.(mail\.protection\.outlook\.com|mx\.microsoft)$/.test(mx)) {
      throw new TemplateParamError('MX address must end with .mail.protection.outlook.com (copy it from the admin center)');
    }
    const records: TemplateRecord[] = [
      { type: 'MX', name: '@', value: mx, ttl: 3600, priority: 0 },
      { type: 'CNAME', name: 'autodiscover', value: 'autodiscover.outlook.com', ttl: 3600, priority: null },
    ];
    const verification = p('verification');
    if (verification) {
      if (!/^MS=ms\d{6,12}$/.test(verification)) throw new TemplateParamError('Verification must look like MS=ms12345678');
      records.push({ type: 'TXT', name: '@', value: verification, ttl: 3600, priority: null });
    }
    return { records, spf: { include: 'spf.protection.outlook.com', all: '-all' }, webHosts: ['autodiscover'], ownsMx: true };
  }
  if (id === 'shopify') {
    return {
      records: [
        { type: 'A', name: '@', value: '23.227.38.65', ttl: 3600, priority: null },
        { type: 'AAAA', name: '@', value: '2620:127:f00f:5::', ttl: 3600, priority: null },
        { type: 'CNAME', name: 'www', value: 'shops.myshopify.com', ttl: 3600, priority: null },
      ],
      webHosts: ['@', 'www'],
      ownsMx: false,
    };
  }
  // vercel
  const ip = p('apexIp') || '76.76.21.21';
  if (!ipv4Re.test(ip)) throw new TemplateParamError('A record IP must be an IPv4 address');
  const target = (p('wwwTarget') || 'cname.vercel-dns.com').toLowerCase().replace(/\.$/, '');
  if (!hostRe.test(target) || !/(^|\.)vercel-dns(-\d+)?\.com$/.test(target)) {
    throw new TemplateParamError('www target must be a Vercel DNS hostname (…vercel-dns.com)');
  }
  return {
    records: [
      { type: 'A', name: '@', value: ip, ttl: 3600, priority: null },
      { type: 'CNAME', name: 'www', value: target, ttl: 3600, priority: null },
    ],
    webHosts: ['@', 'www'],
    ownsMx: false,
  };
}

// ------------------------------------------------------------------ planning

export interface PlannedChange {
  action: 'ADD' | 'UPDATE' | 'REMOVE' | 'KEEP';
  type: DnsRecordType;
  name: string;
  value: string;
  priority: number | null;
  /** For UPDATE: the record being changed. */
  recordId?: string;
  previousValue?: string;
  reason: string;
}

export interface TemplatePlan {
  changes: PlannedChange[];
  /** Removals of existing records: need the owner's confirmation. */
  destructive: boolean;
}

const norm = (type: string, v: string) =>
  ['CNAME', 'MX', 'NS'].includes(type) ? v.trim().toLowerCase().replace(/\.$/, '') : type === 'AAAA' ? expandV6(v) : v.trim();

function expandV6(v: string): string {
  const s = v.trim().toLowerCase();
  if (!s.includes(':')) return s;
  const [head = '', tail = ''] = s.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const fill = s.includes('::') ? Array(8 - h.length - t.length).fill('0') : [];
  return [...h, ...fill, ...t].map((x) => x.replace(/^0+(?=.)/, '')).join(':');
}

const same = (r: { type: string; name: string; value: string; priority: number | null }, t: TemplateRecord) =>
  r.type === t.type && r.name === t.name && norm(r.type, r.value) === norm(t.type, t.value) &&
  (t.type !== 'MX' || (r.priority ?? null) === t.priority);

const isSpf = (r: DnsRecordDto) => r.type === 'TXT' && r.name === '@' && /^"?v=spf1(\s|$)/i.test(r.value.trim());

/** Add `include:x` to an SPF record, keeping its other mechanisms and its "all". */
export function mergeSpf(existing: string, part: SpfPart): string {
  const value = existing.trim().replace(/^"|"$/g, '');
  const terms = value.split(/\s+/).slice(1);
  if (terms.some((t) => t.toLowerCase() === `include:${part.include}`)) return value;
  const allIdx = terms.findIndex((t) => /^[~?+-]?all$/i.test(t) || /^redirect=/i.test(t));
  const include = `include:${part.include}`;
  if (allIdx === -1) return ['v=spf1', ...terms, include, part.all].join(' ');
  terms.splice(allIdx, 0, include);
  return ['v=spf1', ...terms].join(' ');
}

export function planTemplate(
  id: DnsTemplateDefinition['id'],
  params: Record<string, string>,
  existing: DnsRecordDto[],
): TemplatePlan {
  const spec = buildSpec(id, params);
  const changes: PlannedChange[] = [];
  const removed = new Set<string>();

  const remove = (r: DnsRecordDto, reason: string) => {
    if (removed.has(r.recordId)) return;
    removed.add(r.recordId);
    changes.push({ action: 'REMOVE', type: r.type, name: r.name, value: r.value, priority: r.priority, recordId: r.recordId, reason });
  };

  if (spec.ownsMx) {
    for (const r of existing) {
      if (r.type === 'MX' && r.name === '@' && !spec.records.some((t) => same(r, t))) remove(r, 'Mail would still go to the old provider');
    }
  }
  for (const host of spec.webHosts) {
    for (const r of existing) {
      if (r.name !== host) continue;
      const conflicting = ['A', 'AAAA', 'CNAME'].includes(r.type) || (spec.records.some((t) => t.name === host && t.type === 'CNAME') && r.type !== 'CNAME');
      if (conflicting && !spec.records.some((t) => same(r, t))) remove(r, 'Points this address somewhere else');
    }
  }

  for (const t of spec.records) {
    const hit = existing.find((r) => same(r, t));
    if (hit) changes.push({ action: 'KEEP', ...pick(t), reason: 'Already set' });
    else changes.push({ action: 'ADD', ...pick(t), reason: 'Required by the service' });
  }

  if (spec.spf) {
    const spfs = existing.filter(isSpf);
    if (spfs.length === 0) {
      changes.push({ action: 'ADD', type: 'TXT', name: '@', value: `v=spf1 include:${spec.spf.include} ${spec.spf.all}`, priority: null, reason: 'Authorises the service to send your mail' });
    } else {
      const [first, ...extra] = spfs;
      const merged = mergeSpf(first!.value, spec.spf);
      if (merged === first!.value.trim().replace(/^"|"$/g, '')) {
        changes.push({ action: 'KEEP', type: 'TXT', name: '@', value: merged, priority: null, reason: 'SPF already includes it' });
      } else {
        changes.push({ action: 'UPDATE', type: 'TXT', name: '@', value: merged, priority: null, recordId: first!.recordId, previousValue: first!.value, reason: 'Added to your existing SPF (only one SPF record is allowed)' });
      }
      for (const e of extra) remove(e, 'Duplicate SPF record makes SPF fail');
    }
  }

  return { changes, destructive: changes.some((c) => c.action === 'REMOVE') };
}

function pick(t: TemplateRecord) {
  return { type: t.type, name: t.name, value: t.value, priority: t.priority };
}

export function findTemplate(id: string): DnsTemplateDefinition | undefined {
  return DNS_TEMPLATES.find((t) => t.id === id);
}
