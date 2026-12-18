'use client';
// One email user: everything about the mailbox on its own page (Email → Email users → address).
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import type { MailboxDto, MailOverviewDto } from '@zoiko/shared';
import { Loader } from '@/components/ui/Loader';
import { askDeleteMode, MailboxDetail, StatusPill, type Feedback } from '@/features/email/EmailSections';
import { useStepUp } from '@/features/email/useStepUp';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import { mailApi } from '@/lib/mail-api';

function MailboxPageContent() {
  const { mailboxId } = useParams<{ mailboxId: string }>();
  const router = useRouter();
  const { user, notify } = usePortal();
  const { ensure, dialog } = useStepUp(Boolean(user.totpConfigured));
  const [overview, setOverview] = useState<MailOverviewDto | null>(null);
  const [box, setBox] = useState<MailboxDto | null | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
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
      const [o, list] = await Promise.all([mailApi.overview(), mailApi.mailboxes()]);
      setOverview(o);
      setBox(list.find((m) => m.mailboxId === mailboxId) ?? null);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load this email user');
    }
  }, [mailboxId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function run(key: string, fn: () => Promise<unknown>, okMsg: string, fallback: string) {
    setBusy(key);
    try {
      await fn();
      fb.ok(okMsg);
      await reload();
      return true;
    } catch (err) {
      fb.fail(err, fallback);
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function remove(m: MailboxDto) {
    const mode = askDeleteMode(m, overview?.reusableSeats ?? true);
    if (!mode) return;
    if (!(await ensure())) return;
    setBusy('delete');
    try {
      await mailApi.deleteMailbox(m.mailboxId, mode);
      fb.ok(`${m.address} deleted`);
      router.push(domainHref);
    } catch (err) {
      fb.fail(err, 'Unable to delete mailbox');
    } finally {
      setBusy(null);
    }
  }

  const domainName = overview?.domains.find((d) => d.mailDomainId === box?.mailDomainId)?.domainName ?? '';
  const domainHref = box ? `/email/domains/${encodeURIComponent(box.mailDomainId)}` : '/email?tab=domains';

  return (
    <div className="mx-auto w-full max-w-[1000px] space-y-5 px-0 py-5 sm:px-6 sm:py-8">
      <nav className="flex items-center gap-1 text-[13px] text-[#737373]" aria-label="Breadcrumb">
        <Link href="/email" className="hover:text-[#171717] hover:underline">
          Email
        </Link>
        <span>/</span>
        <Link href="/email?tab=domains" className="hover:text-[#171717] hover:underline">
          Domains
        </Link>
        {box && (
          <>
            <span>/</span>
            <Link href={domainHref} className="font-mono hover:text-[#171717] hover:underline">
              {domainName}
            </Link>
            <span>/</span>
            <span className="truncate text-[#171717]">{box.localPart}</span>
          </>
        )}
      </nav>

      {error ? (
        <p className="rounded-[10px] bg-[#fef2f2] px-4 py-3 text-[13px] text-[#dc2626]">{error}</p>
      ) : box === undefined ? (
        <Loader />
      ) : box === null ? (
        <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 text-[13.5px] text-[#525252]">
          This email user was not found. It may have been deleted.{' '}
          <Link href="/email?tab=users" className="font-semibold text-[#4d7c0f] hover:underline">
            Back to Email users
          </Link>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-4">
            <Link href={domainHref} aria-label={`Back to ${domainName}`} className="rounded-[8px] p-1.5 text-[#737373] hover:bg-[#f4f4f5]">
              <ChevronLeft className="h-5 w-5" />
            </Link>
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#ecfccb] text-[18px] font-semibold uppercase text-[#3f6212]">
              {(box.displayName || box.localPart).slice(0, 1)}
            </span>
            <div className="min-w-0 flex-1">
              <h1 className="truncate font-mono text-[20px] font-semibold text-[#171717]">{box.address}</h1>
              <p className="text-[13px] text-[#737373]">
                {box.displayName} · on{' '}
                <Link href={domainHref} className="font-mono text-[#4d7c0f] hover:underline">
                  {domainName}
                </Link>
              </p>
            </div>
            <StatusPill status={box.status} />
          </div>
          <MailboxDetail key={box.mailboxId} m={box} busy={busy} run={run} onDelete={() => void remove(box)}
            onResetTwoFactor={async () => {
              if (!window.confirm(`Turn off two-step verification for ${box.address}?\n\nUse this if they lost their phone. They can turn it on again in webmail settings.`)) return;
              if (!(await ensure())) return;
              await run('2fa-reset', () => mailApi.resetTwoFactor(box.mailboxId), 'Two-step verification turned off', 'Unable to reset two-step verification');
            }}
            onToggleCancel={async (cancel) => {
              if (cancel) {
                if (!window.confirm(`Cancel ${box.address} at renewal?\n\nIt keeps working until your email plan renews. Then it and its mail are deleted, and your renewal is charged for one mailbox less. No refund for the current period. Only this mailbox is affected, and you can undo this before renewal.`)) return;
                if (!(await ensure())) return;
              }
              await run('cancel', () => mailApi.setMailboxCancel(box.mailboxId, cancel),
                cancel ? `${box.address} will be cancelled at renewal` : `${box.address} will be kept`,
                cancel ? 'Unable to cancel mailbox' : 'Unable to keep mailbox');
            }}
            domainName={domainName} />
        </>
      )}
      {dialog}
    </div>
  );
}

export default function MailboxPage() {
  return (
    <PortalShell>
      <MailboxPageContent />
    </PortalShell>
  );
}
