'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Activity, AlertTriangle, Bell, CheckCircle2, RefreshCw } from 'lucide-react';
import {
  fetchAdminMonitoring,
  resolveAdminTrackedError,
  runAdminMonitoringProbe,
  type MonitoringSnapshotDto,
} from '@/lib/admin-api';
import { Pagination, usePagination } from '@/components/ui/Pagination';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/StateViews';

const STATUS_BADGE: Record<'operational' | 'degraded' | 'outage', string> = {
  operational: 'bg-[#ecfccb] text-[#4d7c0f]',
  degraded: 'bg-[#fef3c7] text-[#92400e]',
  outage: 'bg-[#fee2e2] text-[#991b1b]',
};

export function MonitoringPanel({
  onNotice,
  onError,
  refreshTrigger,
}: {
  onNotice: (m: string) => void;
  onError: (m: string) => void;
  refreshTrigger?: number;
}) {
  const [snapshot, setSnapshot] = useState<MonitoringSnapshotDto | null>(null);
  const [probing, setProbing] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setSnapshot(await fetchAdminMonitoring());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load monitoring status');
      onError(err instanceof Error ? err.message : 'Unable to load monitoring status');
    }
  }, [onError]);

  useEffect(() => {
    void load();
  }, [load, refreshTrigger]);

  async function handleRunProbe() {
    setProbing(true);
    try {
      const next = await runAdminMonitoringProbe();
      setSnapshot(next);
      onNotice('Live uptime checks completed.');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to run uptime check');
    } finally {
      setProbing(false);
    }
  }

  async function handleResolve(errorId: string) {
    setResolvingId(errorId);
    try {
      const updated = await resolveAdminTrackedError(errorId);
      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              errors: prev.errors.map((e) => (e.errorId === updated.errorId ? updated : e)),
            }
          : prev,
      );
      onNotice('Error marked resolved.');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to mark error resolved');
    } finally {
      setResolvingId(null);
    }
  }

  const errorsPage = usePagination(snapshot?.errors ?? [], 10);
  const alertsPage = usePagination(snapshot?.alerts ?? [], 10);

  if (!snapshot) {
    return error ? <ErrorState message={error} onRetry={() => void load()} /> : <SkeletonTable rows={5} cols={4} />;
  }

  const unresolvedCount = snapshot.errors.filter((e) => !e.resolved).length;

  return (
    <div className="space-y-6">
      {/* Uptime Overview Header */}
      <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-[#4d7c0f]" />
              <h2 className="text-[16px] font-semibold text-[#171717]">Uptime Monitoring</h2>
              <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase ${STATUS_BADGE[snapshot.overall]}`}>
                {snapshot.overall}
              </span>
            </div>
            <p className="mt-1 text-[12.5px] text-[#737373]">
              Checks API, PostgreSQL database, web storefront, and registrar every {snapshot.config.intervalSeconds}s.
              {snapshot.lastCheckedAt
                ? ` Last checked ${new Date(snapshot.lastCheckedAt).toLocaleString()}.`
                : ' No check recorded yet.'}
            </p>
          </div>
          <button
            type="button"
            disabled={probing}
            onClick={() => void handleRunProbe()}
            className="inline-flex items-center gap-2 rounded-[8px] bg-[#D8EC36] px-3.5 py-2 text-[13px] font-semibold text-[#181a15] hover:bg-[#cbe028] disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${probing ? 'animate-spin' : ''}`} />
            {probing ? 'Checking…' : 'Run Uptime Check'}
          </button>
        </div>

        <div className="mt-3 flex flex-wrap gap-2 text-[12px]">
          <span className="rounded-full bg-[#f4f4f5] px-2.5 py-1 text-[#525252]">
            Alert Webhook: {snapshot.config.webhookConfigured ? 'Configured' : 'Not set (ALERT_WEBHOOK_URL)'}
          </span>
          <span className="rounded-full bg-[#f4f4f5] px-2.5 py-1 text-[#525252]">
            Alert Email: {snapshot.config.alertEmailConfigured ? 'Configured' : 'Not set (ALERT_EMAIL)'}
          </span>
          <span className="rounded-full bg-[#f4f4f5] px-2.5 py-1 text-[#525252]">
            Unresolved Errors: {unresolvedCount}
          </span>
        </div>

        {snapshot.components.length > 0 && (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {snapshot.components.map((c) => (
              <div key={c.id} className="rounded-[10px] border border-[#e5e5e5] bg-[#fafafa] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold text-[#171717]">{c.name}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold uppercase ${STATUS_BADGE[c.status]}`}>
                    {c.status}
                  </span>
                </div>
                <p className="mt-1 text-[12px] text-[#525252]">{c.detail}</p>
                {c.latencyMs !== null && (
                  <p className="mt-1 font-[family-name:var(--font-mono)] text-[11px] text-[#737373]">
                    {c.latencyMs} ms
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Tracked Errors */}
      <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-5">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-[#dc2626]" />
          <h2 className="text-[16px] font-semibold text-[#171717]">
            Tracked Server &amp; Frontend Errors ({snapshot.errors.length})
          </h2>
        </div>

        {snapshot.errors.length === 0 ? (
          <p className="mt-3 text-[13px] text-[#737373]">No unhandled server or browser errors recorded.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-[13px]">
              <thead>
                <tr className="border-b border-[#e5e5e5] text-[11.5px] uppercase tracking-[0.05em] text-[#737373]">
                  <th className="py-2 pr-3">Source</th>
                  <th className="py-2 pr-3">Route</th>
                  <th className="py-2 pr-3">Message</th>
                  <th className="py-2 pr-3">Hits</th>
                  <th className="py-2 pr-3">Last Seen</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0f0f0]">
                {errorsPage.pageItems.map((err) => (
                  <tr key={err.errorId} className={err.resolved ? 'opacity-60' : ''}>
                    <td className="py-2.5 pr-3 font-[family-name:var(--font-mono)] text-[11.5px] uppercase">
                      {err.source}
                    </td>
                    <td className="py-2.5 pr-3 font-[family-name:var(--font-mono)] text-[12px] text-[#171717]">
                      {err.route}
                    </td>
                    <td className="py-2.5 pr-3 text-[#404040]">{err.message}</td>
                    <td className="py-2.5 pr-3 font-[family-name:var(--font-mono)]">{err.count}</td>
                    <td className="py-2.5 pr-3 text-[12px] text-[#737373]">
                      {new Date(err.lastSeenAt).toLocaleString()}
                    </td>
                    <td className="py-2.5 text-right">
                      {err.resolved ? (
                        <span className="inline-flex items-center gap-1 text-[12px] text-[#4d7c0f]">
                          <CheckCircle2 className="h-3.5 w-3.5" /> Resolved
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={resolvingId === err.errorId}
                          onClick={() => void handleResolve(err.errorId)}
                          className="rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1 text-[12px] font-medium hover:bg-[#f4f4f5] disabled:opacity-50 cursor-pointer"
                        >
                          Resolve
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination
              page={errorsPage.page}
              pageCount={errorsPage.pageCount}
              onPageChange={errorsPage.setPage}
              total={errorsPage.total}
              from={errorsPage.from}
              to={errorsPage.to}
              label="errors"
            />
          </div>
        )}
      </div>

      {/* Alert Dispatches */}
      <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-5">
        <div className="flex items-center gap-2">
          <Bell className="h-4 w-4 text-[#4d7c0f]" />
          <h2 className="text-[16px] font-semibold text-[#171717]">
            Recent Alert Dispatches ({snapshot.alerts.length})
          </h2>
        </div>

        {snapshot.alerts.length === 0 ? (
          <p className="mt-3 text-[13px] text-[#737373]">No downtime or error alerts triggered yet.</p>
        ) : (
          <div className="mt-3 divide-y divide-[#f0f0f0]">
            {alertsPage.pageItems.map((a) => (
              <div key={a.alertId} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[13px]">
                <div>
                  <div className="font-medium text-[#171717]">{a.title}</div>
                  <div className="text-[12px] text-[#525252]">{a.detail}</div>
                </div>
                <div className="flex items-center gap-2 text-[11.5px] text-[#737373]">
                  <span className="rounded-full bg-[#f4f4f5] px-2 py-0.5 uppercase">{a.channel}</span>
                  <span>{new Date(a.createdAt).toLocaleString()}</span>
                </div>
              </div>
            ))}
            <Pagination
              page={alertsPage.page}
              pageCount={alertsPage.pageCount}
              onPageChange={alertsPage.setPage}
              total={alertsPage.total}
              from={alertsPage.from}
              to={alertsPage.to}
              label="alerts"
            />
          </div>
        )}
      </div>
    </div>
  );
}
