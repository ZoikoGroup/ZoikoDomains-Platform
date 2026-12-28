'use client';

import { BackButton } from '@/components/ui/PageBackButton';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Check, ShieldCheck } from 'lucide-react';
import {
  formatDisplayMoneyMinor,
  formatMoneyMinor,
  type AddonCatalogItemDto,
  type AddonKey,
  type CouponValidationResultDto,
  type QuoteDto,
  transferRuleFor,
} from '@zoiko/shared';
import { Input } from '@/components/ui/Input';
import { AddonLines, AddonPicker } from '@/features/checkout/AddonPicker';
import { Button } from '@/components/ui/Button';
import { Loader } from '@/components/ui/Loader';
import { StripePaymentBox } from '@/features/checkout/StripePaymentBox';
import { PurchaseStepper } from '@/features/dashboard/PurchaseStepper';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import {
  createOrderFromQuote,
  createPaymentIntent,
  fetchAddonCatalog,
  getPaymentConfig,
  getQuote,
  setQuoteAddons,
  validateCoupon,
} from '@/lib/domain-api';

function CheckoutContent() {
  const router = useRouter();
  const params = useParams<{ quoteId: string }>();
  const quoteId = params.quoteId;
  const { user, refreshNotifications, notify } = usePortal();
  const displayCurrency = user.defaultCurrency ?? 'USD';

  const [quote, setQuote] = useState<QuoteDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [autoRenew, setAutoRenew] = useState(true);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<CouponValidationResultDto | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [couponApplying, setCouponApplying] = useState(false);
  const [paymentConfig, setPaymentConfig] = useState<{
    configured: boolean;
    publishableKey: string | null;
  }>({ configured: false, publishableKey: null });
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [intentLoading, setIntentLoading] = useState(false);
  const [intentError, setIntentError] = useState<string | null>(null);
  const [addonCatalog, setAddonCatalog] = useState<AddonCatalogItemDto[]>([]);
  const [repricing, setRepricing] = useState(false);
  const [transferAuthCode, setTransferAuthCode] = useState('');

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(`transfer-auth:${quoteId}`);
      if (saved) setTransferAuthCode(saved);
    } catch {
      /* ignore */
    }
  }, [quoteId]);

  useEffect(() => {
    let active = true;
    fetchAddonCatalog()
      .then((rows) => {
        if (active) setAddonCatalog(rows);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  async function toggleAddon(key: AddonKey, next: boolean) {
    if (!quote) return;
    const current = quote.addons.map((a) => a.addonKey);
    const selected = next ? [...new Set([...current, key])] : current.filter((k) => k !== key);
    setRepricing(true);
    try {
      setQuote(await setQuoteAddons(quote.quoteId, selected));
    } catch (err) {
      notify({ type: 'error', message: err instanceof Error ? err.message : 'Unable to update add-ons' });
    } finally {
      setRepricing(false);
    }
  }

  const idempotencyKeyRef = useRef(
    `ord-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
  );
  const confirmStripeRef = useRef<(() => Promise<string>) | null>(null);
  const bindStripeConfirm = useCallback((fn: (() => Promise<string>) | null) => {
    confirmStripeRef.current = fn;
  }, []);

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
    if (!quote) return;
    let active = true;
    setIntentLoading(true);
    setIntentError(null);
    void getPaymentConfig()
      .then(async (cfg) => {
        if (!active) return;
        setPaymentConfig(cfg);
        if (!cfg.configured) return;
        const intent = await createPaymentIntent({
          quoteIds: [quote.quoteId],
          savePaymentMethod: quote.operation !== 'ADDON' && autoRenew,
          ...(appliedCoupon ? { couponCodes: appliedCoupon.codes } : {}),
        });
        if (!active) return;
        setClientSecret(intent.clientSecret);
      })
      .catch((err) => {
        if (!active) return;
        setIntentError(err instanceof Error ? err.message : 'Unable to prepare payment form');
      })
      .finally(() => {
        if (active) setIntentLoading(false);
      });
    return () => {
      active = false;
    };
  }, [quote, autoRenew, appliedCoupon]);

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

    const isTransfer = quote.operation === 'TRANSFER';
    const needsCode = isTransfer && transferRuleFor(quote.domainName).method === 'AUTH_CODE';
    if (needsCode && transferAuthCode.trim().length < 4) {
      setSubmitError('Enter the EPP / authorization code from your current registrar.');
      return;
    }

    setSubmitting(true);
    try {
      let paymentIntentId: string | undefined;
      if (paymentConfig.configured) {
        if (!confirmStripeRef.current) {
          throw new Error('Payment form is still loading. Please try again in a moment.');
        }
        paymentIntentId = await confirmStripeRef.current();
      }

      const { order } = await createOrderFromQuote(
        {
          quoteId: quote.quoteId,
          acceptedTerms: true,
          autoRenew: quote.operation !== 'ADDON' && autoRenew,
          paymentIntentId,
          selectedAddons: isTransfer ? [] : quote.addons.map((a) => a.addonKey),
          ...(appliedCoupon ? { couponCodes: appliedCoupon.codes } : {}),
          ...(needsCode ? { authCode: transferAuthCode.trim() } : {}),
        },
        idempotencyKeyRef.current,
      );
      try {
        sessionStorage.removeItem(`transfer-auth:${quote.quoteId}`);
      } catch {
        /* ignore */
      }
      await refreshNotifications();
      router.push(`/billing/orders/${order.orderId}`);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to complete order');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return <Loader />;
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
        <BackButton href="/domains/search" label="Back to domain search" text="Back to domain search" />
      </div>
    );
  }

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const ss = String(secondsLeft % 60).padStart(2, '0');
  const addonOnly = quote.operation === 'ADDON';
  const isTransfer = quote.operation === 'TRANSFER';
  const domainSubtotal = quote.totalMinor - quote.addonsTotalMinor;

  return (
    <div className="mx-auto max-w-[780px] space-y-6">
      <PurchaseStepper currentStep={3} />
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e5e5e5] pb-4">
        <div>
          <h1 className="flex items-center gap-2 text-[22px] font-semibold tracking-[-0.015em] text-[#171717]">
            <BackButton href="/domains/search" label="Back to domain search" />
            Review &amp; checkout
          </h1>
          <p className="mt-0.5 text-[13px] text-[#525252]">
            {isTransfer
              ? 'Review your order and complete your purchase. A transfer that cannot complete is refunded automatically; once the domain has transferred in, the order is final.'
              : 'Review your order and complete your purchase. All domain registrations and renewals are final — no cancellations or refunds, even for spelling or typing mistakes.'}
          </p>
        </div>

        <div className="rounded-[8px] border border-[#e5e5e5] bg-white px-3.5 py-2 text-right">
          <div className="text-[11px] uppercase tracking-[0.06em] text-[#737373]">
            {quote.consumedAt ? 'Order submitted' : expired ? 'Price hold expired' : 'Price hold expires in'}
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
              <span className="inline-flex rounded-full bg-[#ecfccb] px-2.5 py-0.5 font-[family-name:var(--font-mono)] text-[11px] font-medium text-[#4d7c0f]">
                {quote.operation}
              </span>
              <h2 className="mt-2 font-[family-name:var(--font-mono)] text-[20px] font-semibold text-[#171717]">
                {quote.displayName}
              </h2>
              <p className="mt-1 text-[13px] text-[#525252]">
                {addonOnly
                  ? 'Add-on services for your domain · 1 year'
                  : isTransfer
                    ? `Domain Transfer · ${transferRuleFor(quote.domainName).addsYear ? 'includes a 1-year extension' : 'expiry date unchanged'}`
                    : quote.operation === 'RESTORE'
                      ? 'Domain Restore · registry redemption fee'
                      : `Term: ${quote.years} ${quote.years === 1 ? 'year' : 'years'} · Domain ${quote.operation === 'RENEW' ? 'Renewal' : 'Registration'}`}
              </p>
              {isTransfer && (
                <p className="mt-1 text-[12.5px] text-[#4d7c0f]">
                  Charged once the registry accepts the request; refunded automatically if the transfer fails.
                </p>
              )}
            </div>
            <div className="text-right">
              <div className="text-[12px] text-[#737373]">Total due today</div>
              <div className="font-[family-name:var(--font-mono)] text-[24px] font-semibold tabular-nums text-[#171717]">
                {formatDisplayMoneyMinor(quote.totalMinor, quote.currency, displayCurrency)}
              </div>
              {displayCurrency !== 'USD' && (
                <div className="text-[12px] font-medium text-[#4d7c0f]">
                  Billed in USD: {formatMoneyMinor(quote.totalMinor, quote.currency)}
                </div>
              )}
              {!addonOnly && (
                <div className="text-[12px] text-[#525252]">
                  Current renewal: {formatDisplayMoneyMinor(quote.renewalMinor, quote.currency, displayCurrency)} / year
                </div>
              )}
            </div>
          </div>

          <dl className="mt-4 space-y-1.5 text-[13px]">
            {!addonOnly && (
              <div className="flex justify-between gap-2">
                <dt className="font-mono text-[#525252]">
                  {quote.displayName} ({quote.years}y)
                </dt>
                <dd className="font-mono tabular-nums text-[#171717]">
                  {formatDisplayMoneyMinor(domainSubtotal, quote.currency, displayCurrency)}
                </dd>
              </div>
            )}
            <AddonLines lines={quote.addons} currency={quote.currency} displayCurrency={displayCurrency} />
          </dl>

          {isTransfer && !expired && transferRuleFor(quote.domainName).method === 'IPS_TAG' && (
            <div className="mt-4 max-w-[520px] rounded-[10px] border border-[#d9f99d] bg-[#f7fee7] px-4 py-3 text-[12.5px] text-[#3f6212]">
              <div className="font-semibold text-[#171717]">No authorization code needed</div>
              Only after paying here, ask your current registrar to change the IPS tag of {quote.displayName} to{' '}
              <code className="font-[family-name:var(--font-mono)] font-semibold">{transferRuleFor(quote.domainName).ipsTag}</code>.
              It must be changed within {transferRuleFor(quote.domainName).timeoutDays} days; the transfer completes a few hours after.
            </div>
          )}

          {isTransfer && !expired && transferRuleFor(quote.domainName).method === 'AUTH_CODE' && (
            <div className="mt-4 max-w-[420px]">
              <Input
                label="EPP / Authorization Code"
                placeholder="Auth code from your current registrar"
                required
                value={transferAuthCode}
                onChange={(e) => setTransferAuthCode(e.target.value)}
              />
            </div>
          )}

          {!expired && !isTransfer && (
            <div className="-mx-6 mt-4">
              <AddonPicker
                catalog={addonOnly ? addonCatalog.filter((a) => a.retailMinor > 0) : addonCatalog}
                selected={quote.addons.map((a) => a.addonKey)}
                onToggle={(key, next) => void toggleAddon(key, next)}
                displayCurrency={displayCurrency}
                busy={repricing || submitting}
                domainLabel={quote.domainName}
              />
            </div>
          )}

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
              <div className="font-medium text-[#171717]">Account holder</div>
              <p className="mt-1 text-[12.5px] leading-[18px] text-[#525252]">
                {user.displayName} ({user.email})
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
                I accept the {isTransfer ? 'Transfer Agreement' : 'Registration Agreement'} and understand that today&apos;s charge of{' '}
                <span className="font-semibold">
                  {formatMoneyMinor(appliedCoupon ? appliedCoupon.finalTotalMinor : quote.totalMinor, quote.currency)}
                </span>{' '}
                {isTransfer
                  ? 'is charged now. A transfer that cannot complete is refunded automatically; once the domain has transferred in, the charge is final. Please verify the exact domain spelling above.'
                  : 'is final with no cancellations or refunds once completed (even for spelling or typing mistakes). Please verify the exact domain spelling above.'}
              </span>
            </label>

            {!addonOnly && (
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
            )}
          </div>

          {submitError && (
            <div
              role="alert"
              className="mt-4 rounded-[6px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-3 py-2 text-[13px] text-[#dc2626]"
            >
              {submitError}
            </div>
          )}

          <div className="mt-5 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-4">
            <label htmlFor="single-checkout-coupon" className="block text-[12px] font-medium text-[#525252]">
              Promo / Coupon Codes
            </label>
            <div className="mt-1.5 flex gap-2">
              <input
                id="single-checkout-coupon"
                type="text"
                value={couponInput}
                onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                disabled={couponApplying}
                placeholder="Enter code"
                className="h-9 min-w-0 flex-1 rounded-[8px] border border-[#d4d4d4] bg-white px-3 font-mono text-[13px] text-[#171717] placeholder:font-sans placeholder:text-[#a3a3a3]"
              />
              <Button
                type="button"
                variant="secondary"
                loading={couponApplying}
                onClick={async () => {
                  const code = couponInput.trim().toUpperCase();
                  if (!code) return;
                  if (appliedCoupon?.codes.includes(code)) {
                    setCouponError(`Coupon ${code} is already applied`);
                    return;
                  }
                  setCouponError(null);
                  setCouponApplying(true);
                  try {
                    const nextCodes = [...(appliedCoupon?.codes ?? []), code];
                    const res = await validateCoupon({ codes: nextCodes, quoteIds: [quote.quoteId] });
                    setAppliedCoupon(res);
                    setCouponInput('');
                  } catch (err) {
                    setCouponError(err instanceof Error ? err.message : 'Invalid coupon code');
                  } finally {
                    setCouponApplying(false);
                  }
                }}
                className="h-9 px-3 text-[12.5px]"
              >
                Apply
              </Button>
            </div>
            {couponError && <p className="mt-1.5 text-[12px] text-[#dc2626]">{couponError}</p>}
            {appliedCoupon && appliedCoupon.applied.length > 0 && (
              <div className="mt-2.5 space-y-1.5">
                {appliedCoupon.applied.map((line) => (
                  <div
                    key={line.code}
                    className="flex items-center justify-between gap-2 text-[12.5px] font-medium text-[#4d7c0f]"
                  >
                    <span className="flex items-center gap-1.5">
                      <span className="font-mono">{line.code}</span>
                      <button
                        type="button"
                        onClick={async () => {
                          const remaining = appliedCoupon.codes.filter((c) => c !== line.code);
                          setCouponError(null);
                          if (remaining.length === 0) {
                            setAppliedCoupon(null);
                            return;
                          }
                          try {
                            const res = await validateCoupon({ codes: remaining, quoteIds: [quote.quoteId] });
                            setAppliedCoupon(res);
                          } catch {
                            setAppliedCoupon(null);
                          }
                        }}
                        className="rounded px-1 text-[11px] text-[#737373] hover:bg-[#f4f4f5] hover:text-[#171717]"
                        aria-label={`Remove coupon ${line.code}`}
                      >
                        ×
                      </button>
                    </span>
                    <span className="font-mono tabular-nums">
                      -{formatMoneyMinor(line.discountMinor, appliedCoupon.currency)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="mt-5">
            <StripePaymentBox
              configured={paymentConfig.configured}
              publishableKey={paymentConfig.publishableKey}
              clientSecret={clientSecret}
              loading={intentLoading}
              error={intentError}
              onBindConfirm={bindStripeConfirm}
              note={
                isTransfer
                  ? 'Your card is only charged if the order goes through. A transfer that cannot complete is refunded automatically.'
                  : undefined
              }
            />
          </div>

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
              disabled={expired || repricing || intentLoading}
              loading={submitting}
              loadingText="Submitting order"
              className="h-10 px-5 text-[13.5px]"
            >
              Confirm and pay{' '}
              {formatMoneyMinor(appliedCoupon ? appliedCoupon.finalTotalMinor : quote.totalMinor, quote.currency)}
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
