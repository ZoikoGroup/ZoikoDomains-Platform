'use client';

import { Select } from '@/components/ui/ListSelect';
import { PageBackButton } from '@/components/ui/PageBackButton';
import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  DNS_RECORD_TYPES,
  type DnsRecordDto,
  type DnsRecordType,
  type DomainActivityCategory,
} from '@zoiko/shared';
import { ClipboardCopy, Lock, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Loader } from '@/components/ui/Loader';
import { Input } from '@/components/ui/Input';
import { buildZonePrompt, copyText } from '@/lib/dns-prompt';
import { DnsTemplatesPanel } from '@/features/dns/DnsTemplatesPanel';
import { ForwardingPanel } from '@/features/forwarding/ForwardingPanel';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import { DomainAddonsPanel } from '@/features/addons/DomainAddonsPanel';
import { listManagedDomains, type ManagedDomainDto } from '@/lib/domain-api';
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

type DnsTab = 'dns' | 'templates' | 'nameservers' | 'subdomains' | 'child_ns' | 'redirects' | 'dnssec' | 'addons' | 'history' | 'logs';

function DnsSecurityInner() {
  const searchParams = useSearchParams();
  const { user, refreshNotifications, notify } = usePortal();

  const [domains, setDomains] = useState<ManagedDomainDto[]>([]);
  const [selectedDomainId, setSelectedDomainId] = useState<string>('');
  const [tab, setTab] = useState<DnsTab>('dns');
  const [tabStack, setTabStack] = useState<DnsTab[]>([]);
  const [bundle, setBundle] = useState<DomainManagementBundleDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  // Forms
  const [nsMode, setNsMode] = useState<'ZOIKO_DEFAULT' | 'CUSTOM'>('ZOIKO_DEFAULT');
  const [nsText, setNsText] = useState('');

  const [defaultNs, setDefaultNs] = useState<string[]>([]);
  useEffect(() => {
    getDefaultNameservers().then(setDefaultNs).catch(() => setDefaultNs([]));
  }, []);
  const [recType, setRecType] = useState<DnsRecordType>('A');
  const [recName, setRecName] = useState('@');
  const [recValue, setRecValue] = useState('');
  const [recTtl, setRecTtl] = useState('3600');
  const [recPriority, setRecPriority] = useState('');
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

  useEffect(() => {
    const rawTab = searchParams.get('tab');
    const requestedTab = (rawTab === 'security' ? 'dnssec' : rawTab) as DnsTab | null;
    if (requestedTab && ['dns', 'templates', 'nameservers', 'subdomains', 'child_ns', 'redirects', 'dnssec', 'addons', 'history', 'logs'].includes(requestedTab)) {
      setTab(requestedTab);
    }
  }, [searchParams]);

  useEffect(() => {
    void listManagedDomains()
      .then((rows) => {
        setDomains(rows);
        const paramDomain = searchParams.get('domainId');
        const initial =
          (paramDomain && rows.some((d) => d.domainId === paramDomain) ? paramDomain : rows[0]?.domainId) ?? '';
        setSelectedDomainId(initial);
        if (!initial) setLoading(false);
      })
      .catch((err) => {
        notify({ type: 'error', message: err instanceof Error ? err.message : 'Unable to load domains' });
        setLoading(false);
      });
  }, [searchParams, notify]);

  const loadBundle = useCallback(async (domainId: string) => {
    if (!domainId) return;
    setLoading(true);
    try {
      const data = await getDomainManagementBundle(domainId);
      setBundle(data);
      // An empty list means the domain uses Zoiko's default nameservers.
      const ns = data.domain.nameservers ?? [];
      setNsMode(ns.length === 0 ? 'ZOIKO_DEFAULT' : 'CUSTOM');
      setNsText(ns.join('\n'));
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
      if (selectedDomainId) await loadBundle(selectedDomainId).catch(() => undefined); // show what is really there now
    } finally {
      setBusy(null);
    }
  }

  if (domains.length === 0 && !loading) {
    return (
      <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-8 text-center">
        <h1 className="text-[20px] font-semibold text-[#171717]">DNS &amp; Security</h1>
        <p className="mt-2 text-[14px] text-[#525252]">Register a domain first to manage DNS records, nameservers, and logs.</p>
      </div>
    );
  }

  const tabs: Array<{ id: DnsTab; label: string }> = [
    { id: 'dns', label: `DNS Records (${bundle?.records.length ?? 0})` },
    { id: 'nameservers', label: 'Nameservers' },
    { id: 'subdomains', label: `Subdomains (${subdomainRecords.length})` },
    { id: 'child_ns', label: 'Child NS' },
    { id: 'templates', label: 'Templates' },
    { id: 'redirects', label: 'Redirects' },
    { id: 'dnssec', label: 'DNSSEC' },
    { id: 'addons', label: 'Add-ons' },
    { id: 'history', label: 'DNS History' },
    { id: 'logs', label: `Activity Logs (${bundle?.activityLogs.length ?? 0})` },
  ];

  const domain = bundle?.domain;

  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-5 px-6 py-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-[26px] font-semibold tracking-[-0.02em] text-[#171717]"><PageBackButton
              show={tabStack.length > 0}
              onBack={() => {
                const prev = tabStack[tabStack.length - 1];
                if (prev) setTab(prev);
                setTabStack((st) => st.slice(0, -1));
              }}
            />DNS &amp; Security</h1>
          <p className="mt-1 text-[14px] text-[#525252]">
            Manage nameservers, DNS zones, subdomains, child NS, redirects, DNSSEC, add-ons, history, and immutable activity logs.
          </p>
        </div>

        <Select
          value={selectedDomainId}
          onChange={(e) => setSelectedDomainId(e.target.value)}
          className="h-10 rounded-[8px] border border-[#d4d4d4] bg-white px-3 text-[14px] font-medium text-[#171717]"
        >
          {domains.map((d) => (
            <option key={d.domainId} value={d.domainId}>
              {d.nameULabel || d.nameALabel}
            </option>
          ))}
        </Select>
      </div>

      <div className="flex flex-wrap gap-1 border-b border-[#e5e5e5]">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              if (t.id === tab) return;
              setTabStack((st) => [...st, tab]);
              setTab(t.id);
            }}
            className={`-mb-px cursor-pointer border-b-2 px-3 py-2 text-[13.5px] font-medium ${
              tab === t.id
                ? 'border-[#84cc16] text-[#171717]'
                : 'border-transparent text-[#737373] hover:text-[#171717]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading || !bundle || !domain ? (
        <Loader />
      ) : (
        <>
          {tab === 'dns' && (
            <div className="space-y-5">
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
                <div className="mt-4 overflow-x-auto">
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
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAction(
                    'add-dns',
                    async () => {
                      await createDnsRecord(domain.domainId, {
                        type: recType,
                        name: recName,
                        value: recValue,
                        ttl: Number(recTtl) || 3600,
                        priority: recPriority ? Number(recPriority) : null,
                      });
                      setRecValue('');
                      setRecPriority('');
                    },
                    'DNS record added.',
                  );
                }}
                className="rounded-[10px] border border-[#e5e5e5] bg-white p-5"
              >
                <h3 className="text-[15px] font-semibold text-[#171717]">Add DNS Record</h3>
                <div className="mt-4 grid gap-4 sm:grid-cols-5">
                  <div>
                    <label className="mb-1 block text-[13px] font-medium text-[#171717]">Type</label>
                    <Select
                      value={recType}
                      onChange={(e) => setRecType(e.target.value as DnsRecordType)}
                      className="h-10 w-full rounded-[6px] border border-[#d4d4d4] bg-white px-3 text-[14px]"
                    >
                      {DNS_RECORD_TYPES.map((t) => (
                        <option key={t} value={t}>{t}</option>
                      ))}
                    </Select>
                  </div>
                  <Input label="Host (@ or sub)" value={recName} onChange={(e) => setRecName(e.target.value)} required />
                  <Input label="Value" value={recValue} onChange={(e) => setRecValue(e.target.value)} required />
                  <Input label="TTL (s)" type="number" min="60" max="86400" value={recTtl} onChange={(e) => setRecTtl(e.target.value)} />
                  <Input label="Priority" type="number" min="0" max="65535" value={recPriority} onChange={(e) => setRecPriority(e.target.value)} />
                </div>
                <div className="mt-4">
                  <Button type="submit" loading={busy === 'add-dns'}>Add Record</Button>
                </div>
              </form>
            </div>
          )}

          {tab === 'nameservers' && (
            <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5 space-y-4">
              <h2 className="text-[16px] font-semibold text-[#171717]">DNS Nameservers</h2>
              <div className="flex flex-wrap gap-4">
                <label className="flex cursor-pointer items-center gap-2 text-[14px]">
                  <input
                    type="radio"
                    checked={nsMode === 'ZOIKO_DEFAULT'}
                    onChange={() => {
                      setNsMode('ZOIKO_DEFAULT');
                      setNsText('');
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
                <ul className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] px-4 py-3 font-[family-name:var(--font-mono)] text-[13.5px] text-[#171717]">
                  {defaultNs.map((ns) => (
                    <li key={ns}>{ns}</li>
                  ))}
                </ul>
              )}
              {nsMode === 'CUSTOM' && (
                <textarea
                  rows={4}
                  value={nsText}
                  onChange={(e) => setNsText(e.target.value)}
                  className="w-full rounded-[6px] border border-[#d4d4d4] p-3 text-[13.5px]"
                />
              )}
              <Button
                loading={busy === 'ns'}
                onClick={() =>
                  void runAction(
                    'ns',
                    async () => {
                      const list = nsText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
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

          {tab === 'subdomains' && (
            <div className="space-y-5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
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
                <h2 className="text-[16px] font-semibold text-[#171717]">Create Subdomain</h2>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Input label={`Prefix (.${domain.nameALabel})`} placeholder="blog" value={subName} onChange={(e) => setSubName(e.target.value)} required />
                  <div>
                    <label className="mb-1 block text-[13px] font-medium text-[#171717]">Type</label>
                    <Select value={subType} onChange={(e) => setSubType(e.target.value as 'A' | 'CNAME')} className="h-10 w-full rounded-[6px] border border-[#d4d4d4] bg-white px-3 text-[14px]">
                      <option value="A">IP Address (A)</option>
                      <option value="CNAME">Hostname (CNAME)</option>
                    </Select>
                  </div>
                  <Input label="Target" value={subValue} onChange={(e) => setSubValue(e.target.value)} required />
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

          {tab === 'child_ns' && (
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
                <h2 className="text-[16px] font-semibold text-[#171717]">Child Nameservers (Glue Records)</h2>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Input label={`Prefix (.${domain.nameALabel})`} value={childPrefix} onChange={(e) => setChildPrefix(e.target.value)} required />
                  <Input label="IP Addresses (comma-separated)" placeholder="1.1.1.1" value={childIps} onChange={(e) => setChildIps(e.target.value)} required />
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

          {tab === 'templates' && (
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

          {tab === 'redirects' && (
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
                <h2 className="text-[16px] font-semibold text-[#171717]">URL Redirects</h2>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Input label="Source Host (@ or sub)" value={redirSource} onChange={(e) => setRedirSource(e.target.value)} required />
                  <Input label="Destination URL" placeholder="https://example.com" value={redirTarget} onChange={(e) => setRedirTarget(e.target.value)} required />
                  <div>
                    <label className="mb-1 block text-[13px] font-medium text-[#171717]">Type</label>
                    <Select value={redirType} onChange={(e) => setRedirType(Number(e.target.value) as 301 | 302)} className="h-10 w-full rounded-[6px] border border-[#d4d4d4] bg-white px-3 text-[14px]">
                      <option value={301}>301 Permanent</option>
                      <option value={302}>302 Temporary</option>
                    </Select>
                  </div>
                </div>
                <label className="flex items-center gap-2 text-[13px] text-[#525252]">
                  <input type="checkbox" checked={redirForwardPath} onChange={(e) => setRedirForwardPath(e.target.checked)} />
                  Forward URL path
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

          {tab === 'dnssec' && (
            <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-[16px] font-semibold text-[#171717]">DNSSEC &amp; DS Keys</h2>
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
                <Input label="Key Tag" type="number" min="1" max="65535" value={dsKeyTag} onChange={(e) => setDsKeyTag(e.target.value)} required />
                <Input label="Algorithm" type="number" min="1" max="255" value={dsAlg} onChange={(e) => setDsAlg(e.target.value)} required />
                <Input label="Digest Type" type="number" min="1" max="255" value={dsDigestType} onChange={(e) => setDsDigestType(e.target.value)} required />
                <Input label="Digest (Hex)" value={dsDigest} onChange={(e) => setDsDigest(e.target.value)} required />
                <div className="sm:col-span-4"><Button type="submit" loading={busy === 'add-ds'}>Add DS Key</Button></div>
              </form>
            </div>
          )}

          {tab === 'addons' && (
            <DomainAddonsPanel
              domainName={domain.nameALabel}
              addons={bundle.addons ?? []}
              displayCurrency={user.defaultCurrency ?? 'USD'}
            />
          )}

          {tab === 'history' && (
            <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
              <h2 className="text-[16px] font-semibold text-[#171717]">DNS Change History &amp; Snapshots</h2>
              <ul className="mt-3 divide-y divide-[#f0f0f0] text-[13.5px]">
                {bundle.dnsHistory.map((h) => (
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
            </div>
          )}

          {tab === 'logs' && (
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
              <div className="overflow-x-auto">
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
                    {filteredLogs.map((log) => (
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
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function DnsSecurityPage() {
  return (
    <PortalShell>
      <Suspense fallback={<p className="text-[14px] text-[#525252]">Loading DNS workspace...</p>}>
        <DnsSecurityInner />
      </Suspense>
    </PortalShell>
  );
}
