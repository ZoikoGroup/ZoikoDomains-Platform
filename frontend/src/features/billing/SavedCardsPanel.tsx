'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { loadStripe, type Stripe } from '@stripe/stripe-js';
import { CreditCard, Plus, Trash2 } from 'lucide-react';
import type { SavedCardDto, StepUpMethod } from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { stripeAppearance, useIsDark } from '@/features/checkout/StripePaymentBox';
import { guessCountryCode, HIDE_STRIPE_COUNTRY, StripeCountryField } from '@/features/checkout/StripeCountryField';
import { authAdapter } from '@/lib/auth-adapter';
import { listSavedCards, removeSavedCard, setDefaultCard, startAddCard } from '@/lib/domain-api';

const stripeCache = new Map<string, Promise<Stripe | null>>();
function stripeFor(key: string) {
  if (!stripeCache.has(key)) stripeCache.set(key, loadStripe(key));
  return stripeCache.get(key)!;
}

function AddCardForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [country, setCountry] = useState(guessCountryCode);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!stripe || !elements) return;
    setBusy(true);
    setError(null);
    // Saves the card to the customer's Stripe account (3-D Secure if the bank asks). No charge.
    const result = await stripe.confirmSetup({
      elements,
      redirect: 'if_required',
      confirmParams: {
        payment_method_data: { billing_details: { address: { country } } },
        return_url: `${window.location.origin}/billing/orders?tab=payment-methods`,
      },
    });
    setBusy(false);
    if (result.error) return setError(result.error.message ?? 'The card could not be saved.');
    onDone();
  }

  return (
    <form onSubmit={save} className="space-y-3 rounded-[10px] border border-[#e5e5e5] p-4">
      <PaymentElement options={{ layout: 'tabs', fields: HIDE_STRIPE_COUNTRY }} />
      <StripeCountryField value={country} onChange={setCountry} />
      {error && <p className="text-[12.5px] text-[#dc2626]">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" loading={busy} loadingText="Saving card">
          Save card
        </Button>
        <Button type="button" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <p className="text-[12px] text-[#737373]">Your card is saved with Stripe. It is not charged now.</p>
    </form>
  );
}

/**
 * Billing > Payment methods: saved cards, which one auto-renewals use, add and remove.
 * Removing a card asks for a fresh 6-digit verification (step-up).
 */
