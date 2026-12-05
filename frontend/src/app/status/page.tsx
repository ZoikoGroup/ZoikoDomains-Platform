'use client';

import React, { useEffect, useState } from 'react';
import { Activity, CheckCircle2, XCircle } from 'lucide-react';
import { PortalShell } from '@/features/portal/PortalShell';

function StatusContent() {
  const [status, setStatus] = useState<'checking' | 'ok' | 'down'>('checking');
  const [checkedAt, setCheckedAt] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/v1/health', { cache: 'no-store' })
      .then((res) => {
        if (!active) return;
        setStatus(res.ok ? 'ok' : 'down');
        setCheckedAt(new Date().toLocaleTimeString());
      })
      .catch(() => {
        if (!active) return;
        setStatus('down');
        setCheckedAt(new Date().toLocaleTimeString());
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[24px] font-semibold tracking-[-0.02em] text-[#171717]">
          Service Status
        </h1>
        <p className="mt-1 text-[13.5px] text-[#525252]">
          Live health check for the Zoiko Domains platform API.
        </p>
      </div>

      <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span
              className={`flex h-10 w-10 items-center justify-center rounded-[10px] ${
                status === 'ok'
                  ? 'bg-[#ecfccb] text-[#4d7c0f]'
                  : status === 'down'
                    ? 'bg-[#fef2f2] text-[#dc2626]'
                    : 'bg-[#f4f4f5] text-[#525252]'
              }`}
            >
              {status === 'ok' ? (
                <CheckCircle2 className="h-5 w-5" strokeWidth={2} />
              ) : status === 'down' ? (
                <XCircle className="h-5 w-5" strokeWidth={2} />
              ) : (
                <Activity className="h-5 w-5" strokeWidth={2} />
              )}
            </span>
            <div>
              <div className="text-[15px] font-semibold text-[#171717]">
                {status === 'ok'
                  ? 'Platform API Operational'
                  : status === 'down'
                    ? 'Platform API Unreachable'
                    : 'Checking Platform API...'}
              </div>
              <div className="text-[12.5px] text-[#737373]">
                {checkedAt ? `Last checked at ${checkedAt}` : 'Running live health probe'}
              </div>
            </div>
          </div>
          <span
            className={`rounded-full px-3 py-1 font-[family-name:var(--font-mono)] text-[11.5px] font-medium ${
              status === 'ok'
                ? 'bg-[#ecfccb] text-[#4d7c0f]'
                : status === 'down'
                  ? 'bg-[#fef2f2] text-[#dc2626]'
                  : 'bg-[#f4f4f5] text-[#525252]'
            }`}
          >
            {status === 'ok' ? 'HEALTHY' : status === 'down' ? 'DEGRADED' : 'CHECKING'}
          </span>
        </div>
      </div>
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
