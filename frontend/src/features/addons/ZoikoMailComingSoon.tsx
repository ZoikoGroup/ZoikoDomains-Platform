'use client';

import { Select } from '@/components/ui/ListSelect';
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, Mail } from 'lucide-react';
import { formatDisplayMoneyMinor, formatMoneyMinor, type MailPlanDto } from '@zoiko/shared';
import { getCartEmail, setCartEmail, subscribeCart, type CartEmailSelection } from '@/lib/cart-store';
import { mailApi } from '@/lib/mail-api';

let plansCache: Promise<MailPlanDto[]> | null = null;
export const loadMailPlans = () => (plansCache ??= mailApi.plans().catch(() => []));

let hasPlanCache: Promise<boolean> | null = null;
/** Whether the workspace already has an email plan (extra mailboxes are then added on the Email page). */
const loadHasPlan = () =>
  (hasPlanCache ??= mailApi
    .billing()
    .then((b) => Boolean(b.subscription))
    .catch(() => false));

function useCartEmail(): CartEmailSelection | null {
  const [sel, setSel] = useState<CartEmailSelection | null>(null);
  useEffect(() => {
    setSel(getCartEmail());
    return subscribeCart(() => setSel(getCartEmail()));
  }, []);
  return sel;
}

/**
 * Zoiko Mail with domain add-ons. In the cart (`selectable`) the customer can add mailboxes to
 * the same checkout; elsewhere it shows the starting price and links to the Email page.
 */
export function ZoikoMailComingSoon({
  domainLabel,
  compact = false,
  selectable = false,
}: {
  domainLabel?: string;
  compact?: boolean;
  selectable?: boolean;
}) {
  const [plans, setPlans] = useState<MailPlanDto[]>([]);
  const [hasPlan, setHasPlan] = useState(false);
  const selection = useCartEmail();

  useEffect(() => {
    let live = true;
    void loadMailPlans().then((p) => live && setPlans(p));
    if (selectable) void loadHasPlan().then((h) => live && setHasPlan(h));
    return () => {
      live = false;
    };
  }, [selectable]);

  const cheapest = [...plans].sort((a, b) => a.priceMonthMinor - b.priceMonthMinor)[0];
  const from = cheapest ? `${formatMoneyMinor(cheapest.priceMonthMinor, cheapest.currency)}/mailbox/month` : null;
  const domain = domainLabel?.toLowerCase() ?? '';
  const mine = selection && selection.domainName.toLowerCase() === domain ? selection : null;
  const elsewhere = selection && !mine ? selection.domainName : null;
  const canSelect = selectable && Boolean(domain) && plans.length > 0 && !hasPlan;
  const plan = plans.find((p) => p.code === (mine?.planCode ?? cheapest?.code));

  function toggle(next: boolean) {
    if (!next) return setCartEmail(mine ? null : selection);
    if (!cheapest) return;
    setCartEmail({ domainName: domain, planCode: cheapest.code, seats: 1, interval: 'YEAR' });
  }

  const priceLine =
    mine && plan
      ? `${mine.seats} × ${formatMoneyMinor(mine.interval === 'YEAR' ? plan.priceYearMinor : plan.priceMonthMinor, plan.currency)} / ${
          mine.interval === 'YEAR' ? 'year' : 'month'
        } = ${formatMoneyMinor((mine.interval === 'YEAR' ? plan.priceYearMinor : plan.priceMonthMinor) * mine.seats, plan.currency)} + tax`
      : null;

  return (
    <div
      className={`rounded-[10px] border ${mine ? 'border-[#65a30d] bg-[#f7fee7]' : 'border-[#e5e5e5] bg-white'} ${compact ? 'p-3' : 'p-4'}`}
    >
      <div className="flex items-start gap-3">
        {canSelect ? (
          <label className="relative mt-0.5 flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center">
            <input
              type="checkbox"
              className="peer sr-only"
              checked={Boolean(mine)}
              onChange={(e) => toggle(e.target.checked)}
              aria-label={`Add Zoiko Mail for ${domainLabel}`}
            />
            <span className="flex h-4 w-4 items-center justify-center rounded-[4px] border border-[#d4d4d4] bg-white peer-checked:border-[#65a30d] peer-checked:bg-[#65a30d] peer-focus-visible:ring-2 peer-focus-visible:ring-[#65a30d]/40">
              {mine && <Check className="h-3 w-3 text-white" strokeWidth={2.25} />}
            </span>
          </label>
        ) : (
          <Mail className="mt-0.5 h-4 w-4 shrink-0 text-[#4d7c0f]" strokeWidth={1.75} />
        )}
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5 text-[13px] font-semibold text-[#171717]">
            {canSelect && <Mail className="h-3.5 w-3.5 shrink-0 text-[#4d7c0f]" strokeWidth={1.75} />}
            Zoiko Mail
            {from && <span className="rounded-full bg-[#ecfccb] px-2 py-0.5 text-[10.5px] font-medium text-[#3f6212]">from {from}</span>}
          </span>
          <span className="mt-0.5 block text-[11.5px] leading-[16px] text-[#525252]">
            Professional email at your own domain{domainLabel ? ` (you@${domainLabel})` : ''}.{' '}
            {selectable && hasPlan ? (
              <>
                You already have email.{' '}
                <Link href="/email?tab=billing" className="font-medium text-[#4d7c0f] hover:underline">
                  Add mailboxes
                </Link>
              </>
            ) : canSelect ? (
              elsewhere ? `Email is in this order for ${elsewhere}; tick to use it for this domain instead.` : 'Bought in this checkout with the same card.'
            ) : (
              <Link href={compact ? '/email?tab=billing' : '/email'} className="font-medium text-[#4d7c0f] hover:underline">
                {compact ? 'See email plans' : 'Set up email'}
              </Link>
            )}
          </span>

          {mine && plan && (
            <span className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-[#404040]">
              <label className="flex items-center gap-1">
                Mailboxes
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={mine.seats}
                  onChange={(e) => setCartEmail({ ...mine, seats: Math.max(1, Math.min(500, Math.round(Number(e.target.value) || 1))) })}
                  className="h-7 w-16 rounded-[6px] border border-[#d4d4d4] bg-white px-2 text-[12.5px]"
                />
              </label>
              <Select
                value={mine.interval}
                onChange={(e) => setCartEmail({ ...mine, interval: e.target.value as 'MONTH' | 'YEAR' })}
                className="h-7 rounded-[6px] border border-[#d4d4d4] bg-white px-2 text-[12.5px]"
                aria-label="Billing period"
              >
                <option value="YEAR">Yearly</option>
                <option value="MONTH">Monthly</option>
              </Select>
              {plans.length > 1 && (
                <Select
                  value={mine.planCode}
                  onChange={(e) => setCartEmail({ ...mine, planCode: e.target.value })}
                  className="h-7 rounded-[6px] border border-[#d4d4d4] bg-white px-2 text-[12.5px]"
                  aria-label="Email plan"
                >
                  {plans.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.name} · {p.storageGb} GB
                    </option>
                  ))}
                </Select>
              )}
              {priceLine && <span className="font-medium text-[#3f6212]">{priceLine}</span>}
            </span>
          )}
        </span>
      </div>
    </div>
  );
}

