'use client';
// Email domains list, and "own domains" (registered at another registrar): each domain opens
// its own page (/email/domains/[id], or /email/own-domains/[id] while ownership is proved).
import { BackButton } from '@/components/ui/PageBackButton';
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChevronRight, ExternalLink, Globe, Plus, X } from 'lucide-react';
import type { ExternalDomainDto, ExternalDomainStage, MailOverviewDto } from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { mailApi } from '@/lib/mail-api';
import { AddDomainSection, card, DomainKind, inputCls, StatusPill, type Feedback } from './EmailSections';

export const STAGE_LABEL: Record<ExternalDomainStage, [string, string]> = {
  OWNERSHIP: ['Verify ownership', 'bg-[#e0f2fe] text-[#075985]'],
  ACTIVATION: ['Activating', 'bg-[#ede9fe] text-[#5b21b6]'],
  DNS: ['Add email records', 'bg-[#fef3c7] text-[#92400e]'],
  READY: ['Active', 'bg-[#dcfce7] text-[#166534]'],
  CONFLICT: ['Needs support', 'bg-[#fee2e2] text-[#991b1b]'],
  CLOSED: ['Closed', 'bg-[#f4f4f5] text-[#52525b]'],
};

export function StagePill({ stage }: { stage: ExternalDomainStage }) {
  const [label, cls] = STAGE_LABEL[stage];
  return <span className={`rounded-full px-2 py-0.5 text-[11.5px] font-medium ${cls}`}>{label}</span>;
}

/** What the customer should do next, in one line. */
export function nextStep(d: ExternalDomainDto): string {
  switch (d.stage) {
    case 'OWNERSHIP':
      return 'Add the ownership TXT record at your DNS provider.';
    case 'ACTIVATION':
      return d.activationRecord?.value ? 'Add the activation TXT record. Our team then turns on email.' : 'Ownership verified. Our team is preparing email (usually within one business day).';
    case 'DNS':
      return 'Email is on. Add the email records (MX, SPF, DKIM…) at your DNS provider.';
    case 'READY':
      return d.mailboxCount > 0 ? `${d.mailboxCount} mailbox${d.mailboxCount === 1 ? '' : 'es'}` : 'Ready: create your first mailbox.';
    case 'CONFLICT':
      return 'Another account already uses email on this domain. Contact support.';
    default:
      return d.closedReason ?? 'Closed';
  }
}

/** "Use a domain registered elsewhere": add it, then continue on its own page. */
export function AddOwnDomainForm({ fb, bare = false }: { fb: Feedback; bare?: boolean }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      const d = await mailApi.addOwnDomain(name.trim());
      router.push(`/email/own-domains/${d.claimId}`);
    } catch (err) {
      fb.fail(err, 'Unable to add this domain');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void add(e)} className={bare ? '' : card}>
      {!bare && <h2 className="text-[15px] font-semibold text-[#171717]">Use a domain registered elsewhere</h2>}
      <p className="mt-0.5 text-[13px] text-[#737373]">
        Keep your domain at GoDaddy, Namecheap, Cloudflare or any registrar and use Zoiko Mail with it. You prove you own it with a DNS record;
        nobody else can use it for email after that.
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="flex min-w-[260px] flex-1 flex-col gap-1 text-[12.5px] font-medium text-[#404040] sm:max-w-[380px]">
          Domain name
          <input
            className={inputCls}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="example.com"
            autoComplete="off"
            spellCheck={false}
            inputMode="url"
          />
        </label>
        <Button type="submit" variant="primary" loading={busy} loadingText="Adding" disabled={!name.trim()}>
          Add domain
        </Button>
      </div>
    </form>
  );
}

type AddStep = 'choose' | 'zoiko' | 'elsewhere';

