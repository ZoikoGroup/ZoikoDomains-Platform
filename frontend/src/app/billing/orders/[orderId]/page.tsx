'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileText,
  Globe,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { formatMoneyMinor, type OrderDto } from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { Loader } from '@/components/ui/Loader';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import {
  getOrder,
  reconcileOperation,
  type InvoiceSellerDto,
  type OperationDto,
  type StripeReceiptDto,
} from '@/lib/domain-api';

/** Tax lines with an amount, labelled like "VAT 20%". */
function taxRows(order: OrderDto): Array<{ label: string; amountMinor: number }> {
  const lines = (order.tax?.lines ?? []).filter((l) => l.amountMinor > 0);
  if (lines.length > 0) {
    return lines.map((l) => ({
      label: `${l.displayName} ${Number(l.percentage)}%${l.state ? ` (${l.state})` : ''}`,
      amountMinor: l.amountMinor,
    }));
  }
  return order.tax ? [{ label: 'Tax', amountMinor: order.taxMinor ?? 0 }] : [];
}

const REVERSE_CHARGE_NOTE = 'Reverse charge: the customer accounts for VAT/GST on this supply.';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatOrderReference(orderId: string, acceptedAt: string): string {
  const date = new Date(acceptedAt);
  const y = Number.isNaN(date.getTime()) ? new Date().getFullYear() : date.getFullYear();
  const m = String((Number.isNaN(date.getTime()) ? new Date().getMonth() : date.getMonth()) + 1).padStart(2, '0');
  const d = String(Number.isNaN(date.getTime()) ? new Date().getDate() : date.getDate()).padStart(2, '0');
  const code = orderId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase() || '00000000';
  return `ZD-${y}${m}${d}-${code}`;
}

function getPaymentLabel(state: OrderDto['paymentState'], held = false): {
  label: string;
  description: string;
  tone: 'success' | 'neutral' | 'danger';
} {
  if (state === 'AUTHORIZED' && held) {
    return {
      label: 'Under review',
      description:
        'We are checking this order before registering the domain. This usually takes up to one business day. Your card has not been charged, and we will update you here.',
      tone: 'neutral',
    };
  }
  if (state === 'CAPTURED') {
    return {
      label: 'Paid',
      description:
        'Payment completed. All domain purchases are final with no cancellations or refunds, even for spelling or typing mistakes.',
      tone: 'success',
    };
  }
  if (state === 'REFUNDED') {
    return {
      label: 'Refunded',
      description:
        'A refund has been processed back to your original payment method. Depending on your bank, it typically appears within 5–10 business days.',
      tone: 'success',
    };
  }
  if (state === 'VOIDED') {
    return {
      label: 'Not charged',
      description: 'Your card was not charged because the domain could not be registered.',
      tone: 'neutral',
    };
  }
  if (state === 'FAILED') {
    return {
      label: 'Declined',
      description: 'Payment authorization was declined.',
      tone: 'danger',
    };
  }
  return {
    label: 'Processing',
    description: 'Payment is on hold while your domain registration finishes.',
    tone: 'neutral',
  };
}

function getFulfillmentLabel(
  state: OrderDto['fulfillmentState'],
  reason?: string | null,
): {
  label: string;
  description: string;
  tone: 'success' | 'neutral' | 'danger';
} {
  if (state === 'CONFIRMED') {
    return {
      label: 'Active',
      description: reason ?? 'Your domain is registered and active.',
      tone: 'success',
    };
  }
  if (state === 'FAILED') {
    return {
      label: 'Unavailable',
      description: reason ?? 'Domain registration could not be completed.',
      tone: 'danger',
    };
  }
  return {
    label: 'Pending',
    description:
      reason ?? 'Still confirming with the registry. Please do not place a duplicate order.',
    tone: 'neutral',
  };
}

