'use client';
// Email for this one domain: status, its mail DNS records and where to manage mailboxes.
import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import type { MailDomainDto } from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { Loader } from '@/components/ui/Loader';
import { StatusPill } from '@/features/email/EmailSections';
import { DomainShell } from '@/features/domain/DomainShell';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import { listManagedDomains } from '@/lib/domain-api';
import { mailApi } from '@/lib/mail-api';

type DnsCheck = Awaited<ReturnType<typeof mailApi.checkDns>>;
const card = 'rounded-[12px] border border-[#e5e5e5] bg-white p-5';

function DomainEmail({ domainId }: { domainId: string }) {
  const { notify } = usePortal();
  const [mail, setMail] = useState<MailDomainDto | null | undefined>(undefined);
  const [name, setName] = useState('');
  const [dns, setDns] = useState<DnsCheck | 'error' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [overview, domains] = await Promise.all([mailApi.overview(), listManagedDomains()]);
      setName(domains.find((d) => d.domainId === domainId)?.nameALabel ?? '');
      const md = overview.domains.find((d) => d.domainId === domainId) ?? null;
      setMail(md);
      if (md) setDns(await mailApi.checkDns(md.mailDomainId).catch(() => 'error' as const));
    } catch (err) {
      notify({ type: 'error', message: err instanceof Error ? err.message : 'Unable to load email' });
      setMail(null);
    }
  }, [domainId, notify]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(key: string, fn: () => Promise<unknown>, ok: string) {
    setBusy(key);
    try {
      await fn();
      notify({ type: 'success', message: ok });
      await load();
    } catch (err) {
      notify({ type: 'error', message: err instanceof Error ? err.message : 'Action failed' });
    } finally {
      setBusy(null);
    }
  }

  if (mail === undefined) return <Loader />;

  if (!mail) {
    return (
      <div className={card}>
        <h3 className="text-[15px] font-semibold text-[#171717]">No email on this domain yet</h3>
        <p className="mt-1 text-[13px] text-[#525252]">
          Add professional email (you@{name || 'yourdomain'}). If the domain uses Zoiko DNS, its email records are set up automatically.
        </p>
        <div className="mt-3 flex gap-2">
          <Button
            variant="primary"
            disabled={!name}
            loading={busy === 'enable'}
            loadingText="Adding"
            onClick={() => void run('enable', () => mailApi.enableDomain(name), `Email added to ${name}`)}
          >
            Add email to this domain
          </Button>
          <Link href="/email?tab=billing" className="self-center text-[13px] font-medium text-[#4d7c0f] hover:underline">
            See email plans
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[13px] text-[#737373]">Zoiko Mail</p>
            <p className="text-[15px] font-semibold text-[#171717]">
              {mail.mailboxCount} mailbox{mail.mailboxCount === 1 ? '' : 'es'}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <StatusPill status={mail.status} />
            <Link href={`/email/domains/${encodeURIComponent(mail.mailDomainId)}`} className="text-[13px] font-semibold text-[#4d7c0f] hover:underline">
              Manage mailboxes →
            </Link>
          </div>
        </div>
      </div>

      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[15px] font-semibold text-[#171717]">Email DNS records</h3>
          <div className="flex gap-2">
            {mail.dnsMode === 'MANAGED' && dns && dns !== 'error' && dns.records.some((r) => r.zone !== 'OK') && (
              <Button
                variant="primary"
                loading={busy === 'apply'}
                loadingText="Setting up"
                onClick={() => void run('apply', () => mailApi.applyDns(mail.mailDomainId, false), 'Email records set up')}
              >
                Set up automatically
              </Button>
            )}
            <Button variant="secondary" loading={busy === 'check'} loadingText="Checking" onClick={() => void run('check', async () => undefined, 'Checked')}>
              Check again
            </Button>
          </div>
        </div>
        {mail.dnsMode === 'EXTERNAL' && (
          <p className="mt-2 rounded-[8px] bg-[#fffbeb] px-3 py-2 text-[12.5px] text-[#92400e]">
            This domain uses other nameservers, so add these records where its DNS is hosted.
          </p>
        )}
        {dns === null ? (
          <p className="mt-3 text-[13px] text-[#737373]">Checking…</p>
        ) : dns === 'error' ? (
          <p className="mt-3 text-[13px] text-[#737373]">Unable to check records right now.</p>
        ) : (
          <>
            {(dns.issues?.length ?? 0) > 0 && (
              <ul className="mt-3 list-disc space-y-1 rounded-[8px] bg-[#fef2f2] py-2 pl-7 pr-3 text-[12.5px] text-[#b91c1c]">
                {dns.issues!.map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
            )}
            <div className="mt-3 hidden overflow-x-auto rounded-[10px] border border-[#e5e5e5] md:block">
              <table className="w-full text-left text-[12.5px]">
                <thead className="bg-[#fafafa] text-[11.5px] uppercase tracking-wide text-[#737373]">
                  <tr>
                    <th className="px-3 py-2">Type</th>
                    <th className="px-3 py-2">Name</th>
                    <th className="px-3 py-2">Value</th>
                    <th className="px-3 py-2">Purpose</th>
                    <th className="px-3 py-2">Live</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f4f4f5] font-mono">
                  {dns.records.map(({ record: r, live }) => (
                    <tr key={`${r.type}-${r.name}-${r.value}`}>
                      <td className="px-3 py-2">{r.type}</td>
                      <td className="px-3 py-2">{r.name}</td>
                      <td className="break-all px-3 py-2">
                        {r.priority !== undefined ? `${r.priority} ` : ''}
                        {r.value}
                      </td>
                      <td className="px-3 py-2 font-sans text-[#737373]">{r.purpose}</td>
                      <td className="px-3 py-2 font-sans">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            live === 'OK' ? 'bg-[#ecfccb] text-[#3f6212]' : 'bg-[#fef3c7] text-[#92400e]'
                          }`}
                        >
                          {live === 'OK' ? 'Live' : live === 'MISSING' ? 'Missing' : live === 'UNKNOWN' ? '…' : 'Different'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* Mobile cards */}
            <div className="mt-3 space-y-2.5 md:hidden">
              {dns.records.map(({ record: r, live }) => (
                <div key={`${r.type}-${r.name}-${r.value}`} className="rounded-[10px] border border-[#e5e5e5] bg-white p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded-[5px] bg-[#f4f4f5] px-1.5 py-0.5 text-[11.5px] font-semibold text-[#171717]">{r.type}</span>
                      <span className="font-mono text-[12px] text-[#525252]">{r.name}</span>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        live === 'OK' ? 'bg-[#ecfccb] text-[#3f6212]' : 'bg-[#fef3c7] text-[#92400e]'
                      }`}
                    >
                      {live === 'OK' ? 'Live' : live === 'MISSING' ? 'Missing' : live === 'UNKNOWN' ? '…' : 'Different'}
                    </span>
                  </div>
                  <p className="mt-1.5 break-all font-mono text-[12px] text-[#171717]">
                    {r.priority !== undefined ? `${r.priority} ` : ''}
                    {r.value}
                  </p>
                  <p className="mt-1 text-[11.5px] text-[#737373]">{r.purpose}</p>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default function DomainEmailPage() {
  const { domainId } = useParams<{ domainId: string }>();
  return (
    <PortalShell>
      <DomainShell domainId={domainId} active="email">
        <DomainEmail domainId={domainId} />
      </DomainShell>
    </PortalShell>
  );
}
