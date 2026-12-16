'use client';

import { Select } from '@/components/ui/ListSelect';
import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Lock,
  ShieldCheck,
  ShoppingCart,
  Tag,
  Trash2,
} from 'lucide-react';
import {
  findTldPolicy,
  formatDisplayMoneyMinor,
  formatMoneyMinor,
  type AddonCatalogItemDto,
  type AddonKey,
  type CouponValidationResultDto,
} from '@zoiko/shared';
import { AddonPicker } from '@/features/checkout/AddonPicker';
import { CartEmailSummaryLine } from '@/features/addons/ZoikoMailComingSoon';
import { Button } from '@/components/ui/Button';
import { Loader } from '@/components/ui/Loader';
import { PurchaseStepper } from '@/features/dashboard/PurchaseStepper';
import { RequirementsBadge } from '@/features/dashboard/RequirementsBadge';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import {
  clearCartDomains,
  getCartItems,
  removeFromCart,
  subscribeCart,
  summarizeCartByCurrency,
  updateCartItem,
  type DomainCartItem,
} from '@/lib/cart-store';
import { createQuote, fetchAddonCatalog, validateCoupon } from '@/lib/domain-api';

function formatRenewalMonthYear(years: number): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() + years);
  return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

function ToggleSwitch({
  checked,
  onChange,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-150 cursor-pointer ${
        checked
          ? 'border-[#65a30d] bg-[#65a30d]'
          : 'border-[#d4d4d4] bg-[#e5e5e5]'
      }`}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform duration-150 ${
          checked ? 'translate-x-[22px]' : 'translate-x-[3px]'
        }`}
      />
    </button>
  );
}

