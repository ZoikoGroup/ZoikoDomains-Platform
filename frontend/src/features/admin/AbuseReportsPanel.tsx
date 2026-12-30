'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ABUSE_CATEGORIES, type AbuseReportDto, type AbuseReportStatus } from '@zoiko/shared';
import { fetchAbuseReports, updateAbuseReport } from '@/lib/admin-api';
import { Pagination, usePagination } from '@/components/ui/Pagination';
import { SkeletonList } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/StateViews';
import { ExportButton } from '@/components/ui/ListControls';
import { downloadCsv } from '@/lib/csv';

const STATUS_STYLE: Record<AbuseReportStatus, string> = {
  OPEN: 'bg-[#fef3c7] text-[#92400e]',
  IN_PROGRESS: 'bg-[#dbeafe] text-[#1e40af]',
  ACTIONED: 'bg-[#dcfce7] text-[#166534]',
  REJECTED: 'bg-[#f4f4f5] text-[#52525b]',
};

/** Abuse desk: public reports, open and law-enforcement ones first. */
export function AbuseReportsPanel({
  onNotice,
  onError,
  refreshTrigger,
}: {
  onNotice: (m: string) => void;
  onError: (m: string) => void;
  refreshTrigger?: number;
}) {
  const [reports, setReports] = useState<AbuseReportDto[] | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (showNotice = false) => {
    setRefreshing(true);
    setError(null);
    try {
      setReports(await fetchAbuseReports());
      if (showNotice) onNotice('Abuse reports refreshed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load abuse reports');
      onError(err instanceof Error ? err.message : 'Unable to load abuse reports');
    } finally {
      setRefreshing(false);
    }
  }, [onError, onNotice]);

  useEffect(() => {
    void load(false);
  }, [load, refreshTrigger]);

  async function setStatus(r: AbuseReportDto, status: AbuseReportStatus) {
    setBusyId(r.reportId);
    try {
      const note = notes[r.reportId];
      const updated = await updateAbuseReport(r.reportId, status, note === undefined ? undefined : note);
      setReports((prev) => prev?.map((x) => (x.reportId === updated.reportId ? updated : x)) ?? null);
      onNotice(`${updated.reference} marked ${status.replace('_', ' ').toLowerCase()}`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to update report');
    } finally {
      setBusyId(null);
    }
  }

  const shown = reports
    ? filter === 'open'
      ? reports.filter((r) => r.status === 'OPEN' || r.status === 'IN_PROGRESS')
      : reports
    : [];
  const shownPage = usePagination(shown, 10);

  if (!reports) return error ? <ErrorState message={error} onRetry={() => void load()} /> : <SkeletonList rows={5} />;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-semibold text-[#171717]">Abuse reports</h2>
          <p className="text-[12.5px] text-[#737373]">
            Submitted from the public form at /abuse. Law enforcement reports must be reviewed within 24 hours.
          </p>
        </div>
        <div className="flex gap-2 text-[12.5px]">
          {(['open', 'all'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`rounded-[8px] border px-3 py-1.5 font-medium transition-colors cursor-pointer ${
                filter === f
                  ? 'border-[#D8EC36] bg-[#D8EC36] text-[#181a15]'
                  : 'border-[#e5e5e5] bg-white text-[#525252] hover:bg-[#f4f4f5]'
              }`}
            >
              {f === 'open' ? 'Needs action' : 'All'}
            </button>
          ))}
          <ExportButton
            onClick={() =>
              downloadCsv(
                `abuse-reports-${new Date().toISOString().slice(0, 10)}`,
                [
                  { header: 'Reference', value: (r: AbuseReportDto) => r.reference },
                  { header: 'Domain', value: (r: AbuseReportDto) => r.domainName },
                  { header: 'Status', value: (r: AbuseReportDto) => r.status },
                  { header: 'Category', value: (r: AbuseReportDto) => ABUSE_CATEGORIES[r.category] },
                  { header: 'Reporter type', value: (r: AbuseReportDto) => r.reporterType },
                  { header: 'Reporter', value: (r: AbuseReportDto) => r.reporterEmail },
                  { header: 'Registered with us', value: (r: AbuseReportDto) => (r.domainManaged ? 'yes' : 'no') },
                  { header: 'Created', value: (r: AbuseReportDto) => r.createdAt },
                ],
                shown,
              )
            }
            disabled={shown.length === 0}
          />
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void load(true)}
            className="rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-1.5 font-medium text-[#171717] transition-colors hover:bg-[#f4f4f5] disabled:opacity-60 cursor-pointer"
          >
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {shown.length === 0 && <p className="text-[13px] text-[#737373]">No reports.</p>}

      {shownPage.pageItems.map((r) => (
        <article key={r.reportId} className="rounded-[12px] border border-[#e5e5e5] bg-white p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-[family-name:var(--font-mono)] text-[14px] font-semibold">{r.domainName}</span>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_STYLE[r.status]}`}>{r.status}</span>
                {r.reporterType === 'law_enforcement' && (
                  <span className="rounded-full bg-[#fee2e2] px-2 py-0.5 text-[11px] font-semibold text-[#991b1b]">Law enforcement · 24h</span>
                )}
                <span className="rounded-full bg-[#f4f4f5] px-2 py-0.5 text-[11px] text-[#52525b]">
                  {r.domainManaged ? 'Registered with us' : 'Not our domain'}
                </span>
              </div>
              <p className="mt-1 text-[12px] text-[#737373]">
                {r.reference} · {ABUSE_CATEGORIES[r.category]} · {new Date(r.createdAt).toLocaleString()} · from{' '}
                <a href={`mailto:${r.reporterEmail}?subject=${encodeURIComponent(`Your abuse report ${r.reference}`)}`} className="underline">
                  {r.reporterName ? `${r.reporterName} <${r.reporterEmail}>` : r.reporterEmail}
                </a>
              </p>
            </div>
          </div>
          <p className="mt-3 whitespace-pre-wrap text-[13px] text-[#404040]">{r.description}</p>
          {r.evidenceUrls.length > 0 && (
            <ul className="mt-2 space-y-0.5">
              {r.evidenceUrls.map((u) => (
                <li key={u} className="break-all font-[family-name:var(--font-mono)] text-[12px] text-[#525252]">
                  {/* Shown as text, not a link: evidence may be malicious. */}
                  {u}
                </li>
              ))}
            </ul>
          )}
          <textarea
            className="mt-3 w-full rounded-[8px] border border-[#d4d4d4] p-2 text-[12.5px]"
            rows={2}
            placeholder="Note (emailed to the reporter when you mark Actioned or Rejected)"
            value={notes[r.reportId] ?? r.adminNote ?? ''}
            onChange={(e) => setNotes((p) => ({ ...p, [r.reportId]: e.target.value }))}
          />
          <div className="mt-2 flex flex-wrap gap-2">
            {(['IN_PROGRESS', 'ACTIONED', 'REJECTED', 'OPEN'] as const)
              .filter((s) => s !== r.status)
              .map((s) => (
                <button
                  key={s}
                  type="button"
                  disabled={busyId === r.reportId}
                  onClick={() => void setStatus(r, s)}
                  className="rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-1.5 text-[12.5px] font-medium hover:bg-[#f4f4f5] disabled:opacity-50"
                >
                  {s === 'IN_PROGRESS' ? 'Start review' : s === 'ACTIONED' ? 'Mark actioned' : s === 'REJECTED' ? 'Reject' : 'Reopen'}
                </button>
              ))}
          </div>
        </article>
      ))}

      <Pagination
        page={shownPage.page}
        pageCount={shownPage.pageCount}
        onPageChange={shownPage.setPage}
        total={shownPage.total}
        from={shownPage.from}
        to={shownPage.to}
        label="reports"
      />
    </section>
  );
}
