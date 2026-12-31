'use client';
// Email domains list: every domain registered with Zoiko that has email. Each domain opens its
// own page (/email/domains/[id]). Domains registered at another registrar are not handled here —
// those customers use Zoiko Mail directly.
import { BackButton } from '@/components/ui/PageBackButton';
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChevronRight, ExternalLink, Globe, Plus, X } from 'lucide-react';
import type { MailOverviewDto } from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { AddDomainSection, card, DomainKind, StatusPill, type Feedback } from './EmailSections';

/** Where a customer with a domain registered elsewhere is sent: Zoiko Mail, direct. */
const ZOIKOMAIL_URL = process.env.NEXT_PUBLIC_ZOIKOMAIL_URL ?? '';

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
      text: 'At GoDaddy, Namecheap, Cloudflare or any registrar. Email for these is handled by Zoiko Mail directly.',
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
        ) : step === 'elsewhere' ? (
          <div className="mt-4 space-y-3">
            <div className={card}>
              <h3 className="text-[15px] font-semibold text-[#171717]">Domain registered elsewhere?</h3>
              <p className="mt-1 text-[13px] leading-[1.6] text-[#525252]">
                Zoiko Domains sets up email only for domains registered here. If your domain is at GoDaddy, Namecheap,
                Cloudflare or another registrar, you can still get Zoiko Mail — you just sign up with{' '}
                <span className="font-semibold">Zoiko Mail</span> directly and point your DNS to it.
              </p>
              {ZOIKOMAIL_URL ? (
                <a
                  href={ZOIKOMAIL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-3 inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#4d7c0f] hover:underline"
                >
                  Go to Zoiko Mail <ExternalLink className="h-4 w-4" />
                </a>
              ) : null}
            </div>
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

/** Every domain registered with Zoiko that has email, each opening its own page. */
export function EmailDomainsSection({ overview, reload, fb }: { overview: MailOverviewDto; reload: () => Promise<void>; fb: Feedback }) {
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
              ) : null
            }
          />
        )}

        {overview.domains.length === 0 ? (
          <p className="mt-4 text-[13px] text-[#737373]">No domains have email yet. Click Add domain to start.</p>
        ) : (
          <ul className="mt-4 divide-y divide-[#f4f4f5] rounded-[10px] border border-[#f4f4f5]">
            {overview.domains.map((d) => (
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
                      {`${d.mailboxCount} mailbox${d.mailboxCount === 1 ? '' : 'es'}`}
                    </span>
                  </span>
                  <StatusPill status={d.status} />
                  <ChevronRight className="h-4 w-4 text-[#a3a3a3]" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
