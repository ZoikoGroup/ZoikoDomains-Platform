import { transferRuleFor, type TransferCheckDto, type TransferCheckIssue } from '@zoiko/shared';

/**
 * Pre-payment transfer check from public registry data (RDAP): registered, transfer lock,
 * 60-day rule, pending delete. When the registry can't be asked, nothing is blocked
 * (checked: false) and the registrar decides as before.
 */

type FetchLike = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{
  status: number;
  ok: boolean;
  json(): Promise<unknown>;
}>;

export interface TransferCheckOptions {
  fetch?: FetchLike;
  now?: () => Date;
  timeoutMs?: number;
}

const BOOTSTRAP_URL = 'https://data.iana.org/rdap/dns.json';
const BOOTSTRAP_TTL_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

let bootstrap: { at: number; map: Map<string, string> } | null = null;

/** Test hook. */
export function resetRdapBootstrapCache(): void {
  bootstrap = null;
}

async function rdapBaseFor(tld: string, f: FetchLike, timeoutMs: number, now: number): Promise<string | null> {
  if (!bootstrap || now - bootstrap.at > BOOTSTRAP_TTL_MS) {
    const res = await f(BOOTSTRAP_URL, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const body = (await res.json()) as { services?: [string[], string[]][] };
    const map = new Map<string, string>();
    for (const [tlds, urls] of body.services ?? []) {
      const url = urls.find((u) => u.startsWith('https://')) ?? urls[0];
      if (!url) continue;
      for (const t of tlds) map.set(t.toLowerCase(), url.endsWith('/') ? url : `${url}/`);
    }
    bootstrap = { at: now, map };
  }
  return bootstrap.map.get(tld) ?? null;
}

interface RdapDomain {
  status?: string[];
  events?: { eventAction?: string; eventDate?: string }[];
  entities?: { roles?: string[]; vcardArray?: [string, [string, unknown, string, unknown][]] }[];
}

function eventDate(d: RdapDomain, action: string): string | null {
  const e = (d.events ?? []).find((x) => x.eventAction?.toLowerCase() === action);
  if (!e?.eventDate) return null;
  const t = Date.parse(e.eventDate);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

function registrarName(d: RdapDomain): string | null {
  const ent = (d.entities ?? []).find((e) => e.roles?.includes('registrar'));
  const fn = ent?.vcardArray?.[1]?.find((p) => p[0] === 'fn');
  return typeof fn?.[3] === 'string' && fn[3].trim() ? fn[3].trim() : null;
}

function fmt(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export async function checkTransferReadiness(domainName: string, opts: TransferCheckOptions = {}): Promise<TransferCheckDto> {
  const name = domainName.trim().toLowerCase().replace(/\.$/, '');
  const f = opts.fetch ?? (fetch as unknown as FetchLike);
  const now = (opts.now ?? (() => new Date()))();
  const timeoutMs = opts.timeoutMs ?? 6000;
  const unchecked: TransferCheckDto = {
    domainName: name,
    checked: false,
    registered: null,
    registrar: null,
    createdAt: null,
    lastTransferredAt: null,
    expiresAt: null,
    blockers: [],
    warnings: [],
  };

  let data: RdapDomain;
  try {
    const tld = name.split('.').pop() ?? '';
    const base = await rdapBaseFor(tld, f, timeoutMs, now.getTime());
    if (!base) return unchecked;
    const res = await f(`${base}domain/${encodeURIComponent(name)}`, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: 'application/rdap+json, application/json' },
    });
    if (res.status === 404) {
      return {
        ...unchecked,
        checked: true,
        registered: false,
        blockers: [{ code: 'NOT_REGISTERED', message: `${name} is not registered, so it can't be transferred. Register it instead.` }],
      };
    }
    if (!res.ok) return unchecked;
    data = (await res.json()) as RdapDomain;
  } catch {
    return unchecked;
  }

  const status = new Set((data.status ?? []).map((s) => s.toLowerCase().replace(/\s+/g, '')));
  const has = (s: string) => status.has(s);
  const rule = transferRuleFor(name);
  const createdAt = eventDate(data, 'registration');
  const lastTransferredAt = eventDate(data, 'transfer');
  const expiresAt = eventDate(data, 'expiration');
  const blockers: TransferCheckIssue[] = [];
  const warnings: TransferCheckIssue[] = [];

  // Openprovider's registrar of record: a transfer to the same registrar is always refused.
  const registrar = registrarName(data);
  if (registrar && /hosting concepts|openprovider/i.test(registrar)) {
    blockers.push({
      code: 'ALREADY_HERE',
      message: `${name} is already registered through our registrar, so it can't be transferred in. Contact support to move it into your account.`,
    });
  }
  if (has('pendingdelete') || has('redemptionperiod')) {
    blockers.push({
      code: 'PENDING_DELETE',
      message: `${name} is being deleted by the registry. Ask your current registrar to restore it first.`,
    });
  }
  if (has('pendingtransfer')) {
    blockers.push({ code: 'PENDING_TRANSFER', message: `A transfer of ${name} is already in progress.` });
  }

  // Locks and the 60-day rule apply to auth-code transfers (not .uk IPS tag moves).
  if (rule.method === 'AUTH_CODE') {
    if (has('clienttransferprohibited')) {
      blockers.push({
        code: 'TRANSFER_LOCKED',
        message: `${name} is locked at your current registrar. Turn off the transfer lock (often called "Domain lock") there, then check again.`,
      });
    }
    if (has('servertransferprohibited')) {
      blockers.push({
        code: 'REGISTRY_LOCKED',
        message: `The registry has locked ${name} against transfers. Contact your current registrar to have it removed.`,
      });
    }
    if (rule.lockDays > 0) {
      const lockMs = rule.lockDays * DAY_MS;
      if (createdAt && now.getTime() - Date.parse(createdAt) < lockMs) {
        const from = new Date(Date.parse(createdAt) + lockMs).toISOString();
        blockers.push({
          code: 'TOO_NEW',
          message: `${name} was registered less than ${rule.lockDays} days ago. It can be transferred from ${fmt(from)}.`,
        });
      }
      if (lastTransferredAt && now.getTime() - Date.parse(lastTransferredAt) < lockMs) {
        const from = new Date(Date.parse(lastTransferredAt) + lockMs).toISOString();
        blockers.push({
          code: 'RECENTLY_TRANSFERRED',
          message: `${name} was transferred less than ${rule.lockDays} days ago. It can be transferred again from ${fmt(from)}.`,
        });
      }
    }
  }

  if (expiresAt && Date.parse(expiresAt) < now.getTime()) {
    warnings.push({
      code: 'EXPIRED',
      message: `${name} expired on ${fmt(expiresAt)}. Renew it at your current registrar first, or the transfer may be refused.`,
    });
  }

  return {
    domainName: name,
    checked: true,
    registered: true,
    registrar,
    createdAt,
    lastTransferredAt,
    expiresAt,
    blockers,
    warnings,
  };
}
