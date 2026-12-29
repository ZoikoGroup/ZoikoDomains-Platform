'use client';
// Moved from app/dns-security/page.tsx: one domain's DNS, rendered section by section.

import Link from 'next/link';
import { Select } from '@/components/ui/ListSelect';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DNS_RECORD_TYPES,
  validateDnsRecordValue,
  type DnsRecordDto,
  type DnsRecordType,
  type DomainActivityCategory,
} from '@zoiko/shared';
import { ClipboardCopy, Lock, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Loader } from '@/components/ui/Loader';
import { Input } from '@/components/ui/Input';
import { InfoHint } from '@/components/ui/InfoHint';
import { Pagination, usePagination } from '@/components/ui/Pagination';
import { buildZonePrompt, copyText } from '@/lib/dns-prompt';
import { DnsTemplatesPanel } from '@/features/dns/DnsTemplatesPanel';
import { ForwardingPanel } from '@/features/forwarding/ForwardingPanel';
import { usePortal } from '@/features/portal/PortalShell';
import { DomainAddonsPanel } from '@/features/addons/DomainAddonsPanel';
import {
  createDnsRecord,
  deleteChildNameserver,
  deleteDnsRecord,
  deleteDomainRedirect,
  getDomainManagementBundle,
  resetDnsRecords,
  restoreDnsHistory,
  updateDomainDnssec,
  updateDomainNameservers,
  upsertChildNameserver,
  upsertDomainRedirect,
  withReplaceConfirmation,
  type DomainManagementBundleDto,
  getDefaultNameservers,
  verifyDnsRecords,
} from '@/lib/domain-dns-api';
import type { DnsRecordVerifyDto, DnsRecordVerifyStatus } from '@zoiko/shared';

const VERIFY_LABEL: Record<DnsRecordVerifyStatus, { text: string; cls: string }> = {
  OK: { text: 'Verified', cls: 'bg-[#dcfce7] text-[#166534]' },
  WARNING: { text: 'Check this', cls: 'bg-[#fef3c7] text-[#92400e]' },
  MISMATCH: { text: 'Different value live', cls: 'bg-[#fef2f2] text-[#b91c1c]' },
  MISSING: { text: 'Not live', cls: 'bg-[#fef2f2] text-[#b91c1c]' },
  CONFLICT: { text: 'Conflict', cls: 'bg-[#fef2f2] text-[#b91c1c]' },
  NOT_USED: { text: 'Not in use', cls: 'bg-[#f4f4f5] text-[#525252]' },
  UNKNOWN: { text: 'Try again', cls: 'bg-[#f4f4f5] text-[#525252]' },
};

export type DnsSection = 'dns' | 'templates' | 'nameservers' | 'subdomains' | 'child_ns' | 'redirects' | 'dnssec' | 'addons' | 'history' | 'logs';

/** One editable row in the "Add DNS Record(s)" form — several can be added at once. */
interface DnsDraftRow {
  id: string;
  type: DnsRecordType;
  name: string;
  value: string;
  ttl: string;
  priority: string;
}

/** Friendly DNS-host name from nameserver hostnames (e.g. huxley.ns.cloudflare.com -> "Cloudflare"). */
function dnsProviderFromNameservers(nameservers: string[]): string | null {
  const joined = nameservers.join(' ').toLowerCase();
  const known: Array<[RegExp, string]> = [
    [/cloudflare\./, 'Cloudflare'],
    [/awsdns|amazonaws\./, 'Amazon Route 53'],
    [/azure-dns\./, 'Microsoft Azure'],
    [/domaincontrol\./, 'GoDaddy'],
    [/googledomains\.|google\./, 'Google'],
    [/registrar-servers\./, 'Namecheap'],
    [/nsone\.net|ns1\.net/, 'NS1'],
    [/dnsmadeeasy\./, 'DNS Made Easy'],
    [/digitalocean\./, 'DigitalOcean'],
    [/name-services\.|enom\./, 'Enom'],
    [/dnsimple\./, 'DNSimple'],
    [/dreamhost\./, 'DreamHost'],
    [/bluehost\./, 'Bluehost'],
    [/hostinger\./, 'Hostinger'],
    [/wixdns\.|wix\./, 'Wix'],
    [/squarespace|sqsp\./, 'Squarespace'],
    [/vercel-dns\./, 'Vercel'],
    [/netlify\./, 'Netlify'],
  ];
  for (const [re, label] of known) if (re.test(joined)) return label;
  // Fallback: the registrable part of the first nameserver (ns1.example.com -> "Example").
  const first = nameservers[0]?.toLowerCase().replace(/\.$/, '');
  if (!first) return null;
  const parts = first.split('.').filter(Boolean);
  const core = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
  return core ? core.charAt(0).toUpperCase() + core.slice(1) : null;
}

/** True when the domain points at nameservers other than Zoiko's (DNS is hosted elsewhere). */
function usesExternalDns(nameservers: string[] | undefined, defaultNs: string[]): boolean {
  const ns = (nameservers ?? []).map((n) => n.toLowerCase().replace(/\.$/, ''));
  if (ns.length === 0) return false; // empty = Zoiko default
  const def = new Set(defaultNs.map((n) => n.toLowerCase().replace(/\.$/, '')));
  if (def.size === 0) return true; // we know NS are set but not Zoiko's defaults (not loaded) -> treat as external
  return !(ns.length === def.size && ns.every((n) => def.has(n)));
}

/** Example value shown as the input placeholder, per record type. */
const VALUE_PLACEHOLDER: Record<DnsRecordType, string> = {
  A: '192.0.2.1',
  AAAA: '2001:db8::1',
  CNAME: 'target.example.com',
  MX: 'mail.example.com',
  TXT: 'v=spf1 include:example.com ~all',
  SRV: '5 5060 sip.example.com',
  CAA: '0 issue "letsencrypt.org"',
  NS: 'ns1.example.com',
};