export function SavedCardsPanel({ publishableKey, totpConfigured }: { publishableKey: string | null; totpConfigured: boolean }) {
  const isDark = useIsDark();
  const [cards, setCards] = useState<SavedCardDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // Step-up for removal
  const [pendingRemove, setPendingRemove] = useState<SavedCardDto | null>(null);
  const [code, setCode] = useState('');
  const [method, setMethod] = useState<StepUpMethod>(totpConfigured ? 'totp' : 'email_otp');

  const stripePromise = useMemo(() => (publishableKey ? stripeFor(publishableKey) : null), [publishableKey]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setCards(await listSavedCards());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load saved cards');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function beginAdd() {
    setError(null);
    try {
      setClientSecret((await startAddCard()).clientSecret);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add a card');
    }
  }

  async function makeDefault(card: SavedCardDto) {
    setBusyId(card.paymentMethodId);
    setError(null);
    try {
      setCards(await setDefaultCard(card.paymentMethodId));
      setNotice(`Auto-renewals will use ${card.brand.toUpperCase()} •••• ${card.last4}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to change the card');
    } finally {
      setBusyId(null);
    }
  }

  async function askRemove(card: SavedCardDto) {
    setError(null);
    const status = await authAdapter.getStepUpStatus().catch(() => null);
    if (status?.verified) return doRemove(card);
    setPendingRemove(card);
    setCode('');
    const m: StepUpMethod = totpConfigured ? 'totp' : 'email_otp';
    setMethod(m);
    if (m === 'email_otp') await authAdapter.requestStepUpOtp().catch(() => undefined);
  }

  async function doRemove(card: SavedCardDto) {
    setBusyId(card.paymentMethodId);
    try {
      setCards(await removeSavedCard(card.paymentMethodId));
      setNotice(`${card.brand.toUpperCase()} •••• ${card.last4} removed.`);
      setPendingRemove(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove card');
    } finally {
      setBusyId(null);
    }
  }

  async function verifyAndRemove(e: React.FormEvent) {
    e.preventDefault();
    if (!pendingRemove) return;
    try {
      await authAdapter.verifyStepUp(method, code.replace(/\D/g, ''));
      await doRemove(pendingRemove);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid verification code');
    }
  }

  return (
    <div className="space-y-3">
      {error && <p className="rounded-[8px] bg-[#fef2f2] px-3 py-2 text-[12.5px] text-[#dc2626]">{error}</p>}
      {notice && <p className="rounded-[8px] bg-[#f7fee7] px-3 py-2 text-[12.5px] text-[#3f6212]">{notice}</p>}

      {loading ? (
        <p className="text-[13px] text-[#737373]">Loading saved cards…</p>
      ) : cards.length === 0 ? (
        <p className="text-[13px] text-[#737373]">
          No saved cards yet. Add one so domains with auto-renew on can renew without interruption.
        </p>
      ) : (
        <ul className="divide-y divide-[#f4f4f5] rounded-[10px] border border-[#e5e5e5]">
          {cards.map((c) => {
            const expired = new Date(c.expYear, c.expMonth) <= new Date();
            return (
              <li key={c.paymentMethodId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="flex items-center gap-3">
                  <CreditCard className="h-5 w-5 text-[#525252]" strokeWidth={1.75} />
                  <div>
                    <div className="text-[13.5px] font-medium text-[#171717]">
                      {c.brand.toUpperCase()} •••• {c.last4}
                      {c.isDefault && (
                        <span className="ml-2 rounded-full bg-[#ecfccb] px-2 py-0.5 text-[11px] font-semibold text-[#4d7c0f]">
                          Used for auto-renew
                        </span>
                      )}
                    </div>
                    <div className={`text-[12px] ${expired ? 'text-[#dc2626]' : 'text-[#737373]'}`}>
                      {expired ? 'Expired' : 'Expires'} {String(c.expMonth).padStart(2, '0')}/{c.expYear}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  {!c.isDefault && (
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => void makeDefault(c)}
                      className="text-[12.5px] font-medium text-[#4d7c0f] hover:underline disabled:opacity-50"
                    >
                      Use for auto-renew
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => void askRemove(c)}
                    className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#dc2626] hover:underline disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Remove
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {pendingRemove && (
        <form onSubmit={verifyAndRemove} className="space-y-2 rounded-[10px] border border-[#e5e5e5] p-4">
          <p className="text-[13px] text-[#404040]">
            Enter the 6-digit code from {method === 'totp' ? 'your authenticator app' : 'the email we just sent you'} to
            remove {pendingRemove.brand.toUpperCase()} •••• {pendingRemove.last4}.
            {pendingRemove.isDefault && ' Domains set to auto-renew will use another saved card, if you have one.'}
          </p>
          <div className="flex gap-2">
            <input
              className="h-9 w-32 rounded-[8px] border border-[#d4d4d4] px-3 font-mono text-[14px]"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <Button type="submit" variant="primary" loading={busyId !== null} loadingText="Removing">
              Verify &amp; remove
            </Button>
            <Button type="button" variant="secondary" onClick={() => setPendingRemove(null)}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      {clientSecret && stripePromise ? (
        <Elements key={isDark ? 'dark' : 'light'} stripe={stripePromise} options={{ clientSecret, appearance: stripeAppearance(isDark) }}>
          <AddCardForm
            onCancel={() => setClientSecret(null)}
            onDone={() => {
              setClientSecret(null);
              setNotice('Card saved.');
              void load();
            }}
          />
        </Elements>
      ) : (
        <Button type="button" variant="secondary" onClick={() => void beginAdd()} disabled={!publishableKey}>
          <Plus className="mr-1 h-4 w-4" /> Add a card
        </Button>
      )}
    </div>
  );
}
