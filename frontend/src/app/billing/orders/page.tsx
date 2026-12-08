'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { formatDisplayMoneyMinor, formatMoneyMinor, type OrderDto } from '@zoiko/shared';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import { Loader } from '@/components/ui/Loader';
import { listOrders } from '@/lib/domain-api';

function OrdersContent() {
  const { user } = usePortal();
  const displayCurrency = user.defaultCurrency ?? 'USD';
  const [orders, setOrders] = useState<OrderDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void listOrders()
      .then((rows) => {
        if (active) setOrders(rows);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load orders');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#e5e5e5] pb-3.5">
        <div>
          <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-[#171717]">
            Billing &amp; orders
          </h1>
          <p className="mt-0.5 text-[13px] text-[#525252]">
            View your domain order history, payment status, and registration status
          </p>
        </div>
        <Link
          href="/domains/search"
          className="inline-flex h-9 items-center rounded-[6px] bg-[#D8EC36] px-4 text-[13px] font-semibold text-[#181a15] transition-colors hover:bg-[#cbe028]"
        >
          New domain order
        </Link>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-[10px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-4 py-3 text-[13px] text-[#dc2626]"
        >
          {error}
        </div>
      )}

      <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        {loading ? (
          <Loader />
        ) : orders.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-[14px] text-[#525252]">No domain orders placed yet.</p>
            <Link
              href="/domains/search"
              className="mt-2 inline-block text-[13px] font-medium text-[#4d7c0f] underline underline-offset-4"
            >
              Search extensions to create a quote
            </Link>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-[#eeeeee] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6b7280]">
                  <th className="py-2.5 pr-4">Domain</th>
                  <th className="py-2.5 pr-4">Term</th>
                  <th className="py-2.5 pr-4">Payment</th>
                  <th className="py-2.5 pr-4">Domain status</th>
                  <th className="py-2.5 pr-4">Total</th>
                  <th className="py-2.5 pr-4">Date</th>
                  <th className="py-2.5 text-right">Details</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => (
                  <tr key={order.orderId} className="border-b border-[#f4f4f5] last:border-0">
                    <td className="py-3 pr-4 font-[family-name:var(--font-mono)] font-medium text-[#171717]">
                      {order.domainName}
                    </td>
                    <td className="py-3 pr-4 text-[#525252]">
                      {order.years} {order.years === 1 ? 'yr' : 'yrs'}
                    </td>
                    <td className="py-3 pr-4">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${
                          order.paymentState === 'CAPTURED'
                            ? 'bg-[#ecfccb] text-[#4d7c0f]'
                            : order.paymentState === 'VOIDED' || order.paymentState === 'FAILED'
                              ? 'bg-[#fef3f2] text-[#dc2626]'
                              : 'bg-[#fef3e2] text-[#9a5b13]'
                        }`}
                      >
                        {order.paymentState === 'CAPTURED'
                          ? 'Paid'
                          : order.paymentState === 'VOIDED'
                            ? 'Not charged'
                            : order.paymentState === 'FAILED'
                              ? 'Declined'
                              : 'Processing'}
                      </span>
                    </td>
                    <td className="py-3 pr-4">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${
                          order.fulfillmentState === 'CONFIRMED'
                            ? 'bg-[#ecfccb] text-[#4d7c0f]'
                            : order.fulfillmentState === 'FAILED'
                              ? 'bg-[#fef3f2] text-[#dc2626]'
                              : 'bg-[#fef3e2] text-[#9a5b13]'
                        }`}
                      >
                        {order.fulfillmentState === 'CONFIRMED'
                          ? 'Active'
                          : order.fulfillmentState === 'FAILED'
                            ? 'Unavailable'
                            : 'Pending'}
                      </span>
                    </td>
                    <td className="py-3 pr-4 font-[family-name:var(--font-mono)] tabular-nums text-[#171717]">
                      {formatDisplayMoneyMinor(order.totalMinor, order.currency, displayCurrency)}
                      {displayCurrency !== 'USD' && order.currency === 'USD' && (
                        <span className="ml-1.5 text-[11.5px] text-[#737373]">
                          ({formatMoneyMinor(order.totalMinor, order.currency)})
                        </span>
                      )}
                    </td>
                    <td className="py-3 pr-4 font-[family-name:var(--font-mono)] text-[12px] text-[#737373]">
                      {new Date(order.createdAt).toLocaleDateString()}
                    </td>
                    <td className="py-3 text-right">
                      <Link
                        href={`/billing/orders/${order.orderId}`}
                        className="inline-flex items-center gap-1 text-[13px] font-medium text-[#4d7c0f] hover:underline"
                      >
                        View
                        <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export default function OrdersPage() {
  return (
    <PortalShell>
      <OrdersContent />
    </PortalShell>
  );
}
