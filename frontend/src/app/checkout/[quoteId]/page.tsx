'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, Check, ShieldCheck } from 'lucide-react';
import { formatMoneyMinor, type QuoteDto } from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import { createOrderFromQuote, getQuote } from '@/lib/domain-api';

function CheckoutContent() {
  const router = useRouter();
  const params = useParams<{ quoteId: string }>();
  const quoteId = params.quoteId;
  const { user, refreshNotifications } = usePortal();

  const [quote, setQuote] = useState<QuoteDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [autoRenew, setAutoRenew] = useState(false); // Unselected by default per Doc 02/03
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const idempotencyKeyRef = useRef(
    `ord-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    void getQuote(quoteId)
      .then((q) => {
        if (!active) return;
        setQuote(q);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Unable to load quote');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [quoteId]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const secondsLeft = useMemo(() => {
    if (!quote) return 0;
    return Math.max(0, Math.floor((new Date(quote.expiresAt).getTime() - nowMs) / 1000));
  }, [quote, nowMs]);

  const expired = Boolean(quote && (quote.consumedAt || secondsLeft <= 0));

  async function handleConfirmOrder(e: React.FormEvent) {
    e.preventDefault();
    if (!quote) return;
    setSubmitError(null);

    if (!acceptedTerms) {
      setSubmitError('Accept the registration terms and renewal disclosure before confirming.');
      return;
    }

    setSubmitting(true);
    try {
      const { order } = await createOrderFromQuote(
        {
          quoteId: quote.quoteId,
          acceptedTerms: true,
          autoRenew,
        },
        idempotencyKeyRef.current,
      );
      await refreshNotifications();
      router.push(`/billing/orders/${order.orderId}`);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to complete order');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return <p className="text-[14px] text-[#525252]">Loading quote summary</p>;
  }

  if (loadError || !quote) {
    return (
      <div className="space-y-4">
        <div
          role="alert"
          className="rounded-[10px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-4 py-3 text-[13.5px] text-[#dc2626]"
        >
          {loadError ?? 'Quote unavailable'}
        </div>
        <Link
          href="/domains/search"
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#4d7c0f] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
          Back to domain search
        </Link>
      </div>
    );
  }

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const ss = String(secondsLeft % 60).padStart(2, '0');

  return (
    <div className="mx-auto max-w-[780px] space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e5e5e5] pb-4">
        <div>
          <Link
            href="/domains/search"
            className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#525252] hover:text-[#171717]"
          >
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
            Back to domain search
          </Link>
          <h1 className="mt-1.5 text-[22px] font-semibold tracking-[-0.015em] text-[#171717]">
            Review quote &amp; checkout
          </h1>
          <p className="mt-0.5 text-[13px] text-[#525252]">
            Viewing a quote does not reserve the domain until registrar confirmation succeeds.
          </p>
        </div>

        <div className="rounded-[8px] border border-[#e5e5e5] bg-white px-3.5 py-2 text-right">
          <div className="text-[11px] uppercase tracking-[0.06em] text-[#737373]">
            {quote.consumedAt ? 'Order submitted' : expired ? 'Quote expired' : 'Quote expires in'}
          </div>
          <div className="font-[family-name:var(--font-mono)] text-[14px] font-semibold tabular-nums text-[#171717]">
            {quote.consumedAt ? 'Completed' : expired ? '00:00' : `${mm}:${ss}`}
          </div>
        </div>
      </div>

      <form onSubmit={handleConfirmOrder} className="space-y-5">
        <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#eeeeee] pb-4">
            <div>
              <span className="inline-flex rounded-full bg-[#e8f5f0] px-2.5 py-0.5 font-[family-name:var(--font-mono)] text-[11px] font-medium text-[#4d7c0f]">
                {quote.operation}
              </span>
              <h2 className="mt-2 font-[family-name:var(--font-mono)] text-[20px] font-semibold text-[#171717]">
                {quote.displayName}
              </h2>
              <p className="mt-1 text-[13px] text-[#525252]">
                Term: {quote.years} {quote.years === 1 ? 'year' : 'years'} · Sponsoring registrar:{' '}
                <span className="font-[family-name:var(--font-mono)] text-[#171717]">
                  {quote.sponsorId}
                </span>
              </p>
            </div>
            <div className="text-right">
              <div className="text-[12px] text-[#737373]">Total due today</div>
              <div className="font-[family-name:var(--font-mono)] text-[24px] font-semibold tabular-nums text-[#171717]">
                {formatMoneyMinor(quote.totalMinor, quote.currency)}
              </div>
              <div className="text-[12px] text-[#525252]">
                Current renewal: {formatMoneyMinor(quote.renewalMinor, quote.currency)} / year
              </div>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 text-[13px] sm:grid-cols-2">
            <div className="rounded-[8px] border border-[#eeeeee] bg-[#fafafa] p-3.5">
              <div className="flex items-center gap-2 font-medium text-[#171717]">
                <ShieldCheck className="h-4 w-4 text-[#4d7c0f]" strokeWidth={1.75} />
                Included with CORE ($0)
              </div>
              <p className="mt-1 text-[12.5px] leading-[18px] text-[#525252]">
                Eligible registration privacy, DNSSEC, registrar transfer lock, 2-provider authoritative DNS, and free transfer-out auth codes.
              </p>
            </div>
            <div className="rounded-[8px] border border-[#eeeeee] bg-[#fafafa] p-3.5">
              <div className="font-medium text-[#171717]">Registrant &amp; payer</div>
              <p className="mt-1 text-[12.5px] leading-[18px] text-[#525252]">
                {user.displayName} ({user.email}) · Tenant{' '}
                <span className="font-[family-name:var(--font-mono)] text-[#171717]">
                  {user.tenantId}
                </span>
              </p>
            </div>
          </div>

          <div className="mt-5 space-y-3 border-t border-[#eeeeee] pt-4">
            <label className="flex cursor-pointer items-start gap-2.5 select-none">
              <span className="relative mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
                <input
                  type="checkbox"
                  checked={acceptedTerms}
                  onChange={(e) => {
                    setAcceptedTerms(e.target.checked);
                    if (submitError) setSubmitError(null);
                  }}
                  className="peer sr-only"
                />
                <span className="flex h-4 w-4 items-center justify-center rounded-[4px] border border-[#d4d4d4] bg-white peer-checked:border-[#65a30d] peer-checked:bg-[#65a30d]">
                  {acceptedTerms && <Check className="h-3 w-3 text-white" strokeWidth={2.25} />}
                </span>
              </span>
              <span className="text-[13px] leading-[19px] text-[#171717]">
                I accept the Registration Agreement and confirm today&apos;s charge of{' '}
                <span className="font-semibold">
                  {formatMoneyMinor(quote.totalMinor, quote.currency)}
                </span>{' '}
                plus future standard renewal disclosures.
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 select-none">
              <span className="relative mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
                <input
                  type="checkbox"
                  checked={autoRenew}
                  onChange={(e) => setAutoRenew(e.target.checked)}
                  className="peer sr-only"
                />
                <span className="flex h-4 w-4 items-center justify-center rounded-[4px] border border-[#d4d4d4] bg-white peer-checked:border-[#65a30d] peer-checked:bg-[#65a30d]">
                  {autoRenew && <Check className="h-3 w-3 text-white" strokeWidth={2.25} />}
                </span>
              </span>
              <span className="text-[13px] leading-[19px] text-[#525252]">
                Enable optional auto-renewal before expiration (can be changed anytime).
              </span>
            </label>
          </div>

          {submitError && (
            <div
              role="alert"
              className="mt-4 rounded-[6px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-3 py-2 text-[13px] text-[#dc2626]"
            >
              {submitError}
            </div>
          )}

          <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
            <Link
              href="/domains/search"
              className="inline-flex h-10 items-center justify-center rounded-[6px] border border-[#e5e5e5] bg-white px-4 text-[13.5px] font-medium text-[#171717] hover:bg-[#f4f4f5]"
            >
              Cancel
            </Link>
            <Button
              type="submit"
              variant="primary"
              disabled={expired}
              loading={submitting}
              loadingText="Submitting order"
              className="h-10 px-5 text-[13.5px]"
            >
              Confirm and pay {formatMoneyMinor(quote.totalMinor, quote.currency)}
            </Button>
          </div>
        </section>
      </form>
    </div>
  );
}

export default function CheckoutPage() {
  return (
    <PortalShell>
      <CheckoutContent />
    </PortalShell>
  );
}