function openPrintablePdfReceipt(
  order: OrderDto,
  user: {
    displayName: string;
    email: string;
    customerId?: string | null;
    addressLine1?: string | null;
    city?: string | null;
    stateRegion?: string | null;
    postalCode?: string | null;
    country?: string | null;
    companyName?: string | null;
    taxId?: string | null;
  },
  stripeReceipt?: StripeReceiptDto | null,
  seller?: InvoiceSellerDto | null,
) {
  const win = window.open('', '_blank', 'width=900,height=720');
  if (!win) return;

  const totalFormatted = formatMoneyMinor(order.totalMinor, order.currency);
  const grandTotalFormatted = formatMoneyMinor(order.totalMinor + (order.taxMinor ?? 0), order.currency);
  const customerTaxId = order.tax?.customerTaxId ?? user.taxId ?? null;
  const taxHtml = taxRows(order)
    .map(
      (r) =>
        `<div class="total-row"><span>${escapeHtml(r.label)}</span><span class="mono">${escapeHtml(formatMoneyMinor(r.amountMinor, order.currency))}</span></div>`,
    )
    .join('');
  const orderRef = formatOrderReference(order.orderId, order.acceptedAt);
  const issuedDate = new Date(order.acceptedAt).toLocaleString('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const payment = getPaymentLabel(order.paymentState);
  const addressParts = [
    user.addressLine1,
    [user.city, user.stateRegion, user.postalCode].filter(Boolean).join(' '),
    user.country,
  ].filter(Boolean);

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Zoiko Domains Receipt - ${escapeHtml(order.domainName)}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 36px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #171717;
      background: #ffffff;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .sheet {
      max-width: 740px;
      margin: 0 auto;
      border: 1px solid #e5e5e5;
      border-radius: 12px;
      overflow: hidden;
    }
    .header {
      background: #181a15;
      color: #ffffff;
      padding: 28px 32px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 20px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .mark {
      width: 36px;
      height: 36px;
      border-radius: 8px;
      background: #252820;
      color: #D8EC36;
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: 800;
      font-size: 16px;
      letter-spacing: -0.04em;
    }
    .brand-name {
      font-size: 18px;
      font-weight: 700;
      letter-spacing: -0.02em;
    }
    .brand-sub {
      font-size: 12px;
      color: #a3a3a3;
      margin-top: 2px;
    }
    .badge {
      background: #D8EC36;
      color: #181a15;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      padding: 6px 12px;
      border-radius: 999px;
    }
    .body {
      padding: 28px 32px;
    }
    .meta-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 24px;
      padding-bottom: 24px;
      border-bottom: 1px solid #eeeeee;
    }
    .label {
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #737373;
      margin-bottom: 6px;
    }
    .value {
      font-size: 13.5px;
      line-height: 1.5;
      color: #171717;
    }
    .mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 12.5px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 24px;
    }
    th {
      text-align: left;
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #737373;
      padding: 10px 0;
      border-bottom: 1px solid #e5e5e5;
    }
    th:last-child, td:last-child {
      text-align: right;
    }
    td {
      padding: 14px 0;
      border-bottom: 1px solid #f4f4f5;
      font-size: 13.5px;
      vertical-align: top;
    }
    .item-sub {
      font-size: 12px;
      color: #737373;
      margin-top: 3px;
    }
    .totals {
      margin-top: 20px;
      margin-left: auto;
      width: 280px;
    }
    .total-row {
      display: flex;
      justify-content: space-between;
      font-size: 13px;
      color: #525252;
      padding: 5px 0;
    }
    .total-final {
      display: flex;
      justify-content: space-between;
      font-size: 16px;
      font-weight: 700;
      color: #171717;
      border-top: 1px solid #e5e5e5;
      margin-top: 8px;
      padding-top: 10px;
    }
    .footer {
      background: #fafafa;
      border-top: 1px solid #eeeeee;
      padding: 18px 32px;
      font-size: 11.5px;
      color: #737373;
      line-height: 1.5;
    }
    @media print {
      body { padding: 0; }
      .sheet { border: none; }
    }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      <div class="brand">
        <div class="mark">://</div>
        <div>
          <div class="brand-name">Zoiko Domains</div>
          <div class="brand-sub">Official Order Receipt &amp; Tax Invoice</div>
        </div>
      </div>
      <div class="badge">${escapeHtml(payment.label)}</div>
    </div>

    <div class="body">
      ${seller ? `<div class="value" style="margin-bottom:16px">
        <strong>${escapeHtml(seller.legalName)}</strong><br />
        ${seller.address ? `${escapeHtml(seller.address)}<br />` : ''}
        ${seller.taxIds.map((t) => `<span class="mono">${escapeHtml(t)}</span>`).join('<br />')}
      </div>` : ''}
      <div class="meta-grid">
        <div>
          <div class="label">Billed To</div>
          <div class="value">
            ${user.companyName ? `<strong>${escapeHtml(user.companyName)}</strong><br />` : ''}
            ${customerTaxId ? `Tax ID: <span class="mono">${escapeHtml(customerTaxId)}</span><br />` : ''}
            <strong>${escapeHtml(user.displayName)}</strong><br />
            ${escapeHtml(user.email)}<br />
            ${user.customerId ? `Customer ID: <span class="mono">${escapeHtml(user.customerId)}</span><br />` : ''}
            ${addressParts.length > 0 ? escapeHtml(addressParts.join(', ')) : ''}
          </div>
        </div>
        <div>
          <div class="label">Invoice Details</div>
          <div class="value">
            Order ID: <span class="mono">${escapeHtml(orderRef)}</span><br />
            ${stripeReceipt?.receiptNumber ? `Stripe Receipt: <span class="mono">#${escapeHtml(stripeReceipt.receiptNumber)}</span><br />` : ''}
            ${stripeReceipt?.chargeId ? `Charge ID: <span class="mono">${escapeHtml(stripeReceipt.chargeId)}</span><br />` : order.stripePaymentIntentId ? `Payment Ref: <span class="mono">${escapeHtml(order.stripePaymentIntentId)}</span><br />` : ''}
            ${stripeReceipt?.cardLast4 ? `Card: <span class="mono">${escapeHtml((stripeReceipt.cardBrand ?? 'Card').toUpperCase())} •••• ${escapeHtml(stripeReceipt.cardLast4)}</span><br />` : ''}
            Issued: ${escapeHtml(issuedDate)}<br />
            Currency: ${escapeHtml(order.currency)}
          </div>
        </div>
      </div>

      <table>
        <thead>
          <tr>
            <th>Description</th>
            <th>Term</th>
            <th>Amount</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>
              <strong class="mono">${escapeHtml(order.domainName)}</strong> — Domain Registration
              <div class="item-sub">Auto-renewal: ${order.autoRenew ? 'Enabled' : 'Disabled'}</div>
            </td>
            <td>${order.years} ${order.years === 1 ? 'Year' : 'Years'}</td>
            <td class="mono"><strong>${escapeHtml(totalFormatted)}</strong></td>
          </tr>
          <tr>
            <td>
              <strong>CORE Domain Protection &amp; Privacy</strong>
              <div class="item-sub">Registrar transfer lock, DNSSEC, and WHOIS privacy</div>
            </td>
            <td>Included</td>
            <td class="mono">$0.00</td>
          </tr>
        </tbody>
      </table>

      <div class="totals">
        <div class="total-row">
          <span>Subtotal</span>
          <span class="mono">${escapeHtml(totalFormatted)}</span>
        </div>
        <div class="total-row">
          <span>CORE Security &amp; Privacy</span>
          <span class="mono">$0.00</span>
        </div>
        ${taxHtml}
        <div class="total-final">
          <span>Total Paid</span>
          <span class="mono">${escapeHtml(grandTotalFormatted)}</span>
        </div>
        ${order.tax?.reverseCharge ? `<div class="item-sub" style="margin-top:8px">${escapeHtml(REVERSE_CHARGE_NOTE)}</div>` : ''}
      </div>
    </div>

    <div class="footer">
      Thank you for choosing Zoiko Domains. ${escapeHtml(payment.description)}
      Terms accepted on ${escapeHtml(issuedDate)}.
    </div>
  </div>
  <script>
    window.onload = function() { window.print(); };
  </script>
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
}