function makeDraftRow(): DnsDraftRow {
  return {
    id:
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `row-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    type: 'A',
    name: '@',
    value: '',
    ttl: '3600',
    priority: '',
  };
}

/**
 * DNS management for one domain. Each page of the domain workspace shows only its own sections
 * (records, nameservers, DNSSEC...), so nothing from other domains or other areas is mixed in.
 */
export function DnsWorkspace({ domainId, sections }: { domainId: string; sections: DnsSection[] }) {
  const { user, refreshNotifications, notify } = usePortal();

  const selectedDomainId = domainId;
  const [bundle, setBundle] = useState<DomainManagementBundleDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  // Forms
  const [nsMode, setNsMode] = useState<'ZOIKO_DEFAULT' | 'CUSTOM'>('ZOIKO_DEFAULT');
  // One entry per custom nameserver, shown as its own input box. Always at least two.
  const [nsList, setNsList] = useState<string[]>(['', '']);

  const [defaultNs, setDefaultNs] = useState<string[]>([]);
  useEffect(() => {
    getDefaultNameservers().then(setDefaultNs).catch(() => setDefaultNs([]));
  }, []);
  const [draftRows, setDraftRows] = useState<DnsDraftRow[]>(() => [makeDraftRow()]);
  const [subName, setSubName] = useState('');
  const [subType, setSubType] = useState<'A' | 'CNAME'>('A');
  const [subValue, setSubValue] = useState('');
  const [childPrefix, setChildPrefix] = useState('ns1');
  const [childIps, setChildIps] = useState('');
  const [redirSource, setRedirSource] = useState('@');
  const [redirTarget, setRedirTarget] = useState('');
  const [redirType, setRedirType] = useState<301 | 302>(301);
  const [redirForwardPath, setRedirForwardPath] = useState(true);
  const [dsKeyTag, setDsKeyTag] = useState('');
  const [dsAlg, setDsAlg] = useState('13');
  const [dsDigestType, setDsDigestType] = useState('2');
  const [dsDigest, setDsDigest] = useState('');
  const [logCategory, setLogCategory] = useState<DomainActivityCategory | 'ALL'>('ALL');

  const loadBundle = useCallback(async (domainId: string) => {
    if (!domainId) return;
    setLoading(true);
    try {
      const data = await getDomainManagementBundle(domainId);
      setBundle(data);
      // An empty list means the domain uses Zoiko's default nameservers.
      const ns = data.domain.nameservers ?? [];
      setNsMode(ns.length === 0 ? 'ZOIKO_DEFAULT' : 'CUSTOM');
      // Keep at least two input boxes; show every existing nameserver.
      setNsList(ns.length >= 2 ? ns : [...ns, ...Array(2 - ns.length).fill('')]);
    } catch (err) {
      notify({ type: 'error', message: err instanceof Error ? err.message : 'Unable to load DNS configuration' });
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    if (selectedDomainId) {
      void loadBundle(selectedDomainId);
    }
  }, [selectedDomainId, loadBundle]);

  const subdomainRecords = useMemo(
    () => (bundle?.records ?? []).filter((r) => r.name !== '@' && r.name !== 'www'),
    [bundle?.records],
  );

  const filteredLogs = useMemo(() => {
    const logs = bundle?.activityLogs ?? [];
    if (logCategory === 'ALL') return logs;
    return logs.filter((l) => l.category === logCategory);
  }, [bundle?.activityLogs, logCategory]);

  // Pagination for the two growing, chronological lists in this workspace.
  const logsPage = usePagination(filteredLogs, 10);
  const historyPage = usePagination(bundle?.dnsHistory ?? [], 10);

  const [verify, setVerify] = useState<Record<string, DnsRecordVerifyDto>>({});
  const [verifyNote, setVerifyNote] = useState<string | null>(null);
  useEffect(() => {
    setVerify({});
    setVerifyNote(null);
  }, [selectedDomainId]);

  /** Verify one record (recordId) or all records, and show the result under each row. */
  async function runVerify(domainId: string, recordId?: string) {
    const key = recordId ? `verify-${recordId}` : 'verify-all';
    setBusy(key);
    try {
      const res = await verifyDnsRecords(domainId, recordId);
      setVerify((prev) => ({ ...(recordId ? prev : {}), ...Object.fromEntries(res.results.map((r) => [r.recordId, r])) }));
      setVerifyNote(res.delegationProblem);
      if (!recordId) {
        const bad = res.results.filter((r) => r.status !== 'OK').length;
        notify(
          bad === 0
            ? { type: 'success', message: `All ${res.results.length} records are live and correct.` }
            : { type: 'error', message: `${bad} of ${res.results.length} records need attention. See the reason under each one.` },
        );
      }
    } catch (err) {
      notify({ type: 'error', message: err instanceof Error ? err.message : 'Unable to verify' });
    } finally {
      setBusy(null);
    }
  }

  async function runAction(key: string, fn: () => Promise<void>, successMessage: string) {
    setBusy(key);
    try {
      await fn();
      setVerify({}); // records changed: earlier Verify results no longer apply
      notify({ type: 'success', message: successMessage });
      if (selectedDomainId) await loadBundle(selectedDomainId);
      await refreshNotifications();
    } catch (err) {
      notify({ type: 'error', message: err instanceof Error ? err.message : 'Action failed' });
    } finally {
      setBusy(null);
    }
  }

  function updateDraftRow(id: string, patch: Partial<DnsDraftRow>) {
    setDraftRows((rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  function addDraftRow() {
    setDraftRows((rows) => [...rows, makeDraftRow()]);
  }

  function removeDraftRow(id: string) {
    setDraftRows((rows) => (rows.length <= 1 ? rows : rows.filter((r) => r.id !== id)));
  }

  /** Add every filled-in draft row. Records are created one by one; partial success is reported. */
  async function submitDraftRows(domainId: string) {
    const rows = draftRows.filter((r) => r.name.trim() && r.value.trim());
    if (rows.length === 0) {
      notify({ type: 'error', message: 'Enter a host and value for at least one record.' });
      return;
    }
    const invalid = rows.map((r) => validateDnsRecordValue(r.type, r.value)).find(Boolean);
    if (invalid) {
      notify({ type: 'error', message: invalid });
      return;
    }
    setBusy('add-dns');
    const failures: string[] = [];
    const failedIds = new Set<string>();
    let added = 0;
    for (const r of rows) {
      try {
        await createDnsRecord(domainId, {
          type: r.type,
          name: r.name.trim(),
          value: r.value.trim(),
          ttl: Number(r.ttl) || 3600,
          priority: r.priority ? Number(r.priority) : null,
        });
        added += 1;
      } catch (err) {
        failedIds.add(r.id);
        failures.push(`${r.type} ${r.name.trim()}: ${err instanceof Error ? err.message : 'failed'}`);
      }
    }
    setVerify({}); // records changed: earlier Verify results no longer apply
    try {
      await loadBundle(domainId);
      await refreshNotifications();
    } catch {
      /* reload is best-effort */
    }
    if (failures.length === 0) {
      setDraftRows([makeDraftRow()]);
      notify({
        type: 'success',
        message: added === 1 ? 'DNS record added.' : `${added} DNS records added.`,
      });
    } else {
      // Keep only the rows that failed so the user can fix and retry them.
      setDraftRows((prev) => {
        const kept = prev.filter((r) => failedIds.has(r.id));
        return kept.length > 0 ? kept : [makeDraftRow()];
      });
      notify({
        type: 'error',
        message:
          added > 0
            ? `${added} added, ${failures.length} failed: ${failures[0]}`
            : `Could not add record: ${failures[0]}`,
      });
    }
    setBusy(null);
  }

  const domain = bundle?.domain;

  // DNS record editing (records, subdomains, templates, redirects) only applies when Zoiko hosts
  // the zone. When nameservers point elsewhere (e.g. Cloudflare), those edits would never take
  // effect, so we show a "managed elsewhere" notice in place of every record-editing form.
  const externalDns = domain ? usesExternalDns(domain.nameservers, defaultNs) : false;
  const externalDnsProvider = externalDns ? dnsProviderFromNameservers(domain?.nameservers ?? []) : null;

  /** Notice shown in place of record-editing forms while DNS is hosted by an external provider. */
  function externalDnsNotice() {
    if (!domain) return null;
    return (
      <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-6">
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 h-5 w-5 flex-shrink-0 text-[#737373]" />
          <div className="space-y-1.5">
            <h2 className="text-[16px] font-semibold text-[#171717]">
              DNS is managed by {externalDnsProvider ?? 'another DNS host'}
            </h2>
            <p className="text-[13.5px] text-[#525252]">
              This domain&apos;s nameservers point to {externalDnsProvider ?? 'an external DNS host'}, so its DNS records,
              subdomains and redirects are managed there — not in Zoiko. To manage them here, move DNS to Zoiko.
            </p>
            {(domain.nameservers ?? []).length > 0 && (
              <ul className="mt-1 space-y-0.5 text-[12.5px] text-[#737373]">
                {(domain.nameservers ?? []).map((ns) => (
                  <li key={ns} className="font-[family-name:var(--font-mono)]">{ns}</li>
                ))}
              </ul>
            )}
            <div className="pt-2">
              <Link href={`/domains/${domain.domainId}/nameservers`}>
                <Button type="button">Move DNS to Zoiko</Button>
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {loading || !bundle || !domain ? (
        <Loader />
      ) : (
        <>
          {sections.includes('dns') && (() => {
            return (
            <div className="space-y-5">
              {externalDns ? (
              externalDnsNotice()
              ) : (
              <>
              <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-[16px] font-semibold text-[#171717]">DNS Zone Records ({domain.nameULabel})</h2>
                  <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    disabled={bundle.records.length === 0}
                    title="Copy all records as instructions for your team, IT provider or an AI assistant"
                    onClick={() =>
                      void copyText(buildZonePrompt(domain.nameULabel || domain.nameALabel, bundle.records)).then((ok) =>
                        notify(
                          ok
                            ? { type: 'success', message: `Copied ${bundle.records.length} records as a prompt. Paste it to share with your team.` }
                            : { type: 'error', message: 'Could not copy to the clipboard.' },
                        ),
                      )
                    }
                  >
                    <ClipboardCopy className="h-4 w-4" /> Copy as prompt
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={bundle.records.length === 0}
                    loading={busy === 'verify-all'}
                    loadingText="Verifying"
                    title="Check every record against what is live on the internet"
                    onClick={() => void runVerify(domain.domainId)}
                  >
                    <ShieldCheck className="h-4 w-4" /> Verify all
                  </Button>
                  <Button
                    variant="secondary"
                    loading={busy === 'reset-dns'}
                    loadingText="Resetting"
                    onClick={() =>
                      void runAction('reset-dns', async () => { await resetDnsRecords(domain.domainId); }, 'DNS zone reset to Zoiko default records.')
                    }
                  >
                    Reset DNS Records
                  </Button>
                  </div>
                </div>

                {verifyNote && (
                  <p className="mt-4 rounded-[8px] bg-[#fffbeb] px-3 py-2 text-[12.5px] text-[#92400e]">{verifyNote}</p>
                )}
                <div className="mt-4 hidden overflow-x-auto md:block">
                  <table className="w-full min-w-[680px] text-left text-[13.5px]">
                    <thead>
                      <tr className="border-b border-[#e5e5e5] text-[12px] uppercase text-[#737373]">
                        <th className="py-2 pr-3">Type</th>
                        <th className="py-2 pr-3">Host</th>
                        <th className="py-2 pr-3">Value</th>
                        <th className="py-2 pr-3">TTL</th>
                        <th className="py-2 pr-3">Priority</th>
                        <th className="py-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#f0f0f0]">
                      {bundle.records.map((r: DnsRecordDto) => (
                        <React.Fragment key={r.recordId}>
                        <tr className={verify[r.recordId] ? 'border-b-0' : undefined}>
                          <td className="py-2.5 pr-3 font-semibold">{r.type}</td>
                          <td className="py-2.5 pr-3">{r.name}</td>
                          <td className="py-2.5 pr-3 break-all text-[#525252]">{r.value}</td>
                          <td className="py-2.5 pr-3">{r.ttl}s</td>
                          <td className="py-2.5 pr-3">{r.priority ?? '—'}</td>
                          <td className="space-x-2 whitespace-nowrap py-2.5 text-right">
                            <Button
                              variant="secondary"
                              loading={busy === `verify-${r.recordId}`}
                              loadingText="Checking"
                              onClick={() => void runVerify(domain.domainId, r.recordId)}
                            >
                              Verify
                            </Button>
                            <Button
                              variant="secondary"
                              loading={busy === `del-${r.recordId}`}
                              onClick={() =>
                                void runAction(`del-${r.recordId}`, () => deleteDnsRecord(domain.domainId, r.recordId), `Deleted ${r.type} record.`)
                              }
                            >
                              Delete
                            </Button>
                          </td>
                        </tr>
                        {verify[r.recordId] && (
                          <tr>
                            <td colSpan={6} className="pb-3 pt-0">
                              <div className="flex items-start gap-2 text-[12.5px]">
                                <span className={`shrink-0 rounded-full px-2 py-0.5 font-medium ${VERIFY_LABEL[verify[r.recordId]!.status].cls}`}>
                                  {VERIFY_LABEL[verify[r.recordId]!.status].text}
                                </span>
                                <span className="text-[#525252]">{verify[r.recordId]!.reason}</span>
                              </div>
                            </td>
                          </tr>
                        )}
                        </React.Fragment>
                      ))}
                      {bundle.records.length === 0 && (
                        <tr>
                          <td colSpan={6} className="py-6 text-center text-[#737373]">
                            No DNS records yet. Add one below or click Reset DNS Records.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Mobile: each record as a card so Value, TTL, Priority and the actions stay reachable. */}
                <div className="mt-4 space-y-2.5 md:hidden">
                  {bundle.records.length === 0 ? (
                    <p className="py-6 text-center text-[13px] text-[#737373]">
                      No DNS records yet. Add one below or click Reset DNS Records.
                    </p>
                  ) : (
                    bundle.records.map((r: DnsRecordDto) => (
                      <div key={r.recordId} className="rounded-[10px] border border-[#e5e5e5] bg-white p-3.5">
                        <div className="flex items-center gap-2">
                          <span className="rounded-[6px] bg-[#f4f4f5] px-2 py-0.5 text-[12px] font-semibold text-[#171717]">{r.type}</span>
                          <span className="font-[family-name:var(--font-mono)] text-[13px] text-[#525252]">{r.name}</span>
                        </div>
                        <p className="mt-2 break-all font-[family-name:var(--font-mono)] text-[12.5px] text-[#171717]">{r.value}</p>
                        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-[#737373]">
                          <span>TTL {r.ttl}s</span>
                          <span>Priority {r.priority ?? '—'}</span>
                        </div>
                        {verify[r.recordId] && (
                          <div className="mt-2 flex items-start gap-2 text-[12.5px]">
                            <span className={`shrink-0 rounded-full px-2 py-0.5 font-medium ${VERIFY_LABEL[verify[r.recordId]!.status].cls}`}>
                              {VERIFY_LABEL[verify[r.recordId]!.status].text}
                            </span>
                            <span className="text-[#525252]">{verify[r.recordId]!.reason}</span>
                          </div>
                        )}
                        <div className="mt-3 flex gap-2">
                          <Button
                            variant="secondary"
                            className="flex-1"
                            loading={busy === `verify-${r.recordId}`}
                            loadingText="Checking"
                            onClick={() => void runVerify(domain.domainId, r.recordId)}
                          >
                            Verify
                          </Button>
                          <Button
                            variant="secondary"
                            className="flex-1"
                            loading={busy === `del-${r.recordId}`}
                            onClick={() =>
                              void runAction(`del-${r.recordId}`, () => deleteDnsRecord(domain.domainId, r.recordId), `Deleted ${r.type} record.`)
                            }
                          >
                            Delete
                          </Button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitDraftRows(domain.domainId);
                }}
                className="rounded-[10px] border border-[#e5e5e5] bg-white p-5"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-[15px] font-semibold text-[#171717]">
                    {draftRows.length > 1 ? 'Add DNS Records' : 'Add DNS Record'}
                  </h3>
                  <span className="text-[12px] text-[#737373]">
                    {draftRows.length > 1 ? `${draftRows.length} records to add` : 'Add one or more records'}
                  </span>
                </div>

                <div className="mt-4 space-y-3">
                  {draftRows.map((row, idx) => (
                    <div key={row.id} className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_1.4fr_0.9fr_0.9fr_auto]">
                      <div>
                        {idx === 0 && (
                          <div className="mb-1 flex items-center gap-1.5">
                            <label className="block text-[13px] font-medium text-[#171717]">Type</label>
                            <InfoHint title="Record type" side="bottom">
                              What kind of DNS record this is:
                              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                                <li><b>A</b> — points a name to an IPv4 address</li>
                                <li><b>AAAA</b> — points a name to an IPv6 address</li>
                                <li><b>CNAME</b> — aliases a name to another hostname</li>
                                <li><b>MX</b> — mail server for the domain</li>
                                <li><b>TXT</b> — free text (SPF, verification)</li>
                                <li><b>SRV</b> — service location (host + port)</li>
                                <li><b>CAA</b> — which CAs may issue certificates</li>
                                <li><b>NS</b> — delegates a subdomain to other nameservers</li>
                              </ul>
                            </InfoHint>
                          </div>
                        )}
                        <Select
                          value={row.type}
                          onChange={(e) => updateDraftRow(row.id, { type: e.target.value as DnsRecordType })}
                          className="h-10 w-full rounded-[6px] border border-[#d4d4d4] bg-white px-3 text-[14px]"
                          aria-label="Record type"
                        >
                          {DNS_RECORD_TYPES.map((t) => (
                            <option key={t} value={t}>{t}</option>
                          ))}
                        </Select>
                      </div>
                      <Input
                        label={idx === 0 ? 'Host (@ or sub)' : undefined}
                        labelRight={idx === 0 ? (
                          <InfoHint title="Host" side="bottom">
                            The name this record applies to. Use <b>@</b> for the domain itself (example.com), or a prefix
                            like <b>www</b> or <b>blog</b> for a subdomain (www.example.com). <b>*</b> is a wildcard.
                          </InfoHint>
                        ) : undefined}
                        aria-label="Host"
                        value={row.name}
                        onChange={(e) => updateDraftRow(row.id, { name: e.target.value })}
                        required
                      />
                      <Input
                        label={idx === 0 ? 'Value' : undefined}
                        labelRight={idx === 0 ? (
                          <InfoHint title="Value" side="bottom">
                            What the record points to — the format depends on the type:
                            <ul className="mt-1 list-disc space-y-0.5 pl-4">
                              <li><b>A</b>: an IPv4, e.g. 192.0.2.1</li>
                              <li><b>AAAA</b>: an IPv6, e.g. 2001:db8::1</li>
                              <li><b>CNAME/MX/NS</b>: a hostname, e.g. target.example.com</li>
                              <li><b>SRV</b>: weight port target, e.g. 5 5060 sip.example.com</li>
                              <li><b>CAA</b>: flags tag value, e.g. 0 issue &quot;letsencrypt.org&quot;</li>
                            </ul>
                            For MX/SRV, set the priority in the Priority field.
                          </InfoHint>
                        ) : undefined}
                        aria-label="Value"
                        placeholder={VALUE_PLACEHOLDER[row.type]}
                        value={row.value}
                        onChange={(e) => updateDraftRow(row.id, { value: e.target.value })}
                        error={row.value.trim() ? validateDnsRecordValue(row.type, row.value) ?? undefined : undefined}
                        required
                      />
                      <Input
                        label={idx === 0 ? 'TTL (s)' : undefined}
                        labelRight={idx === 0 ? (
                          <InfoHint title="TTL (time to live)" side="bottom">
                            How long (in seconds) resolvers may cache this record before checking again. 3600 = 1 hour is
                            a safe default. Use a lower value (e.g. 300) shortly before you plan to change a record.
                          </InfoHint>
                        ) : undefined}
                        aria-label="TTL in seconds"
                        type="number"
                        min="60"
                        max="86400"
                        value={row.ttl}
                        onChange={(e) => updateDraftRow(row.id, { ttl: e.target.value })}
                      />
                      <Input
                        label={idx === 0 ? 'Priority' : undefined}
                        labelRight={idx === 0 ? (
                          <InfoHint title="Priority" side="bottom">
                            Only used by <b>MX</b> and <b>SRV</b> records. Lower numbers are tried first, so a backup mail
                            server gets a higher number. Leave blank for other record types.
                          </InfoHint>
                        ) : undefined}
                        aria-label="Priority"
                        type="number"
                        min="0"
                        max="65535"
                        value={row.priority}
                        onChange={(e) => updateDraftRow(row.id, { priority: e.target.value })}
                      />
                      <button
                        type="button"
                        onClick={() => removeDraftRow(row.id)}
                        disabled={draftRows.length <= 1}
                        aria-label="Remove this record row"
                        className="h-10 rounded-[6px] border border-[#e5e5e5] px-3 text-[13px] text-[#737373] hover:border-[#d4d4d4] hover:text-[#171717] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <Button type="submit" loading={busy === 'add-dns'}>
                    {draftRows.length > 1 ? `Add ${draftRows.length} Records` : 'Add Record'}
                  </Button>
                  <button
                    type="button"
                    onClick={addDraftRow}
                    className="rounded-[6px] border border-[#d4d4d4] px-3 py-2 text-[13px] font-medium text-[#171717] hover:bg-[#f4f4f5]"
                  >
                    + Add another record
                  </button>
                </div>
              </form>
              </>
              )}
            </div>
            );
          })()}

          {sections.includes('nameservers') && (
            <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5 space-y-4">
              <div className="flex items-center gap-1.5">
                <h2 className="text-[16px] font-semibold text-[#171717]">DNS Nameservers</h2>
                <InfoHint title="Nameservers" side="bottom">
                  Nameservers decide <b>who answers DNS</b> for your domain — i.e. where your records live.
                  <ul className="mt-1 list-disc space-y-0.5 pl-4">
                    <li><b>Zoiko Default</b> — manage records here in Zoiko (recommended).</li>
                    <li><b>Custom</b> — point to another host (e.g. Cloudflare). Records are then managed there, not here.</li>
                  </ul>
                  Changes can take a few hours to spread across the internet. Enter at least two nameservers for custom.
                </InfoHint>
              </div>
              <div className="flex flex-wrap gap-4">
                <label className="flex cursor-pointer items-center gap-2 text-[14px]">
                  <input
                    type="radio"
                    checked={nsMode === 'ZOIKO_DEFAULT'}
                    onChange={() => {
                      setNsMode('ZOIKO_DEFAULT');
                      setNsList(['', '']);
                    }}
                  />
                  Zoiko Default Nameservers
                  {defaultNs.length > 0 && (
                    <span className="font-[family-name:var(--font-mono)] text-[12.5px] text-[#525252]">
                      ({defaultNs.join(', ')})
                    </span>
                  )}
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-[14px]">
                  <input type="radio" checked={nsMode === 'CUSTOM'} onChange={() => setNsMode('CUSTOM')} />
                  Custom Nameservers
                </label>
              </div>
              {nsMode === 'ZOIKO_DEFAULT' && defaultNs.length > 0 && (
                <div className="space-y-2">
                  {defaultNs.map((ns, i) => (
                    <div key={ns} className="space-y-1">
                      <label className="text-[12px] text-[#737373]">Nameserver {i + 1}</label>
                      <input
                        type="text"
                        value={ns}
                        readOnly
                        className="w-full rounded-[6px] border border-[#e5e5e5] bg-[#fafafa] px-3 py-2 font-[family-name:var(--font-mono)] text-[13.5px] text-[#171717]"
                      />
                    </div>
                  ))}
                </div>
              )}
              {nsMode === 'CUSTOM' && (
                <div className="space-y-2">
                  {nsList.map((ns, i) => (
                    <div key={i} className="space-y-1">
                      <label className="text-[12px] text-[#737373]">
                        Nameserver {i + 1}
                        {i < 2 ? <span className="text-[#dc2626]"> *</span> : null}
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={ns}
                          placeholder={`ns${i + 1}.example.com`}
                          onChange={(e) =>
                            setNsList((prev) => prev.map((v, j) => (j === i ? e.target.value : v)))
                          }
                          className="w-full rounded-[6px] border border-[#d4d4d4] px-3 py-2 font-[family-name:var(--font-mono)] text-[13.5px]"
                        />
                        {nsList.length > 2 && (
                          <button
                            type="button"
                            onClick={() => setNsList((prev) => prev.filter((_, j) => j !== i))}
                            className="shrink-0 text-[12.5px] font-medium text-[#dc2626] hover:underline"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => setNsList((prev) => [...prev, ''])}
                    className="text-[12.5px] font-medium text-[#4d7c0f] hover:underline"
                  >
                    + Add another nameserver
                  </button>
                </div>
              )}
              <Button
                loading={busy === 'ns'}
                onClick={() =>
                  void runAction(
                    'ns',
                    async () => {
                      const list = nsList.map((s) => s.trim()).filter(Boolean);
                      await updateDomainNameservers(domain.domainId, { mode: nsMode, ...(nsMode === 'CUSTOM' ? { nameservers: list } : {}) });
                    },
                    'Nameservers updated.',
                  )
                }
              >
                Save Nameservers
              </Button>
            </div>
          )}

          {sections.includes('subdomains') && externalDns && externalDnsNotice()}
          {sections.includes('subdomains') && !externalDns && (
            <div className="space-y-5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const err = validateDnsRecordValue(subType, subValue);
                  if (err) {
                    notify({ type: 'error', message: err });
                    return;
                  }
                  void runAction(
                    'add-sub',
                    async () => {
                      await createDnsRecord(domain.domainId, { type: subType, name: subName, value: subValue, ttl: 3600 }, true);
                      setSubName('');
                      setSubValue('');
                    },
                    `Subdomain ${subName}.${domain.nameALabel} created.`,
                  );
                }}
                className="rounded-[10px] border border-[#e5e5e5] bg-white p-5 space-y-4"
              >
                <div className="flex items-center gap-1.5">
                  <h2 className="text-[16px] font-semibold text-[#171717]">Create Subdomain</h2>
                  <InfoHint title="What is a subdomain?" side="bottom">
                    A subdomain is a prefix in front of your domain, like <b>blog</b>.example.com or
                    <b> shop</b>.example.com. Creating one adds a DNS record that points that prefix to a server (an IP)
                    or another hostname. It usually goes live within a few minutes.
                  </InfoHint>
                </div>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Input
                    label={`Prefix (.${domain.nameALabel})`}
                    labelRight={(
                      <InfoHint title="Prefix" side="bottom">
                        The part before your domain. Enter <b>blog</b> to create blog.{domain.nameALabel}. Use letters,
                        numbers and hyphens only.
                      </InfoHint>
                    )}
                    placeholder="blog"
                    value={subName}
                    onChange={(e) => setSubName(e.target.value)}
                    required
                  />
                  <div>
                    <div className="mb-1 flex items-center gap-1.5">
                      <label className="block text-[13px] font-medium text-[#171717]">Type</label>
                      <InfoHint title="A vs CNAME" side="bottom">
                        Choose <b>IP Address (A)</b> when you have a server IP (e.g. 192.0.2.1). Choose
                        <b> Hostname (CNAME)</b> when a provider gives you a hostname to point at (e.g.
                        shops.myshopify.com).
                      </InfoHint>
                    </div>
                    <Select value={subType} onChange={(e) => setSubType(e.target.value as 'A' | 'CNAME')} className="h-10 w-full rounded-[6px] border border-[#d4d4d4] bg-white px-3 text-[14px]">
                      <option value="A">IP Address (A)</option>
                      <option value="CNAME">Hostname (CNAME)</option>
                    </Select>
                  </div>
                  <Input
                    label="Target"
                    labelRight={(
                      <InfoHint title="Target" side="bottom">
                        Where the subdomain points: an <b>IPv4 address</b> for an A record, or a <b>hostname</b> for a
                        CNAME. Your hosting or app provider tells you which value to use.
                      </InfoHint>
                    )}
                    placeholder={VALUE_PLACEHOLDER[subType]}
                    value={subValue}
                    onChange={(e) => setSubValue(e.target.value)}
                    error={subValue.trim() ? validateDnsRecordValue(subType, subValue) ?? undefined : undefined}
                    required
                  />
                </div>
                <Button type="submit" loading={busy === 'add-sub'}>Create Subdomain</Button>
              </form>

              <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
                <ul className="divide-y divide-[#f0f0f0] text-[13.5px]">
                  {subdomainRecords.map((r) => (
                    <li key={r.recordId} className="flex items-center justify-between py-2.5">
                      <div>
                        <span className="font-semibold">{r.name}.{domain.nameALabel}</span>
                        <span className="ml-2 text-[#525252]">({r.type} → {r.value})</span>
                      </div>
                      <Button variant="secondary" loading={busy === `del-${r.recordId}`} onClick={() => void runAction(`del-${r.recordId}`, () => deleteDnsRecord(domain.domainId, r.recordId), 'Subdomain removed.')}>
                        Remove
                      </Button>
                    </li>
                  ))}
                  {subdomainRecords.length === 0 && <li className="py-4 text-[#737373]">No subdomains configured yet.</li>}
                </ul>
              </div>
            </div>
          )}

          {sections.includes('child_ns') && (
            <div className="space-y-5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAction(
                    'add-cns',
                    async () => {
                      const ips = childIps.split(',').map((s) => s.trim()).filter(Boolean);
                      await upsertChildNameserver(domain.domainId, { prefix: childPrefix, ipAddresses: ips });
                      setChildIps('');
                    },
                    'Child nameserver saved.',
                  );
                }}
                className="rounded-[10px] border border-[#e5e5e5] bg-white p-5 space-y-4"
              >
                <div className="flex items-center gap-1.5">
                  <h2 className="text-[16px] font-semibold text-[#171717]">Child Nameservers / Hostnames (Glue Records)</h2>
                  <InfoHint title="Child nameservers (glue / hostnames)" side="bottom">
                    This registers a hostname <b>inside your own domain</b> as a nameserver — e.g.
                    <b> ns1.{domain.nameALabel}</b> → an IP. It&apos;s the registry &quot;glue&quot; that lets your
                    domain act as its own (or others&apos;) DNS host.
                    <div className="mt-1"><b>When you need it:</b> only if you run your own nameservers. Most people
                    never do — to just use another DNS host (Cloudflare etc.), set their names in <b>Nameservers</b>
                    above instead.</div>
                    <div className="mt-1"><b>How:</b> enter a prefix (ns1, ns2…) and the server IP(s), then point your
                    nameservers at ns1.{domain.nameALabel}.</div>
                  </InfoHint>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Input
                    label={`Prefix (.${domain.nameALabel})`}
                    labelRight={(
                      <InfoHint title="Prefix" side="bottom">
                        The hostname to create, e.g. <b>ns1</b> makes ns1.{domain.nameALabel}. Common values are
                        ns1, ns2, ns3.
                      </InfoHint>
                    )}
                    value={childPrefix}
                    onChange={(e) => setChildPrefix(e.target.value)}
                    required
                  />
                  <Input
                    label="IP Addresses (comma-separated)"
                    labelRight={(
                      <InfoHint title="IP addresses" side="bottom">
                        The server IP(s) this nameserver answers from. Enter one or more IPv4/IPv6 addresses separated
                        by commas, e.g. 203.0.113.10, 2001:db8::1.
                      </InfoHint>
                    )}
                    placeholder="1.1.1.1"
                    value={childIps}
                    onChange={(e) => setChildIps(e.target.value)}
                    required
                  />
                </div>
                <Button type="submit" loading={busy === 'add-cns'}>Save Child Nameserver</Button>
              </form>

              <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
                <ul className="divide-y divide-[#f0f0f0] text-[13.5px]">
                  {bundle.childNameservers.map((c) => (
                    <li key={c.childNsId} className="flex items-center justify-between py-2.5">
                      <div>
                        <p className="font-semibold">{c.hostname}</p>
                        <p className="text-[12.5px] text-[#525252]">{c.ipAddresses.join(', ')}</p>
                      </div>
                      <Button variant="secondary" loading={busy === `del-cns-${c.childNsId}`} onClick={() => void runAction(`del-cns-${c.childNsId}`, () => deleteChildNameserver(domain.domainId, c.childNsId), 'Child nameserver removed.')}>
                        Delete
                      </Button>
                    </li>
                  ))}
                  {bundle.childNameservers.length === 0 && <li className="py-4 text-[#737373]">No child nameservers configured.</li>}
                </ul>
              </div>
            </div>
          )}

          {sections.includes('templates') && externalDns && externalDnsNotice()}
          {sections.includes('templates') && !externalDns && (
            <DnsTemplatesPanel
              domainId={domain.domainId}
              domainName={domain.nameULabel || domain.nameALabel}
              onError={(message) => notify({ type: 'error', message })}
              onApplied={(message) => {
                notify({ type: 'success', message });
                void loadBundle(domain.domainId);
              }}
            />
          )}

          {sections.includes('redirects') && externalDns && externalDnsNotice()}
          {sections.includes('redirects') && !externalDns && (
            <div className="space-y-5">
              <ForwardingPanel
                domainId={domain.domainId}
                domainName={domain.nameULabel || domain.nameALabel}
                version={bundle.redirects.map((r) => `${r.redirectId}:${r.targetUrl}`).join('|')}
                onError={(message) => notify({ type: 'error', message })}
                onChanged={(message) => {
                  notify({ type: 'success', message });
                  void loadBundle(domain.domainId);
                }}
              />
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAction(
                    'add-redir',
                    async () => {
                      const saved = await withReplaceConfirmation((replaceExisting) =>
                        upsertDomainRedirect(domain.domainId, {
                          sourceHost: redirSource,
                          targetUrl: redirTarget,
                          redirectType: redirType,
                          forwardPath: redirForwardPath,
                          replaceExisting,
                        }),
                      );
                      if (!saved) throw new Error('Redirect not saved. The existing record was kept.');
                      setRedirTarget('');
                    },
                    'Redirect rule saved.',
                  );
                }}
                className="rounded-[10px] border border-[#e5e5e5] bg-white p-5 space-y-4"
              >
                <div className="flex items-center gap-1.5">
                  <h2 className="text-[16px] font-semibold text-[#171717]">URL Redirects</h2>
                  <InfoHint title="URL redirect (forwarding)" side="bottom">
                    Sends visitors of one address to another URL — e.g. forward <b>{domain.nameALabel}</b> to your
                    main site, or <b>shop</b>.{domain.nameALabel} to a store. Enter the source host and the full
                    destination URL (including https://).
                  </InfoHint>
                </div>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Input
                    label="Source Host (@ or sub)"
                    labelRight={(
                      <InfoHint title="Source host" side="bottom">
                        Which address to forward. Use <b>@</b> for {domain.nameALabel} itself, or a prefix like
                        <b> www</b> or <b>shop</b> for a subdomain.
                      </InfoHint>
                    )}
                    value={redirSource}
                    onChange={(e) => setRedirSource(e.target.value)}
                    required
                  />
                  <Input
                    label="Destination URL"
                    labelRight={(
                      <InfoHint title="Destination URL" side="bottom">
                        The full web address visitors should land on, starting with <b>https://</b> or http://, e.g.
                        https://www.example.com.
                      </InfoHint>
                    )}
                    placeholder="https://example.com"
                    value={redirTarget}
                    onChange={(e) => setRedirTarget(e.target.value)}
                    required
                  />
                  <div>
                    <div className="mb-1 flex items-center gap-1.5">
                      <label className="block text-[13px] font-medium text-[#171717]">Type</label>
                      <InfoHint title="301 vs 302" side="bottom">
                        <b>301 Permanent</b> — the move is permanent; browsers and search engines remember it (use this
                        for a lasting redirect). <b>302 Temporary</b> — use when you&apos;ll switch it back later.
                      </InfoHint>
                    </div>
                    <Select value={redirType} onChange={(e) => setRedirType(Number(e.target.value) as 301 | 302)} className="h-10 w-full rounded-[6px] border border-[#d4d4d4] bg-white px-3 text-[14px]">
                      <option value={301}>301 Permanent</option>
                      <option value={302}>302 Temporary</option>
                    </Select>
                  </div>
                </div>
                <label className="flex items-center gap-2 text-[13px] text-[#525252]">
                  <input type="checkbox" checked={redirForwardPath} onChange={(e) => setRedirForwardPath(e.target.checked)} />
                  Forward URL path
                  <InfoHint title="Forward URL path" side="top">
                    When on, the rest of the address is kept: example.com/<b>pricing</b> → destination/<b>pricing</b>.
                    When off, every visitor lands on the destination&apos;s home page.
                  </InfoHint>
                </label>
                <Button type="submit" loading={busy === 'add-redir'}>Save Redirect</Button>
              </form>

              <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
                <ul className="divide-y divide-[#f0f0f0] text-[13.5px]">
                  {bundle.redirects.map((r) => (
                    <li key={r.redirectId} className="flex items-center justify-between py-2.5">
                      <div>
                        <p className="font-semibold">{r.sourceHost === '@' ? domain.nameALabel : `${r.sourceHost}.${domain.nameALabel}`} → {r.targetUrl}</p>
                        <p className="text-[12.5px] text-[#525252]">HTTP {r.redirectType}</p>
                      </div>
                      <Button variant="secondary" loading={busy === `del-redir-${r.redirectId}`} onClick={() => void runAction(`del-redir-${r.redirectId}`, () => deleteDomainRedirect(domain.domainId, r.redirectId), 'Redirect removed.')}>
                        Delete
                      </Button>
                    </li>
                  ))}
                  {bundle.redirects.length === 0 && <li className="py-4 text-[#737373]">No redirect rules configured.</li>}
                </ul>
              </div>
            </div>
          )}

          {sections.includes('dnssec') && (
            <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5 space-y-4">
              {externalDns && (
                <p className="rounded-[8px] bg-[#fffbeb] px-3 py-2.5 text-[12.5px] leading-[18px] text-[#92400e]">
                  Your DNS is managed by {externalDnsProvider ?? 'an external DNS host'}. Turn on DNSSEC there first — it
                  will give you a DS record. Then paste that DS record below so it is published at the registry. Using
                  the “Enable DNSSEC” button without {externalDnsProvider ?? 'your DNS host'}&apos;s DS record will break
                  resolution.
                </p>
              )}
              <div className="flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-1.5">
                    <h2 className="text-[16px] font-semibold text-[#171717]">DNSSEC &amp; DS Keys</h2>
                    <InfoHint title="What is DNSSEC?" side="bottom">
                      DNSSEC adds a cryptographic signature to your DNS so attackers can&apos;t forge your records.
                      <div className="mt-1"><b>How to set it up:</b></div>
                      <ol className="mt-0.5 list-decimal space-y-0.5 pl-4">
                        <li>Enable DNSSEC at whoever hosts your DNS (Zoiko, or Cloudflare etc.).</li>
                        <li>They give you a <b>DS record</b> (key tag, algorithm, digest type, digest).</li>
                        <li>Enter those values below — we publish them at the registry.</li>
                      </ol>
                      Mismatched DS values break your domain, so copy them exactly.
                    </InfoHint>
                  </div>
                  <p className="text-[13px] text-[#525252]">Status: {domain.dnssecEnabled ? 'Enabled' : 'Disabled'}</p>
                </div>
                <Button
                  variant="secondary"
                  loading={busy === 'dnssec-toggle'}
                  onClick={() => void runAction('dnssec-toggle', async () => { await updateDomainDnssec(domain.domainId, { enabled: !domain.dnssecEnabled }); }, `DNSSEC ${!domain.dnssecEnabled ? 'enabled' : 'disabled'}.`)}
                >
                  {domain.dnssecEnabled ? 'Disable DNSSEC' : 'Enable DNSSEC'}
                </Button>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAction(
                    'add-ds',
                    async () => {
                      const next = [...(domain.dnssecDsRecords ?? []), { keyTag: Number(dsKeyTag), algorithm: Number(dsAlg), digestType: Number(dsDigestType), digest: dsDigest.trim() }];
                      await updateDomainDnssec(domain.domainId, { enabled: true, dsRecords: next });
                      setDsKeyTag('');
                      setDsDigest('');
                    },
                    'DNSSEC DS record added.',
                  );
                }}
                className="grid gap-3 border-t border-[#eeeeee] pt-4 sm:grid-cols-4"
              >
                <Input
                  label="Key Tag"
                  labelRight={(
                    <InfoHint title="Key Tag" side="bottom">
                      A short number (1–65535) that identifies the signing key. Copy it from the DS record your DNS host
                      gives you.
                    </InfoHint>
                  )}
                  type="number" min="1" max="65535" value={dsKeyTag} onChange={(e) => setDsKeyTag(e.target.value)} required
                />
                <Input
                  label="Algorithm"
                  labelRight={(
                    <InfoHint title="Algorithm" side="bottom">
                      The signing algorithm number from the DS record — commonly <b>13</b> (ECDSA P-256) or <b>8</b>
                      (RSA/SHA-256). Use exactly what your DNS host shows.
                    </InfoHint>
                  )}
                  type="number" min="1" max="255" value={dsAlg} onChange={(e) => setDsAlg(e.target.value)} required
                />
                <Input
                  label="Digest Type"
                  labelRight={(
                    <InfoHint title="Digest Type" side="bottom">
                      How the digest was hashed — usually <b>2</b> (SHA-256). Copy it from the DS record.
                    </InfoHint>
                  )}
                  type="number" min="1" max="255" value={dsDigestType} onChange={(e) => setDsDigestType(e.target.value)} required
                />
                <Input
                  label="Digest (Hex)"
                  labelRight={(
                    <InfoHint title="Digest" side="bottom">
                      The long hexadecimal fingerprint of the key from the DS record. Paste it exactly — a single wrong
                      character breaks DNSSEC.
                    </InfoHint>
                  )}
                  value={dsDigest} onChange={(e) => setDsDigest(e.target.value)} required
                />
                <div className="sm:col-span-4"><Button type="submit" loading={busy === 'add-ds'}>Add DS Key</Button></div>
              </form>
            </div>
          )}

          {sections.includes('addons') && (
            <DomainAddonsPanel
              domainName={domain.nameALabel}
              addons={bundle.addons ?? []}
              displayCurrency={user.defaultCurrency ?? 'USD'}
            />
          )}

          {sections.includes('history') && (
            <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
              <h2 className="text-[16px] font-semibold text-[#171717]">DNS Change History &amp; Snapshots</h2>
              <ul className="mt-3 divide-y divide-[#f0f0f0] text-[13.5px]">
                {historyPage.pageItems.map((h) => (
                  <li key={h.historyId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div>
                      <p className="font-medium text-[#171717]">{h.summary}</p>
                      <p className="text-[12.5px] text-[#525252]">{new Date(h.createdAt).toLocaleString()} · {h.actorEmail} · {h.snapshot.length} records</p>
                    </div>
                    <Button variant="secondary" loading={busy === `restore-${h.historyId}`} onClick={() => void runAction(`restore-${h.historyId}`, async () => { await restoreDnsHistory(domain.domainId, h.historyId); }, 'DNS zone restored.')}>
                      Restore Snapshot
                    </Button>
                  </li>
                ))}
                {bundle.dnsHistory.length === 0 && <li className="py-4 text-[#737373]">No DNS changes recorded yet.</li>}
              </ul>
              <Pagination
                page={historyPage.page}
                pageCount={historyPage.pageCount}
                onPageChange={historyPage.setPage}
                total={historyPage.total}
                from={historyPage.from}
                to={historyPage.to}
                label="snapshots"
              />
            </div>
          )}

          {sections.includes('logs') && (
            <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="inline-flex items-center gap-1.5 rounded-full bg-[#f4f4f5] px-2.5 py-0.5 text-[11.5px] font-medium text-[#525252]">
                    <Lock className="h-3 w-3" />
                    Immutable Append-Only Log (Cannot be edited or deleted)
                  </div>
                  <h2 className="mt-1 text-[16px] font-semibold text-[#171717]">Domain Activity Logs</h2>
                </div>
                <Select value={logCategory} onChange={(e) => setLogCategory(e.target.value as DomainActivityCategory | 'ALL')} className="h-9 rounded-[6px] border border-[#d4d4d4] bg-white px-3 text-[13px]">
                  <option value="ALL">All Categories</option>
                  <option value="NAMESERVERS">Nameservers</option>
                  <option value="DNS_RECORDS">DNS Records</option>
                  <option value="SUBDOMAINS">Subdomains</option>
                  <option value="CHILD_NS">Child Nameservers</option>
                  <option value="REDIRECTS">Redirects</option>
                  <option value="DNSSEC">DNSSEC</option>
                  <option value="OWNERSHIP">Ownership</option>
                  <option value="PRIVACY">Privacy</option>
                  <option value="LOCK">Domain Lock</option>
                  <option value="DNS_RESET">DNS Reset</option>
                  <option value="AUTO_RENEW">Auto-Renew</option>
                  <option value="AUTH_CODE">Auth Code</option>
                  <option value="TRANSFER">Transfers</option>
                  <option value="LIFECYCLE">Delete / Restore</option>
                </Select>
              </div>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full min-w-[680px] text-left text-[13.5px]">
                  <thead>
                    <tr className="border-b border-[#e5e5e5] text-[12px] uppercase text-[#737373]">
                      <th className="py-2 pr-3">Timestamp</th>
                      <th className="py-2 pr-3">Category</th>
                      <th className="py-2 pr-3">User</th>
                      <th className="py-2">Action Summary</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f0f0f0]">
                    {logsPage.pageItems.map((log) => (
                      <tr key={log.logId}>
                        <td className="py-2.5 pr-3 text-[#525252]">{new Date(log.createdAt).toLocaleString()}</td>
                        <td className="py-2.5 pr-3">
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#ecfccb] px-2 py-0.5 text-[11.5px] font-medium text-[#4d7c0f]">
                            <ShieldCheck className="h-3 w-3" />
                            {log.category}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 text-[#525252]">{log.actorEmail}</td>
                        <td className="py-2.5 font-medium text-[#171717]">{log.summary}</td>
                      </tr>
                    ))}
                    {filteredLogs.length === 0 && (
                      <tr><td colSpan={4} className="py-6 text-center text-[#737373]">No activity recorded yet.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              {/* Mobile cards */}
              <div className="space-y-2.5 md:hidden">
                {filteredLogs.length === 0 ? (
                  <p className="py-6 text-center text-[13px] text-[#737373]">No activity recorded yet.</p>
                ) : (
                  logsPage.pageItems.map((log) => (
                    <div key={log.logId} className="rounded-[10px] border border-[#e5e5e5] bg-white p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#ecfccb] px-2 py-0.5 text-[11.5px] font-medium text-[#4d7c0f]">
                          <ShieldCheck className="h-3 w-3" />
                          {log.category}
                        </span>
                        <span className="text-[11.5px] text-[#737373]">{new Date(log.createdAt).toLocaleString()}</span>
                      </div>
                      <p className="mt-2 text-[13px] font-medium text-[#171717]">{log.summary}</p>
                      <p className="mt-1 break-all text-[12px] text-[#737373]">{log.actorEmail}</p>
                    </div>
                  ))
                )}
              </div>
              <Pagination
                page={logsPage.page}
                pageCount={logsPage.pageCount}
                onPageChange={logsPage.setPage}
                total={logsPage.total}
                from={logsPage.from}
                to={logsPage.to}
                label="events"
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}
