'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { StripePaymentBox } from '@/features/checkout/StripePaymentBox';
import { getPaymentConfig } from '@/lib/domain-api';
import { errorCode, newRequestKey, zalfieApi } from '@/lib/zalfie-api';
import type { ZalfieBillingQuote, ZalfieBillingTerm, ZalfieCatalogDto, ZalfieEntitlementView, ZalfieSku } from '@/lib/zalfie-types';
import { checkoutErrorMessage, consentText, money, planChoices, shortDate, PLAN_NAME } from './status';

type Step = 'choose' | 'review' | 'pay' | 'done';

interface Props {
  domainId: string;
  domainName: string;
  /** Skip the plan choice (for "pay now" on an overdue plan, or a plan picked on the pricing page). */
  initial?: { sku: ZalfieSku; term: ZalfieBillingTerm };
  onClose: () => void;
  /** Called after a plan was bought or changed, so the page behind can refresh. */
  onChanged: () => void;
}

const card = 'rounded-[10px] border border-[#e5e5e5] bg-white p-4';

/** Choose a plan, see exactly what it costs, agree, pay. Nothing is charged until the last button. */
export function ZalfieCheckout({ domainId, domainName, initial, onClose, onChanged }: Props) {
  const [step, setStep] = useState<Step>(initial ? 'review' : 'choose');
  const [catalog, setCatalog] = useState<ZalfieCatalogDto | null>(null);
  const [account, setAccount] = useState<ZalfieEntitlementView | null>(null);
  const [sku, setSku] = useState<ZalfieSku | null>(initial?.sku ?? null);
  const [term, setTerm] = useState<ZalfieBillingTerm>(initial?.term ?? 'annual');
  const [quote, setQuote] = useState<ZalfieBillingQuote | null>(null);
  const [consent, setConsent] = useState(false);
  const [payment, setPayment] = useState<{ chargeId: string; clientSecret: string; subtotalMinor: number; taxMinor: number; currency: string } | null>(null);
  const [config, setConfig] = useState<{ configured: boolean; publishableKey: string | null }>({ configured: false, publishableKey: null });
  const [confirmFn, setConfirmFn] = useState<(() => Promise<string>) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false); // paid, but we are still waiting for confirmation
  const [scheduled, setScheduled] = useState(false);
  const key = useRef<string>(newRequestKey());

  useEffect(() => {
    zalfieApi.catalog().then(setCatalog).catch((e) => setError(e instanceof Error ? e.message : 'Unable to load plans'));
    zalfieApi.account(domainId).then(setAccount).catch(() => undefined);
    getPaymentConfig().then(setConfig).catch(() => undefined);
  }, [domainId]);

  // Price the chosen plan whenever the choice changes.
  useEffect(() => {
    if (step !== 'review' || !sku) return;
    let live = true;
    setQuote(null);
    setError(null);
    setConsent(false);
    zalfieApi
      .quote(domainId, sku, term)
      .then((q) => live && setQuote(q))
      .catch((e) => live && setError(e instanceof Error ? e.message : 'Unable to price this plan'));
    return () => {
      live = false;
    };
  }, [step, sku, term, domainId]);

  const bindConfirm = useMemo(() => (fn: (() => Promise<string>) | null) => setConfirmFn(() => fn), []);
  const choices = useMemo(() => (catalog ? planChoices(catalog) : []), [catalog]);
  const current = account?.plan;

  async function start() {
    if (!quote || !sku) return;
    setBusy(true);
    setError(null);
    try {
      if (quote.kind === 'SCHEDULED_CHANGE') {
        await zalfieApi.scheduleChange(domainId, sku, term);
        setScheduled(true);
        setStep('done');
        onChanged();
        return;
      }
      const r = await zalfieApi.startCheckout(
        { domainId, sku, term, expectedPriceMinor: quote.subtotalMinor, consent },
        key.current,
      );
      if (quote.subtotalMinor <= 0 || r.charge.status === 'PAID') {
        setStep('done');
        onChanged();
        return;
      }
      if (!r.clientSecret) throw new Error('Please try again.');
      setPayment({ chargeId: r.charge.chargeId, clientSecret: r.clientSecret, subtotalMinor: r.charge.subtotalMinor, taxMinor: r.charge.taxMinor, currency: r.charge.currency });
      setStep('pay');
    } catch (err) {
      key.current = newRequestKey(); // a failed start must not be replayed
      const code = errorCode(err);
      if (code === 'ZALFIE_PRICE_CHANGED') {
        // Show the new price for the customer to accept or walk away.
        setStep('review');
        const q = await zalfieApi.quote(domainId, sku, term).catch(() => null);
        if (q) setQuote(q);
      }
      setError(checkoutErrorMessage(code, err instanceof Error ? err.message : 'Unable to start payment'));
    } finally {
      setBusy(false);
    }
  }

  async function pay() {
    if (!payment || !confirmFn) return;
    setBusy(true);
    setError(null);
    try {
      const paymentIntentId = await confirmFn();
      await zalfieApi.completeCheckout(payment.chargeId, paymentIntentId);
      setStep('done');
      onChanged();
    } catch (err) {
      const code = errorCode(err);
      if (code === 'ZALFIE_PAYMENT_UNCONFIRMED') {
        setPending(true);
        setStep('done');
        onChanged();
        return;
      }
      setError(checkoutErrorMessage(code, err instanceof Error ? err.message : 'Payment failed'));
    } finally {
      setBusy(false);
    }
  }

  const total = payment ? payment.subtotalMinor + payment.taxMinor : 0;

  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-black/40 px-4 py-10" role="dialog" aria-modal="true" aria-label="Choose a plan">
      <div className="w-full max-w-[720px] rounded-[14px] bg-[#fafafa] shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-[#eeeeee] px-6 py-4">
          <div>
            <h2 className="text-[17px] font-semibold text-[#171717]">
              {step === 'done' ? (pending ? 'Payment received' : scheduled ? 'Change scheduled' : 'All set') : 'Choose a plan'}
            </h2>
            <p className="text-[13px] text-[#737373]">For {domainName}</p>
          </div>
          <button type="button" aria-label="Close" disabled={busy} onClick={onClose} className="rounded-[6px] p-1.5 text-[#737373] hover:bg-[#f0f0f0] disabled:opacity-50">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-6 py-5">
          {error && (
            <div role="alert" className="rounded-[8px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-4 py-3 text-[13px] text-[#b91c1c]">
              {error}
            </div>
          )}

          {step === 'choose' && (
            <>
              <TermToggle term={term} onChange={setTerm} />
              {!catalog && !error && <div className="text-[13px] text-[#737373]">Loading plans…</div>}
              <div className="grid gap-3 sm:grid-cols-2">
                {choices.map((c) => {
                  const p = term === 'annual' ? c.annual : c.monthly;
                  const isCurrent = current?.sku === c.sku && current.term === term;
                  const disabled = !c.purchasable || !p?.purchasable || isCurrent;
                  return (
                    <button
                      key={c.sku}
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        setSku(c.sku);
                        key.current = newRequestKey();
                        setStep('review');
                      }}
                      className={`${card} text-left transition-colors ${disabled ? 'opacity-60' : 'hover:border-[#65a30d]'}`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[15px] font-semibold text-[#171717]">{c.name}</span>
                        {c.comingSoon && <span className="rounded-full bg-[#f4f4f5] px-2 py-0.5 text-[11px] text-[#525252]">Coming soon</span>}
                        {isCurrent && <span className="rounded-full bg-[#dcfce7] px-2 py-0.5 text-[11px] text-[#166534]">Your plan</span>}
                      </div>
                      {p && !c.comingSoon && (
                        <div className="mt-2 text-[13px] text-[#171717]">
                          <span className="text-[20px] font-semibold">{money(p.monthlyEquivalentMinor, p.currency)}</span>
                          <span className="text-[#737373]"> / month</span>
                          {term === 'annual' && (
                            <div className="text-[12px] text-[#737373]">
                              Billed {money(p.priceMinor, p.currency)} a year{p.annualSavingsPercent ? ` · save ${p.annualSavingsPercent}%` : ''}
                            </div>
                          )}
                        </div>
                      )}
                      <ul className="mt-3 space-y-1 text-[12.5px] text-[#404040]">
                        <li>{c.unitsPerMonth} credits a month</li>
                        {c.setupGenerations > 0 && <li>First site build included</li>}
                        {c.features.slice(0, 5).map((f) => (
                          <li key={f}>{f}</li>
                        ))}
                      </ul>
                    </button>
                  );
                })}
              </div>
              <p className="text-[12px] text-[#737373]">The domain name itself is a separate purchase and is not part of these prices.</p>
            </>
          )}

          {step === 'review' && sku && (
            <>
              {!quote && !error && <div className="text-[13px] text-[#737373]">Working out your price…</div>}
              {quote && (
                <>
                  <div className={card}>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div>
                        <div className="text-[15px] font-semibold text-[#171717]">{PLAN_NAME[quote.plan.sku]}</div>
                        <div className="text-[12.5px] text-[#737373]">
                          {quote.term === 'annual' ? 'Yearly' : 'Monthly'} · {quote.kind === 'RENEWAL' ? 'overdue renewal' : quote.kind === 'CHANGE' ? 'plan change' : quote.kind === 'SCHEDULED_CHANGE' ? 'starts later' : 'new plan'}
                        </div>
                      </div>
                      <button type="button" className="text-[12.5px] text-[#0a7c78] underline" onClick={() => setStep('choose')}>
                        Change
                      </button>
                    </div>
                    <dl className="mt-3 space-y-1.5 text-[13px]">
                      <Row label={quote.kind === 'SCHEDULED_CHANGE' ? 'Price now' : 'Plan price'} value={quote.kind === 'SCHEDULED_CHANGE' ? 'Nothing to pay now' : money(quote.listPriceMinor, quote.currency)} />
                      {quote.prorationCreditMinor > 0 && <Row label="Credit for the unused part of your current plan" value={`- ${money(quote.prorationCreditMinor, quote.currency)}`} />}
                      {quote.kind !== 'SCHEDULED_CHANGE' && <Row label="Due today (before tax)" value={money(quote.subtotalMinor, quote.currency)} strong />}
                      <Row label={quote.kind === 'SCHEDULED_CHANGE' ? 'Takes effect' : 'Paid until'} value={shortDate(quote.kind === 'SCHEDULED_CHANGE' ? (quote.effectiveAt ?? quote.periodStart) : quote.periodEnd)} />
                      <Row label="Then renews at" value={`${money(quote.renewalPriceMinor, quote.currency)} per ${quote.term === 'annual' ? 'year' : 'month'}`} />
                    </dl>
                    <ul className="mt-3 space-y-1 text-[12.5px] text-[#404040]">
                      <li className="flex gap-1.5"><Check className="mt-0.5 h-3.5 w-3.5 text-[#65a30d]" />{quote.plan.unitsPerMonth} credits a month. Unused credits do not carry over.</li>
                      {quote.includedSetupGenerations > 0 && <li className="flex gap-1.5"><Check className="mt-0.5 h-3.5 w-3.5 text-[#65a30d]" />Your first site build is included.</li>}
                    </ul>
                    <p className="mt-3 text-[12px] text-[#737373]">The domain name is a separate purchase. Sales tax or VAT, if it applies, is added when you pay.</p>
                  </div>
                  {quote.kind !== 'SCHEDULED_CHANGE' && (
                    <label className="flex items-start gap-2 text-[12.5px] text-[#404040]">
                      <input type="checkbox" className="mt-0.5" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                      <span>{consentText(quote)}</span>
                    </label>
                  )}
                  <div className="flex justify-end gap-2">
                    <Button variant="secondary" onClick={() => setStep('choose')} disabled={busy}>Back</Button>
                    <Button
                      variant="primary"
                      loading={busy}
                      loadingText="One moment"
                      disabled={quote.kind !== 'SCHEDULED_CHANGE' && !consent}
                      onClick={() => void start()}
                    >
                      {quote.kind === 'SCHEDULED_CHANGE' ? 'Schedule this change' : quote.subtotalMinor <= 0 ? 'Confirm change' : 'Continue to payment'}
                    </Button>
                  </div>
                </>
              )}
            </>
          )}

          {step === 'pay' && payment && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-white px-4 py-3 text-[13px] ring-1 ring-[#e5e5e5]">
                <span className="text-[#404040]">{sku ? PLAN_NAME[sku] : 'Zalfie'} · {term === 'annual' ? 'yearly' : 'monthly'}</span>
                <span className="font-semibold text-[#171717]">
                  {money(total, payment.currency)}
                  {payment.taxMinor > 0 && <span className="font-normal text-[#737373]"> incl. {money(payment.taxMinor, payment.currency)} tax</span>}
                </span>
              </div>
              <StripePaymentBox
                configured={config.configured}
                publishableKey={config.publishableKey}
                clientSecret={payment.clientSecret}
                loading={false}
                error={null}
                onBindConfirm={bindConfirm}
                note="Your plan renews automatically with this card. To stop it, cancel under Plan & billing before the renewal date. Your site stays online until then."
              />
              <div className="flex justify-end gap-2">
                <Button variant="secondary" disabled={busy} onClick={() => { setPayment(null); setStep('review'); key.current = newRequestKey(); }}>Back</Button>
                <Button variant="primary" loading={busy} loadingText="Paying" disabled={!confirmFn} onClick={() => void pay()}>
                  Pay {money(total, payment.currency)}
                </Button>
              </div>
            </>
          )}

          {step === 'done' && (
            <div className="space-y-3 text-[13.5px] text-[#404040]">
              {pending ? (
                <p>We have your payment details but could not confirm the payment yet. You will not be charged twice. Your plan turns on as soon as it is confirmed, usually within a few minutes. You will get a notification.</p>
              ) : scheduled ? (
                <p>Done. Your current plan keeps working, and the change happens on your renewal date. Nothing was charged.</p>
              ) : (
                <p>Your plan is active. A receipt is available under Plan &amp; billing.</p>
              )}
              <div className="flex justify-end">
                <Button variant="primary" onClick={onClose}>Close</Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-[#737373]">{label}</dt>
      <dd className={strong ? 'font-semibold text-[#171717]' : 'text-[#171717]'}>{value}</dd>
    </div>
  );
}

function TermToggle({ term, onChange }: { term: ZalfieBillingTerm; onChange: (t: ZalfieBillingTerm) => void }) {
  return (
    <div className="inline-flex rounded-[10px] border border-[#e5e5e5] bg-white p-1">
      {(['annual', 'monthly'] as const).map((t) => (
        <button
          key={t}
          type="button"
          onClick={() => onChange(t)}
          className={`rounded-[8px] px-4 py-1.5 text-[13px] font-medium ${term === t ? 'bg-[#171717] text-white' : 'text-[#525252] hover:bg-[#f4f4f5]'}`}
        >
          {t === 'annual' ? 'Yearly' : 'Monthly'}
        </button>
      ))}
    </div>
  );
}