/** "Add domain": first pick where the domain is registered, then fill in that form. */
function AddDomainDialog({
  step,
  onStep,
  onClose,
  body,
}: {
  step: AddStep;
  onStep: (s: AddStep) => void;
  onClose: () => void;
  body: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const options: Array<{ id: Exclude<AddStep, 'choose'>; title: string; text: string }> = [
    {
      id: 'zoiko',
      title: 'Registered with Zoiko',
      text: 'A domain in your Zoiko account. Email DNS records are set up automatically.',
    },
    {
      id: 'elsewhere',
      title: 'Registered elsewhere',
      text: 'At GoDaddy, Namecheap, Cloudflare or any registrar. You prove ownership with a DNS record.',
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-domain-title"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-[620px] rounded-[14px] bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="add-domain-title" className="flex items-center gap-1.5 text-[17px] font-semibold text-[#171717]">
              {step !== 'choose' && <BackButton onClick={() => onStep('choose')} label="Back to domain types" />}
              Add a domain for email
            </h2>
            <p className="mt-0.5 text-[13px] text-[#737373]">
              {step === 'choose' ? 'Where is the domain registered?' : options.find((o) => o.id === step)?.title}
            </p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="rounded-[6px] p-1 text-[#737373] hover:bg-[#f4f4f5]">
            <X className="h-5 w-5" />
          </button>
        </div>

        {step === 'choose' ? (
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            {options.map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => onStep(o.id)}
                className="group flex h-full cursor-pointer flex-col rounded-[12px] border-[1.5px] border-[#d4d4d4] bg-white p-4 text-left shadow-[0_1px_2px_rgba(0,0,0,0.05)] transition-all hover:-translate-y-0.5 hover:border-[#84cc16] hover:bg-[#f7fee7] hover:shadow-md focus-visible:border-[#65a30d] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d9f99d]"
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-[#f1f8d0] text-[#4d7c0f]">
                  {o.id === 'zoiko' ? <Globe className="h-[18px] w-[18px]" /> : <ExternalLink className="h-[18px] w-[18px]" />}
                </span>
                <span className="mt-3 block text-[14.5px] font-semibold text-[#171717]">{o.title}</span>
                <span className="mt-1 block flex-1 text-[12.5px] leading-[1.5] text-[#525252]">{o.text}</span>
                <span className="mt-3 inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#4d7c0f]">
                  Continue <ChevronRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </span>
              </button>
            ))}
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            {body}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Every domain with email, in one list: registered with us and registered elsewhere, each
 * labelled, each opening its own page. Requests still proving ownership are listed too.
 */
export function EmailDomainsSection({ overview, reload, fb }: { overview: MailOverviewDto; reload: () => Promise<void>; fb: Feedback }) {
  const [own, setOwn] = useState<ExternalDomainDto[] | null>(null);
  const [adding, setAdding] = useState<AddStep | null>(null);
  const params = useSearchParams();
  const router = useRouter();
  // "Add email to a domain" elsewhere on the page links here with ?add=1: open the dialog.
  useEffect(() => {
    if (params.get('add') === '1') {
      setAdding('choose');
      router.replace('/email?tab=domains', { scroll: false });
    }
  }, [params, router]);

  useEffect(() => {
    mailApi
      .ownDomains()
      .then(setOwn)
      .catch(() => setOwn([]));
  }, []);

  const byMailId = new Map((own ?? []).filter((c) => c.mailDomainId).map((c) => [c.mailDomainId!, c]));
  // Own domains not yet on email (still proving ownership, or in conflict).
  const pending = (own ?? []).filter((c) => !c.mailDomainId && c.stage !== 'CLOSED');
  const closed = (own ?? []).filter((c) => c.stage === 'CLOSED');

  return (
    <div className="space-y-4">
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[15px] font-semibold text-[#171717]">Email domains</h2>
            <p className="text-[13px] text-[#737373]">Open a domain to manage its mailboxes, forwards and DNS records.</p>
          </div>
          <Button variant="primary" onClick={() => setAdding('choose')}>
            <Plus className="mr-1 h-4 w-4" /> Add domain
          </Button>
        </div>

        {adding && (
          <AddDomainDialog
            step={adding}
            onStep={setAdding}
            onClose={() => setAdding(null)}
            body={
              adding === 'zoiko' ? (
                <AddDomainSection
                  existing={overview.domains.map((d) => d.domainName)}
                  onDone={() => {
                    setAdding(null);
                    void reload();
                  }}
                  fb={fb}
                  bare
                />
              ) : adding === 'elsewhere' ? (
                <AddOwnDomainForm fb={fb} bare />
              ) : null
            }
          />
        )}

        {overview.domains.length === 0 && pending.length === 0 ? (
          <p className="mt-4 text-[13px] text-[#737373]">No domains have email yet. Click Add domain to start.</p>
        ) : (
          <ul className="mt-4 divide-y divide-[#f4f4f5] rounded-[10px] border border-[#f4f4f5]">
            {overview.domains.map((d) => {
              const claim = byMailId.get(d.mailDomainId);
              return (
                <li key={d.mailDomainId}>
                  <Link
                    href={`/email/domains/${encodeURIComponent(d.mailDomainId)}`}
                    className="flex flex-wrap items-center gap-3 px-4 py-3.5 hover:bg-[#fafafa]"
                  >
                    <Globe className="h-4 w-4 shrink-0 text-[#737373]" strokeWidth={1.75} />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[14px] font-semibold text-[#171717]">{d.domainName}</span>
                        <DomainKind elsewhere={Boolean(d.registeredElsewhere)} />
                      </span>
                      <span className="block text-[12.5px] text-[#737373]">
                        {claim ? nextStep(claim) : `${d.mailboxCount} mailbox${d.mailboxCount === 1 ? '' : 'es'}`}
                      </span>
                    </span>
                    {claim && claim.stage !== 'READY' ? <StagePill stage={claim.stage} /> : <StatusPill status={d.status} />}
                    <ChevronRight className="h-4 w-4 text-[#a3a3a3]" />
                  </Link>
                </li>
              );
            })}
            {pending.map((c) => (
              <li key={c.claimId}>
                <Link href={`/email/own-domains/${c.claimId}`} className="flex flex-wrap items-center gap-3 px-4 py-3.5 hover:bg-[#fafafa]">
                  <Globe className="h-4 w-4 shrink-0 text-[#737373]" strokeWidth={1.75} />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[14px] font-semibold text-[#171717]">{c.domainName}</span>
                      <DomainKind elsewhere />
                    </span>
                    <span className="block text-[12.5px] text-[#737373]">{nextStep(c)}</span>
                  </span>
                  <StagePill stage={c.stage} />
                  <ChevronRight className="h-4 w-4 text-[#a3a3a3]" />
                </Link>
              </li>
            ))}
          </ul>
        )}
        {closed.length > 0 && (
          <details className="mt-3 text-[12.5px] text-[#737373]">
            <summary className="cursor-pointer">Closed requests ({closed.length})</summary>
            <ul className="mt-2 space-y-1">
              {closed.map((d) => (
                <li key={d.claimId}>
                  <span className="font-mono">{d.domainName}</span> — {d.closedReason ?? 'Closed'}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}
