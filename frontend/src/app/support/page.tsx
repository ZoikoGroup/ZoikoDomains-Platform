'use client';

import React from 'react';
import Link from 'next/link';
import { Activity, AlertCircle, Headphones, ShieldAlert } from 'lucide-react';
import { PortalShell } from '@/features/portal/PortalShell';

export default function SupportPage() {
  return (
    <PortalShell>
      <div className="space-y-5">
        <div>
          <h1 className="text-[24px] font-semibold tracking-[-0.02em] text-[#171717]">
            Help &amp; Support
          </h1>
          <p className="mt-1 text-[13.5px] text-[#525252]">
            Get help with domain registrations, renewals, account security, or report domain abuse.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <span className="flex h-9 w-9 items-center justify-center rounded-[8px] bg-[#e8f5f0] text-[#0a7c78]">
              <Headphones className="h-4 w-4" strokeWidth={1.75} />
            </span>
            <h2 className="mt-3 text-[15px] font-semibold text-[#171717]">Customer Support</h2>
            <p className="mt-1 text-[13px] leading-[19px] text-[#525252]">
              For domain, billing, or account questions, contact{' '}
              <span className="font-[family-name:var(--font-mono)] text-[#171717]">
                support@zoikodomains.com
              </span>
              .
            </p>
          </div>

          <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <span className="flex h-9 w-9 items-center justify-center rounded-[8px] bg-[#fef3e2] text-[#9a5b13]">
              <ShieldAlert className="h-4 w-4" strokeWidth={1.75} />
            </span>
            <h2 className="mt-3 text-[15px] font-semibold text-[#171717]">Report Abuse</h2>
            <p className="mt-1 text-[13px] leading-[19px] text-[#525252]">
              Report phishing, malware, or DNS abuse to{' '}
              <span className="font-[family-name:var(--font-mono)] text-[#171717]">
                abuse@zoikodomains.com
              </span>
              .
            </p>
          </div>

          <Link
            href="/status"
            className="rounded-[12px] border border-[#e5e5e5] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors hover:border-[#0a7c78]"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-[8px] bg-[#e8f5f0] text-[#0a7c78]">
              <Activity className="h-4 w-4" strokeWidth={1.75} />
            </span>
            <h2 className="mt-3 text-[15px] font-semibold text-[#171717]">Service Status</h2>
            <p className="mt-1 text-[13px] leading-[19px] text-[#525252]">
              Check live API and platform health before troubleshooting an operation.
            </p>
          </Link>
        </div>

        <div className="flex items-start gap-3 rounded-[12px] border border-[#e5e5e5] bg-white p-4 text-[13px] text-[#525252]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#0a7c78]" strokeWidth={1.75} />
          <p>
            Looking for recent order or operation updates? Check{' '}
            <Link href="/notifications" className="font-medium text-[#0a6662] hover:underline">
              Notifications
            </Link>{' '}
            or{' '}
            <Link href="/billing/orders" className="font-medium text-[#0a6662] hover:underline">
              Billing &amp; Orders
            </Link>
            .
          </p>
        </div>
      </div>
    </PortalShell>
  );
}
