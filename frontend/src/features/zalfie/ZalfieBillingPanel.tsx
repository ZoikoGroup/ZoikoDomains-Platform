'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { zalfieApi } from '@/lib/zalfie-api';
import type { ZalfieBillingView, ZalfieChargeDto } from '@/lib/zalfie-types';
import { ZalfieCheckout } from './ZalfieCheckout';
import { describeStatus, money, PLAN_NAME, shortDate } from './status';

const card = 'rounded-[12px] border border-[#e5e5e5] bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.04)]';

const KIND: Record<ZalfieChargeDto['kind'], string> = { PURCHASE: 'New plan', RENEWAL: 'Renewal', CHANGE: 'Plan change' };
const STATUS: Record<ZalfieChargeDto['status'], { label: string; style: string }> = {
  PAID: { label: 'Paid', style: 'bg-[#dcfce7] text-[#166534]' },
  PENDING: { label: 'Waiting', style: 'bg-[#fef3c7] text-[#92400e]' },
  UNKNOWN: { label: 'Checking', style: 'bg-[#fef3c7] text-[#92400e]' },
  FAILED: { label: 'Failed', style: 'bg-[#fef2f2] text-[#b91c1c]' },
  VOID: { label: 'Cancelled', style: 'bg-[#f4f4f5] text-[#525252]' },
  REFUNDED: { label: 'Refunded', style: 'bg-[#e0e7ff] text-[#3730a3]' },
  CHARGEBACK: { label: 'Reversed by bank', style: 'bg-[#fef2f2] text-[#b91c1c]' },
};

