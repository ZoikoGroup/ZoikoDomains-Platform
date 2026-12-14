'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ChevronRight,
  Forward,
  Globe,
  Link2,
  Mail,
  Send,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Loader } from '@/components/ui/Loader';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import { listManagedDomains, type ManagedDomainDto } from '@/lib/domain-api';
import {
  createDnsRecord,
  deleteDnsRecord,
  deleteDomainRedirect,
  getDomainManagementBundle,
  upsertDomainRedirect,
  withReplaceConfirmation,
  type DomainManagementBundleDto,
} from '@/lib/domain-dns-api';

type ConnectionsTab = 'website' | 'email' | 'domain-forwarding' | 'email-forwarding';

function parseConnectionsTab(value: string | null): ConnectionsTab {
  if (
    value === 'email' ||
    value === 'domain-forwarding' ||
    value === 'email-forwarding'
  ) {
    return value;
  }
  return 'website';
}

function ConnectionsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const activeTab = parseConnectionsTab(searchParams.get('tab'));

  const { notify } = usePortal();

  const [domains, setDomains] = useState<ManagedDomainDto[]>([]);
  const [selectedDomainId, setSelectedDomainId] = useState<string>('');
  const [bundle, setBundle] = useState<DomainManagementBundleDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [bundleLoading, setBundleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Domain forwarding form
  const [sourceHost, setSourceHost] = useState('@');
  const [targetUrl, setTargetUrl] = useState('');
  const [redirectType, setRedirectType] = useState<301 | 302>(301);
  const [redirectBusy, setRedirectBusy] = useState(false);

  // Email forwarding / MX form
  const [mailServer, setMailServer] = useState('');
  const [mailPriority, setMailPriority] = useState('10');
  const [mailBusy, setMailBusy] = useState(false);

  useEffect(() => {
    let active = true;
    listManagedDomains()
      .then((rows) => {
        if (!active) return;
        setDomains(rows);
        if (rows[0]) setSelectedDomainId(rows[0].domainId);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load domains');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const loadBundle = useCallback(async (domainId: string) => {
    if (!domainId) {
      setBundle(null);
      return;
    }
    setBundleLoading(true);
    try {
      const data = await getDomainManagementBundle(domainId);
      setBundle(data);
    } catch (err) {
      notify({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to load domain settings',
      });
    } finally {
      setBundleLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    if (
      (activeTab === 'domain-forwarding' || activeTab === 'email-forwarding') &&
      selectedDomainId
    ) {
      void loadBundle(selectedDomainId);
    }
  }, [activeTab, selectedDomainId, loadBundle]);

  function selectTab(tab: ConnectionsTab) {
    router.replace(tab === 'website' ? '/connections' : `/connections?tab=${tab}`, {
      scroll: false,
    });
  }

  async function handleSaveRedirect(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedDomainId) return;
    setRedirectBusy(true);
    try {
      const saved = await withReplaceConfirmation((replaceExisting) =>
        upsertDomainRedirect(selectedDomainId, {
          sourceHost: sourceHost.trim() || '@',
          targetUrl: targetUrl.trim(),
          redirectType,
          forwardPath: true,
          replaceExisting,
        }),
      );
      if (!saved) {
        notify({ type: 'info', message: 'Forward not saved. The existing record was kept.' });
        return;
      }
      setTargetUrl('');
      notify({ type: 'success', message: 'Domain forward rule saved.' });
      await loadBundle(selectedDomainId);
    } catch (err) {
      notify({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to save domain forward',
      });
    } finally {
      setRedirectBusy(false);
    }
  }

  async function handleDeleteRedirect(redirectId: string) {
    if (!selectedDomainId) return;
    try {
      await deleteDomainRedirect(selectedDomainId, redirectId);
      notify({ type: 'success', message: 'Domain forward removed.' });
      await loadBundle(selectedDomainId);
    } catch (err) {
      notify({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to remove domain forward',
      });
    }
  }

  async function handleAddMxRecord(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedDomainId) return;
    setMailBusy(true);
    try {
      await createDnsRecord(selectedDomainId, {
        type: 'MX',
        name: '@',
        value: mailServer.trim(),
        ttl: 3600,
        priority: Number(mailPriority) || 10,
      });
      setMailServer('');
      notify({ type: 'success', message: 'Email routing MX record added.' });
      await loadBundle(selectedDomainId);
    } catch (err) {
      notify({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to add MX record',
      });
    } finally {
      setMailBusy(false);
    }
  }

  async function handleDeleteMx(recordId: string) {
    if (!selectedDomainId) return;
    try {
      await deleteDnsRecord(selectedDomainId, recordId);
      notify({ type: 'success', message: 'MX record deleted.' });
      await loadBundle(selectedDomainId);
    } catch (err) {
      notify({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to delete MX record',
      });
    }
  }

  const mxRecords = (bundle?.records ?? []).filter((r) => r.type === 'MX');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-[#171717]">
            Connections
          </h1>
          <p className="mt-0.5 text-[13px] text-[#525252]">
            Connect domains to websites or email hosts and manage domain and email forwarding rules.
          </p>
        </div>

        {(activeTab === 'domain-forwarding' || activeTab === 'email-forwarding') &&
          domains.length > 0 && (
            <select
              aria-label="Select domain"
              value={selectedDomainId}
              onChange={(e) => setSelectedDomainId(e.target.value)}
              className="h-9 rounded-[8px] border border-[#d4d4d4] bg-white px-3 text-[13px] font-medium text-[#171717]"
            >
              {domains.map((d) => (
                <option key={d.domainId} value={d.domainId}>
                  {d.nameULabel || d.nameALabel}
                </option>
              ))}
            </select>
          )}
      </div>

      {/* Sub-navigation Tabs */}
      <nav aria-label="Websites and Email sections" className="border-b border-[#e5e5e5]">
        <div className="-mb-px flex flex-wrap gap-2">
          {[
            { id: 'website' as const, label: 'Connect a Website', icon: Globe },
            { id: 'email' as const, label: 'Use Another Email Provider', icon: Mail },
            { id: 'domain-forwarding' as const, label: 'Domain Forwarding', icon: Forward },
            { id: 'email-forwarding' as const, label: 'Email Forwarding', icon: Send },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => selectTab(tab.id)}
                className={`inline-flex items-center gap-2 border-b-2 px-3 py-2.5 text-[13.5px] font-medium transition-colors cursor-pointer ${
                  isActive
                    ? 'border-[#181a15] text-[#171717]'
                    : 'border-transparent text-[#737373] hover:border-[#d4d4d8] hover:text-[#171717]'
                }`}
              >
                <Icon
                  className={`h-4 w-4 ${isActive ? 'text-[#4d7c0f]' : 'text-[#737373]'}`}
                  strokeWidth={1.9}
                />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {error && (
        <div
          role="alert"
          className="rounded-[10px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-4 py-3 text-[13px] text-[#dc2626]"
        >
          {error}
        </div>
      )}

      {(activeTab === 'website' || activeTab === 'email') && (
        <div className="rounded-[12px] border border-[#e5e5e5] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex items-center gap-2 border-b border-[#eeeeee] px-5 py-3.5">
            <Link2 className="h-4 w-4 text-[#4d7c0f]" strokeWidth={2} />
            <h2 className="text-[15px] font-semibold text-[#171717]">
              {activeTab === 'website'
                ? `Connect a Domain to Your Website (${domains.length})`
                : `Connect a Domain to Your Email Host (${domains.length})`}
            </h2>
          </div>

          {loading ? (
            <Loader />
          ) : domains.length === 0 ? (
            <div className="px-5 py-10 text-center">
              <p className="text-[13.5px] font-medium text-[#171717]">No domains registered yet.</p>
              <Link
                href="/domains/search"
                className="mt-3 inline-flex items-center gap-1.5 rounded-[8px] bg-[#D8EC36] px-4 py-2 text-[13px] font-semibold text-[#181a15] hover:bg-[#cbe028]"
              >
                Find a Domain
              </Link>
            </div>
          ) : (
            <div className="divide-y divide-[#f4f4f5]">
              {domains.map((d) => (
                <div key={d.domainId} className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5">
                  <div className="flex items-center gap-3">
                    {activeTab === 'website' ? (
                      <Globe className="h-4 w-4 text-[#4d7c0f]" strokeWidth={1.75} />
                    ) : (
                      <Mail className="h-4 w-4 text-[#4d7c0f]" strokeWidth={1.75} />
                    )}
                    <div>
                      <div className="font-[family-name:var(--font-mono)] text-[14px] font-semibold text-[#171717]">
                        {d.nameULabel || d.nameALabel}
                      </div>
                      <div className="text-[12px] text-[#737373]">
                        {activeTab === 'website'
                          ? 'Point A / CNAME records to your web host or Vercel / Cloud server'
                          : 'Configure MX, SPF, and DKIM DNS records for your mail provider'}
                      </div>
                    </div>
                  </div>
                  <Link
                    href={`/dns-security?domainId=${d.domainId}`}
                    className="inline-flex items-center gap-1 rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-1.5 text-[12px] font-medium text-[#171717] hover:border-[#65a30d] hover:text-[#4d7c0f]"
                  >
                    <span>Configure DNS</span>
                    <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} />
                  </Link>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'domain-forwarding' && (
        <div className="space-y-5">
          {loading || bundleLoading ? (
            <Loader />
          ) : domains.length === 0 ? (
            <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-10 text-center">
              <p className="text-[14px] text-[#525252]">Register a domain first to configure forwarding.</p>
            </div>
          ) : (
            <>
              <form
                onSubmit={handleSaveRedirect}
                className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 space-y-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
              >
                <div className="border-b border-[#eeeeee] pb-3">
                  <h2 className="text-[16px] font-semibold text-[#171717]">Add Domain Forward</h2>
                  <p className="mt-0.5 text-[12.5px] text-[#737373]">
                    Redirect visitors from your root domain (`@`) or a subdomain to another website URL.
                  </p>
                </div>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Input
                    label="Source host (@ or sub)"
                    value={sourceHost}
                    onChange={(e) => setSourceHost(e.target.value)}
                    placeholder="@"
                    required
                  />
                  <Input
                    label="Destination URL"
                    value={targetUrl}
                    onChange={(e) => setTargetUrl(e.target.value)}
                    placeholder="https://example.com"
                    required
                  />
                  <div>
                    <label className="mb-1.5 block text-[13px] font-medium text-[#171717]">
                      Redirect Type
                    </label>
                    <select
                      value={redirectType}
                      onChange={(e) => setRedirectType(Number(e.target.value) === 302 ? 302 : 301)}
                      className="h-10 w-full rounded-[8px] border border-[#d4d4d4] bg-white px-3 text-[13.5px] text-[#171717]"
                    >
                      <option value={301}>301 Permanent Redirect</option>
                      <option value={302}>302 Temporary Redirect</option>
                    </select>
                  </div>
                </div>
                <Button type="submit" loading={redirectBusy} loadingText="Saving">
                  Save Domain Forward
                </Button>
              </form>

              <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                <h2 className="border-b border-[#eeeeee] pb-3 text-[15px] font-semibold text-[#171717]">
                  Active Forwarding Rules ({bundle?.redirects.length ?? 0})
                </h2>
                {!bundle || bundle.redirects.length === 0 ? (
                  <p className="py-6 text-[13.5px] text-[#737373]">
                    No domain forwarding rules configured for this domain yet.
                  </p>
                ) : (
                  <div className="mt-3 divide-y divide-[#f4f4f5]">
                    {bundle.redirects.map((rule) => (
                      <div key={rule.redirectId} className="flex items-center justify-between gap-4 py-3">
                        <div>
                          <div className="font-[family-name:var(--font-mono)] text-[13.5px] font-semibold text-[#171717]">
                            {rule.sourceHost} → {rule.targetUrl}
                          </div>
                          <div className="text-[12px] text-[#737373]">HTTP {rule.redirectType}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDeleteRedirect(rule.redirectId)}
                          className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#dc2626] hover:underline cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      )}

      {activeTab === 'email-forwarding' && (
        <div className="space-y-5">
          {loading || bundleLoading ? (
            <Loader />
          ) : domains.length === 0 ? (
            <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-10 text-center">
              <p className="text-[14px] text-[#525252]">Register a domain first to configure email routing.</p>
            </div>
          ) : (
            <>
              <form
                onSubmit={handleAddMxRecord}
                className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 space-y-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
              >
                <div className="border-b border-[#eeeeee] pb-3">
                  <h2 className="text-[16px] font-semibold text-[#171717]">Configure Mail Routing (MX)</h2>
                  <p className="mt-0.5 text-[12.5px] text-[#737373]">
                    Route incoming domain email to your forwarding server or mail provider.
                  </p>
                </div>
                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <Input
                      label="Mail Server Hostname"
                      value={mailServer}
                      onChange={(e) => setMailServer(e.target.value)}
                      placeholder="mx1.zoikomail.com"
                      required
                    />
                  </div>
                  <Input
                    label="Priority"
                    type="number"
                    min={0}
                    max={65535}
                    value={mailPriority}
                    onChange={(e) => setMailPriority(e.target.value)}
                    required
                  />
                </div>
                <Button type="submit" loading={mailBusy} loadingText="Saving">
                  Add MX Record
                </Button>
              </form>

              <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                <h2 className="border-b border-[#eeeeee] pb-3 text-[15px] font-semibold text-[#171717]">
                  Active MX Records ({mxRecords.length})
                </h2>
                {mxRecords.length === 0 ? (
                  <p className="py-6 text-[13.5px] text-[#737373]">
                    No MX routing records configured for this domain yet.
                  </p>
                ) : (
                  <div className="mt-3 divide-y divide-[#f4f4f5]">
                    {mxRecords.map((rec) => (
                      <div key={rec.recordId} className="flex items-center justify-between gap-4 py-3">
                        <div>
                          <div className="font-[family-name:var(--font-mono)] text-[13.5px] font-semibold text-[#171717]">
                            {rec.value}
                          </div>
                          <div className="text-[12px] text-[#737373]">
                            Host: {rec.name} · Priority: {rec.priority ?? 10} · TTL: {rec.ttl}s
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDeleteMx(rec.recordId)}
                          className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#dc2626] hover:underline cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default function ConnectionsPage() {
  return (
    <PortalShell>
      <Suspense fallback={<Loader />}>
        <ConnectionsContent />
      </Suspense>
    </PortalShell>
  );
}
