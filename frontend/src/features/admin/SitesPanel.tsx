'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { fetchAdminSites, setAdminSiteSuspended, type AdminSite, type AdminSiteStatus } from '@/lib/admin-api';
import { Button } from '@/components/ui/Button';
import { Pagination, usePagination } from '@/components/ui/Pagination';
import { ErrorState } from '@/components/ui/StateViews';

const dateTime = (iso?: string | null) => (iso ? new Date(iso).toLocaleString() : '—');
const fieldClass =
  'h-9 w-full rounded-[6px] border border-[#d4d4d4] bg-white px-3 text-[13.5px] text-[#171717] focus:border-[#65a30d] focus:outline-none';

const STATUS_STYLE: Record<AdminSiteStatus, string> = {
  LIVE: 'bg-[#dcfce7] text-[#166534]',
  DRAFT: 'bg-[#f4f4f5] text-[#525252]',
  SUSPENDED: 'bg-[#fef2f2] text-[#b91c1c]',
};
const STATUS_LABEL: Record<AdminSiteStatus, string> = { LIVE: 'Live', DRAFT: 'Draft (not live)', SUSPENDED: 'Suspended' };

function SiteCard({ site, onChanged, onError }: { site: AdminSite; onChanged: (message: string) => void; onError: (m: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const suspended = site.status === 'SUSPENDED';

  async function submit() {
    setBusy(true);
    onError(null);
    try {
      await setAdminSiteSuspended(site.domainId, !suspended, reason.trim());
      onChanged(suspended ? `${site.domainName} is back online.` : `${site.domainName} was taken offline.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to save the change');
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className={`rounded-[10px] border bg-white p-4 ${suspended ? 'border-[#fca5a5]' : 'border-[#e5e5e5]'}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="break-words font-[family-name:var(--font-mono)] text-[14.5px] font-semibold text-[#171717]">{site.domainName}</p>
          <p className="mt-0.5 text-[12.5px] text-[#737373]">
            {site.ownerEmail ?? 'Unknown owner'} · changed {dateTime(site.updatedAt)}
            {site.publishedAt ? ` · live since ${dateTime(site.publishedAt)}` : ''}
          </p>
        </div>
        <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${STATUS_STYLE[site.status]}`}>{STATUS_LABEL[site.status]}</span>
      </div>

      <p className="mt-2 text-[13px] text-[#404040]">
        <span className="font-medium">{site.siteTitle}</span>
        {site.headline ? ` · ${site.headline}` : ''}
      </p>

      {suspended && (
        <p className="mt-2 rounded-[6px] bg-[#fef2f2] px-3 py-2 text-[12.5px] text-[#7f1d1d]">
          Suspended by {site.suspendedBy ?? 'an admin'} on {dateTime(site.suspendedAt)}: {site.suspendedReason ?? 'no reason recorded'}
        </p>
      )}

      <div className="mt-3 border-t border-[#f0f0f0] pt-3">
        {!open ? (
          <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
            {suspended ? 'Restore website' : 'Suspend website'}
          </Button>
        ) : (
          <div className="space-y-2">
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={suspended ? 'Why it is being restored (kept in the audit log)' : 'Why it is being suspended, e.g. abuse report number (kept in the audit log)'}
              aria-label="Reason"
              maxLength={500}
              className={fieldClass}
            />
            <div className="flex flex-wrap gap-2">
              <Button type="button" loading={busy} loadingText="Saving" disabled={busy || reason.trim().length < 3} onClick={() => void submit()}>
                {suspended ? 'Confirm restore' : 'Confirm suspend'}
              </Button>
              <Button type="button" variant="secondary" disabled={busy} onClick={() => { setOpen(false); setReason(''); }}>
                Cancel
              </Button>
            </div>
            <p className="text-[12px] text-[#737373]">
              {suspended
                ? 'The website is served again right away if it was live. The owner is not sent the reason.'
                : 'The website stops loading right away and the owner cannot publish or delete it. The owner is told it was disabled by Zoiko, never why.'}
            </p>
          </div>
        )}
      </div>
    </li>
  );
}

/** Admin: every customer's starter website, with a suspend button for abuse reports. */
export function SitesPanel({
  onError,
  onNotice,
  refreshTrigger,
}: {
  onError: (message: string | null) => void;
  onNotice: (message: string | null) => void;
  refreshTrigger?: number;
}) {
  const [status, setStatus] = useState<AdminSiteStatus | ''>('');
  const [search, setSearch] = useState('');
  const [sites, setSites] = useState<AdminSite[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sitesPage = usePagination(sites ?? [], 10);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setSites(await fetchAdminSites({ status: status || undefined, q: search }));
      onError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load websites');
      onError(err instanceof Error ? err.message : 'Unable to load websites');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, search, onError]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTrigger, status]);

  return (
    <div className="space-y-4">
      <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-4">
        <h2 className="text-[16px] font-semibold text-[#171717]">Websites</h2>
        <p className="mt-0.5 text-[13px] text-[#525252]">
          Starter websites customers built on their domains. Use Suspend when an abuse report is confirmed. Every change is recorded in the audit log.
        </p>
        <form
          className="mt-3 flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void load();
          }}
        >
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as AdminSiteStatus | '')}
            aria-label="Filter by status"
            className="h-9 rounded-[6px] border border-[#d4d4d4] bg-white px-3 text-[13.5px] text-[#171717]"
          >
            <option value="">All websites</option>
            <option value="LIVE">Live</option>
            <option value="SUSPENDED">Suspended</option>
            <option value="DRAFT">Drafts</option>
          </select>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by domain name"
            aria-label="Search by domain name"
            className={`${fieldClass} max-w-[280px]`}
          />
          <Button type="submit" variant="secondary" loading={loading} loadingText="Loading">
            Search
          </Button>
        </form>
      </div>

      {sites === null ? (
        error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : (
          <p className="text-[13.5px] text-[#737373]">Loading websites…</p>
        )
      ) : sites.length === 0 ? (
        <p className="rounded-[10px] border border-dashed border-[#d4d4d4] bg-white p-6 text-center text-[13.5px] text-[#737373]">No websites found.</p>
      ) : (
        <ul className="space-y-3">
          {sitesPage.pageItems.map((s) => (
            <SiteCard
              key={s.domainId}
              site={s}
              onError={onError}
              onChanged={(message) => {
                onNotice(message);
                void load();
              }}
            />
          ))}
          <Pagination
            page={sitesPage.page}
            pageCount={sitesPage.pageCount}
            onPageChange={sitesPage.setPage}
            total={sitesPage.total}
            from={sitesPage.from}
            to={sitesPage.to}
            label="websites"
          />
        </ul>
      )}
    </div>
  );
}
