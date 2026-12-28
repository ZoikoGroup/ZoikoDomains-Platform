'use client';

import { BackButton } from '@/components/ui/PageBackButton';
import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Check, CheckCircle2, Lock, ShieldCheck } from 'lucide-react';
import {
  findTldPolicy,
  formatDisplayMoneyMinor,
  formatMoneyMinor,
  type AddonCatalogItemDto,
  type AddonKey,
  type CouponValidationResultDto,
  type OrderDto,
  type QuoteDto,
  type TaxSummaryDto,
  transferRuleFor,
} from '@zoiko/shared';
import { Input } from '@/components/ui/Input';
import { AddonLines, AddonPicker } from '@/features/checkout/AddonPicker';
import { RegistryDataForm, registryDataMissing } from '@/features/checkout/RegistryDataForm';
import { Button } from '@/components/ui/Button';
import { Loader } from '@/components/ui/Loader';
import { StripePaymentBox } from '@/features/checkout/StripePaymentBox';
import { PurchaseStepper } from '@/features/dashboard/PurchaseStepper';
import { RequirementsBadge } from '@/features/dashboard/RequirementsBadge';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import { clearCartDomains, getCartEmail, getCartItems, setCartEmail, updateCartItem, type CartEmailSelection } from '@/lib/cart-store';
import { CartEmailSummaryLine, loadMailPlans } from '@/features/addons/ZoikoMailComingSoon';
import { mailApi } from '@/lib/mail-api';
import {
  checkoutBatch,
  createPaymentIntent,
  fetchAddonCatalog,
  getPaymentConfig,
  getQuote,
  setQuoteAddons,
  validateCoupon,
} from '@/lib/domain-api';