/** Order-summary line for email chosen in the cart (cart and checkout). Renders nothing if none. */
export function CartEmailSummaryLine({
  domainNames,
  displayCurrency,
}: {
  domainNames?: string[];
  displayCurrency?: string;
}) {
  const selection = useCartEmail();
  const [plans, setPlans] = useState<MailPlanDto[]>([]);
  useEffect(() => {
    void loadMailPlans().then(setPlans);
  }, []);
  if (!selection) return null;
  if (domainNames && !domainNames.map((d) => d.toLowerCase()).includes(selection.domainName.toLowerCase())) return null;
  const plan = plans.find((p) => p.code === selection.planCode);
  if (!plan) return null;
  const unit = selection.interval === 'YEAR' ? plan.priceYearMinor : plan.priceMonthMinor;
  return (
    <div className="mt-3 rounded-[10px] border border-[#d9f99d] bg-[#f7fee7] px-3 py-2.5 text-[12.5px] text-[#3f6212]">
      <div className="flex items-baseline justify-between gap-2 font-semibold">
        <span className="flex items-center gap-1.5">
          <Mail className="h-3.5 w-3.5" strokeWidth={1.75} /> {plan.name}
        </span>
        <span className="tabular-nums">{displayCurrency
            ? formatDisplayMoneyMinor(unit * selection.seats, plan.currency, displayCurrency)
            : formatMoneyMinor(unit * selection.seats, plan.currency)}
        </span>
      </div>
      <div className="mt-0.5 text-[#4d7c0f]">
        {selection.seats} mailbox{selection.seats === 1 ? '' : 'es'} × {displayCurrency ? formatDisplayMoneyMinor(unit, plan.currency, displayCurrency) : formatMoneyMinor(unit, plan.currency)} per{' '}
        {selection.interval === 'YEAR' ? 'year' : 'month'} for {selection.domainName} + tax. Included in your total below and charged to the same card as a separate payment.
      </div>
    </div>
  );
}