function OrderDetailContent() {
  const params = useParams<{ orderId: string }>();
  const { user, refreshNotifications } = usePortal();

  const [order, setOrder] = useState<OrderDto | null>(null);
  const [operation, setOperation] = useState<OperationDto | null>(null);
  const [stripeReceipt, setStripeReceipt] = useState<StripeReceiptDto | null>(null);
  const [seller, setSeller] = useState<InvoiceSellerDto | null>(null);
  const [invoiceMeta, setInvoiceMeta] = useState<{
    invoice: { number: string; issuedAt: string } | null;
    creditNote: { number: string; issuedAt: string } | null;
  }>({ invoice: null, creditNote: null });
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
      setStripeReceipt(res.stripeReceipt ?? null);
      setSeller(res.seller ?? null);
      setInvoiceMeta({ invoice: res.invoice ?? null, creditNote: res.creditNote ?? null });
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
    return <Loader />;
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

  const payment = getPaymentLabel(order.paymentState, order.fraudHold);
  const fulfillment = getFulfillmentLabel(order.fulfillmentState, operation?.reason);
  const totalFormatted = formatMoneyMinor(order.totalMinor, order.currency);
  const grandTotalFormatted = formatMoneyMinor(order.totalMinor + (order.taxMinor ?? 0), order.currency);
  const orderRef = formatOrderReference(order.orderId, order.acceptedAt);
  const issuedFormatted = new Date(order.acceptedAt).toLocaleString('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  return (
    <div className="mx-auto max-w-[920px] space-y-5">
      {/* Refund / Hold-Release Timeline & Latest Update */}
      {(order.paymentState === 'REFUNDED' || order.paymentState === 'VOIDED') && (
        <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 space-y-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#eeeeee] pb-3">
            <div>
              <h2 className="text-[15px] font-semibold text-[#171717]">
                {order.paymentState === 'REFUNDED' ? 'Refund Timeline & Latest Update' : 'Payment Hold Release Timeline'}
              </h2>
              <p className="mt-0.5 text-[12.5px] text-[#525252]">
                {order.paymentState === 'REFUNDED'
                  ? `Latest update: Refund of ${grandTotalFormatted} processed to your original payment method.`
                  : `Latest update: Authorization hold of ${grandTotalFormatted} was released without charging your card.`}
              </p>
            </div>
            <div className="text-right font-[family-name:var(--font-mono)] text-[11.5px] text-[#525252] space-y-0.5">
              <div>
                Ref: <span className="font-semibold text-[#171717]">{orderRef}</span>
              </div>
              {invoiceMeta.creditNote?.number && (
                <div>
                  Credit Note: <span className="font-semibold text-[#171717]">{invoiceMeta.creditNote.number}</span>
                </div>
              )}
              {order.stripePaymentIntentId && (
                <div>
                  Payment ID: <span className="text-[#171717]">{order.stripePaymentIntentId}</span>
                </div>
              )}
            </div>
          </div>

          <ol className="relative ml-2 border-l border-[#e5e5e5] space-y-4 pl-5">
            <li className="relative">
              <span className="absolute -left-[25px] top-1 h-2.5 w-2.5 rounded-full bg-[#181a15]" />
              <div className="text-[13px] font-medium text-[#171717]">Order placed &amp; payment authorized</div>
              <div className="text-[11.5px] font-[family-name:var(--font-mono)] text-[#737373]">
                {issuedFormatted}
              </div>
              <p className="mt-1 text-[12.5px] text-[#525252]">
                Order <span className="font-[family-name:var(--font-mono)]">{orderRef}</span> submitted for{' '}
                <span className="font-[family-name:var(--font-mono)]">{order.domainName}</span> ({order.orderType ?? 'REGISTER'}).
              </p>
            </li>

            <li className="relative">
              <span className="absolute -left-[25px] top-1 h-2.5 w-2.5 rounded-full bg-[#737373]" />
              <div className="text-[13px] font-medium text-[#171717]">Registry / fulfillment update</div>
              <div className="text-[11.5px] font-[family-name:var(--font-mono)] text-[#737373]">
                {new Date(operation?.updatedAt ?? order.updatedAt).toLocaleString('en-US', {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}
              </div>
              <p className="mt-1 text-[12.5px] text-[#525252]">
                {operation?.reason ??
                  (order.paymentState === 'REFUNDED'
                    ? 'The order could not be fulfilled, triggering an automatic refund.'
                    : 'The domain could not be registered, so the payment hold was released.')}
              </p>
            </li>

            <li className="relative">
              <span
                className={`absolute -left-[25px] top-1 h-2.5 w-2.5 rounded-full ${
                  order.paymentState === 'REFUNDED' ? 'bg-[#16a34a]' : 'bg-[#0284c7]'
                }`}
              />
              <div className="text-[13px] font-medium text-[#171717]">
                {order.paymentState === 'REFUNDED' ? 'Refund processed' : 'Authorization hold released'}
              </div>
              <div className="text-[11.5px] font-[family-name:var(--font-mono)] text-[#737373]">
                {new Date(order.updatedAt).toLocaleString('en-US', {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}
              </div>
              <p className="mt-1 text-[12.5px] text-[#525252]">
                {order.paymentState === 'REFUNDED'
                  ? `Refund of ${grandTotalFormatted} has been issued to your original payment method. Funds typically appear on your statement within 5–10 business days.`
                  : `No funds were captured. Any pending ${grandTotalFormatted} hold on your card has been released.`}
              </p>
            </li>
          </ol>
        </section>
      )}

      {/* Top Breadcrumb & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/billing/orders"
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#525252] hover:text-[#171717]"
        >
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
          Back to Billing &amp; orders
        </Link>

        <div className="flex flex-wrap items-center gap-2.5">
          {operation?.nextAction === 'RECONCILE' && (
            <Button
              type="button"
              variant="secondary"
              loading={reconciling}
              loadingText="Checking status"
              onClick={() => void handleReconcile()}
              className="h-9 px-3.5 text-[13px]"
            >
              Check status
            </Button>
          )}
          {stripeReceipt?.receiptUrl && (
            <a
              href={stripeReceipt.receiptUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-9 items-center gap-2 rounded-[8px] border border-[#e5e5e5] bg-white px-4 text-[13px] font-semibold text-[#171717] transition-colors hover:border-[#181a15]"
            >
              <FileText className="h-3.5 w-3.5" strokeWidth={2} />
              <span>Stripe Receipt{stripeReceipt.receiptNumber ? ` #${stripeReceipt.receiptNumber}` : ''}</span>
              <ExternalLink className="h-3 w-3" strokeWidth={2} />
            </a>
          )}
          {invoiceMeta.creditNote && (
            <a
              href={`/api/v1/orders/${encodeURIComponent(order.orderId)}/credit-note.pdf`}
              className="inline-flex h-9 items-center gap-2 rounded-[8px] border border-[#e5e5e5] bg-white px-4 text-[13px] font-medium text-[#171717] hover:bg-[#f4f4f5]"
            >
              <Download className="h-3.5 w-3.5" strokeWidth={2} />
              <span>Credit note {invoiceMeta.creditNote.number}</span>
            </a>
          )}
          {invoiceMeta.invoice && (
            <a
              href={`/api/v1/orders/${encodeURIComponent(order.orderId)}/invoice.pdf`}
              className="inline-flex h-9 items-center gap-2 rounded-[8px] border border-[#181a15] bg-[#181a15] px-4 text-[13px] font-semibold text-[#D8EC36] transition-colors hover:bg-[#2a2d24]"
            >
              <Download className="h-3.5 w-3.5" strokeWidth={2} />
              <span>Invoice {invoiceMeta.invoice.number} (PDF)</span>
            </a>
          )}
          <button
            type="button"
            onClick={() => openPrintablePdfReceipt(order, user, stripeReceipt, seller)}
            className="inline-flex h-9 items-center gap-2 rounded-[8px] border border-[#e5e5e5] bg-white px-4 text-[13px] font-medium text-[#171717] transition-colors hover:bg-[#f4f4f5] cursor-pointer"
          >
            <FileText className="h-3.5 w-3.5" strokeWidth={2} />
            <span>Print receipt</span>
          </button>
          {order.domainId && (
            <Link
              href={`/domains/${order.domainId}`}
              className="inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-[#65a30d] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#4d7c0f]"
            >
              <span>Manage {order.domainName}</span>
              <ExternalLink className="h-3.5 w-3.5" strokeWidth={2} />
            </Link>
          )}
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

      {/* Professional Invoice Sheet */}
      <div className="overflow-hidden rounded-[12px] border border-[#e5e5e5] bg-white shadow-[0_2px_8px_rgba(0,0,0,0.04)]">
        {/* Invoice Header Banner */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#eeeeee] bg-[#181a15] px-6 py-5 text-white">
          <div className="flex items-center gap-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] bg-[#252820] font-[family-name:var(--font-mono)] text-[16px] font-bold tracking-tight text-[#D8EC36]">
              ://
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="font-[family-name:var(--font-mono)] text-[18px] font-semibold text-white">
                  {order.domainName}
                </h1>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                    payment.tone === 'success'
                      ? 'bg-[#D8EC36] text-[#181a15]'
                      : payment.tone === 'danger'
                        ? 'bg-[#dc2626] text-white'
                        : 'bg-[#3f3f46] text-white'
                  }`}
                >
                  {payment.label}
                </span>
              </div>
              <p className="mt-0.5 font-[family-name:var(--font-mono)] text-[12px] text-[#a3a3a3]">
                Order ID: {orderRef}
                {stripeReceipt?.receiptNumber ? ` · Receipt #${stripeReceipt.receiptNumber}` : ''} · Issued {issuedFormatted}
              </p>
            </div>
          </div>

          <div className="text-right">
            <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#a3a3a3]">
              Total Paid
            </div>
            <div className="mt-0.5 font-[family-name:var(--font-mono)] text-[24px] font-semibold tabular-nums text-[#D8EC36]">
              {grandTotalFormatted}
            </div>
          </div>
        </div>

        {/* Status Cards */}
        <div className="grid grid-cols-1 gap-4 border-b border-[#eeeeee] bg-[#fafafa] p-6 sm:grid-cols-2">
          <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#737373]">
                Payment Status
              </span>
              {payment.tone === 'success' ? (
                <CheckCircle2 className="h-4 w-4 text-[#65a30d]" strokeWidth={2} />
              ) : payment.tone === 'danger' ? (
                <XCircle className="h-4 w-4 text-[#dc2626]" strokeWidth={2} />
              ) : (
                <Clock className="h-4 w-4 text-[#d97706]" strokeWidth={2} />
              )}
            </div>
            <div className="mt-1.5 text-[15px] font-semibold text-[#171717]">{payment.label}</div>
            <p className="mt-1 text-[12.5px] leading-[18px] text-[#525252]">
              {payment.description}
            </p>
          </div>

          <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#737373]">
                Registration Status
              </span>
              {fulfillment.tone === 'success' ? (
                <Globe className="h-4 w-4 text-[#65a30d]" strokeWidth={2} />
              ) : fulfillment.tone === 'danger' ? (
                <XCircle className="h-4 w-4 text-[#dc2626]" strokeWidth={2} />
              ) : (
                <Clock className="h-4 w-4 text-[#d97706]" strokeWidth={2} />
              )}
            </div>
            <div className="mt-1.5 text-[15px] font-semibold text-[#171717]">
              {fulfillment.label}
            </div>
            <p className="mt-1 text-[12.5px] leading-[18px] text-[#525252]">
              {fulfillment.description}
            </p>
          </div>
        </div>

        {/* Billed To & Order Metadata */}
        <div className="grid grid-cols-1 gap-6 border-b border-[#eeeeee] p-6 sm:grid-cols-2">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#737373]">
              Billed To
            </div>
            <div className="mt-2 space-y-0.5 text-[13.5px] text-[#171717]">
              <div className="font-semibold">{user.displayName}</div>
              <div className="font-[family-name:var(--font-mono)] text-[12.5px] text-[#525252]">
                {user.email}
              </div>
              {user.customerId && (
                <div className="text-[12.5px] text-[#737373]">
                  Customer ID:{' '}
                  <span className="font-[family-name:var(--font-mono)] text-[#171717]">
                    {user.customerId}
                  </span>
                </div>
              )}
              {user.addressLine1 && (
                <div className="pt-1 text-[12.5px] text-[#525252]">
                  {user.addressLine1}
                  {user.city ? `, ${user.city}` : ''}
                  {user.stateRegion ? ` ${user.stateRegion}` : ''}
                  {user.postalCode ? ` ${user.postalCode}` : ''}
                </div>
              )}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#737373]">
              Order &amp; Agreement
            </div>
            <dl className="mt-2 space-y-1.5 text-[13px]">
              <div className="flex justify-between gap-2">
                <dt className="text-[#737373]">Registration Term</dt>
                <dd className="font-medium text-[#171717]">
                  {order.years} {order.years === 1 ? 'Year' : 'Years'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#737373]">Automatic Renewal</dt>
                <dd className="font-medium text-[#171717]">
                  {order.autoRenew ? 'Enabled' : 'Disabled'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#737373]">Terms Accepted</dt>
                <dd className="font-[family-name:var(--font-mono)] text-[12px] text-[#171717]">
                  {issuedFormatted}
                </dd>
              </div>
              {(stripeReceipt?.receiptNumber || stripeReceipt?.chargeId || order.stripePaymentIntentId) && (
                <div className="flex justify-between gap-2">
                  <dt className="text-[#737373]">
                    {stripeReceipt?.receiptNumber ? 'Stripe Receipt' : 'Stripe Payment Ref'}
                  </dt>
                  <dd className="font-[family-name:var(--font-mono)] text-[12px] text-[#171717]">
                    {stripeReceipt?.receiptNumber
                      ? `#${stripeReceipt.receiptNumber}`
                      : (stripeReceipt?.chargeId ?? order.stripePaymentIntentId)}
                  </dd>
                </div>
              )}
              {stripeReceipt?.cardLast4 && (
                <div className="flex justify-between gap-2">
                  <dt className="text-[#737373]">Payment Method</dt>
                  <dd className="font-[family-name:var(--font-mono)] text-[12px] uppercase text-[#171717]">
                    {stripeReceipt.cardBrand ?? 'Card'} •••• {stripeReceipt.cardLast4}
                  </dd>
                </div>
              )}
            </dl>
          </div>
        </div>

        {/* Itemized Line Items */}
        <div className="p-6">
          <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.06em] text-[#737373]">
            <FileText className="h-3.5 w-3.5 text-[#4d7c0f]" strokeWidth={2} />
            <span>Receipt Summary</span>
          </div>

          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-[13.5px]">
              <thead>
                <tr className="border-b border-[#e5e5e5] text-[11px] font-semibold uppercase tracking-[0.05em] text-[#737373]">
                  <th className="py-2.5 font-semibold">Item</th>
                  <th className="py-2.5 font-semibold">Term</th>
                  <th className="py-2.5 text-right font-semibold">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f4f4f5]">
                <tr>
                  <td className="py-3.5 pr-4">
                    <div className="font-[family-name:var(--font-mono)] font-semibold text-[#171717]">
                      {order.domainName}
                    </div>
                    <div className="text-[12px] text-[#737373]">
                      Domain Registration · Auto-renew {order.autoRenew ? 'on' : 'off'}
                    </div>
                  </td>
                  <td className="py-3.5 pr-4 text-[#525252]">
                    {order.years} {order.years === 1 ? 'Year' : 'Years'}
                  </td>
                  <td className="py-3.5 text-right font-[family-name:var(--font-mono)] font-semibold tabular-nums text-[#171717]">
                    {totalFormatted}
                  </td>
                </tr>
                <tr>
                  <td className="py-3.5 pr-4">
                    <div className="inline-flex items-center gap-1.5 font-medium text-[#171717]">
                      <ShieldCheck className="h-4 w-4 text-[#65a30d]" strokeWidth={2} />
                      <span>CORE Domain Protection &amp; Privacy</span>
                    </div>
                    <div className="text-[12px] text-[#737373]">
                      Registrar transfer lock, DNSSEC, and WHOIS privacy protection
                    </div>
                  </td>
                  <td className="py-3.5 pr-4 text-[#525252]">Included</td>
                  <td className="py-3.5 text-right font-[family-name:var(--font-mono)] font-medium text-[#4d7c0f]">
                    $0.00
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="mt-4 flex justify-end border-t border-[#e5e5e5] pt-4">
            <div className="w-full max-w-[280px] space-y-1.5 text-[13px]">
              <div className="flex justify-between text-[#525252]">
                <span>Subtotal</span>
                <span className="font-[family-name:var(--font-mono)] tabular-nums">
                  {totalFormatted}
                </span>
              </div>
              <div className="flex justify-between text-[#525252]">
                <span>CORE Security &amp; Privacy</span>
                <span className="font-[family-name:var(--font-mono)] text-[#4d7c0f]">$0.00</span>
              </div>
              {taxRows(order).map((r) => (
                <div key={r.label} className="flex justify-between text-[#525252]">
                  <span>{r.label}</span>
                  <span className="font-[family-name:var(--font-mono)] tabular-nums">
                    {formatMoneyMinor(r.amountMinor, order.currency)}
                  </span>
                </div>
              ))}
              <div className="flex justify-between border-t border-[#eeeeee] pt-2 text-[15px] font-semibold text-[#171717]">
                <span>Total Paid</span>
                <span className="font-[family-name:var(--font-mono)] tabular-nums text-[#4d7c0f]">
                  {grandTotalFormatted}
                </span>
              </div>
              {order.tax?.customerTaxId && (
                <div className="text-[11.5px] text-[#737373]">Customer tax ID: {order.tax.customerTaxId}</div>
              )}
              {order.tax?.reverseCharge && <div className="text-[11.5px] text-[#737373]">{REVERSE_CHARGE_NOTE}</div>}
            </div>
          </div>
        </div>
      </div>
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