function MultiCheckoutInner() {
  const router = useRouter();
  const params = useSearchParams();
  const rawQuotes = params.get('quotes') ?? '';
  const bulkJobId = params.get('bulkJob') ?? undefined;
  const rawCoupons = params.get('coupons') ?? '';
  const initialCouponCodes = useMemo(
    () =>
      rawCoupons
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean),
    [rawCoupons],
  );
  const quoteIds = useMemo(
    () =>
      rawQuotes
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    [rawQuotes],
  );

  const { user, refreshNotifications, notify } = usePortal();
  const displayCurrency = user.defaultCurrency ?? 'USD';
  const agreementRef = useRef<HTMLElement | null>(null);
  const [quotes, setQuotes] = useState<QuoteDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [autoRenewByQuote, setAutoRenewByQuote] = useState<Record<string, boolean>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [completedOrders, setCompletedOrders] = useState<OrderDto[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [addonCatalog, setAddonCatalog] = useState<AddonCatalogItemDto[]>([]);
  const [repricingQuoteId, setRepricingQuoteId] = useState<string | null>(null);
  const [authCodes, setAuthCodes] = useState<Record<string, string>>({});

  useEffect(() => {
    const saved: Record<string, string> = {};
    for (const id of quoteIds) {
      try {
        const code = sessionStorage.getItem(`transfer-auth:${id}`);
        if (code) saved[id] = code;
      } catch {
        /* ignore */
      }
    }
    setAuthCodes((prev) => ({ ...saved, ...prev }));
  }, [quoteIds]);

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

  /** Toggle an add-on: the server re-prices the quote, then the payment form refreshes. */
  async function toggleAddon(quote: QuoteDto, key: AddonKey, next: boolean) {
    const current = quote.addons.map((a) => a.addonKey);
    const selected = next ? [...new Set([...current, key])] : current.filter((k) => k !== key);
    setRepricingQuoteId(quote.quoteId);
    try {
      const updated = await setQuoteAddons(quote.quoteId, selected);
      setQuotes((prev) => prev.map((q) => (q.quoteId === updated.quoteId ? updated : q)));
      updateCartItem(quote.domainName, { selectedAddons: selected });
    } catch (err) {
      notify({ type: 'error', message: err instanceof Error ? err.message : 'Unable to update add-ons' });
    } finally {
      setRepricingQuoteId(null);
    }
  }

  const [paymentConfig, setPaymentConfig] = useState<{
    configured: boolean;
    publishableKey: string | null;
  }>({ configured: false, publishableKey: null });
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  // Tax from the card authorization (Stripe Tax): exactly what will be charged.
  const [taxSummary, setTaxSummary] = useState<TaxSummaryDto | null>(null);
  const [intentLoading, setIntentLoading] = useState(false);
  const [intentError, setIntentError] = useState<string | null>(null);
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<CouponValidationResultDto | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [couponApplying, setCouponApplying] = useState(false);

  const checkoutKeyRef = useRef(
    `chk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
  );
  const confirmStripeRef = useRef<(() => Promise<string>) | null>(null);
  const bindStripeConfirm = useCallback((fn: (() => Promise<string>) | null) => {
    confirmStripeRef.current = fn;
  }, []);

  useEffect(() => {
    if (quoteIds.length === 0) {
      setLoading(false);
      setLoadError('No checkout quotes provided. Return to your cart to prepare quotes.');
      return;
    }

    let active = true;
    setLoading(true);
    setLoadError(null);
    const cartMap = new Map(
      getCartItems().map((c) => [c.domainName.toLowerCase(), c.autoRenew]),
    );

    void Promise.all(quoteIds.map((id) => getQuote(id)))
      .then(async (loaded) => {
        if (!active) return;
        setQuotes(loaded);
        const initialAutoRenew: Record<string, boolean> = {};
        for (const q of loaded) {
          initialAutoRenew[q.quoteId] = cartMap.get(q.domainName.toLowerCase()) ?? false;
        }
        setAutoRenewByQuote(initialAutoRenew);
        if (initialCouponCodes.length > 0 && loaded.length > 0) {
          try {
            const res = await validateCoupon({
              codes: initialCouponCodes,
              quoteIds: loaded.map((q) => q.quoteId),
            });
            if (active) setAppliedCoupon(res);
          } catch (err) {
            if (active) setCouponError(err instanceof Error ? err.message : 'Unable to apply coupon');
          }
        }
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Unable to load checkout quotes');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [quoteIds]);

  const anyAutoRenew = useMemo(
    () => Object.values(autoRenewByQuote).some(Boolean),
    [autoRenewByQuote],
  );

  // Zoiko Mail chosen in the cart for one of these domains: bought right after, on the same card.
  const [cartEmail, setCartEmailState] = useState<CartEmailSelection | null>(null);
  useEffect(() => {
    const sel = getCartEmail();
    const names = new Set(quotes.map((q) => q.domainName.toLowerCase()));
    setCartEmailState(sel && names.has(sel.domainName.toLowerCase()) ? sel : null);
  }, [quotes]);
  const [mailPlans, setMailPlans] = useState<import('@zoiko/shared').MailPlanDto[]>([]);
  useEffect(() => {
    void loadMailPlans().then(setMailPlans);
  }, []);
  // Email renews on the card, so it must be saved for later charges.
  const saveCard = anyAutoRenew || Boolean(cartEmail);

  useEffect(() => {
    if (quotes.length === 0) return;
    let active = true;
    setIntentLoading(true);
    setIntentError(null);

    void getPaymentConfig()
      .then(async (cfg) => {
        if (!active) return;
        setPaymentConfig(cfg);
        if (!cfg.configured) return;
        const intent = await createPaymentIntent({
          quoteIds: quotes.map((q) => q.quoteId),
          savePaymentMethod: saveCard,
          ...(appliedCoupon ? { couponCodes: appliedCoupon.codes } : {}),
        });
        if (!active) return;
        setClientSecret(intent.clientSecret);
        setTaxSummary(intent.tax ?? null);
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
  }, [quotes, saveCard, appliedCoupon]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const secondsLeft = useMemo(() => {
    if (quotes.length === 0) return 0;
    const earliestExpiry = Math.min(...quotes.map((q) => new Date(q.expiresAt).getTime()));
    return Math.max(0, Math.floor((earliestExpiry - nowMs) / 1000));
  }, [quotes, nowMs]);

  const anyConsumed = quotes.some((q) => Boolean(q.consumedAt));
  const expired = quotes.length > 0 && (anyConsumed || secondsLeft <= 0);

  const totalsByCurrency = useMemo(() => {
    const map = new Map<string, number>();
    for (const q of quotes) {
      map.set(q.currency, (map.get(q.currency) ?? 0) + q.totalMinor);
    }
    return [...map.entries()].map(([currency, totalMinor]) => ({ currency, totalMinor }));
  }, [quotes]);

  async function handleConfirmAll(e: React.FormEvent) {
    e.preventDefault();
    if (quotes.length === 0) return;
    setSubmitError(null);

    if (!acceptedTerms) {
      const msg = 'Please check the agreement box before confirming your order.';
      setSubmitError(msg);
      notify({ type: 'error', message: msg });
      agreementRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    const registryProfile = user as unknown as import('@zoiko/shared').RegistrantProfile;
    const needsRegistry = quotes.find((q) => registryDataMissing(q, registryProfile));
    if (needsRegistry) {
      const msg = `Complete the registry requirements for ${needsRegistry.displayName} before paying.`;
      setSubmitError(msg);
      notify({ type: 'error', message: msg });
      return;
    }

    const missingCode = quotes.find(
      (q) =>
        q.operation === 'TRANSFER' &&
        transferRuleFor(q.domainName).method === 'AUTH_CODE' &&
        (authCodes[q.quoteId] ?? '').trim().length < 4,
    );
    if (missingCode) {
      const msg = `Enter the authorization code for ${missingCode.displayName}.`;
      setSubmitError(msg);
      notify({ type: 'error', message: msg });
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

      const { orders: created } = await checkoutBatch(
        {
          items: quotes.map((q) => ({
            quoteId: q.quoteId,
            autoRenew: Boolean(autoRenewByQuote[q.quoteId]),
            selectedAddons: q.operation === 'TRANSFER' ? [] : q.addons.map((a) => a.addonKey),
            ...(q.operation === 'TRANSFER' && transferRuleFor(q.domainName).method === 'AUTH_CODE'
              ? { authCode: authCodes[q.quoteId]!.trim() }
              : {}),
          })),
          acceptedTerms: true,
          paymentIntentId,
          ...(bulkJobId ? { bulkJobId } : {}),
          ...(appliedCoupon ? { couponCodes: appliedCoupon.codes } : {}),
        },
        checkoutKeyRef.current,
      );

      clearCartDomains(quotes.map((q) => q.domainName));

      if (cartEmail) {
        if (paymentIntentId) {
          try {
            const r = await mailApi.purchaseWithCheckoutCard({ ...cartEmail, paymentIntentId });
            setCartEmail(null);
            notify({
              type: 'success',
              message: r.domainEnabled
                ? `Email is ready for ${cartEmail.domainName}. Create your mailboxes under Email.`
                : `Email paid. Once ${cartEmail.domainName} finishes registering, add email to it under Email.`,
            });
          } catch (mailErr) {
            notify({
              type: 'error',
              message: mailErr instanceof Error ? mailErr.message : 'Email could not be charged. Finish buying it on the Email page.',
            });
          }
        } else {
          notify({ type: 'info', message: 'Card payments are off in this environment, so email was not bought. Buy it on the Email page.' });
        }
      }
      for (const q of quotes) {
        try {
          sessionStorage.removeItem(`transfer-auth:${q.quoteId}`);
        } catch {
          /* ignore */
        }
      }
      if (bulkJobId) {
        router.push(`/bulk?tab=history&job=${encodeURIComponent(bulkJobId)}`);
        return;
      }
      await refreshNotifications();

      if (created.length === 1 && created[0]) {
        router.push(`/billing/orders/${created[0].orderId}`);
        return;
      }
      setCompletedOrders(created);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to complete checkout');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-[1040px] space-y-6">
        <PurchaseStepper currentStep={3} />
        <Loader />
      </div>
    );
  }

  if (loadError || quotes.length === 0) {
    return (
      <div className="mx-auto max-w-[1040px] space-y-5">
        <PurchaseStepper currentStep={3} />
        <div
          role="alert"
          className="rounded-[10px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-4 py-3 text-[13.5px] text-[#dc2626]"
        >
          {loadError ?? 'Checkout quotes unavailable'}
        </div>
        <BackButton href="/cart" label="Back to your cart" text="Back to cart" />
      </div>
    );
  }

  if (completedOrders.length > 0) {
    return (
      <div className="mx-auto max-w-[820px] space-y-6">
        <PurchaseStepper currentStep={3} />
        <section className="rounded-[12px] border border-[#65a30d]/35 bg-[#f4fbf8] p-6">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="h-6 w-6 text-[#4d7c0f]" />
            <div>
              <h1 className="text-[20px] font-semibold text-[#171717]">
                {completedOrders.every((o) => o.fraudHold)
                  ? 'Your order is under review'
                  : `${completedOrders.length} domain orders submitted`}
              </h1>
              <p className="text-[13px] text-[#525252]">
                {completedOrders.every((o) => o.fraudHold)
                  ? 'We are checking your order before registering. This usually takes up to one business day. Your card has not been charged, and we will update you in your notifications.'
                  : 'Inspect each order receipt or manage your newly registered domains below.'}
              </p>
            </div>
          </div>

          <div className="mt-5 divide-y divide-[#e5e5e5] rounded-[10px] border border-[#e5e5e5] bg-white">
            {completedOrders.map((order) => (
              <div key={order.orderId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div>
                  <div className="font-[family-name:var(--font-mono)] text-[14.5px] font-semibold text-[#171717]">
                    {order.domainName}
                  </div>
                  <div className="text-[12px] text-[#525252]">
                    {order.fraudHold && order.paymentState === 'AUTHORIZED'
                      ? 'Under review · Not charged yet'
                      : `${order.paymentState === 'CAPTURED' ? 'Paid · Final sale' : order.paymentState === 'VOIDED' ? 'Not charged' : 'Processing'} · ${
                          order.fulfillmentState === 'CONFIRMED' ? 'Active' : order.fulfillmentState === 'FAILED' ? 'Unavailable' : 'Pending'
                        }`}
                  </div>
                </div>
                <Link
                  href={`/billing/orders/${order.orderId}`}
                  className="text-[13px] font-medium text-[#4d7c0f] underline underline-offset-4"
                >
                  View order
                </Link>
              </div>
            ))}
          </div>

          <div className="mt-5 flex flex-wrap gap-3">
            <Link
              href="/domains"
              className="inline-flex h-10 items-center rounded-[8px] bg-[#D8EC36] px-5 text-[13.5px] font-semibold text-[#181a15] hover:bg-[#cbe028]"
            >
              Go to My domains
            </Link>
            <Link
              href="/website-builder"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-10 items-center rounded-[8px] border border-[#0a7c78] bg-[#0a7c78]/10 px-5 text-[13.5px] font-semibold text-[#0a7c78] hover:bg-[#0a7c78]/15"
            >
              Create Your Website
            </Link>
            <Link
              href="/billing/orders"
              className="inline-flex h-10 items-center rounded-[8px] border border-[#e5e5e5] bg-white px-5 text-[13.5px] font-medium text-[#171717] hover:bg-[#f4f4f5]"
            >
              View all orders
            </Link>
          </div>
        </section>
      </div>
    );
  }

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const ss = String(secondsLeft % 60).padStart(2, '0');
  const effectiveTotals: Array<{ currency: string; totalMinor: number }> = (taxSummary
    ? [{ currency: taxSummary.currency, totalMinor: taxSummary.totalMinor }]
    : appliedCoupon
      ? [{ currency: appliedCoupon.currency, totalMinor: appliedCoupon.finalTotalMinor }]
      : totalsByCurrency).map((t) => ({ ...t }));
  const showTax = taxSummary?.mode === 'stripe';
  const formattedDomainsTotal = effectiveTotals
    .map((t) => formatDisplayMoneyMinor(t.totalMinor, t.currency, displayCurrency))
    .join(' + ');
  const mailPlan = cartEmail ? mailPlans.find((p) => p.code === cartEmail.planCode) : undefined;
  const mailMinor = cartEmail && mailPlan ? (cartEmail.interval === 'YEAR' ? mailPlan.priceYearMinor : mailPlan.priceMonthMinor) * cartEmail.seats : 0;
  if (mailPlan && mailMinor > 0) {
    const i = effectiveTotals.findIndex((t) => t.currency === mailPlan.currency);
    if (i >= 0) effectiveTotals[i] = { ...effectiveTotals[i]!, totalMinor: effectiveTotals[i]!.totalMinor + mailMinor };
    else effectiveTotals.push({ currency: mailPlan.currency, totalMinor: mailMinor });
  }
  const formattedBilledTotal = effectiveTotals
    .map((t) => formatMoneyMinor(t.totalMinor, t.currency))
    .join(' + ');
  const formattedTotal = effectiveTotals
    .map((t) => formatDisplayMoneyMinor(t.totalMinor, t.currency, displayCurrency))
    .join(' + ');

  // Cart composition drives the agreement/refund wording: transfers that cannot
  // complete are refunded automatically, so the registration-only copy is wrong for them.
  const hasTransfer = quotes.some((q) => q.operation === 'TRANSFER');
  const hasNonTransfer = quotes.some((q) => q.operation !== 'TRANSFER');
  const allTransfer = hasTransfer && !hasNonTransfer;
  const agreementLabel = allTransfer ? 'Transfer Agreement' : 'Registration Agreement';
  const headerFinePrint = allTransfer
    ? 'Review your order and complete your purchase. A transfer that cannot complete is refunded automatically; once a domain has transferred in, the order is final.'
    : hasTransfer
      ? 'Review your order and complete your purchase. Registrations and renewals are final — no refunds, even for typos. A transfer that cannot complete is refunded automatically.'
      : 'Review your order and complete your purchase. All domain registrations and renewals are final — no cancellations or refunds, even for spelling or typing mistakes.';
  const consentFinePrint = allTransfer
    ? 'is charged now. A transfer that cannot complete is refunded automatically; once a domain has transferred in, the charge is final. Please verify each domain spelling above.'
    : hasTransfer
      ? 'is charged now. Registrations and renewals are final with no refunds (even for typos); a transfer that cannot complete is refunded automatically. Please verify each domain spelling above.'
      : 'is final with no cancellations or refunds once registered (even for spelling or typing mistakes). Please verify each domain spelling above.';

  return (
    <div className="mx-auto max-w-[1040px] space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#e5e5e5] pb-4">
        <div>
          <h1 className="flex items-center gap-2 text-[28px] font-semibold tracking-[-0.02em] text-[#171717]">
            <BackButton href="/cart" label="Back to your cart" />
            Checkout
          </h1>
          <p className="mt-0.5 text-[13.5px] text-[#525252]">{headerFinePrint}</p>
        </div>

        <div className="rounded-[8px] border border-[#e5e5e5] bg-white px-3.5 py-2 text-right">
          <div className="text-[11px] uppercase tracking-[0.06em] text-[#737373]">
            {anyConsumed ? 'Order submitted' : expired ? 'Price hold expired' : 'Price hold expires in'}
          </div>
          <div className="font-[family-name:var(--font-mono)] text-[14px] font-semibold tabular-nums text-[#171717]">
            {anyConsumed ? 'Completed' : expired ? '00:00' : `${mm}:${ss}`}
          </div>
        </div>
      </div>

      <PurchaseStepper currentStep={3} />

      <form
        onSubmit={handleConfirmAll}
        className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.65fr)_minmax(310px,1fr)] lg:items-start"
      >
        {/* Left Column: Locked Quotes + Registrant + Consent */}
        <div className="space-y-4">
          <section className="overflow-hidden rounded-[12px] border border-[#e5e5e5] bg-white shadow-[0_1px_3px_rgba(0,0,0,0.04)]">
            <div className="divide-y divide-[#eeeeee]">
              {quotes.map((quote) => {
                const policy = findTldPolicy(quote.domainName);
                const tldLabel =
                  policy?.tld?.toUpperCase() ??
                  `.${quote.domainName.split('.').slice(1).join('.').toUpperCase()}`;

                return (
                  <div key={quote.quoteId} className="p-6">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="flex items-start gap-4">
                        <div
                          aria-hidden="true"
                          className="flex h-14 w-14 shrink-0 items-center justify-center rounded-[8px] bg-[#111111] text-[24px] leading-none"
                        >
                          🌐
                        </div>
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h2 className="font-[family-name:var(--font-mono)] text-[17px] font-semibold text-[#171717]">
                              {quote.displayName}
                            </h2>
                            {policy?.hasSpecialRequirements && (
                              <RequirementsBadge summary={policy.requirementSummary} />
                            )}
                          </div>
                          <p className="mt-0.5 text-[12.5px] text-[#737373]">
                            {quote.operation === 'TRANSFER'
                              ? `${tldLabel} · Domain Transfer · ${transferRuleFor(quote.domainName).addsYear ? 'includes 1-year extension' : 'expiry date unchanged'}`
                              : `${tldLabel} · ${quote.years} ${quote.years === 1 ? 'Year' : 'Years'} · Domain Registration`}
                          </p>
                          {quote.operation === 'TRANSFER' && transferRuleFor(quote.domainName).method === 'IPS_TAG' && (
                            <p className="mt-2.5 max-w-[420px] rounded-[8px] bg-[#f7fee7] px-3 py-2 text-[12.5px] text-[#3f6212]">
                              No code needed. Only after paying here, ask your current registrar to change the IPS tag to{' '}
                              <code className="font-semibold">{transferRuleFor(quote.domainName).ipsTag}</code>.
                            </p>
                          )}
                          {quote.operation === 'TRANSFER' && transferRuleFor(quote.domainName).method === 'AUTH_CODE' && (
                            <div className="mt-2.5 max-w-[340px]">
                              <Input
                                label="EPP / Authorization Code"
                                placeholder="From your current registrar"
                                required
                                value={authCodes[quote.quoteId] ?? ''}
                                onChange={(e) =>
                                  setAuthCodes((prev) => ({ ...prev, [quote.quoteId]: e.target.value }))
                                }
                              />
                            </div>
                          )}
                          <label className="mt-2.5 inline-flex cursor-pointer items-center gap-2 select-none">
                            <span className="relative flex h-4 w-4 shrink-0 items-center justify-center">
                              <input
                                type="checkbox"
                                checked={Boolean(autoRenewByQuote[quote.quoteId])}
                                onChange={(e) =>
                                  setAutoRenewByQuote((prev) => ({
                                    ...prev,
                                    [quote.quoteId]: e.target.checked,
                                  }))
                                }
                                className="peer sr-only"
                              />
                              <span className="flex h-4 w-4 items-center justify-center rounded-[4px] border border-[#d4d4d4] bg-white peer-checked:border-[#65a30d] peer-checked:bg-[#65a30d]">
                                {autoRenewByQuote[quote.quoteId] && (
                                  <Check className="h-3 w-3 text-white" strokeWidth={2.25} />
                                )}
                              </span>
                            </span>
                            <span className="text-[12.5px] text-[#525252]">
                              Enable automatic renewal ({formatDisplayMoneyMinor(quote.renewalMinor, quote.currency, displayCurrency)}/yr)
                            </span>
                          </label>
                        </div>
                      </div>

                      <div className="text-right">
                        <div className="font-[family-name:var(--font-mono)] text-[18px] font-semibold tabular-nums text-[#4d7c0f]">
                          {formatDisplayMoneyMinor(quote.totalMinor, quote.currency, displayCurrency)}
                        </div>
                        {quote.addonsTotalMinor > 0 && (
                          <div className="text-[11.5px] text-[#737373]">incl. add-ons</div>
                        )}
                        {quote.intro?.applied && (
                          <div className="text-[11.5px] font-medium text-[#4d7c0f]">
                            First year {formatDisplayMoneyMinor(quote.intro.firstYearMinor, quote.currency, displayCurrency)} (save{' '}
                            {formatDisplayMoneyMinor(quote.intro.savingsMinor, quote.currency, displayCurrency)})
                          </div>
                        )}
                        {quote.intro && !quote.intro.applied && (
                          <div className="max-w-[220px] text-[11.5px] text-[#b45309]">
                            Register for {quote.intro.requiredYears}+ years to get the first year for{' '}
                            {formatDisplayMoneyMinor(quote.intro.firstYearMinor, quote.currency, displayCurrency)}
                          </div>
                        )}
                        <div className="text-[12px] text-[#737373]">
                          Renews {formatDisplayMoneyMinor(quote.renewalMinor, quote.currency, displayCurrency)}/yr
                        </div>
                      </div>
                    </div>
                    <RegistryDataForm
                      quote={quote}
                      profile={user as unknown as import('@zoiko/shared').RegistrantProfile}
                      disabled={expired || submitting}
                      onSaved={(updated) => setQuotes((prev) => prev.map((q) => (q.quoteId === updated.quoteId ? updated : q)))}
                    />
                    {!expired && quote.operation !== 'TRANSFER' && (
                      <div className="-mx-6 -mb-6 mt-4">
                        <AddonPicker
                          catalog={addonCatalog}
                          selected={quote.addons.map((a) => a.addonKey)}
                          onToggle={(key, next) => void toggleAddon(quote, key, next)}
                          displayCurrency={displayCurrency}
                          busy={repricingQuoteId === quote.quoteId || submitting}
                          domainLabel={quote.domainName}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 gap-4 border-t border-[#eeeeee] bg-[#fafafa]/70 p-6 text-[13px] sm:grid-cols-2">
              <div>
                <div className="flex items-center gap-2 font-semibold text-[#171717]">
                  <ShieldCheck className="h-4 w-4 text-[#4d7c0f]" strokeWidth={1.75} />
                  Included with CORE ($0)
                </div>
                <p className="mt-1 text-[12.5px] leading-[18px] text-[#525252]">
                  Eligible registration privacy, DNSSEC, registrar transfer lock, 2-provider authoritative DNS, and free transfer-out auth codes.
                </p>
              </div>
              <div>
                <div className="font-semibold text-[#171717]">Account holder</div>
                <p className="mt-1 text-[12.5px] leading-[18px] text-[#525252]">
                  {user.displayName} ({user.email})
                </p>
              </div>
            </div>
          </section>

          <StripePaymentBox
            configured={paymentConfig.configured}
            publishableKey={paymentConfig.publishableKey}
            clientSecret={clientSecret}
            loading={intentLoading}
            error={intentError}
            onBindConfirm={bindStripeConfirm}
            note={
              allTransfer
                ? 'Your card is only charged if the order goes through. A transfer that cannot complete is refunded automatically.'
                : hasTransfer
                  ? 'Your card is only charged if the order goes through. Registrations and renewals are final; a transfer that cannot complete is refunded automatically.'
                  : undefined
            }
          />

          <section
            ref={agreementRef}
            className={`rounded-[12px] border bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.04)] transition-colors ${
              submitError && !acceptedTerms
                ? 'border-[#dc2626] ring-2 ring-[#dc2626]/15'
                : 'border-[#e5e5e5]'
            }`}
          >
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
                I accept the {agreementLabel} and understand that today&apos;s charge of{' '}
                <span className="font-semibold">{formattedTotal}</span> {consentFinePrint}
              </span>
            </label>

            {submitError && (
              <div
                role="alert"
                className="mt-4 rounded-[6px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-3 py-2 text-[13px] text-[#dc2626]"
              >
                {submitError}
              </div>
            )}
          </section>
        </div>

        {/* Right Column: Matching Order Summary Card */}
        <aside className="h-fit rounded-[12px] border border-[#e5e5e5] bg-[#fafafa] p-6 shadow-[0_1px_3px_rgba(0,0,0,0.04)]">
          <h2 className="text-[20px] font-semibold tracking-[-0.01em] text-[#171717]">
            Order Summary
          </h2>
          <p className="mt-1 border-b border-[#e5e5e5] pb-4 text-[13px] text-[#525252]">
            {quotes.length} {quotes.length === 1 ? 'item' : 'items'}
          </p>

          <dl className="mt-4 space-y-2 text-[13px]">
            {quotes.map((q) => (
              <React.Fragment key={q.quoteId}>
                <div className="flex justify-between gap-2">
                  <dt className="truncate font-mono text-[#525252]">
                    {q.displayName} ({q.years}y)
                  </dt>
                  <dd className="shrink-0 font-mono font-medium tabular-nums text-[#171717]">
                    {formatDisplayMoneyMinor(q.totalMinor - q.addonsTotalMinor, q.currency, displayCurrency)}
                  </dd>
                </div>
                <AddonLines lines={q.addons} currency={q.currency} displayCurrency={displayCurrency} />
              </React.Fragment>
            ))}
          </dl>

          {/* Coupon Code */}
          <div className="mt-4 border-t border-[#e5e5e5] pt-4">
            <label htmlFor="checkout-coupon" className="block text-[12px] font-medium text-[#525252]">
              Promo / Coupon Codes
            </label>
            <div className="mt-1.5 flex gap-2">
              <input
                id="checkout-coupon"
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
                    const res = await validateCoupon({
                      codes: nextCodes,
                      quoteIds: quotes.map((q) => q.quoteId),
                    });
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
                            const res = await validateCoupon({
                              codes: remaining,
                              quoteIds: quotes.map((q) => q.quoteId),
                            });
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
                      -{formatDisplayMoneyMinor(line.discountMinor, appliedCoupon.currency, displayCurrency)}
                    </span>
                  </div>
                ))}
                {appliedCoupon.limitedByPriceFloor && (
                  <p className="text-[11.5px] text-[#737373]">
                    Discount reduced to the lowest price we can offer for this order.
                  </p>
                )}
              </div>
            )}
          </div>

          {showTax && taxSummary && (
            <div className="mt-3 space-y-1 text-[13px] text-[#525252]">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">
                  {formatDisplayMoneyMinor(taxSummary.subtotalMinor, taxSummary.currency, displayCurrency)}
                </span>
              </div>
              {taxSummary.lines.filter((l) => l.amountMinor > 0).length > 0 ? (
                taxSummary.lines
                  .filter((l) => l.amountMinor > 0)
                  .map((l, i) => (
                    <div key={i} className="flex justify-between">
                      <span>
                        {l.displayName} {Number(l.percentage)}%{l.state ? ` (${l.state})` : ''}
                      </span>
                      <span className="font-mono tabular-nums">
                        {formatDisplayMoneyMinor(l.amountMinor, taxSummary.currency, displayCurrency)}
                      </span>
                    </div>
                  ))
              ) : (
                <div className="flex justify-between">
                  <span>Tax</span>
                  <span className="font-mono tabular-nums">
                    {formatDisplayMoneyMinor(0, taxSummary.currency, displayCurrency)}
                  </span>
                </div>
              )}
              {taxSummary.reverseCharge && (
                <p className="text-[11.5px] text-[#737373]">
                  Reverse charge: VAT is not charged because {taxSummary.customerTaxId} is a registered business. You account for it.
                </p>
              )}
            </div>
          )}

          <CartEmailSummaryLine domainNames={quotes.map((q) => q.domainName)} displayCurrency={displayCurrency} />

          {mailPlan && mailMinor > 0 && cartEmail && (
            <div className="mt-4 space-y-1.5 border-t border-[#e5e5e5] pt-3 text-[13px] text-[#525252]">
              <div className="text-[12px] font-semibold uppercase tracking-wide text-[#737373]">Price breakdown</div>
              <div className="flex justify-between gap-3">
                <span>Domain{quotes.length === 1 ? '' : 's'} ({quotes.length} item{quotes.length === 1 ? '' : 's'}{showTax ? ', incl. tax' : ''})</span>
                <span className="font-mono tabular-nums">{formattedDomainsTotal}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span>
                  {mailPlan.name}: {cartEmail.seats} mailbox{cartEmail.seats === 1 ? '' : 'es'} ({cartEmail.interval === 'YEAR' ? 'yearly' : 'monthly'}, + tax)
                </span>
                <span className="font-mono tabular-nums">{formatDisplayMoneyMinor(mailMinor, mailPlan.currency, displayCurrency)}</span>
              </div>
            </div>
          )}

          <div className="mt-4 flex items-baseline justify-between gap-3 border-t border-[#e5e5e5] pt-4">
            <span className="text-[16px] font-semibold text-[#171717]">Total due today</span>
            <span className="font-[family-name:var(--font-mono)] text-[22px] font-semibold tabular-nums text-[#4d7c0f]">
              {formattedTotal}
            </span>
          </div>
          {displayCurrency !== 'USD' && (
            <div className="mt-1 text-right text-[12px] font-medium text-[#525252]">
              Final bill debited in USD: <span className="font-mono">{formattedBilledTotal}</span>
            </div>
          )}

          {submitError && (
            <div
              role="alert"
              className="mt-4 rounded-[8px] border border-[#dc2626]/25 bg-[#dc2626]/[0.06] px-3 py-2 text-[12.5px] font-medium text-[#dc2626]"
            >
              {submitError}
            </div>
          )}

          <Button
            type="submit"
            variant="primary"
            disabled={expired || repricingQuoteId !== null || intentLoading}
            loading={submitting}
            loadingText="Submitting order"
            className="mt-4 h-12 w-full rounded-[8px] text-[14.5px] font-semibold"
          >
            Confirm and pay {formattedTotal}
          </Button>

          <Link
            href="/cart"
            className="mt-2.5 flex h-10 w-full items-center justify-center rounded-[8px] border border-[#e5e5e5] bg-white text-[13.5px] font-medium text-[#171717] hover:bg-[#f4f4f5]"
          >
            Back to Your Cart
          </Link>

          <div className="mt-5 border-t border-[#e5e5e5] pt-4 text-center">
            <div className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#171717]">
              <Lock className="h-3.5 w-3.5 text-[#525252]" strokeWidth={1.75} />
              Secure Payment
            </div>
          </div>
        </aside>
      </form>
    </div>
  );
}

export default function MultiCheckoutPage() {
  return (
    <PortalShell>
      <Suspense fallback={<Loader />}>
        <MultiCheckoutInner />
      </Suspense>
    </PortalShell>
  );
}
