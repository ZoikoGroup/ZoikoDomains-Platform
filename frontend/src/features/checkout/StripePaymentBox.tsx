'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { loadStripe, type Appearance, type Stripe } from '@stripe/stripe-js';
import { CreditCard, Lock } from 'lucide-react';
import { guessCountryCode, HIDE_STRIPE_COUNTRY, StripeCountryField } from './StripeCountryField';

const stripeCache = new Map<string, Promise<Stripe | null>>();

function getStripePromise(publishableKey: string): Promise<Stripe | null> {
  const existing = stripeCache.get(publishableKey);
  if (existing) return existing;
  const created = loadStripe(publishableKey);
  stripeCache.set(publishableKey, created);
  return created;
}

const DEFAULT_NOTE =
  'Your card is only charged if the domain registration succeeds. All completed purchases are final and non-refundable.';

function InnerPaymentForm({
  onBindConfirm,
  note,
}: {
  onBindConfirm: (fn: (() => Promise<string>) | null) => void;
  note: string;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [country, setCountry] = useState(guessCountryCode);

  useEffect(() => {
    if (!stripe || !elements) {
      onBindConfirm(null);
      return;
    }

    onBindConfirm(async () => {
      const result = await stripe.confirmPayment({
        elements,
        redirect: 'if_required',
        confirmParams: { payment_method_data: { billing_details: { address: { country } } } },
      });
      if (result.error) {
        throw new Error(result.error.message ?? 'Card verification failed. Please check your details.');
      }
      const pi = result.paymentIntent;
      if (!pi || (pi.status !== 'requires_capture' && pi.status !== 'succeeded')) {
        throw new Error('Payment authorization did not complete. Please try again.');
      }
      return pi.id;
    });

    return () => onBindConfirm(null);
  }, [stripe, elements, onBindConfirm, country]);

  return (
    <div className="space-y-3">
      <PaymentElement options={{ layout: 'tabs', fields: HIDE_STRIPE_COUNTRY }} />
      <StripeCountryField value={country} onChange={setCountry} />
      <p className="flex items-center gap-1.5 text-[12px] text-[#737373]">
        <Lock className="h-3.5 w-3.5 text-[#0a7c78]" strokeWidth={1.75} />
        {note}
      </p>
    </div>
  );
}

interface StripePaymentBoxProps {
  configured: boolean;
  publishableKey: string | null;
  clientSecret: string | null;
  loading: boolean;
  error: string | null;
  onBindConfirm: (fn: (() => Promise<string>) | null) => void;
  /** Line under the card form; defaults to the domain checkout wording. */
  note?: string;
}

/** Stripe Elements look for light and dark mode, matching the portal. */
export function stripeAppearance(isDark: boolean): Appearance {
  return isDark
    ? {
        theme: 'night',
        variables: {
          colorPrimary: '#D8EC36',
          colorPrimaryText: '#181a15',
          colorBackground: '#1a1d16',
          colorText: '#f5f5f5',
          colorTextSecondary: '#b5b5b5',
          colorTextPlaceholder: '#7c8272',
          colorDanger: '#f87171',
          borderRadius: '6px',
        },
        rules: {
          '.Label': { color: '#e5e5e5' },
          '.TermsText': { color: '#b5b5b5' },
          '.Input': { backgroundColor: '#12140f', borderColor: '#33382b', color: '#f5f5f5' },
          '.Input:focus': { borderColor: '#D8EC36', boxShadow: '0 0 0 1px #D8EC36' },
          '.Tab': { backgroundColor: '#12140f', borderColor: '#33382b', color: '#e5e5e5' },
          '.Tab:hover': { backgroundColor: '#1d2216', borderColor: '#6b7a2a', color: '#ffffff' },
          '.Tab--selected': { backgroundColor: '#232b14', borderColor: '#D8EC36', color: '#ffffff', boxShadow: '0 0 0 1px #D8EC36' },
          '.Tab--selected:hover': { backgroundColor: '#2a3418', borderColor: '#D8EC36', color: '#ffffff' },
          '.Tab--selected:focus': { borderColor: '#D8EC36', boxShadow: '0 0 0 2px rgba(216, 236, 54, 0.4)' },
          '.TabLabel': { color: '#e5e5e5' },
          '.TabLabel--selected': { color: '#ffffff' },
          '.TabIcon': { fill: '#e5e5e5', color: '#e5e5e5' },
          '.TabIcon:hover': { fill: '#ffffff', color: '#ffffff' },
          '.TabIcon--selected': { fill: '#D8EC36', color: '#D8EC36' },
          '.TabIcon--selected:hover': { fill: '#D8EC36', color: '#D8EC36' },
          '.CheckboxInput': { backgroundColor: '#12140f', borderColor: '#33382b' },
          '.CheckboxInput--checked': { backgroundColor: '#D8EC36', borderColor: '#D8EC36' },
        },
      }
    : {
        theme: 'stripe',
        variables: { colorPrimary: '#0a7c78', colorText: '#171717', borderRadius: '6px' },
      };
}

/** Follows the portal's dark mode (html.dark) so Stripe's labels stay readable on a dark card. */
export function useIsDark(): boolean {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    const read = () => setDark(root.classList.contains('dark'));
    read();
    const obs = new MutationObserver(read);
    obs.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);
  return dark;
}

export function StripePaymentBox({
  configured,
  publishableKey,
  clientSecret,
  loading,
  error,
  onBindConfirm,
  note = DEFAULT_NOTE,
}: StripePaymentBoxProps) {
  const isDark = useIsDark();
  const stripePromise = useMemo(
    () => (publishableKey ? getStripePromise(publishableKey) : null),
    [publishableKey],
  );

  return (
    <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.04)]">
      <div className="mb-4 flex items-center justify-between gap-2 border-b border-[#eeeeee] pb-3">
        <div className="flex items-center gap-2">
          <CreditCard className="h-4 w-4 text-[#0a7c78]" strokeWidth={1.75} />
          <h2 className="text-[15px] font-semibold text-[#171717]">Payment method</h2>
        </div>
        <span className="text-[11.5px] font-medium text-[#737373]">Powered by Stripe</span>
      </div>

      {!configured ? (
        <div className="rounded-[8px] border border-[#f59e0b]/30 bg-[#fef3e2]/60 px-4 py-3 text-[13px] text-[#9a5b13]">
          Stripe test keys are not set in <code className="font-mono">.env</code> yet (
          <code className="font-mono">STRIPE_SECRET_KEY</code> and{' '}
          <code className="font-mono">NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY</code>). You can still
          complete test orders in sandbox mode, or add your Stripe test keys to test live card holds.
        </div>
      ) : error ? (
        <div
          role="alert"
          className="rounded-[8px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-4 py-3 text-[13px] text-[#dc2626]"
        >
          {error}
        </div>
      ) : loading || !clientSecret || !stripePromise ? (
        <div className="py-4 text-[13.5px] text-[#737373]">Preparing secure card form…</div>
      ) : (
        <Elements
          key={isDark ? 'dark' : 'light'}
          stripe={stripePromise}
          options={{ clientSecret, appearance: stripeAppearance(isDark) }}
        >
          <InnerPaymentForm onBindConfirm={onBindConfirm} note={note} />
        </Elements>
      )}
    </section>
  );
}
