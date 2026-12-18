'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  RefreshCw,
  Server,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { PortalShell } from '@/features/portal/PortalShell';

type ComponentState = 'operational' | 'degraded' | 'outage';

interface StatusComponent {
  id: string;
  name: string;
  description: string;
  group: 'Core Platform' | 'Domain & DNS Services' | 'Billing & Communications';
  status: ComponentState;
  latencyMs: number | null;
  detail: string;
}

interface StatusPayload {
  overall: ComponentState;
  checkedAt: string;
  uptimeSeconds: number;
  components: StatusComponent[];
  recentChecks: Array<{
    checkedAt: string;
    overall: ComponentState;
    avgLatencyMs: number;
  }>;
  incidents: Array<{
    id: string;
    component: string;
    status: 'degraded' | 'outage';
    message: string;
    detectedAt: string;
  }>;
}

function formatUptime(totalSec: number): string {
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m ${totalSec % 60}s`;
}

function StatusBadge({ status }: { status: ComponentState }) {
  if (status === 'operational') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#ecfccb] px-2.5 py-0.5 text-[12px] font-medium text-[#4d7c0f]">
        <span className="h-1.5 w-1.5 rounded-full bg-[#65a30d]" />
        Operational
      </span>
    );
  }
  if (status === 'degraded') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#fef3c7] px-2.5 py-0.5 text-[12px] font-medium text-[#b45309]">
        <span className="h-1.5 w-1.5 rounded-full bg-[#d97706]" />
        Degraded
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#fef2f2] px-2.5 py-0.5 text-[12px] font-medium text-[#dc2626]">
      <span className="h-1.5 w-1.5 rounded-full bg-[#dc2626]" />
      Outage
    </span>
  );
}

function StatusContent() {
  const [data, setData] = useState<StatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const loadStatus = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    setFetchError(null);
    try {
      const res = await fetch('/api/v1/status', { cache: 'no-store' });
      if (!res.ok) throw new Error(`Status probe returned HTTP ${res.status}`);
      const json = (await res.json()) as StatusPayload;
      setData(json);
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : 'Unable to reach status endpoint');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
    const timer = setInterval(() => void loadStatus(), 30_000);
    return () => clearInterval(timer);
  }, [loadStatus]);

  const groups: Array<StatusComponent['group']> = [
    'Core Platform',
    'Domain & DNS Services',
    'Billing & Communications',
  ];

  const overall = fetchError ? 'outage' : (data?.overall ?? 'operational');

  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-5 px-0 py-5 sm:px-6 sm:py-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-[#171717]">
            Zoiko Domains System Status
          </h1>
          <p className="mt-1 text-[14px] text-[#525252]">
            Live operational telemetry across API, database, registrar, DNS, payments, and email.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          loading={refreshing}
          loadingText="Probing"
          onClick={() => void loadStatus(true)}
          className="h-9 px-3.5 text-[13px]"
        >
          <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
          <span>Refresh</span>
        </Button>
      </div>

      {/* Top Statuspage-Style Overall Banner */}
      <div
        className={`rounded-[12px] border p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] ${
          loading
            ? 'border-[#e5e5e5] bg-white'
            : overall === 'operational'
              ? 'border-[#84cc16]/40 bg-[#181a15] text-white'
              : overall === 'degraded'
                ? 'border-[#f59e0b]/40 bg-[#fffbeb]'
                : 'border-[#ef4444]/40 bg-[#fef2f2]'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            {loading ? (
              <Activity className="h-6 w-6 text-[#525252]" />
            ) : overall === 'operational' ? (
              <CheckCircle2 className="h-6 w-6 text-[#D8EC36]" strokeWidth={2} />
            ) : overall === 'degraded' ? (
              <AlertTriangle className="h-6 w-6 text-[#d97706]" strokeWidth={2} />
            ) : (
              <XCircle className="h-6 w-6 text-[#dc2626]" strokeWidth={2} />
            )}
            <div>
              <div
                className={`text-[18px] font-semibold ${
                  overall === 'operational' && !loading ? 'text-white' : 'text-[#171717]'
                }`}
              >
                {loading
                  ? 'Running live system probes...'
                  : fetchError
                    ? 'Platform API Unreachable'
                    : overall === 'operational'
                      ? 'All Systems Operational'
                      : overall === 'degraded'
                        ? 'Partial System Degradation'
                        : 'Service Disruption Detected'}
              </div>
              <div
                className={`mt-0.5 text-[12.5px] ${
                  overall === 'operational' && !loading ? 'text-[#a3a3a3]' : 'text-[#525252]'
                }`}
              >
                {fetchError
                  ? fetchError
                  : data
                    ? `Last probed ${new Date(data.checkedAt).toLocaleTimeString()} · API uptime ${formatUptime(data.uptimeSeconds)}`
                    : 'Contacting health endpoints'}
              </div>
            </div>
          </div>

          {data && !fetchError && (
            <div className="flex items-center gap-2 font-[family-name:var(--font-mono)] text-[12px]">
              <span
                className={`rounded-full px-3 py-1 font-medium ${
                  overall === 'operational'
                    ? 'bg-[#D8EC36]/15 text-[#D8EC36]'
                    : overall === 'degraded'
                      ? 'bg-[#fef3c7] text-[#b45309]'
                      : 'bg-[#fee2e2] text-[#dc2626]'
                }`}
              >
                {data.components.filter((c) => c.status === 'operational').length}/
                {data.components.length} OPERATIONAL
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Live Check History Strip (real recorded probes) */}
      {data && data.recentChecks.length > 0 && (
        <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[#171717]">
              <Clock className="h-4 w-4 text-[#4d7c0f]" strokeWidth={2} />
              <span>Live Probe History (Recent {data.recentChecks.length} checks)</span>
            </div>
            <span className="font-[family-name:var(--font-mono)] text-[12px] text-[#525252]">
              Latest avg latency: {data.recentChecks[data.recentChecks.length - 1]?.avgLatencyMs ?? 0} ms
            </span>
          </div>
          <div className="mt-3 flex items-end gap-1.5">
            {data.recentChecks.map((check) => (
              <div
                key={check.checkedAt}
                title={`${new Date(check.checkedAt).toLocaleTimeString()} · ${check.overall} · ${check.avgLatencyMs} ms`}
                className={`h-7 flex-1 rounded-[3px] transition-opacity hover:opacity-80 ${
                  check.overall === 'operational'
                    ? 'bg-[#65a30d]'
                    : check.overall === 'degraded'
                      ? 'bg-[#f59e0b]'
                      : 'bg-[#dc2626]'
                }`}
              />
            ))}
          </div>
          <div className="mt-2 flex justify-between text-[11.5px] text-[#737373]">
            <span>{new Date(data.recentChecks[0]!.checkedAt).toLocaleTimeString()}</span>
            <span>Auto-refreshes every 30s</span>
            <span>{new Date(data.recentChecks[data.recentChecks.length - 1]!.checkedAt).toLocaleTimeString()}</span>
          </div>
        </section>
      )}

      {/* Component Groups */}
      {data &&
        groups.map((groupName) => {
          const items = data.components.filter((c) => c.group === groupName);
          if (items.length === 0) return null;
          return (
            <section
              key={groupName}
              className="overflow-hidden rounded-[12px] border border-[#e5e5e5] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
            >
              <div className="flex items-center gap-2 border-b border-[#eeeeee] bg-[#fafafa] px-5 py-3">
                <Server className="h-4 w-4 text-[#525252]" strokeWidth={1.75} />
                <h2 className="text-[14px] font-semibold text-[#171717]">{groupName}</h2>
              </div>
              <div className="divide-y divide-[#eeeeee]">
                {items.map((comp) => (
                  <div
                    key={comp.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"
                  >
                    <div className="min-w-0">
                      <div className="text-[14px] font-medium text-[#171717]">{comp.name}</div>
                      <div className="mt-0.5 text-[12.5px] text-[#737373]">{comp.description}</div>
                      <div className="mt-1 font-[family-name:var(--font-mono)] text-[11.5px] text-[#525252]">
                        {comp.detail}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      {comp.latencyMs !== null && (
                        <span className="font-[family-name:var(--font-mono)] text-[12px] tabular-nums text-[#737373]">
                          {comp.latencyMs} ms
                        </span>
                      )}
                      <StatusBadge status={comp.status} />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          );
        })}

      {/* Past Incidents (real only) */}
      <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        <h2 className="text-[15px] font-semibold text-[#171717]">Recent Incidents</h2>
        {!data || data.incidents.length === 0 ? (
          <p className="mt-2 text-[13px] text-[#737373]">
            No incidents reported during live monitoring. All probed subsystems are operating normally.
          </p>
        ) : (
          <div className="mt-3 divide-y divide-[#eeeeee]">
            {data.incidents.map((inc, idx) => (
              <div key={`${inc.id}-${idx}`} className="py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[13.5px] font-semibold text-[#171717]">
                    {inc.component}
                  </span>
                  <StatusBadge status={inc.status} />
                </div>
                <p className="mt-1 text-[12.5px] text-[#525252]">{inc.message}</p>
                <p className="mt-0.5 font-[family-name:var(--font-mono)] text-[11.5px] text-[#737373]">
                  Detected {new Date(inc.detectedAt).toLocaleString()}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export default function StatusPage() {
  return (
    <PortalShell>
      <StatusContent />
    </PortalShell>
  );
}
