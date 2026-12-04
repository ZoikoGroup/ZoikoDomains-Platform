'use client';

import React from 'react';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';

function AccountContent() {
  const { user } = usePortal();

  return (
    <div className="space-y-5">
      <div className="border-b border-[#e5e5e5] pb-3.5">
        <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-[#171717]">
          Account
        </h1>
        <p className="mt-0.5 text-[13px] text-[#525252]">
          Verified identity, registrant contact details, and two-factor authentication
        </p>
      </div>

      <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eeeeee] pb-4">
          <div>
            <h2 className="text-[16px] font-semibold text-[#171717]">{user.displayName}</h2>
            <p className="font-[family-name:var(--font-mono)] text-[12.5px] text-[#737373]">
              {user.email}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 font-[family-name:var(--font-mono)] text-[12px]">
            <span className="rounded-full bg-[#e8f5f0] px-3 py-1 font-medium text-[#4d7c0f]">
              Email verified
            </span>
            <span className="rounded-full bg-[#f4f4f5] px-3 py-1 text-[#525252]">
              {user.twoFactorEnabled
                ? `2FA enabled (${user.twoFactorMethod ?? 'authenticator'})`
                : '2FA skipped'}
            </span>
          </div>
        </div>

        <dl className="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <dt className="text-[12px] text-[#737373]">Account type</dt>
            <dd className="mt-1 text-[14px] font-medium capitalize text-[#171717]">
              {user.accountType ?? 'Personal'}
              {user.companyName ? ` · ${user.companyName}` : ''}
            </dd>
          </div>
          <div>
            <dt className="text-[12px] text-[#737373]">Tenant ID</dt>
            <dd className="mt-1 font-[family-name:var(--font-mono)] text-[13px] text-[#171717]">
              {user.tenantId}
            </dd>
          </div>
          <div>
            <dt className="text-[12px] text-[#737373]">Country / Phone</dt>
            <dd className="mt-1 font-[family-name:var(--font-mono)] text-[13px] text-[#171717]">
              {user.country ?? 'US'}{user.phone ? ` · ${user.phone}` : ''}
            </dd>
          </div>
          <div className="sm:col-span-2 lg:col-span-3">
            <dt className="text-[12px] text-[#737373]">Billing &amp; registrant address</dt>
            <dd className="mt-1 text-[13px] text-[#171717]">
              {user.addressLine1
                ? `${user.addressLine1}, ${user.city ?? ''}${user.stateRegion ? ` ${user.stateRegion}` : ''} ${user.postalCode ?? ''}`
                : 'On file'}
            </dd>
          </div>
        </dl>
      </section>
    </div>
  );
}

export default function AccountPage() {
  return (
    <PortalShell>
      <AccountContent />
    </PortalShell>
  );
}
