'use client';
// One own domain (registered at another registrar): everything about it on its own page.
import { BackButton } from '@/components/ui/PageBackButton';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Check, Copy } from 'lucide-react';
import type { ExternalDnsRecordDto, ExternalDomainDto } from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { Loader } from '@/components/ui/Loader';
import { card, type Feedback } from '@/features/email/EmailSections';
import { nextStep, StagePill } from '@/features/email/OwnDomains';
import { useStepUp } from '@/features/email/useStepUp';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import { mailApi } from '@/lib/mail-api';

type DnsCheck = Awaited<ReturnType<typeof mailApi.checkDns>>;
const POLL_MS = 30_000;
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '—');

function CopyValue({ value, fb }: { value: string; fb: Feedback }) {
  return (
    <span className="inline-flex items-start gap-1">
      <span className="break-all font-mono text-[12.5px] text-[#171717]">{value}</span>
      <button
        type="button"
        aria-label="Copy"
        className="shrink-0 rounded p-0.5 text-[#737373] hover:bg-[#f4f4f5]"
        onClick={() => void navigator.clipboard.writeText(value).then(() => fb.ok('Copied'))}
      >
        <Copy className="h-3.5 w-3.5" />
      </button>
    </span>
  );
}

function RecordBox({ record, found, fb }: { record: ExternalDnsRecordDto; found: boolean | null; fb: Feedback }) {
  return (
    <div className="rounded-[10px] border border-[#e5e5e5] bg-[#fafafa] p-4">
      <dl className="grid gap-2 text-[12.5px] sm:grid-cols-[110px_1fr]">
        <dt className="text-[#737373]">Type</dt>
        <dd>
          <CopyValue value={record.type} fb={fb} />
        </dd>
        <dt className="text-[#737373]">Name / Host</dt>
        <dd>
          <CopyValue value={record.name} fb={fb} />
          <p className="mt-0.5 text-[11.5px] text-[#737373]">
            If your provider asks for the full name: <span className="font-mono">{record.fqdn}</span>
          </p>
        </dd>
        <dt className="text-[#737373]">Value</dt>
        <dd>{record.value ? <CopyValue value={record.value} fb={fb} /> : <span className="text-[#737373]">Being prepared…</span>}</dd>
        <dt className="text-[#737373]">TTL</dt>
        <dd className="text-[#404040]">Default (or 1 hour)</dd>
      </dl>
      {record.value && found !== null && (
        <p className={`mt-3 text-[12.5px] font-medium ${found ? 'text-[#3f6212]' : 'text-[#92400e]'}`}>
          {found ? 'Record found ✓' : 'Not found yet. DNS changes usually show within minutes, sometimes a few hours.'}
        </p>
      )}
    </div>
  );
}

