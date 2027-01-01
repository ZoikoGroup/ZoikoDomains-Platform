'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import type { MailDomainDto, MailOverviewDto } from '@zoiko/shared';
import { Mail } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { mailApi } from '@/lib/mail-api';

/** Email status for one domain, shown on the domain page (GoDaddy-style domain <-> email link). */
export function DomainEmailCard({
  domainId,
  domainName,
  active,
  notify,
}: {
  domainId: string;
  domainName: string;
  active: boolean;
  notify: (n: { type: 'success' | 'error'; message: string }) => void;
}) {
  const [overview, setOverview] = useState<MailOverviewDto | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState<boolean | null>(null);

  const load = useCallback(async () => {
    try {
      setOverview(await mailApi.overview());
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const mailDomain: MailDomainDto | undefined = overview?.domains.find((d) => d.domainId === domainId);

  useEffect(() => {
    if (!mailDomain) return;
    mailApi
      .checkDns(mailDomain.mailDomainId)
      .then((c) => setLive(c.receivingReady))
      .catch(() => setLive(null));
  }, [mailDomain?.mailDomainId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function addEmail() {
    setBusy(true);
    try {
      let res = await mailApi.enableDomain(domainName);
      if (res.dns === 'MX_CONFLICT') {
        const ok = window.confirm(
          `${domainName} already receives email at ${res.otherMx.join(', ')}.\n\nSwitch its email to Zoiko Mail? Mail stops arriving at the old service once DNS updates.`,
        );
        if (ok) res = await mailApi.applyDns(res.domain.mailDomainId, true);
      }
      notify({
        type: 'success',
        message:
          res.dns === 'APPLIED'
            ? `Email turned on for ${domainName}. DNS records were set up automatically.`
            : res.dns === 'EXTERNAL'
              ? `Email turned on for ${domainName}. Add the DNS records shown on the Email page at your DNS provider.`
              : `Email turned on for ${domainName}.`,
      });
      await load();
    } catch (err) {
      notify({ type: 'error', message: err instanceof Error ? err.message : 'Unable to add email' });
    } finally {
      setBusy(false);
    }
  }

  // Standalone Zoiko Mail product URL (generic shortcut). When unset, the button is hidden;
  // per-mailbox one-click sign-in lives on the mailbox management page.
  const webmail = process.env.NEXT_PUBLIC_WEBMAIL_URL;

  return (
    <div className="border-t border-[#eeeeee] pt-5">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-[15.5px] font-semibold text-[#171717]">
          <Mail className="h-4 w-4" strokeWidth={1.75} /> Email
        </h2>
        {mailDomain && (
          <Link href="/email?tab=users" className="text-[13.5px] font-medium text-[#4d7c0f] hover:underline">
            Manage
          </Link>
        )}
      </div>

      {failed ? (
        <p className="mt-2 text-[13px] text-[#737373]">Email status is unavailable right now.</p>
      ) : !overview ? (
        <p className="mt-2 text-[13px] text-[#737373]">Loading…</p>
      ) : mailDomain ? (
        <div className="mt-2 space-y-2 text-[13.5px] text-[#525252]">
          <p>
            <span className="font-medium text-[#171717]">{mailDomain.mailboxCount}</span>{' '}
            {mailDomain.mailboxCount === 1 ? 'mailbox' : 'mailboxes'} ·{' '}
            {live === true ? (
              <span className="text-[#3f6212]">Receiving email</span>
            ) : live === false ? (
              <span className="text-[#92400e]">DNS not ready yet</span>
            ) : (
              <span className="text-[#737373]">Checking DNS…</span>
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            <Link href="/email?tab=users">
              <Button variant="secondary">{mailDomain.mailboxCount ? 'Add mailbox' : 'Create first mailbox'}</Button>
            </Link>
            <Link href="/email?tab=domains">
              <Button variant="secondary">Email DNS</Button>
            </Link>
            {webmail && (
              <a href={webmail} target="_blank" rel="noreferrer">
                <Button variant="secondary">Open webmail</Button>
              </a>
            )}
          </div>
        </div>
      ) : (
        <div className="mt-2 space-y-2 text-[13.5px] text-[#525252]">
          <p>Get professional email like you@{domainName}. DNS is set up for you automatically.</p>
          {!overview.subscription ? (
            <Link href="/email?tab=billing">
              <Button variant="primary">Get Zoiko Mail</Button>
            </Link>
          ) : (
            <Button variant="primary" loading={busy} loadingText="Adding" disabled={!active} onClick={() => void addEmail()}>
              Add email to this domain
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