function CartContent() {
  const router = useRouter();
  const [items, setItems] = useState<DomainCartItem[]>([]);
  const [mounted, setMounted] = useState(false);
  const [proceeding, setProceeding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [promoOpen, setPromoOpen] = useState(false);
  const [promoCode, setPromoCode] = useState('');
  const [promoMessage, setPromoMessage] = useState<string | null>(null);
  const [promoApplying, setPromoApplying] = useState(false);
  const [appliedCoupon, setAppliedCoupon] = useState<CouponValidationResultDto | null>(null);

  useEffect(() => {
    setItems(getCartItems());
    setMounted(true);
    return subscribeCart(() => setItems(getCartItems()));
  }, []);

  const [addonCatalog, setAddonCatalog] = useState<AddonCatalogItemDto[]>([]);
  useEffect(() => {
    let active = true;
    fetchAddonCatalog()
      .then((rows) => {
        if (active) setAddonCatalog(rows);
      })
      .catch(() => {
        // Add-ons are optional; the cart still works without the catalog.
      });
    return () => {
      active = false;
    };
  }, []);
  const addonPrices = useMemo(
    () => Object.fromEntries(addonCatalog.map((a) => [a.addonKey, a.retailMinor])) as Partial<Record<AddonKey, number>>,
    [addonCatalog],
  );

  const { user } = usePortal();
  const displayCurrency = user.defaultCurrency ?? 'USD';
  const totalsByCurrency = useMemo(() => summarizeCartByCurrency(items, addonPrices), [items, addonPrices]);

  function toggleAddon(item: DomainCartItem, key: AddonKey, next: boolean) {
    const current = item.selectedAddons ?? [];
    const selectedAddons = next ? [...new Set([...current, key])] : current.filter((k) => k !== key);
    setItems(updateCartItem(item.domainName, { selectedAddons }));
  }

  async function handleContinueToCheckout() {
    if (items.length === 0) return;
    setError(null);
    setProceeding(true);
    try {
      const quotes = await Promise.all(
        items.map((item) =>
          createQuote({
            domainName: item.domainName,
            operation: 'REGISTER',
            years: item.years,
            // Only add-ons that are still offered; the server re-prices and validates them.
            selectedAddons: (item.selectedAddons ?? []).filter((k) => addonCatalog.some((a) => a.addonKey === k)),
          }),
        ),
      );
      const quoteIds = quotes.map((q) => q.quoteId).join(',');
      const couponParam =
        appliedCoupon && appliedCoupon.codes.length > 0
          ? `&coupons=${encodeURIComponent(appliedCoupon.codes.join(','))}`
          : '';
      router.push(`/checkout?quotes=${encodeURIComponent(quoteIds)}${couponParam}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to prepare quotes for checkout');
    } finally {
      setProceeding(false);
    }
  }

  async function handleApplyPromo(e: React.FormEvent) {
    e.preventDefault();
    const code = promoCode.trim().toUpperCase();
    if (!code) {
      setPromoMessage('Enter a promo code to apply.');
      return;
    }
    if (appliedCoupon?.codes.includes(code)) {
      setPromoMessage(`Coupon ${code} is already applied.`);
      return;
    }
    const primary = totalsByCurrency[0];
    if (!primary) return;
    setPromoApplying(true);
    setPromoMessage(null);
    try {
      const nextCodes = [...(appliedCoupon?.codes ?? []), code];
      const res = await validateCoupon({
        codes: nextCodes,
        totalMinor: primary.totalMinor,
        currency: primary.currency,
      });
      setAppliedCoupon(res);
      setPromoCode('');
    } catch (err) {
      setPromoMessage(err instanceof Error ? err.message : 'No active promotion matches that code.');
    } finally {
      setPromoApplying(false);
    }
  }

  return (
    <div className="mx-auto max-w-[1040px] space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#e5e5e5] pb-4">
        <div>
          <Link
            href="/domains/search"
            className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#525252] hover:text-[#171717]"
          >
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
            Continue selecting domains
          </Link>
          <h1 className="mt-1.5 text-[28px] font-semibold tracking-[-0.02em] text-[#171717]">
            Your Cart
          </h1>
          <p className="mt-0.5 text-[13.5px] text-[#525252]">
            Transparent domain registration pricing with CORE security included at $0.
          </p>
        </div>

        {items.length > 0 && (
          <button
            type="button"
            onClick={() => setItems(clearCartDomains())}
            className="text-[12.5px] font-medium text-[#737373] hover:text-[#dc2626] underline underline-offset-4 cursor-pointer"
          >
            Clear cart
          </button>
        )}
      </div>

      <PurchaseStepper currentStep={2} cartCount={items.length} />

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-[10px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-4 py-3 text-[13px] text-[#dc2626]"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {!mounted ? (
        <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-8">
          <Loader />
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-10 text-center shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#f4f4f5] text-[#525252]">
            <ShoppingCart className="h-5 w-5" strokeWidth={1.75} />
          </div>
          <h2 className="mt-3 text-[16px] font-semibold text-[#171717]">Your domain cart is empty</h2>
          <p className="mt-1 text-[13.5px] text-[#525252]">
            Search for a domain or brand name and add available extensions to your cart.
          </p>
          <Link
            href="/domains/search"
            className="mt-5 inline-flex h-10 items-center gap-2 rounded-[8px] bg-[#D8EC36] px-5 text-[13.5px] font-medium font-semibold text-[#181a15] hover:bg-[#086965]"
          >
            <span>Select Domains</span>
            <ArrowRight className="h-4 w-4" strokeWidth={2} />
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.65fr)_minmax(310px,1fr)] lg:items-start">
          {/* Left Column: Cart Item Cards */}
          <div className="space-y-4">
            {items.map((item) => {
              const policy = findTldPolicy(item.domainName);
              const minYears = policy?.minYears ?? 1;
              const subtotal = item.unitPriceMinor * item.years;
              const tldLabel = policy?.tld?.toUpperCase() ?? `.${item.domainName.split('.').slice(1).join('.').toUpperCase()}`;

              return (
                <div
                  key={item.domainName}
                  className="overflow-hidden rounded-[12px] border border-[#e5e5e5] bg-white shadow-[0_1px_3px_rgba(0,0,0,0.04)]"
                >
                  {/* Main Domain Row */}
                  <div className="p-4 sm:p-6">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="flex min-w-0 flex-1 items-start gap-3 sm:gap-4">
                        <div
                          aria-hidden="true"
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[8px] bg-[#111111] text-[20px] leading-none sm:h-16 sm:w-16 sm:text-[26px]"
                        >
                          🌐
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h2 className="break-all font-[family-name:var(--font-mono)] text-[16px] font-semibold text-[#171717] sm:text-[18px]">
                              {item.displayName ?? item.domainName}
                            </h2>
                            {item.premium && (
                              <span className="rounded-full bg-[#fef3e2] px-2.5 py-0.5 text-[11px] font-medium text-[#9a5b13]">
                                Registry premium
                              </span>
                            )}
                            {policy?.hasSpecialRequirements && (
                              <RequirementsBadge summary={policy.requirementSummary} />
                            )}
                          </div>
                          <p className="mt-0.5 text-[12.5px] text-[#737373]">
                            {tldLabel} Domain Registration
                          </p>

                          <div className="mt-3 flex flex-wrap items-center gap-3">
                            <Select
                              aria-label={`Registration term for ${item.domainName}`}
                              value={item.years}
                              onChange={(e) =>
                                setItems(
                                  updateCartItem(item.domainName, {
                                    years: Number(e.target.value),
                                  }),
                                )
                              }
                              className="h-10 min-w-[140px] rounded-[6px] border border-[#d4d4d4] bg-white px-3 text-[13.5px] font-medium text-[#171717] focus:border-[#171717] focus:outline-none cursor-pointer"
                            >
                              {Array.from({ length: 11 - minYears }, (_, i) => minYears + i).map((yr) => (
                                <option key={yr} value={yr}>
                                  {yr} {yr === 1 ? 'Year' : 'Years'}
                                </option>
                              ))}
                            </Select>
                          </div>

                          <p className="mt-2.5 text-[12.5px] text-[#525252]">
                            Renews {formatRenewalMonthYear(item.years)}
                            {policy && item.currency === 'USD'
                              ? ` for ${formatDisplayMoneyMinor(policy.renewalMinor, 'USD', displayCurrency)}/yr`
                              : ''}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-col items-end justify-between gap-3">
                        <div className="text-right">
                          <div className="font-[family-name:var(--font-mono)] text-[19px] font-semibold tabular-nums text-[#4d7c0f]">
                            {formatDisplayMoneyMinor(subtotal, item.currency, displayCurrency)}
                          </div>
                          <div className="text-[12px] text-[#737373]">
                            {formatDisplayMoneyMinor(item.unitPriceMinor, item.currency, displayCurrency)} / yr
                          </div>
                        </div>
                        <button
                          type="button"
                          aria-label={`Remove ${item.domainName}`}
                          onClick={() => setItems(removeFromCart(item.domainName))}
                          className="rounded-[6px] p-1.5 text-[#737373] hover:bg-[#fef2f2] hover:text-[#dc2626] cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Included CORE Protection + Auto-Renew Toggle Rows */}
                  <div className="divide-y divide-[#eeeeee] border-t border-[#eeeeee] bg-[#fafafa]/70">
                    <div className="flex items-start justify-between gap-4 px-4 py-4 sm:px-6">
                      <div className="flex items-start gap-3">
                        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#4d7c0f]" strokeWidth={1.75} />
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[14px] font-semibold text-[#171717]">
                              CORE Domain Protection &amp; Privacy
                            </span>
                            <span className="rounded-[4px] bg-[#e0f2fe] px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[#0369a1]">
                              Included $0
                            </span>
                          </div>
                          <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[12.5px] text-[#525252]">
                            <li>Registrar transfer lock, DNSSEC, and authoritative DNS included.</li>
                            <li>WHOIS privacy protection is free: select it under optional add-ons.</li>
                          </ul>
                        </div>
                      </div>
                      <span className="shrink-0 font-[family-name:var(--font-mono)] text-[13.5px] font-semibold text-[#4d7c0f]">
                        $0.00
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:flex-nowrap sm:gap-4 sm:px-6">
                      <div className="flex items-center gap-3">
                        <ToggleSwitch
                          checked={item.autoRenew}
                          onChange={(next) =>
                            setItems(updateCartItem(item.domainName, { autoRenew: next }))
                          }
                          ariaLabel={`Enable auto-renewal for ${item.domainName}`}
                        />
                        <div>
                          <div className="text-[14px] font-semibold text-[#171717]">
                            Automatic Renewal
                          </div>
                          <p className="text-[12.5px] text-[#525252]">
                            Optional — renew automatically before expiration so your domain never lapses.
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>

                  <AddonPicker
                    catalog={addonCatalog}
                    selected={item.selectedAddons ?? []}
                    onToggle={(key, next) => toggleAddon(item, key, next)}
                    displayCurrency={displayCurrency}
                    domainLabel={item.domainName}
                    emailSelectable
                  />
                </div>
              );
            })}
          </div>

          {/* Right Column: GoDaddy-Style Order Summary */}
          <aside className="h-fit rounded-[12px] border border-[#e5e5e5] bg-[#fafafa] p-6 shadow-[0_1px_3px_rgba(0,0,0,0.04)]">
            <h2 className="text-[20px] font-semibold tracking-[-0.01em] text-[#171717]">
              Order Summary
            </h2>
            <p className="mt-1 border-b border-[#e5e5e5] pb-4 text-[13px] text-[#525252]">
              {items.length} {items.length === 1 ? 'item' : 'items'}
            </p>

            <div className="mt-4 flex items-baseline justify-between gap-3">
              <span className="text-[16px] font-semibold text-[#171717]">Subtotal</span>
              <span className="font-[family-name:var(--font-mono)] text-[22px] font-semibold tabular-nums text-[#4d7c0f]">
                {totalsByCurrency
                  .map((t) => formatDisplayMoneyMinor(t.totalMinor, t.currency, displayCurrency))
                  .join(' + ')}
              </span>
            </div>
            {displayCurrency !== 'USD' && (
              <p className="mt-1 text-[12px] font-medium text-[#525252]">
                Final bill will be debited in USD (
                {totalsByCurrency.map((t) => formatMoneyMinor(t.totalMinor, t.currency)).join(' + ')})
              </p>
            )}
            <p className="mt-1 text-[12px] text-[#737373]">
              Subtotal does not include applicable taxes and fees
            </p>
            <CartEmailSummaryLine domainNames={items.map((i) => i.domainName)} />

            {/* Expandable Promo Code */}
            <div className="mt-4">
              <button
                type="button"
                onClick={() => setPromoOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#171717] underline underline-offset-4 hover:text-[#4d7c0f] cursor-pointer"
              >
                <Tag className="h-3.5 w-3.5" strokeWidth={1.75} />
                Have a promo code?
              </button>

              {promoOpen && (
                <form onSubmit={handleApplyPromo} className="mt-2.5 flex gap-2">
                  <input
                    type="text"
                    value={promoCode}
                    onChange={(e) => {
                      setPromoCode(e.target.value.toUpperCase());
                      if (promoMessage) setPromoMessage(null);
                    }}
                    placeholder="Enter promo code"
                    className="h-9 flex-1 rounded-[6px] border border-[#d4d4d4] bg-white px-3 font-mono text-[13px] text-[#171717] placeholder:font-sans focus:border-[#171717] focus:outline-none"
                  />
                  <Button type="submit" variant="secondary" loading={promoApplying} className="h-9 px-3 text-[12.5px]">
                    Apply
                  </Button>
                </form>
              )}
              {promoMessage && (
                <p className="mt-1.5 text-[12px] text-[#dc2626]">{promoMessage}</p>
              )}
              {appliedCoupon && appliedCoupon.applied.length > 0 && (
                <div className="mt-2.5 space-y-1.5 border-t border-[#e5e5e5] pt-2.5">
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
                            setPromoMessage(null);
                            if (remaining.length === 0) {
                              setAppliedCoupon(null);
                              return;
                            }
                            const primary = totalsByCurrency[0];
                            if (!primary) return;
                            try {
                              const res = await validateCoupon({
                                codes: remaining,
                                totalMinor: primary.totalMinor,
                                currency: primary.currency,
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
                  <div className="flex items-center justify-between pt-1 text-[13.5px] font-semibold text-[#171717]">
                    <span>Discounted subtotal</span>
                    <span className="font-mono tabular-nums text-[#4d7c0f]">
                      {formatDisplayMoneyMinor(appliedCoupon.finalTotalMinor, appliedCoupon.currency, displayCurrency)}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <Button
              type="button"
              variant="primary"
              loading={proceeding}
              loadingText="Preparing checkout"
              onClick={() => void handleContinueToCheckout()}
              className="mt-5 h-12 w-full rounded-[8px] text-[14.5px] font-semibold"
            >
              Ready for Checkout
            </Button>

            {/* Secure Payment Footer */}
            <div className="mt-5 border-t border-[#e5e5e5] pt-4 text-center">
              <div className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#171717]">
                <Lock className="h-3.5 w-3.5 text-[#525252]" strokeWidth={1.75} />
                Secure Payment
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

export default function CartPage() {
  return (
    <PortalShell>
      <CartContent />
    </PortalShell>
  );
}
