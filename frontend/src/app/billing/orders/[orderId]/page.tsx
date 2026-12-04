'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { formatMoneyMinor, type OrderDto } from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import { getOrder, reconcileOperation, type OperationDto } from '@/lib/domain-api';

function OrderDetailContent() {
  const params = useParams<{ orderId: string }>();
  const { refreshNotifications } = usePortal();

  const [order, setOrder] = useState<OrderDto | null>(null);
  const [operation, setOperation] = useState<OperationDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reconciling, setReconciling] = useState(false);

  const loadOrder = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getOrder(params.orderId);
      setOrder(res.order);
      setOperation(res.operation);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load order');
    } finally {
      setLoading(false);
    }
  }, [params.orderId]);

  useEffect(() => {
    void loadOrder();
  }, [loadOrder]);

  async function handleReconcile() {
    if (!operation) return;
    setReconciling(true);
    setError(null);
    try {
      await reconcileOperation(operation.id);
      await Promise.all([loadOrder(), refreshNotifications()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reconciliation check failed');
    } finally {
      setReconciling(false);
    }
  }

  if (loading) {
    return <p className="text-[14px] text-[#525252]">Loading order details</p>;
  }

  if (!order) {
    return (
      <div className="space-y-4">
        <div
          role="alert"
          className="rounded-[10px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-4 py-3 text-[13px] text-[#dc2626]"
        >
          {error ?? 'Order not found'}
        </div>
        <Link href="/billing/orders" className="text-[13px] font-medium text-[#4d7c0f] hover:underline">
          Back to Billing &amp; orders
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[820px] space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#e5e5e5] pb-4">
        <div>
          <Link
            href="/billing/orders"
            className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#525252] hover:text-[#171717]"
          >
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
            Back to Billing &amp; orders
          </Link>
          <h1 className="mt-1.5 font-[family-name:var(--font-mono)] text-[20px] font-semibold text-[#171717]">
            Order · {order.domainName}
          </h1>
          <p className="mt-0.5 font-[family-name:var(--font-mono)] text-[12px] text-[#737373]">
            ID: {order.orderId}
          </p>
        </div>

        <div className="text-right">
          <div className="text-[12px] text-[#737373]">Order total</div>
          <div className="font-[family-name:var(--font-mono)] text-[22px] font-semibold tabular-nums text-[#171717]">
            {formatMoneyMinor(order.totalMinor, order.currency)}
          </div>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-[10px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-4 py-3 text-[13px] text-[#dc2626]"
        >
          {error}
        </div>
      )}

      {/* Independent Payment & Fulfillment States */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6b7280]">
            Payment status
          </div>
          <div className="mt-2 text-[17px] font-semibold text-[#171717]">
            {order.paymentState === 'CAPTURED'
              ? 'Paid · Final sale'
              : order.paymentState === 'VOIDED'
                ? 'Not charged'
                : order.paymentState === 'FAILED'
                  ? 'Declined'
                  : 'Processing'}
          </div>
          <p className="mt-1 text-[12.5px] text-[#525252]">
            {order.paymentState === 'CAPTURED'
              ? 'Payment completed. All domain purchases are final and non-refundable.'
              : order.paymentState === 'VOIDED'
                ? 'Your card was not charged because the domain could not be registered.'
                : 'Payment is on hold while your domain registration finishes.'}
          </p>
        </div>

        <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6b7280]">
            Registration status
          </div>
          <div className="mt-2 text-[17px] font-semibold text-[#171717]">
            {order.fulfillmentState === 'CONFIRMED'
              ? 'Active'
              : order.fulfillmentState === 'FAILED'
                ? 'Unavailable'
                : 'Pending'}
          </div>
          <p className="mt-1 text-[12.5px] text-[#525252]">
            {operation?.reason ??
              (order.fulfillmentState === 'CONFIRMED'
                ? 'Your domain is registered and active.'
                : 'Still confirming with the registry. Please do not place a duplicate order.')}
          </p>
        </div>
      </section>

      <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        <h2 className="border-b border-[#eeeeee] pb-3 text-[15px] font-semibold text-[#171717]">
          Order summary &amp; agreement
        </h2>
        <dl className="mt-4 grid grid-cols-1 gap-4 text-[13px] sm:grid-cols-2">
          <div>
            <dt className="text-[12px] text-[#737373]">Term &amp; auto-renew</dt>
            <dd className="mt-0.5 font-medium text-[#171717]">
              {order.years} {order.years === 1 ? 'year' : 'years'} · Auto-renew{' '}
              {order.autoRenew ? 'on' : 'off'}
            </dd>
          </div>
          <div>
            <dt className="text-[12px] text-[#737373]">Terms accepted</dt>
            <dd className="mt-0.5 font-[family-name:var(--font-mono)] text-[12.5px] text-[#171717]">
              {new Date(order.acceptedAt).toLocaleString()}
            </dd>
          </div>
        </dl>

        <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-[#eeeeee] pt-4">
          {operation?.nextAction === 'RECONCILE' && (
            <Button
              type="button"
              variant="primary"
              loading={reconciling}
              loadingText="Checking status"
              onClick={() => void handleReconcile()}
              className="h-9 px-4 text-[13px]"
            >
              Check status
            </Button>
          )}
          {order.domainId && (
            <Link
              href={`/domains/${order.domainId}`}
              className="inline-flex h-9 items-center rounded-[6px] bg-[#65a30d] px-4 text-[13px] font-medium text-white hover:bg-[#cbe028]"
            >
              Manage {order.domainName}
            </Link>
          )}
        </div>
      </section>
    </div>
  );
}

export default function OrderDetailPage() {
  return (
    <PortalShell>
      <OrderDetailContent />
    </PortalShell>
  );
}
