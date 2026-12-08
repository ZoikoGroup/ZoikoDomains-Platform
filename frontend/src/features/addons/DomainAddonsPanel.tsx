'use client';

import React from 'react';
import { formatDisplayMoneyMinor, type OrderAddonDto } from '@zoiko/shared';
import { ZoikoMailComingSoon } from './ZoikoMailComingSoon';

const STATUS_STYLE: Record<string, string> = {
  ACTIVE: 'bg-[#ecfccb] text-[#4d7c0f]',
  PENDING: 'bg-[#fef3e2] text-[#9a5b13]',
  PENDING_VALIDATION: 'bg-[#fef3e2] text-[#9a5b13]',
  FAILED: 'bg-[#fef3f2] text-[#dc2626]',
  CANCELED: 'bg-[#f4f4f5] text-[#525252]',
};

const STATUS_LABEL: Record<string, string> = {
  ACTIVE: 'Active',
  PENDING: 'Processing',
  PENDING_VALIDATION: 'Processing',
  FAILED: 'Failed · not charged',
  CANCELED: 'Canceled · not charged',
};

interface Props {
  domainName: string;
  addons: OrderAddonDto[];
  displayCurrency: string;
}

/** Add-on services for one domain: upcoming services and the add-on order history. */
export function DomainAddonsPanel({ domainName, addons, displayCurrency }: Props) {
  return (
    <div className="space-y-5">
      <section className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
        <h2 className="text-[16px] font-semibold text-[#171717]">Add-on services</h2>
        <p className="mt-1 text-[13px] text-[#525252]">
          WHOIS privacy is free and managed from this domain&rsquo;s settings. More services are on the way.
        </p>
        <div className="mt-4 max-w-[520px]">
          <ZoikoMailComingSoon domainLabel={domainName} />
        </div>
      </section>

      {addons.length > 0 && (
        <section className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
          <h2 className="text-[16px] font-semibold text-[#171717]">Purchased add-ons</h2>
          <ul className="mt-3 divide-y divide-[#f0f0f0] text-[13.5px]">
            {addons.map((a) => (
              <li key={a.orderAddonId} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="font-semibold text-[#171717]">{a.displayName}</p>
                  <p className="text-[12.5px] text-[#525252]">
                    Ordered {new Date(a.createdAt).toLocaleDateString()} ·{' '}
                    {a.retailMinor === 0 ? 'Free' : formatDisplayMoneyMinor(a.retailMinor, a.currency, displayCurrency)}
                  </p>
                  {a.failureReason && a.status !== 'ACTIVE' && (
                    <p className="mt-0.5 text-[12px] text-[#dc2626]">{a.failureReason}</p>
                  )}
                </div>
                <span className={`rounded-full px-2.5 py-0.5 text-[12px] font-medium ${STATUS_STYLE[a.status] ?? STATUS_STYLE.PENDING}`}>
                  {STATUS_LABEL[a.status] ?? a.status}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
