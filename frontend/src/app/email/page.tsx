'use client';

import { PageBackButton } from '@/components/ui/PageBackButton';
import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import type { MailBillingDto, MailboxDto, MailOverviewDto } from '@zoiko/shared';
import { Plus } from 'lucide-react';
import { Loader } from '@/components/ui/Loader';
import {
  AddDomainSection,
  BillingBanner,
  DomainExpiryBanner,
  BillingSection,
  DomainsSection,
  ForwardsSection,
  OverviewSection,
  UsersSection,
  type Feedback,
} from '@/features/email/EmailSections';
import { useStepUp } from '@/features/email/useStepUp';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import { mailApi } from '@/lib/mail-api';

type Tab = 'overview' | 'users' | 'forwards' | 'domains' | 'billing';
const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'users', label: 'Email users' },
  { id: 'forwards', label: 'Forwards' },
  { id: 'domains', label: 'Domains & DNS' },
  { id: 'billing', label: 'Plan & billing' },
];

function parseTab(v: string | null): Tab {
  return TABS.some((t) => t.id === v) ? (v as Tab) : 'overview';
}

function EmailContent() {
  const router = useRouter();
  const params = useSearchParams();
  const tab = parseTab(params.get('tab'));
  const { user, notify } = usePortal();
  const { ensure, dialog } = useStepUp(Boolean(user.totpConfigured));
  const [overview, setOverview] = useState<MailOverviewDto | null>(null);
  const [mailboxes, setMailboxes] = useState<MailboxDto[]>([]);
  const [billing, setBilling] = useState<MailBillingDto | null>(null);
  const [addingDomain, setAddingDomain] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fb: Feedback = useMemo(
    () => ({
      ok: (message) => notify({ type: 'success', message }),
      fail: (err, fallback) => notify({ type: 'error', message: err instanceof Error ? err.message : fallback }),
    }),
    [notify],
  );

  const reload = useCallback(async () => {
    try {
      const [o, m, b] = await Promise.all([mailApi.overview(), mailApi.mailboxes(), mailApi.billing()]);
      setOverview(o);
      setMailboxes(m);
      setBilling(b);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load email');
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const go = (t: Tab) => router.push(t === 'overview' ? '/email' : `/email?tab=${t}`, { scroll: false });

  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-5 px-6 py-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-[26px] font-semibold tracking-[-0.02em] text-[#171717]">
            <PageBackButton />
            Email
          </h1>
          <p className="mt-1 text-[14px] text-[#525252]">Professional email on your own domains: mailboxes, aliases, forwards and billing.</p>
        </div>
        <button
          type="button"
          onClick={() => {
            go('overview');
            setAddingDomain(true);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className="inline-flex h-10 items-center gap-1.5 rounded-[8px] bg-[#D8EC36] px-4 text-[14px] font-semibold text-[#181a15] hover:bg-[#cbe028] cursor-pointer"
        >
          <Plus className="h-4 w-4" strokeWidth={2.25} /> Add email to a domain
        </button>
      </div>

      <nav className="flex flex-wrap gap-1 border-b border-[#e5e5e5]" aria-label="Email sections">
        {TABS.filter((t) => t.id !== 'forwards' || overview?.forwardingAvailable !== false).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => go(t.id)}
            className={`-mb-px border-b-2 px-3 py-2 text-[13.5px] font-medium ${
              tab === t.id ? 'border-[#84cc16] text-[#171717]' : 'border-transparent text-[#737373] hover:text-[#171717]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <BillingBanner billing={billing} />
      <DomainExpiryBanner overview={overview} />

      {error ? (
        <p className="rounded-[10px] bg-[#fef2f2] px-4 py-3 text-[13px] text-[#dc2626]">{error}</p>
      ) : !overview || !billing ? (
        <Loader />
      ) : (
        <>
          {tab === 'overview' && (
            <>
              {addingDomain && (
                <AddDomainSection
                  existing={overview.domains.map((d) => d.domainName)}
                  onDone={() => {
                    setAddingDomain(false);
                    void reload();
                  }}
                  fb={fb}
                />
              )}
              <OverviewSection overview={overview} onAddDomain={() => setAddingDomain((v) => !v)} fb={fb} />
            </>
          )}
          {tab === 'users' && <UsersSection overview={overview} mailboxes={mailboxes} reload={reload} ensureStepUp={ensure} fb={fb} />}
          {tab === 'forwards' &&
            (overview.forwardingAvailable === false ? (
              <p className="rounded-[10px] bg-[#f5f5f5] px-4 py-3 text-[13px] text-[#525252]">
                Forwarding to outside addresses is not available on your email plan. To receive mail for another
                address, add it as an alias to a mailbox under Email users.
              </p>
            ) : (
              <ForwardsSection overview={overview} fb={fb} />
            ))}
          {tab === 'domains' && <DomainsSection overview={overview} reload={reload} ensureStepUp={ensure} fb={fb} />}
          {tab === 'billing' && <BillingSection billing={billing} reload={reload} ensureStepUp={ensure} fb={fb} />}
        </>
      )}
      {dialog}
    </div>
  );
}

export default function EmailPage() {
  return (
    <PortalShell>
      <Suspense fallback={<Loader />}>
        <EmailContent />
      </Suspense>
    </PortalShell>
  );
}
