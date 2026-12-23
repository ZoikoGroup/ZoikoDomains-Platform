'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { zalfieApi } from '@/lib/zalfie-api';
import type { ZalfieEntitlementView } from '@/lib/zalfie-types';
import { ZalfieCheckout } from './ZalfieCheckout';
import { describeStatus, type StatusAction, type StatusTone } from './status';

const TONE: Record<StatusTone, string> = {
  info: 'border-[#bfdbfe] bg-[#eff6ff] text-[#1e3a8a]',
  ok: 'border-[#bbf7d0] bg-[#f0fdf4] text-[#14532d]',
  warn: 'border-[#fde68a] bg-[#fffbeb] text-[#78350f]',
  bad: 'border-[#fecaca] bg-[#fef2f2] text-[#7f1d1d]',
};

/**
 * One line about this site's plan, with the next thing to do. Shows nothing for sites that were free before charging,
 * and nothing while plans are not on sale and there is nothing to say.
 * `refreshKey` changes whenever something happened that may have changed the plan (a build, a publish).
 * `openCheckoutSignal` opens the plan chooser from outside (for example when a publish was refused).
 */
export function ZalfieStatusBanner({
  domainId,
  domainName,
  refreshKey,
  openCheckoutSignal = 0,
  onChanged,
}: {
  domainId: string;
  domainName: string;
  refreshKey?: number;
  openCheckoutSignal?: number;
  onChanged?: () => void;
}) {
  const [account, setAccount] = useState<ZalfieEntitlementView | null>(null);
  const [salesOpen, setSalesOpen] = useState(false);
  const [checkout, setCheckout] = useState<{ sku: 'site' | 'business' | 'commerce' | 'agency'; term: 'monthly' | 'annual' } | 'choose' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    zalfieApi.account(domainId).then(setAccount).catch(() => setAccount(null));
  }, [domainId]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  useEffect(() => {
    zalfieApi
      .catalog()
      .then((c) => setSalesOpen(c.paidEnabled && c.plans.some((p) => p.purchasable)))
      .catch(() => setSalesOpen(false));
  }, []);

  useEffect(() => {
    if (openCheckoutSignal > 0 && salesOpen) setCheckout('choose');
  }, [openCheckoutSignal, salesOpen]);

  const status = account ? describeStatus(account, new Date(), salesOpen) : null;

  async function resume() {
    setBusy(true);
    setError(null);
    try {
      setAccount(await zalfieApi.resume(domainId));
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to resume');
    } finally {
      setBusy(false);
    }
  }

  function act(a: StatusAction) {
    if (a === 'choose_plan') setCheckout('choose');
    else if (a === 'pay_now' && account?.plan && account.plan.term !== 'none' && account.plan.sku !== 'preview' && account.plan.sku !== 'app') {
      setCheckout({ sku: account.plan.sku, term: account.plan.term });
    } else if (a === 'resume') void resume();
  }

  const label: Record<StatusAction, string> = {
    choose_plan: 'Choose a plan',
    pay_now: 'Pay now',
    resume: 'Keep my plan',
    manage: 'Plan & billing',
    export: 'Download my site',
  };

  return (
    <>
      {status && (
        <div role="status" className={`flex flex-wrap items-center justify-between gap-3 rounded-[10px] border px-4 py-3 text-[13px] ${TONE[status.tone]}`}>
          <div className="min-w-0 flex-1">
            <div className="font-semibold">{status.title}</div>
            <div className="mt-0.5 opacity-90">{error ?? status.message}</div>
          </div>
          <div className="flex flex-wrap gap-2">
            {status.actions.map((a) =>
              a === 'manage' ? (
                <Link key={a} href={`/zalfie/billing?domainId=${encodeURIComponent(domainId)}`} className="inline-flex h-9 items-center rounded-[6px] border border-current/30 bg-white/70 px-3 text-[13px] font-medium hover:bg-white">
                  {label[a]}
                </Link>
              ) : a === 'export' ? (
                <a key={a} href={zalfieApi.exportUrl(domainId)} className="inline-flex h-9 items-center rounded-[6px] border border-current/30 bg-white/70 px-3 text-[13px] font-medium hover:bg-white">
                  {label[a]}
                </a>
              ) : (
                <Button key={a} variant={a === 'resume' ? 'secondary' : 'primary'} className="!h-9" loading={busy && a === 'resume'} onClick={() => act(a)}>
                  {label[a]}
                </Button>
              ),
            )}
          </div>
        </div>
      )}
      {checkout && (
        <ZalfieCheckout
          domainId={domainId}
          domainName={domainName}
          initial={checkout === 'choose' ? undefined : checkout}
          onClose={() => setCheckout(null)}
          onChanged={() => {
            load();
            onChanged?.();
          }}
        />
      )}
    </>
  );
}
