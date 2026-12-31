'use client';
// One email domain: its mailboxes, forwards and DNS records — nothing from other domains.
import { BackButton } from '@/components/ui/PageBackButton';
import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { ExternalLink, Trash2 } from 'lucide-react';
import type { MailboxDto, MailOverviewDto } from '@zoiko/shared';
import { Loader } from '@/components/ui/Loader';
import {
  card,
  DomainKind,
  DomainsSection,
  ForwardsSection,
  StatusPill,
  UsersSection,
  type Feedback,
} from '@/features/email/EmailSections';
import { useStepUp } from '@/features/email/useStepUp';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import { mailApi } from '@/lib/mail-api';

type Tab = 'mailboxes' | 'forwards' | 'dns';

function EmailDomainContent() {
  const { mailDomainId } = useParams<{ mailDomainId: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const { user, notify } = usePortal();
  const { ensure, dialog } = useStepUp(Boolean(user.totpConfigured));
  const [overview, setOverview] = useState<MailOverviewDto | null>(null);
  const [mailboxes, setMailboxes] = useState<MailboxDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const fb: Feedback = useMemo(
    () => ({
      ok: (message) => notify({ type: 'success', message }),
      fail: (err, fallback) => notify({ type: 'error', message: err instanceof Error ? err.message : fallback }),
    }),
    [notify],
  );

  const reload = useCallback(async () => {
    try {
      const [o, m] = await Promise.all([mailApi.overview(), mailApi.mailboxes()]);
      setOverview(o);
      setMailboxes(m);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load this domain');
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const d = overview?.domains.find((x) => x.mailDomainId === mailDomainId) ?? null;
  const forwarding = overview?.forwardingAvailable !== false;
  const requested = params.get('tab') as Tab | null;
  const tab: Tab = requested === 'forwards' && forwarding ? 'forwards' : requested === 'dns' ? 'dns' : 'mailboxes';
  const go = (t: Tab) => router.push(`/email/domains/${encodeURIComponent(mailDomainId)}${t === 'mailboxes' ? '' : `?tab=${t}`}`, { scroll: false });

  if (error) return <p className="mx-auto mt-8 max-w-[1100px] rounded-[10px] bg-[#fef2f2] px-4 py-3 text-[13px] text-[#dc2626]">{error}</p>;
  if (!overview) return <Loader />;
  if (!d) {
    return (
      <div className="mx-auto w-full max-w-[1100px] px-0 py-5 sm:px-6 sm:py-8">
        <p className={`${card} text-[13px] text-[#737373]`}>
          This domain has no email in your account.{' '}
          <Link href="/email?tab=domains" className="font-medium text-[#4d7c0f] hover:underline">
            Back to email domains
          </Link>
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-5 px-0 py-5 sm:px-6 sm:py-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 font-mono text-[24px] font-semibold tracking-[-0.01em] text-[#171717]">
            <BackButton href="/email?tab=domains" label="Back to email domains" />
            {d.domainName}
          </h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[12.5px] text-[#737373]">
            <DomainKind elsewhere={Boolean(d.registeredElsewhere)} />
            <StatusPill status={d.status} />
            <span>
              {d.mailboxCount} mailbox{d.mailboxCount === 1 ? '' : 'es'}
            </span>
          </div>
        </div>
        {d.domainId && (
          <Link
            href={`/domains/${d.domainId}`}
            className="inline-flex items-center gap-1 text-[13px] font-medium text-[#4d7c0f] hover:underline"
          >
            Domain settings <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        )}
      </div>

      <nav className="flex flex-wrap gap-1 border-b border-[#e5e5e5]" aria-label="Domain email sections">
        {([
          ['mailboxes', `Mailboxes (${d.mailboxCount})`],
          ...(forwarding ? [['forwards', 'Forwards'] as const] : []),
          ['dns', 'DNS & setup'],
        ] as Array<readonly [Tab, string]>).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => go(id)}
            className={`-mb-px border-b-2 px-3 py-2 text-[13.5px] font-medium ${
              tab === id ? 'border-[#84cc16] text-[#171717]' : 'border-transparent text-[#737373] hover:text-[#171717]'
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      {tab === 'mailboxes' && (
        <UsersSection overview={overview} mailboxes={mailboxes} reload={reload} ensureStepUp={ensure} fb={fb} mailDomainId={d.mailDomainId} />
      )}
      {tab === 'forwards' && <ForwardsSection overview={overview} fb={fb} mailDomainId={d.mailDomainId} />}
      {tab === 'dns' && <DomainsSection overview={{ ...overview, domains: [d] }} reload={reload} ensureStepUp={ensure} fb={fb} />}

      <div className={`${card} flex flex-wrap items-center justify-between gap-3 border-[#fecaca]`}>
        <div>
          <h2 className="text-[15px] font-semibold text-[#171717]">Delete this domain from email</h2>
          <p className="mt-0.5 text-[13px] text-[#737373]">
            {d.mailboxCount > 0
              ? `Delete its ${d.mailboxCount} mailbox${d.mailboxCount === 1 ? '' : 'es'} first. Then the domain can be removed.`
              : `Removes ${d.domainName} and its forwards from Zoiko Mail, and its email DNS records. The domain itself is not affected.`}
          </p>
        </div>
        <button
          type="button"
          disabled={deleting || d.mailboxCount > 0}
          onClick={async () => {
            if (!window.confirm(`Delete ${d.domainName} from email? This cannot be undone.`)) return;
            if (!(await ensure())) return;
            setDeleting(true);
            try {
              await mailApi.removeDomain(d.mailDomainId);
              fb.ok(`${d.domainName} was removed from email`);
              router.push('/email?tab=domains');
            } catch (err) {
              fb.fail(err, 'Unable to delete this domain');
              setDeleting(false);
            }
          }}
          className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[#fca5a5] bg-white px-4 text-[13px] font-semibold text-[#dc2626] hover:bg-[#fef2f2] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Trash2 className="h-4 w-4" />
          {deleting ? 'Deleting…' : 'Delete domain'}
        </button>
      </div>
      {dialog}
    </div>
  );
}

export default function EmailDomainPage() {
  return (
    <PortalShell>
      <Suspense fallback={<Loader />}>
        <EmailDomainContent />
      </Suspense>
    </PortalShell>
  );
}