/** A site's plan: what it is, when it renews, change or stop it, and every payment with its invoice. */
export function ZalfieBillingPanel({
  domainId,
  domainName,
  notify,
}: {
  domainId: string;
  domainName: string;
  notify: (n: { type: 'success' | 'error' | 'info'; message: string }) => void;
}) {
  const [view, setView] = useState<ZalfieBillingView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checkout, setCheckout] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [busy, setBusy] = useState(false);
  const [salesOpen, setSalesOpen] = useState(false);

  const load = useCallback(() => {
    zalfieApi.billing(domainId).then(setView).catch((e) => setError(e instanceof Error ? e.message : 'Unable to load billing'));
  }, [domainId]);

  useEffect(() => {
    load();
    zalfieApi.catalog().then((c) => setSalesOpen(c.paidEnabled && c.plans.some((p) => p.purchasable))).catch(() => setSalesOpen(false));
  }, [load]);

  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true);
    try {
      await fn();
      notify({ type: 'success', message: ok });
      load();
    } catch (e) {
      notify({ type: 'error', message: e instanceof Error ? e.message : 'Something went wrong' });
    } finally {
      setBusy(false);
      setConfirmCancel(false);
    }
  }

  if (error) return <div role="alert" className="rounded-[8px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-4 py-3 text-[13px] text-[#b91c1c]">{error}</div>;
  if (!view) return <div className="text-[13.5px] text-[#737373]">Loading…</div>;

  const e = view.entitlement;
  const status = describeStatus(e, new Date(), salesOpen);
  const hasPlan = e.state === 'paid' || e.state === 'grace';

  return (
    <div className="space-y-5">
      <section className={card}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-semibold text-[#171717]">{e.plan && hasPlan ? `${PLAN_NAME[e.plan.sku]} (${e.plan.term === 'annual' ? 'yearly' : 'monthly'})` : 'No paid plan'}</h2>
            <p className="mt-0.5 text-[13px] text-[#737373]">{domainName}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {salesOpen && (
              <Button variant="primary" onClick={() => setCheckout(true)}>
                {hasPlan ? 'Change plan' : 'Choose a plan'}
              </Button>
            )}
            {e.state === 'paid' && !e.cancelAtPeriodEnd && (
              <Button variant="secondary" onClick={() => setConfirmCancel(true)}>Cancel plan</Button>
            )}
            {e.state === 'paid' && e.cancelAtPeriodEnd && (
              <Button variant="secondary" loading={busy} onClick={() => void run(() => zalfieApi.resume(domainId), 'Your plan will continue.')}>Keep my plan</Button>
            )}
          </div>
        </div>

        {status && <p className="mt-3 text-[13px] text-[#404040]"><span className="font-medium">{status.title}.</span> {status.message}</p>}

        {hasPlan && view.nextRenewal && !e.cancelAtPeriodEnd && (
          <p className="mt-3 text-[13px] text-[#404040]">
            Next payment: <span className="font-medium">{money(view.nextRenewal.priceMinor, view.nextRenewal.currency)}</span> on {shortDate(view.nextRenewal.at)}, charged to your saved card
            {view.nextRenewal.plan.sku !== e.plan?.sku || view.nextRenewal.plan.term !== e.plan?.term ? ` for ${PLAN_NAME[view.nextRenewal.plan.sku]} (${view.nextRenewal.plan.term})` : ''}.
          </p>
        )}

        {e.pendingChange && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[8px] bg-[#f4f4f5] px-3 py-2 text-[13px]">
            <span>Moving to {PLAN_NAME[e.pendingChange.sku]} ({e.pendingChange.term}) on {e.periodEnd ? shortDate(e.periodEnd) : 'your renewal date'}.</span>
            <button type="button" className="text-[#0a7c78] underline" onClick={() => void run(() => zalfieApi.clearScheduledChange(domainId), 'Change cancelled. You will stay on your current plan.')}>
              Don&apos;t change
            </button>
          </div>
        )}

        {confirmCancel && (
          <div role="alertdialog" className="mt-4 rounded-[10px] border border-[#fde68a] bg-[#fffbeb] p-4 text-[13px] text-[#78350f]">
            <p className="font-medium">Stop this plan at the end of the period?</p>
            <p className="mt-1">Your site stays online until {e.periodEnd ? shortDate(e.periodEnd) : 'then'}. After that it goes offline and visitors see a &quot;Website unavailable&quot; page. Nothing is deleted, and you can download your site for a while afterwards. You can change your mind any time before then.</p>
            <div className="mt-3 flex gap-2">
              <Button variant="secondary" disabled={busy} onClick={() => setConfirmCancel(false)}>Keep my plan</Button>
              <Button variant="primary" loading={busy} loadingText="Stopping" onClick={() => void run(() => zalfieApi.cancel(domainId), 'Your plan will end on the renewal date.')}>
                Stop at end of period
              </Button>
            </div>
          </div>
        )}

        {e.canExport && (
          <p className="mt-3 text-[13px]">
            <a className="inline-flex items-center gap-1.5 text-[#0a7c78] underline" href={zalfieApi.exportUrl(domainId)}>
              <Download className="h-3.5 w-3.5" /> Download my website
            </a>
            {e.state === 'lapsed' && e.exportUntil ? <span className="text-[#737373]"> (available until {shortDate(e.exportUntil)})</span> : null}
          </p>
        )}
      </section>

      <section className={card}>
        <h2 className="text-[15px] font-semibold text-[#171717]">Payments</h2>
        {view.charges.length === 0 ? (
          <p className="mt-2 text-[13px] text-[#737373]">No payments yet.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="text-[12px] text-[#737373]">
                <tr>
                  <th className="py-2 pr-4 font-medium">Date</th>
                  <th className="py-2 pr-4 font-medium">What</th>
                  <th className="py-2 pr-4 font-medium">Amount</th>
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 font-medium">Receipt</th>
                </tr>
              </thead>
              <tbody>
                {view.charges.map((c) => (
                  <tr key={c.chargeId} className="border-t border-[#f0f0f0]">
                    <td className="py-2 pr-4 text-[#404040]">{shortDate(c.paidAt ?? c.createdAt)}</td>
                    <td className="py-2 pr-4 text-[#171717]">{KIND[c.kind]} · {PLAN_NAME[c.planSku]} ({c.term})</td>
                    <td className="py-2 pr-4 text-[#171717]">{money(c.subtotalMinor + c.taxMinor, c.currency)}</td>
                    <td className="py-2 pr-4">
                      <span className={`rounded-full px-2 py-0.5 text-[11.5px] font-medium ${STATUS[c.status].style}`}>{STATUS[c.status].label}</span>
                    </td>
                    <td className="py-2">
                      {c.invoiceNumber ? (
                        <span className="flex flex-wrap gap-3">
                          <a className="text-[#0a7c78] underline" href={zalfieApi.invoiceUrl(c.chargeId)}>{c.invoiceNumber}</a>
                          {(c.status === 'REFUNDED' || c.status === 'CHARGEBACK') && <a className="text-[#0a7c78] underline" href={zalfieApi.invoiceUrl(c.chargeId, 'credit-note')}>Credit note</a>}
                        </span>
                      ) : (
                        <span className="text-[#a3a3a3]">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {checkout && <ZalfieCheckout domainId={domainId} domainName={domainName} onClose={() => setCheckout(false)} onChanged={load} />}
    </div>
  );
}