function Step({
  n,
  title,
  state,
  children,
}: {
  n: number;
  title: string;
  state: 'done' | 'current' | 'upcoming';
  children?: React.ReactNode;
}) {
  return (
    <section className={`${card} ${state === 'upcoming' ? 'opacity-60' : ''}`}>
      <div className="flex items-center gap-3">
        <span
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold ${
            state === 'done' ? 'bg-[#84cc16] text-white' : state === 'current' ? 'bg-[#171717] text-white' : 'bg-[#f4f4f5] text-[#737373]'
          }`}
        >
          {state === 'done' ? <Check className="h-4 w-4" strokeWidth={3} /> : n}
        </span>
        <h2 className="text-[15px] font-semibold text-[#171717]">{title}</h2>
      </div>
      {state === 'current' && children && <div className="mt-4 space-y-3 pl-10">{children}</div>}
    </section>
  );
}

function OwnDomainContent() {
  const { claimId } = useParams<{ claimId: string }>();
  const router = useRouter();
  const { user, notify } = usePortal();
  const { ensure, dialog } = useStepUp(Boolean(user.totpConfigured));
  const [d, setD] = useState<ExternalDomainDto | null | undefined>(undefined);
  const [dns, setDns] = useState<DnsCheck | 'error' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const fb: Feedback = useMemo(
    () => ({
      ok: (message) => notify({ type: 'success', message }),
      fail: (err, fallback) => notify({ type: 'error', message: err instanceof Error ? err.message : fallback }),
    }),
    [notify],
  );

  const load = useCallback(
    async (check: boolean) => {
      try {
        const next = check ? await mailApi.checkOwnDomain(claimId) : await mailApi.ownDomain(claimId);
        setD(next);
        if (next.mailDomainId && (next.stage === 'DNS' || next.stage === 'READY')) {
          setDns(await mailApi.checkDns(next.mailDomainId).catch(() => 'error' as const));
        }
        return next;
      } catch {
        setD(null);
        return null;
      }
    },
    [claimId],
  );

  useEffect(() => {
    void load(true);
  }, [load]);

  // Keep checking by itself while waiting for DNS (customer) or our team.
  useEffect(() => {
    if (!d || d.stage === 'READY' || d.stage === 'CLOSED' || d.stage === 'CONFLICT') return;
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void load(d.stage === 'OWNERSHIP');
    }, POLL_MS);
    return () => clearInterval(t);
  }, [d, load]);

  async function checkNow() {
    setBusy('check');
    const before = d?.stage;
    const next = await load(true);
    setBusy(null);
    if (!next) return fb.fail(null, 'Unable to check this domain');
    if (next.stage !== before) fb.ok(`${next.domainName}: ${nextStep(next)}`);
    else if (next.stage === 'OWNERSHIP') fb.fail(new Error('The ownership record is not visible yet. Try again in a few minutes.'), '');
    else fb.ok('Checked');
  }

  async function remove() {
    if (!d) return;
    if (!window.confirm(`Remove ${d.domainName} from Zoiko Mail? ${d.mailDomainId ? 'Its email is turned off. ' : ''}You can add it again later.`)) return;
    if (!(await ensure())) return;
    setBusy('remove');
    try {
      await mailApi.removeOwnDomain(d.claimId);
      fb.ok(`${d.domainName} removed`);
      router.push('/email?tab=domains');
    } catch (err) {
      fb.fail(err, 'Unable to remove this domain');
    } finally {
      setBusy(null);
    }
  }

  if (d === undefined) return <Loader />;
  if (d === null) {
    return (
      <div className="mx-auto w-full max-w-[900px] px-0 py-5 sm:px-6 sm:py-8">
        <p className={`${card} text-[13px] text-[#737373]`}>
          Domain not found.{' '}
          <Link href="/email?tab=domains" className="font-medium text-[#4d7c0f] hover:underline">
            Back to email domains
          </Link>
        </p>
      </div>
    );
  }

  const order = ['OWNERSHIP', 'ACTIVATION', 'DNS', 'READY'] as const;
  const at = order.indexOf(d.stage as (typeof order)[number]);
  const state = (i: number): 'done' | 'current' | 'upcoming' => (at < 0 ? 'upcoming' : i < at ? 'done' : i === at ? 'current' : 'upcoming');

  return (
    <div className="mx-auto w-full max-w-[900px] space-y-4 px-0 py-5 sm:px-6 sm:py-8">
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 font-mono text-[22px] font-semibold text-[#171717]">
              <BackButton href="/email?tab=domains" label="Back to email domains" />
              {d.domainName}
            </h1>
            <p className="mt-1 text-[13px] text-[#525252]">{nextStep(d)}</p>
          </div>
          <StagePill stage={d.stage} />
        </div>
        <dl className="mt-4 grid gap-x-6 gap-y-1 text-[12.5px] sm:grid-cols-3">
          <div>
            <dt className="text-[#737373]">Added</dt>
            <dd className="text-[#171717]">{when(d.createdAt)}</dd>
          </div>
          <div>
            <dt className="text-[#737373]">Ownership verified</dt>
            <dd className="text-[#171717]">{when(d.verifiedAt)}</dd>
          </div>
          <div>
            <dt className="text-[#737373]">Mailboxes</dt>
            <dd className="text-[#171717]">{d.mailboxCount}</dd>
          </div>
        </dl>
        {d.ownershipOk === false && (
          <p className="mt-3 rounded-[8px] bg-[#fef2f2] px-3 py-2 text-[12.5px] text-[#b91c1c]">
            The ownership record <span className="font-mono">{d.ownershipRecord.fqdn}</span> has been removed. Put it back so this domain stays
            protected in your account.
          </p>
        )}
        {d.stage === 'CONFLICT' && (
          <p className="mt-3 rounded-[8px] bg-[#fef2f2] px-3 py-2 text-[12.5px] text-[#b91c1c]">
            You proved you control this domain, but another account already uses email on it. For your security we do not move it automatically:{' '}
            <Link href="/support" className="font-medium underline">
              contact support
            </Link>{' '}
            and we will sort it out.
          </p>
        )}
      </div>

      {d.stage !== 'CONFLICT' && d.stage !== 'CLOSED' && (
        <>
          <Step n={1} title="Verify that you own the domain" state={state(0)}>
            <p className="text-[13px] text-[#404040]">
              Sign in where your domain&apos;s DNS is managed (GoDaddy, Namecheap, Cloudflare…), open its DNS settings and add this record. It is
              unique to your account. Keep it in place: we check it every day.
            </p>
            <RecordBox record={d.ownershipRecord} found={d.ownershipFound} fb={fb} />
            <p className="text-[12px] text-[#737373]">We check automatically every few minutes. Last checked: {when(d.lastCheckedAt)}.</p>
          </Step>

          <Step n={2} title="Activate email" state={state(1)}>
            {d.activationRecord?.value ? (
              <>
                <p className="text-[13px] text-[#404040]">Add this second record at the same place. Once it is live our team turns on email for you.</p>
                <RecordBox record={d.activationRecord} found={d.activationFound} fb={fb} />
              </>
            ) : (
              <p className="rounded-[8px] bg-[#f0f9ff] px-3 py-2 text-[12.5px] text-[#075985]">
                Ownership verified. Our team is preparing email for {d.domainName}, usually within one business day. A second record will appear
                here; you do not need to do anything yet.
              </p>
            )}
          </Step>

          <Step n={3} title="Add the email records" state={state(2)}>
            <p className="text-[13px] text-[#404040]">
              Email is on. Add these records at your DNS provider so mail can arrive and be delivered. If the domain already has MX records for
              another email service, replace them.
            </p>
            <DnsTable dns={dns} fb={fb} />
          </Step>

          <Step n={4} title="Create mailboxes" state={d.stage === 'READY' ? 'current' : 'upcoming'}>
            <p className="text-[13px] text-[#404040]">Everything is set up. Create mailboxes for {d.domainName}.</p>
            <DnsTable dns={dns} fb={fb} />
            <Link href="/email?tab=users" className="inline-flex text-[13px] font-semibold text-[#4d7c0f] hover:underline">
              Go to email users →
            </Link>
          </Step>
        </>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {d.stage !== 'CLOSED' && (
          <Button variant="secondary" loading={busy === 'check'} loadingText="Checking" onClick={() => void checkNow()}>
            Check now
          </Button>
        )}
        {d.stage !== 'CLOSED' && (
          <Button variant="secondary" loading={busy === 'remove'} loadingText="Removing" onClick={() => void remove()}>
            <span className="text-[#dc2626]">Remove domain</span>
          </Button>
        )}
      </div>
      {dialog}
    </div>
  );
}

function DnsTable({ dns, fb }: { dns: DnsCheck | 'error' | null; fb: Feedback }) {
  if (dns === null) return <p className="text-[12.5px] text-[#737373]">Checking records…</p>;
  if (dns === 'error') return <p className="text-[12.5px] text-[#737373]">Unable to check records right now.</p>;
  return (
    <div className="space-y-2">
      {dns.issues && dns.issues.length > 0 && (
        <ul className="list-disc space-y-1 rounded-[8px] bg-[#fef2f2] py-2 pl-7 pr-3 text-[12.5px] text-[#b91c1c]">
          {dns.issues.map((i) => (
            <li key={i}>{i}</li>
          ))}
        </ul>
      )}
      <div className="overflow-x-auto rounded-[10px] border border-[#e5e5e5]">
        <table className="w-full text-left text-[12.5px]">
          <thead className="bg-[#fafafa] text-[11.5px] uppercase tracking-wide text-[#737373]">
            <tr>
              <th className="px-3 py-2">Type</th>
              <th className="px-3 py-2">Name</th>
              <th className="px-3 py-2">Value</th>
              <th className="px-3 py-2">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#f4f4f5]">
            {dns.records.map(({ record: r, live }) => (
              <tr key={`${r.type}-${r.name}-${r.value}`}>
                <td className="px-3 py-2 font-mono">{r.type}</td>
                <td className="px-3 py-2">
                  <CopyValue value={r.name} fb={fb} />
                </td>
                <td className="px-3 py-2">
                  {r.priority !== undefined && <span className="mr-1 font-mono text-[#737373]">{r.priority}</span>}
                  <CopyValue value={r.value} fb={fb} />
                </td>
                <td className="px-3 py-2">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      live === 'OK' ? 'bg-[#ecfccb] text-[#3f6212]' : 'bg-[#fef3c7] text-[#92400e]'
                    }`}
                  >
                    {live === 'OK' ? 'Live' : live === 'MISSING' ? 'Missing' : live === 'UNKNOWN' ? '…' : 'Different value'}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function OwnDomainPage() {
  return (
    <PortalShell>
      <OwnDomainContent />
    </PortalShell>
  );
}
