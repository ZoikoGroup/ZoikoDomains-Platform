'use client';

import { Select } from '@/components/ui/ListSelect';
import { openWebmail } from './openWebmail';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, AtSign, Check, Search, ChevronRight, Copy, Eye, EyeOff, Forward, Globe, Inbox, Monitor, Plus, Trash2 } from 'lucide-react';
import {
  formatMoneyMinor,
  mailPasswordProblems,
  type MailBillingDto,
  type MailboxDto,
  type MailDnsRecordDto,
  type MailForwardDto,
  type MailOverviewDto,
  type MailPlanDto,
  type MailQuoteDto,
} from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { StripePaymentBox } from '@/features/checkout/StripePaymentBox';
import { getPaymentConfig, listManagedDomains, type ManagedDomainDto } from '@/lib/domain-api';
import { mailApi } from '@/lib/mail-api';

const WEBMAIL_URL = process.env.NEXT_PUBLIC_WEBMAIL_URL || 'https://mail.zoikodomains.com';

export const card = 'rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.04)]';
export const inputCls =
  'h-9 w-full rounded-[8px] border border-[#d4d4d4] bg-white px-3 text-[13px] text-[#171717] focus:border-[#65a30d] focus:outline-none';

/** Password field with a show/hide (eye) toggle. */
function PasswordInput({ className = '', ...props }: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [show, setShow] = useState(false);
  return (
    <span className={`relative block ${className}`}>
      <input {...props} type={show ? 'text' : 'password'} className={`${inputCls} pr-10`} />
      <button
        type="button"
        onClick={() => setShow((v) => !v)}
        aria-label={show ? 'Hide password' : 'Show password'}
        className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-[#737373] hover:text-[#171717]"
      >
        {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </span>
  );
}
const labelCls = 'flex flex-col gap-1 text-[12.5px] font-medium text-[#404040]';
const money = (minor: number, currency = 'USD') => formatMoneyMinor(minor, currency);
const day = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 'es'}`;

export interface Feedback {
  ok: (m: string) => void;
  fail: (e: unknown, fallback: string) => void;
}

// ---------------------------------------------------------------------------
// Billing status banner (past due / suspended / cancelling)
// ---------------------------------------------------------------------------

export function BillingBanner({ billing }: { billing: MailBillingDto | null }) {
  const s = billing?.subscription;
  if (!s) return null;
  if (s.status === 'PAST_DUE') {
    return (
      <Banner tone="warn">
        Your email renewal payment failed. Update your card or pay now before <strong>{day(s.suspendOn)}</strong>, or your
        mailboxes will be suspended. <Link href="/email?tab=billing" className="font-semibold underline">Pay now</Link>
      </Banner>
    );
  }
  if (s.status === 'SUSPENDED') {
    return (
      <Banner tone="crit">
        Your mailboxes are suspended. Mail is kept until <strong>{day(s.deleteOn)}</strong>, then deleted.{' '}
        <Link href="/email?tab=billing" className="font-semibold underline">Renew to restore them</Link>
      </Banner>
    );
  }
  if (s.cancelAtPeriodEnd) {
    return (
      <Banner tone="warn">
        Your email plan ends on <strong>{day(s.currentPeriodEnd)}</strong>. On that date its mailboxes and mail are deleted.
        Back up anything you need, or <Link href="/email?tab=billing" className="font-semibold underline">resume the plan</Link>.
      </Banner>
    );
  }
  return null;
}

/** A domain the email runs on is about to expire, or has: email stops working with it. */
export function DomainExpiryBanner({ overview }: { overview: MailOverviewDto | null }) {
  const list = overview?.domainWarnings ?? [];
  if (list.length === 0) return null;
  return (
    <>
      {list.map((w) =>
        w.expired ? (
          <Banner key={w.domainName} tone="crit">
            <strong>{w.domainName}</strong> has expired, so its email cannot send or receive.{' '}
            <Link href="/domains" className="font-semibold underline">Renew the domain</Link> to restore email. You are not
            charged for its email while it is expired. If it is still expired 7 days after your email renewal date, its
            mailboxes are deleted.
          </Banner>
        ) : (
          <Banner key={w.domainName} tone="warn">
            <strong>{w.domainName}</strong> expires on <strong>{day(w.expiresAt)}</strong>. If it expires, its email stops
            working too. <Link href="/domains" className="font-semibold underline">Renew the domain</Link>
          </Banner>
        ),
      )}
    </>
  );
}

function Banner({ tone, children }: { tone: 'warn' | 'crit' | 'info'; children: React.ReactNode }) {
  const cls =
    tone === 'crit'
      ? 'border-[#fecaca] bg-[#fef2f2] text-[#991b1b]'
      : tone === 'warn'
        ? 'border-[#fde68a] bg-[#fffbeb] text-[#92400e]'
        : 'border-[#e5e5e5] bg-[#fafafa] text-[#404040]';
  return (
    <div className={`flex items-start gap-2 rounded-[10px] border px-4 py-3 text-[13px] ${cls}`}>
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
      <div>{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

export function OverviewSection({
  overview,
  onAddDomain,
  fb,
}: {
  overview: MailOverviewDto;
  onAddDomain: () => void;
  fb: Feedback;
}) {
  const used = overview.seatsUsed;
  const total = overview.seatsPurchased;
  const pct = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-3">
        <div className={card}>
          <div className="flex items-center gap-2 text-[13px] font-medium text-[#525252]">
            <Inbox className="h-4 w-4" strokeWidth={1.75} /> Set up accounts
          </div>
          {used > total ? (
            <>
              <div className="mt-2 text-[26px] font-semibold text-[#171717]">{used}</div>
              <div className="text-[12.5px] text-[#737373]">
                {used === 1 ? 'mailbox' : 'mailboxes'}
                {total > 0 ? ` · ${total} in your plan` : ''}
              </div>
              <p className="mt-3 rounded-[8px] bg-[#fffbeb] px-3 py-2 text-[12px] text-[#92400e]">
                {total === 0
                  ? 'Not on a plan yet. Choose a plan to keep these mailboxes covered.'
                  : `${used - total} ${used - total === 1 ? 'mailbox is' : 'mailboxes are'} not covered by your plan. Add mailboxes to cover ${used - total === 1 ? 'it' : 'them'}.`}
              </p>
            </>
          ) : (
            <>
              <div className="mt-2 text-[26px] font-semibold text-[#171717]">
                {used}/{total}
              </div>
              <div className="text-[12.5px] text-[#737373]">mailboxes used</div>
              <div className="mt-3 h-1.5 rounded-full bg-[#f4f4f5]">
                <div className="h-1.5 rounded-full bg-[#84cc16]" style={{ width: `${pct}%` }} />
              </div>
            </>
          )}
          <div className="mt-3 flex gap-3 text-[12.5px] font-medium">
            <Link href="/email?tab=users" className="text-[#4d7c0f] hover:underline">All mailboxes</Link>
            <Link href="/email?tab=billing" className="text-[#4d7c0f] hover:underline">{total === 0 ? (used > 0 ? 'Choose a plan' : 'Buy mailboxes') : 'Add mailboxes'}</Link>
          </div>
        </div>

        <div className={card}>
          <div className="flex items-center gap-2 text-[13px] font-medium text-[#525252]">
            <Monitor className="h-4 w-4" strokeWidth={1.75} /> Set up devices
          </div>
          <p className="mt-2 text-[13px] text-[#404040]">Use these settings in Outlook, Apple Mail or your phone:</p>
          <dl className="mt-2 space-y-1 text-[12.5px]">
            <Setting label="Incoming (IMAP)" value={overview.mailHost} fb={fb} />
            <Setting label="Outgoing (SMTP)" value={overview.mailHost} fb={fb} />
          </dl>
          <p className="mt-2 text-[12px] text-[#737373]">Sign in with your full email address and mailbox password, using SSL/TLS.</p>
        </div>

        <div className={card}>
          <div className="flex items-center gap-2 text-[13px] font-medium text-[#525252]">
            <AtSign className="h-4 w-4" strokeWidth={1.75} /> Sign in to your email
          </div>
          <p className="mt-2 text-[13px] text-[#404040]">Read and send mail in your browser.</p>
          <a
            // Our own webmail (mail.zoikodomains.com), never the provider's mail server. Locally NEXT_PUBLIC_WEBMAIL_URL=/webmail.
            href={WEBMAIL_URL}
            target="_blank"
            rel="noreferrer"
            className="mt-4 inline-flex h-9 items-center rounded-[8px] bg-[#171717] px-4 text-[13px] font-semibold text-white hover:bg-[#262626]"
          >
            Open webmail
          </a>
          <p className="mt-2 font-mono text-[12px] text-[#737373]">{WEBMAIL_URL.replace(/^https?:\/\//, '')}</p>
        </div>
      </div>

      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold text-[#171717]">Domains with email</h2>
          <Button variant="secondary" onClick={onAddDomain}>
            <Plus className="mr-1 h-4 w-4" /> Add email to a domain
          </Button>
        </div>
        {overview.domains.length === 0 ? (
          <p className="mt-3 text-[13px] text-[#737373]">No domains have email yet. Add email to one of your domains to start.</p>
        ) : (
          <ul className="mt-3 divide-y divide-[#f4f4f5]">
            {overview.domains.map((d) => (
              <li key={d.mailDomainId}>
                <Link
                  href={`/email/domains/${encodeURIComponent(d.mailDomainId)}`}
                  className="-mx-2 flex items-center justify-between rounded-[8px] px-2 py-2.5 text-[13px] hover:bg-[#fafafa]"
                >
                  <span className="flex items-center gap-2 font-mono text-[#171717]">
                    <Globe className="h-4 w-4 text-[#737373]" strokeWidth={1.75} /> {d.domainName}
                    <DomainKind elsewhere={Boolean(d.registeredElsewhere)} />
                  </span>
                  <span className="flex items-center gap-3">
                    <span className="text-[#737373]">{plural(d.mailboxCount, 'mailbox')}</span>
                    <StatusPill status={d.status} />
                    <ChevronRight className="h-4 w-4 text-[#a3a3a3]" />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Setting({ label, value, fb }: { label: string; value: string; fb: Feedback }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <dt className="text-[#737373]">{label}</dt>
      <dd className="flex items-center gap-1 font-mono text-[#171717]">
        {value}
        <button
          type="button"
          aria-label={`Copy ${label}`}
          className="rounded p-0.5 text-[#737373] hover:bg-[#f4f4f5]"
          onClick={() => void navigator.clipboard.writeText(value).then(() => fb.ok('Copied'))}
        >
          <Copy className="h-3.5 w-3.5" />
        </button>
      </dd>
    </div>
  );
}

/** Where the domain is registered: with us, or at another registrar. */
export function DomainKind({ elsewhere }: { elsewhere: boolean }) {
  return (
    <span
      className={`rounded-full px-2 py-0.5 font-sans text-[11px] font-medium ${
        elsewhere ? 'bg-[#f0f9ff] text-[#075985]' : 'bg-[#f4f4f5] text-[#525252]'
      }`}
    >
      {elsewhere ? 'Registered elsewhere' : 'Registered with Zoiko'}
    </span>
  );
}

export function StatusPill({ status }: { status: string }) {
  const map: Record<string, [string, string]> = {
    ACTIVE: ['Active', 'bg-[#dcfce7] text-[#166534]'],
    PENDING_VERIFICATION: ['Verifying ownership', 'bg-[#e0f2fe] text-[#075985]'],
    PENDING_DNS: ['Setting up', 'bg-[#fef3c7] text-[#92400e]'],
    SUSPENDED: ['Suspended', 'bg-[#fee2e2] text-[#991b1b]'],
    PAST_DUE: ['Payment due', 'bg-[#fef3c7] text-[#92400e]'],
    PAID: ['Paid', 'bg-[#dcfce7] text-[#166534]'],
    FAILED: ['Failed', 'bg-[#fee2e2] text-[#991b1b]'],
    PENDING: ['Pending', 'bg-[#f4f4f5] text-[#52525b]'],
  };
  const [label, cls] = map[status] ?? [status, 'bg-[#f4f4f5] text-[#52525b]'];
  return <span className={`rounded-full px-2 py-0.5 text-[11.5px] font-medium ${cls}`}>{label}</span>;
}

// ---------------------------------------------------------------------------
// Add email to a domain
// ---------------------------------------------------------------------------

export function AddDomainSection({ existing, onDone, fb, bare = false }: { existing: string[]; onDone: () => void; fb: Feedback; bare?: boolean }) {
  const [domains, setDomains] = useState<ManagedDomainDto[] | null>(null);
  const [choice, setChoice] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');

  useEffect(() => {
    listManagedDomains()
      .then((all) => setDomains(all.filter((d) => d.lifecycleState === 'ACTIVE' && !existing.includes(d.nameALabel))))
      .catch((e) => fb.fail(e, 'Unable to load your domains'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function addOne(name: string): Promise<string> {
    let res = await mailApi.enableDomain(name);
    if (res.dns === 'MX_CONFLICT') {
      const ok = window.confirm(
        `${res.domain.domainName} already receives email at ${res.otherMx.join(', ')}.\n\n` +
          'Switch its email to Zoiko Mail? Mail will stop arriving at the old service once DNS updates.',
      );
      if (ok) res = await mailApi.applyDns(res.domain.mailDomainId, true);
    }
    return res.dns === 'APPLIED'
      ? `${res.domain.domainName}: DNS records were set up automatically.`
      : res.dns === 'EXTERNAL'
        ? `${res.domain.domainName}: uses other nameservers, add the DNS records shown on its DNS & setup tab.`
        : `${res.domain.domainName}: existing email was left as it is; you can switch it on its DNS & setup tab.`;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (choice.length === 0) return;
    setBusy(true);
    const done: string[] = [];
    const failed: string[] = [];
    let lastErr: unknown = null;
    for (const name of choice) {
      try {
        done.push(await addOne(name));
      } catch (err) {
        failed.push(name);
        lastErr = err;
      }
    }
    setBusy(false);
    if (failed.length > 0) {
      fb.fail(lastErr, `Unable to add email to ${failed.join(', ')}${done.length ? ` (${done.length} other${done.length === 1 ? '' : 's'} added)` : ''}`);
      setChoice(failed);
      if (done.length) onDone();
      return;
    }
    fb.ok(done.length === 1 ? `Email added. ${done[0]}` : `Email added to ${done.length} domains. ${done.join(' ')}`);
    onDone();
  }

  return (
    <div className="space-y-4">
    <form onSubmit={(e) => void submit(e)} className={bare ? '' : card}>
      {!bare && <h2 className="text-[15px] font-semibold text-[#171717]">Add email to a domain</h2>}
      <p className="mt-0.5 text-[13px] text-[#737373]">
        Choose one or more of your domains. If it uses Zoiko nameservers, we set up its mail DNS records (MX, SPF, DKIM, DMARC) automatically.
      </p>
      {domains === null ? (
        <p className="mt-3 text-[13px] text-[#737373]">Loading your domains…</p>
      ) : domains.length === 0 ? (
        <p className="mt-3 text-[13px] text-[#737373]">
          No active domains without email. <Link href="/domains" className="font-medium text-[#4d7c0f] hover:underline">Register a domain</Link> first.
        </p>
      ) : (
        bare ? (
          <DomainPicker
            domains={domains}
            query={query}
            onQuery={setQuery}
            choice={choice}
            onChoice={setChoice}
            busy={busy}
          />
        ) : (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className={`${labelCls} min-w-[260px]`}>
            Domain
            <Select className={inputCls} value={choice[0] ?? ''} onChange={(e) => setChoice(e.target.value ? [e.target.value] : [])}>
              <option value="">Select a domain…</option>
              {domains.map((d) => (
                <option key={d.domainId} value={d.nameALabel}>
                  {d.nameULabel}
                </option>
              ))}
            </Select>
          </label>
          <Button type="submit" variant="primary" loading={busy} loadingText="Adding" disabled={choice.length === 0}>
            Add email
          </Button>
        </div>
        )
      )}
    </form>
    </div>
  );
}



/** Searchable list of domains that stays inside its container (used in the Add domain dialog). */
function DomainPicker({
  domains,
  query,
  onQuery,
  choice,
  onChoice,
  busy,
}: {
  domains: ManagedDomainDto[];
  query: string;
  onQuery: (v: string) => void;
  choice: string[];
  onChoice: (v: string[]) => void;
  busy: boolean;
}) {
  const q = query.trim().toLowerCase();
  const toggle = (n: string) => onChoice(choice.includes(n) ? choice.filter((c) => c !== n) : [...choice, n]);
  const allShown = (list: ManagedDomainDto[]) => list.length > 0 && list.every((d) => choice.includes(d.nameALabel));
  const shown = q ? domains.filter((d) => `${d.nameULabel} ${d.nameALabel}`.toLowerCase().includes(q)) : domains;
  return (
    <div className="mt-4 space-y-3">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#a3a3a3]" />
        <input
          className={`${inputCls} h-10 pl-9`}
          placeholder={`Search ${domains.length} domain${domains.length === 1 ? '' : 's'}`}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          autoFocus
          spellCheck={false}
          aria-label="Search your domains"
        />
      </div>
      <div className="flex items-center justify-between text-[12.5px] text-[#737373]">
        <span>{choice.length === 0 ? 'Select one or more domains' : `${choice.length} selected`}</span>
        {shown.length > 1 && (
          <button
            type="button"
            className="font-medium text-[#4d7c0f] hover:underline"
            onClick={() =>
              allShown(shown)
                ? onChoice(choice.filter((c) => !shown.some((d) => d.nameALabel === c)))
                : onChoice([...new Set([...choice, ...shown.map((d) => d.nameALabel)])])
            }
          >
            {allShown(shown) ? 'Clear selection' : q ? 'Select all matches' : 'Select all'}
          </button>
        )}
      </div>
      <div role="group" aria-label="Your domains" className="max-h-[260px] overflow-y-auto rounded-[10px] border border-[#e5e5e5]">
        {shown.length === 0 ? (
          <p className="px-4 py-6 text-center text-[13px] text-[#737373]">No domains match “{query}”.</p>
        ) : (
          shown.map((d) => {
            const on = choice.includes(d.nameALabel);
            return (
              <button
                key={d.domainId}
                type="button"
                role="checkbox"
                aria-checked={on}
                onClick={() => toggle(d.nameALabel)}
                className={`flex w-full items-center gap-3 border-b border-[#f4f4f5] px-4 py-2.5 text-left text-[13.5px] last:border-b-0 ${
                  on ? 'bg-[#f7fee7] font-semibold text-[#171717]' : 'text-[#404040] hover:bg-[#fafafa]'
                }`}
              >
                <span
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border ${on ? 'border-[#65a30d] bg-[#65a30d]' : 'border-[#d4d4d4]'}`}
                >
                  {on && <Check className="h-3 w-3 text-white" strokeWidth={3} />}
                </span>
                <span className="flex-1 truncate">{d.nameULabel || d.nameALabel}</span>
                <span className="text-[11.5px] font-normal text-[#a3a3a3]">{(d.nameservers?.length ?? 0) === 0 ? 'Zoiko DNS' : 'Custom DNS'}</span>
              </button>
            );
          })
        )}
      </div>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" loading={busy} loadingText="Adding" disabled={choice.length === 0}>
          {choice.length === 0 ? 'Select a domain' : choice.length === 1 ? `Add email to ${choice[0]}` : `Add email to ${choice.length} domains`}
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Email users (mailboxes + aliases)
// ---------------------------------------------------------------------------

export function UsersSection({
  overview,
  mailboxes: allMailboxes,
  reload,
  ensureStepUp,
  fb,
  mailDomainId: scope,
}: {
  overview: MailOverviewDto;
  mailboxes: MailboxDto[];
  reload: () => Promise<void>;
  ensureStepUp: () => Promise<boolean>;
  fb: Feedback;
  /** Only this domain's mailboxes, and new ones are created on it. */
  mailDomainId?: string;
}) {
  const mailboxes = scope ? allMailboxes.filter((m) => m.mailDomainId === scope) : allMailboxes;
  const usable = overview.domains.filter((d) => d.status !== 'PENDING_VERIFICATION');
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ mailDomainId: scope ?? '', localPart: '', displayName: '', password: '' });
  const [busy, setBusy] = useState<string | null>(null);
  const seatsLeft = overview.seatsPurchased - overview.seatsUsed;
  const domainName = (id: string) => overview.domains.find((d) => d.mailDomainId === id)?.domainName ?? '';
  const pwProblems = form.password ? mailPasswordProblems(form.password) : [];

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

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const ok = await run('create', () => mailApi.createMailbox(form), `Mailbox ${form.localPart}@${domainName(form.mailDomainId)} created`, 'Unable to create mailbox');
    if (ok) {
      setForm({ mailDomainId: form.mailDomainId, localPart: '', displayName: '', password: '' });
      setCreating(false);
    }
  }

  async function remove(m: MailboxDto) {
    const mode = askDeleteMode(m, overview.reusableSeats);
    if (!mode) return;
    if (!(await ensureStepUp())) return;
    await run(m.mailboxId, () => mailApi.deleteMailbox(m.mailboxId, mode), `${m.address} deleted`, 'Unable to delete mailbox');
  }

  return (
    <div className="space-y-4">
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[15px] font-semibold text-[#171717]">
              {scope ? `Mailboxes on ${domainName(scope)}` : 'All mailboxes'}
            </h2>
            <p className="text-[13px] text-[#737373]">
              {scope ? `${plural(mailboxes.length, 'mailbox')} here · ` : ''}
              {overview.seatsUsed} of {overview.seatsPurchased} mailboxes used on your plan
              {seatsLeft <= 0 && overview.seatsPurchased > 0 ? ' · all in use' : ''}
            </p>
          </div>
          {seatsLeft > 0 && (scope ? usable.some((d) => d.mailDomainId === scope) : usable.length > 0) ? (
            <Button variant="primary" onClick={() => setCreating((v) => !v)}>
              <Plus className="mr-1 h-4 w-4" /> Create mailbox
            </Button>
          ) : (
            <Link href="/email?tab=billing" className="text-[13px] font-semibold text-[#4d7c0f] hover:underline">
              {overview.domains.length === 0 ? '' : 'Add mailboxes to your plan'}
            </Link>
          )}
        </div>
        {overview.domains.length === 0 && (
          <p className="mt-3 text-[13px] text-[#737373]">
            Add email to a domain first ({' '}
            <Link href="/email?tab=domains" className="font-medium text-[#4d7c0f] hover:underline">
              Domains
            </Link>
            ).
          </p>
        )}

        {creating && (
          <form onSubmit={(e) => void create(e)} className="mt-4 grid gap-3 rounded-[10px] bg-[#fafafa] p-4 sm:grid-cols-2">
            <label className={labelCls}>
              Email address
              <div className="flex items-center gap-1">
                <input className={inputCls} placeholder="name" value={form.localPart} onChange={(e) => setForm({ ...form, localPart: e.target.value })} />
                <span className="text-[13px] text-[#737373]">@</span>
                {scope ? (
                  <span className="whitespace-nowrap font-mono text-[13px] text-[#171717]">{domainName(scope)}</span>
                ) : (
                  <Select className={inputCls} value={form.mailDomainId} onChange={(e) => setForm({ ...form, mailDomainId: e.target.value })}>
                    <option value="">domain</option>
                    {usable.map((d) => (
                      <option key={d.mailDomainId} value={d.mailDomainId}>
                        {d.domainName}
                      </option>
                    ))}
                  </Select>
                )}
              </div>
            </label>
            <label className={labelCls}>
              Name
              <input className={inputCls} placeholder="Ada Lovelace" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} />
            </label>
            <label className={`${labelCls} sm:col-span-2`}>
              Password
              <PasswordInput autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
              <span className={`text-[12px] font-normal ${pwProblems.length ? 'text-[#b45309]' : 'text-[#737373]'}`}>
                {pwProblems.length
                  ? `Needs ${pwProblems.join(', ')}`
                  : 'At least 8 characters with a number, upper- and lower-case letters and one of ! @ # $ % ^ &'}
              </span>
            </label>
            <p className="text-[12px] text-[#737373] sm:col-span-2">
              After creating it, you can add a recovery email (confirmed with a code) on the user&apos;s page.
            </p>
            <div className="flex gap-2 sm:col-span-2">
              <Button
                type="submit"
                variant="primary"
                loading={busy === 'create'}
                loadingText="Creating"
                disabled={!form.mailDomainId || !form.localPart || !form.displayName || mailPasswordProblems(form.password).length > 0}
              >
                Create mailbox
              </Button>
              <Button type="button" variant="secondary" onClick={() => setCreating(false)}>
                Cancel
              </Button>
            </div>
          </form>
        )}
      </div>

      {(scope
        ? [{ id: scope, boxes: mailboxes }]
        : overview.domains.map((d) => ({ id: d.mailDomainId, boxes: mailboxes.filter((m) => m.mailDomainId === d.mailDomainId) })).filter((g) => g.boxes.length > 0)
      ).map(({ id, boxes }) => boxes.length === 0 ? (
        <p key={id} className={`${card} text-[13px] text-[#737373]`}>No mailboxes on this domain yet.</p>
      ) : (
        <div key={id} className={`${card} p-0`}>
          {!scope && (
            <Link
              href={`/email/domains/${encodeURIComponent(id)}`}
              className="flex items-center justify-between gap-2 rounded-t-[12px] border-b border-[#f4f4f5] bg-[#fafafa] px-6 py-3 hover:bg-[#f4f4f5]"
            >
              <span className="flex items-center gap-2 font-mono text-[13.5px] font-semibold text-[#171717]">
                <Globe className="h-4 w-4 text-[#737373]" strokeWidth={1.75} /> {domainName(id)}
              </span>
              <span className="flex items-center gap-1 text-[12.5px] text-[#737373]">
                {plural(boxes.length, 'mailbox')} <ChevronRight className="h-4 w-4" />
              </span>
            </Link>
          )}
          <ul className="divide-y divide-[#f4f4f5]">
            {boxes.map((m) => {
              const usedPct = Math.min(100, Math.round((m.usedMb / Math.max(1, m.storageGb * 1024)) * 100));
              return (
                <li key={m.mailboxId}>
                  <Link
                    href={`/email/users/${encodeURIComponent(m.mailboxId)}`}
                    className="flex w-full items-center gap-4 px-6 py-4 text-left transition-colors hover:bg-[#fafafa]"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#ecfccb] text-[14px] font-semibold uppercase text-[#3f6212]">
                      {(m.displayName || m.localPart).slice(0, 1)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-mono text-[13.5px] font-medium text-[#171717]">{m.address}</span>
                      <span className="block truncate text-[12.5px] text-[#737373]">
                        {m.displayName}
                        {m.aliases.length > 0 ? ` · ${m.aliases.length} alias${m.aliases.length === 1 ? '' : 'es'}` : ''}
                      </span>
                    </span>
                    <span className="hidden w-40 shrink-0 sm:block">
                      <span className="block h-1.5 overflow-hidden rounded-full bg-[#f4f4f5]">
                        <span className="block h-full rounded-full bg-[#65a30d]" style={{ width: `${usedPct}%` }} />
                      </span>
                      <span className="mt-1 block text-[11.5px] text-[#a3a3a3]">
                        {(m.usedMb / 1024).toFixed(1)} of {m.storageGb} GB
                      </span>
                    </span>
                    <StatusPill status={m.status} />
                    <ChevronRight className="h-4 w-4 shrink-0 text-[#a3a3a3]" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Everything for one email user, shown when its row is expanded. */
/**
 * Asks how to delete one mailbox. Returns null if the owner backs out.
 * A mailbox already cancelled at renewal has given up its seat, so there is nothing to choose.
 */
export function askDeleteMode(m: MailboxDto, reusableSeats = true): 'KEEP_SLOT' | 'STOP_PAYING' | null {
  // Providers that delete a mailbox outright (no reusable empty seat) free the seat immediately:
  // there is nothing to "keep", so ask once and make the billing effect clear.
  if (!reusableSeats) {
    return window.confirm(
      `Delete ${m.address} now?\n\nAll its mail is removed permanently and this frees up a seat on your plan — your mailbox count drops by one. There is no refund for the current period, and this cannot be undone.`,
    )
      ? 'STOP_PAYING'
      : null;
  }
  if (!window.confirm(`Delete ${m.address} now?\n\nAll its mail is removed permanently. This cannot be undone.`)) return null;
  if (m.cancelAtRenewal) return 'STOP_PAYING';
  const stop = window.confirm(
    `Stop paying for this mailbox's seat?\n\nOK = stop paying: your next renewal is charged for one mailbox less (no refund for the current period).\nCancel = keep the paid seat so you can add someone else in its place.`,
  );
  return stop ? 'STOP_PAYING' : 'KEEP_SLOT';
}

export function MailboxDetail({
  m,
  busy,
  run,
  onDelete,
  onResetTwoFactor,
  onToggleCancel,
  domainName,
}: {
  m: MailboxDto;
  busy: string | null;
  run: (key: string, fn: () => Promise<unknown>, okMsg: string, fallback: string) => Promise<boolean>;
  onDelete: () => void;
  onResetTwoFactor?: () => void;
  /** Cancel this mailbox at renewal (true) or keep it (false). */
  onToggleCancel?: (cancel: boolean) => void;
  domainName: string;
}) {
  const [name, setName] = useState(m.displayName);
  const [newPw, setNewPw] = useState('');
  const [aliasPart, setAliasPart] = useState('');
  const [opening, setOpening] = useState(false);
  const [webmailError, setWebmailError] = useState<string | null>(null);
  const pwProblems = newPw ? mailPasswordProblems(newPw) : [];
  const active = m.status === 'ACTIVE';
  const section = 'grid gap-2 border-t border-[#f4f4f5] py-4 sm:grid-cols-[180px_1fr] sm:gap-6';
  const title = 'text-[13px] font-semibold text-[#171717]';
  const hint = 'text-[12px] font-normal text-[#737373]';

  async function open() {
    setOpening(true);
    setWebmailError(null);
    try {
      await openWebmail(m.mailboxId);
    } catch (e) {
      setWebmailError(e instanceof Error ? e.message : 'Unable to open webmail');
    } finally {
      setOpening(false);
    }
  }

  return (
    <div>
      <div className="rounded-[12px] border border-[#e5e5e5] bg-white px-6 shadow-[0_1px_3px_rgba(0,0,0,0.04)] [&>div:first-child]:border-t-0">
        {/* Webmail */}
        <div className={section}>
          <div>
            <div className={title}>Webmail</div>
            <div className={hint}>Opens this inbox and calendar, signed in.</div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" onClick={() => void open()} loading={opening} loadingText="Opening" disabled={!active}>
              <Inbox className="mr-1 h-4 w-4" /> Open webmail
            </Button>
            {!active && <span className={hint}>Resume the mailbox to open it.</span>}
            {webmailError && <span className="text-[12px] text-[#dc2626]">{webmailError}</span>}
          </div>
        </div>

        {/* Details */}
        <div className={section}>
          <div>
            <div className={title}>Details</div>
            <div className={hint}>Created {new Date(m.createdAt).toLocaleDateString()}</div>
          </div>
          <div className="space-y-3">
            <dl className="grid grid-cols-[110px_1fr] gap-y-1 text-[12.5px]">
              <dt className="text-[#737373]">Address</dt>
              <dd className="font-mono text-[#171717]">{m.address}</dd>
              <dt className="text-[#737373]">Domain</dt>
              <dd className="text-[#171717]">{domainName}</dd>
              <dt className="text-[#737373]">Storage</dt>
              <dd className="text-[#171717]">
                {m.usedMb < 1 ? 'Less than 1 MB' : m.usedMb < 1024 ? `${m.usedMb} MB` : `${(m.usedMb / 1024).toFixed(2)} GB`} used of {m.storageGb} GB
              </dd>
            </dl>
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run('name', () => mailApi.updateMailbox(m.mailboxId, { displayName: name.trim() }), 'Name updated', 'Unable to update name');
              }}
            >
              <label className={`${labelCls} w-full max-w-[280px]`}>
                Display name
                <input className={inputCls} value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
              </label>
              <Button type="submit" variant="secondary" loading={busy === 'name'} loadingText="Saving" disabled={!name.trim() || name.trim() === m.displayName}>
                Save
              </Button>
            </form>
          </div>
        </div>

        {/* Password */}
        <div className={section}>
          <div>
            <div className={title}>Password</div>
            <div className={hint}>Set a new password. Devices using the old one must sign in again.</div>
          </div>
          <form
            className="space-y-1"
            onSubmit={(e) => {
              e.preventDefault();
              void run('pw', () => mailApi.setPassword(m.mailboxId, newPw), `Password changed for ${m.address}`, 'Unable to change password').then(
                (ok) => ok && setNewPw(''),
              );
            }}
          >
            <div className="flex flex-wrap items-center gap-2">
              <PasswordInput className="w-full max-w-[280px]" autoComplete="new-password" placeholder="New password" value={newPw} onChange={(e) => setNewPw(e.target.value)} />
              <Button type="submit" variant="secondary" loading={busy === 'pw'} loadingText="Saving" disabled={!newPw || pwProblems.length > 0}>
                Change password
              </Button>
            </div>
            <div className={`text-[12px] ${pwProblems.length ? 'text-[#b45309]' : 'text-[#a3a3a3]'}`}>
              {pwProblems.length ? `Needs ${pwProblems.join(', ')}` : 'At least 8 characters with a number, upper- and lower-case letters and one of ! @ # $ % ^ &'}
            </div>
          </form>
        </div>

        {/* Recovery email */}
        <div className={section}>
          <div>
            <div className={title}>Recovery email</div>
            <div className={hint}>Where a code is sent if the user forgets the password. Confirmed with a code sent to it.</div>
          </div>
          <RecoveryEmailEditor m={m} run={run} busy={busy} />
        </div>

        {/* Aliases */}
        <div className={section}>
          <div>
            <div className={title}>Aliases</div>
            <div className={hint}>Other addresses that deliver to this inbox.</div>
          </div>
          <div className="space-y-2">
            {m.aliases.length === 0 ? (
              <p className="text-[12.5px] text-[#a3a3a3]">No aliases yet.</p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {m.aliases.map((a) => (
                  <li key={a.aliasId} className="inline-flex items-center gap-1.5 rounded-full bg-[#f4f4f5] px-3 py-1 font-mono text-[12px] text-[#404040]">
                    <AtSign className="h-3 w-3 text-[#a3a3a3]" />
                    {a.address}
                    <button
                      type="button"
                      aria-label={`Remove alias ${a.address}`}
                      disabled={busy === a.aliasId}
                      className="ml-0.5 text-[#a3a3a3] hover:text-[#dc2626]"
                      onClick={() => {
                        if (window.confirm(`Remove the alias ${a.address}?`)) {
                          void run(a.aliasId, () => mailApi.removeAlias(a.aliasId), `Alias ${a.address} removed`, 'Unable to remove alias');
                        }
                      }}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run('alias', () => mailApi.addAlias(m.mailboxId, aliasPart.trim()), `Alias added to ${m.address}`, 'Unable to add alias').then(
                  (ok) => ok && setAliasPart(''),
                );
              }}
            >
              <input className={`${inputCls} max-w-[180px]`} placeholder="info" value={aliasPart} onChange={(e) => setAliasPart(e.target.value)} />
              <span className="font-mono text-[12.5px] text-[#737373]">@{m.address.split('@')[1]}</span>
              <Button type="submit" variant="secondary" loading={busy === 'alias'} loadingText="Adding" disabled={!aliasPart.trim()}>
                <Plus className="mr-1 h-4 w-4" /> Add alias
              </Button>
            </form>
          </div>
        </div>

        {/* Webmail two-step verification (the user turns it on in webmail settings) */}
        <div className={section}>
          <div>
            <div className={title}>Two-step verification</div>
            <div className={hint}>
              Users turn this on in webmail settings. It asks for a phone code when signing in to webmail directly;
              &quot;Open webmail&quot; from here skips it.
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className={`text-[13px] font-medium ${m.twoFactorEnabled ? 'text-[#15803d]' : 'text-[#737373]'}`}>
              {m.twoFactorEnabled ? 'On' : 'Off'}
            </span>
            {m.twoFactorEnabled && onResetTwoFactor && (
              <Button variant="secondary" loading={busy === '2fa-reset'} loadingText="Resetting" onClick={onResetTwoFactor}>
                Reset (lost phone)
              </Button>
            )}
          </div>
        </div>

        {/* Suspend / delete */}
        <div className={section}>
          <div>
            <div className={title}>Manage</div>
            <div className={hint}>
              Suspending signs the user out and blocks sign-in on webmail, Outlook and phones. New mail is still
              received and kept. Resuming restores access with the same password.
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              loading={busy === m.mailboxId}
              loadingText={active ? 'Suspending' : 'Resuming'}
              onClick={() => {
                if (
                  active &&
                  !window.confirm(
                    `Suspend ${m.address}?\n\nThe user is signed out and sees "Contact your domain admin" when they try to sign in. Mail is still received. You can resume it any time.`,
                  )
                )
                  return;
                void run(
                  m.mailboxId,
                  () => mailApi.updateMailbox(m.mailboxId, { suspended: active }),
                  active ? `${m.address} suspended` : `${m.address} resumed`,
                  'Unable to update mailbox',
                );
              }}
            >
              {active ? 'Suspend mailbox' : 'Resume mailbox'}
            </Button>
            <button
              type="button"
              onClick={onDelete}
              className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[#fecaca] px-3 text-[13px] font-medium text-[#dc2626] hover:bg-[#fef2f2]"
            >
              <Trash2 className="h-4 w-4" /> Delete mailbox
            </button>
            {onToggleCancel && (
              <Button variant="secondary" loading={busy === 'cancel'} loadingText="Saving" onClick={() => onToggleCancel(!m.cancelAtRenewal)}>
                {m.cancelAtRenewal ? 'Keep this mailbox' : 'Cancel at renewal'}
              </Button>
            )}
          </div>
          {m.cancelAtRenewal && (
            <p className="mt-3 rounded-[8px] bg-[#fff7ed] px-3 py-2 text-[12.5px] text-[#9a3412]">
              Cancelled: this mailbox keeps working until your email plan renews, then it is deleted and no longer charged. Other mailboxes are not affected.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/** Add or change a recovery email: a 6-digit code is sent to it and must be entered to save it. */
function RecoveryEmailEditor({
  m,
  run,
  busy,
}: {
  m: MailboxDto;
  run: (key: string, fn: () => Promise<unknown>, okMsg: string, fallback: string) => Promise<boolean>;
  busy: string | null;
}) {
  const [editing, setEditing] = useState(!m.recoveryEmail);
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');

  async function send() {
    const ok = await run('rec-send', () => mailApi.startRecovery(m.mailboxId, email.trim()), `Code sent to ${email.trim()}`, 'Unable to send the code');
    if (ok) {
      setSentTo(email.trim().toLowerCase());
      setCode('');
    }
  }

  if (sentTo) {
    return (
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run('rec-verify', () => mailApi.verifyRecovery(m.mailboxId, code.trim()), `Recovery email confirmed for ${m.address}`, 'Unable to verify the code').then(
            (ok) => {
              if (ok) {
                setSentTo(null);
                setEditing(false);
                setEmail('');
              }
            },
          );
        }}
      >
        <p className="text-[12.5px] text-[#404040]">
          We sent a 6-digit code to <strong>{sentTo}</strong>. Enter it to confirm. It expires in 10 minutes.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <input
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            autoFocus
            placeholder="123456"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            className={`${inputCls} max-w-[140px] text-center font-mono tracking-[4px]`}
          />
          <Button type="submit" variant="primary" loading={busy === 'rec-verify'} loadingText="Verifying" disabled={code.length !== 6}>
            Verify
          </Button>
          <Button type="button" variant="secondary" loading={busy === 'rec-send'} loadingText="Sending" onClick={() => void send()}>
            Resend code
          </Button>
          <button type="button" className="text-[12.5px] text-[#737373] hover:underline" onClick={() => setSentTo(null)}>
            Use another address
          </button>
        </div>
      </form>
    );
  }

  if (!editing && m.recoveryEmail) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-[13px] text-[#171717]">{m.recoveryEmail}</span>
        <span className="rounded-full bg-[#ecfccb] px-2 py-0.5 text-[11.5px] font-medium text-[#3f6212]">Verified</span>
        <Button variant="secondary" onClick={() => setEditing(true)}>
          Change
        </Button>
        <button
          type="button"
          className="text-[12.5px] text-[#dc2626] hover:underline"
          onClick={() => {
            if (window.confirm(`Remove the recovery email? ${m.address} will not be able to reset a forgotten password.`)) {
              void run('rec-remove', () => mailApi.updateMailbox(m.mailboxId, { recoveryEmail: '' }), 'Recovery email removed', 'Unable to remove recovery email');
            }
          }}
        >
          Remove
        </button>
      </div>
    );
  }

  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <input type="email" required className={`${inputCls} max-w-[280px]`} placeholder="personal@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
      <Button type="submit" variant="primary" loading={busy === 'rec-send'} loadingText="Sending" disabled={!email.trim()}>
        Send code
      </Button>
      {m.recoveryEmail && (
        <Button type="button" variant="secondary" onClick={() => setEditing(false)}>
          Cancel
        </Button>
      )}
    </form>
  );
}

// ---------------------------------------------------------------------------
// Forwards
// ---------------------------------------------------------------------------

export function ForwardsSection({ overview, fb, mailDomainId: scope }: { overview: MailOverviewDto; fb: Feedback; mailDomainId?: string }) {
  const [allForwards, setForwards] = useState<MailForwardDto[] | null>(null);
  const forwards = allForwards && scope ? allForwards.filter((f) => f.mailDomainId === scope) : allForwards;
  const scopeName = scope ? overview.domains.find((d) => d.mailDomainId === scope)?.domainName ?? '' : '';
  const [form, setForm] = useState({ mailDomainId: scope ?? '', localPart: '', targets: '' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setForwards(await mailApi.forwards());
    } catch (err) {
      fb.fail(err, 'Unable to load forwards');
    }
  }, [fb]);
  useEffect(() => {
    void load();
  }, [load]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const targets = form.targets.split(/[\s,;]+/).map((t) => t.trim()).filter(Boolean);
      const f = await mailApi.createForward({ mailDomainId: form.mailDomainId, localPart: form.localPart, targets });
      fb.ok(`${f.sourceAddress} now forwards to ${f.targets.join(', ')}`);
      setForm({ ...form, localPart: '', targets: '' });
      await load();
    } catch (err) {
      fb.fail(err, 'Unable to create forward');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <form onSubmit={(e) => void create(e)} className={card}>
        <h2 className="flex items-center gap-2 text-[15px] font-semibold text-[#171717]">
          <Forward className="h-4 w-4" strokeWidth={1.75} /> Forward an address
        </h2>
        <p className="mt-0.5 text-[13px] text-[#737373]">
          Mail sent to this address goes to other addresses. It does not need a mailbox.
        </p>
        {overview.domains.length === 0 ? (
          <p className="mt-3 text-[13px] text-[#737373]">Add email to a domain first (Overview).</p>
        ) : (
          <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_1.4fr_auto] sm:items-end">
            <label className={labelCls}>
              Address
              <div className="flex items-center gap-1">
                <input className={inputCls} placeholder="sales" value={form.localPart} onChange={(e) => setForm({ ...form, localPart: e.target.value })} />
                <span className="text-[13px] text-[#737373]">@</span>
                {scope ? (
                  <span className="whitespace-nowrap font-mono text-[13px] text-[#171717]">{scopeName}</span>
                ) : (
                  <Select className={inputCls} value={form.mailDomainId} onChange={(e) => setForm({ ...form, mailDomainId: e.target.value })}>
                    <option value="">domain</option>
                    {overview.domains.filter((d) => d.status !== 'PENDING_VERIFICATION').map((d) => (
                      <option key={d.mailDomainId} value={d.mailDomainId}>
                        {d.domainName}
                      </option>
                    ))}
                  </Select>
                )}
              </div>
            </label>
            <label className={labelCls}>
              Forward to (comma separated)
              <input className={inputCls} placeholder="you@gmail.com, team@example.com" value={form.targets} onChange={(e) => setForm({ ...form, targets: e.target.value })} />
            </label>
            <Button type="submit" variant="primary" loading={busy} loadingText="Saving" disabled={!form.mailDomainId || !form.localPart || !form.targets}>
              Add forward
            </Button>
          </div>
        )}
      </form>

      <div className={card}>
        <h2 className="text-[15px] font-semibold text-[#171717]">{scope ? `Forwards on ${scopeName}` : 'Forwards'}</h2>
        {forwards === null ? (
          <p className="mt-3 text-[13px] text-[#737373]">Loading…</p>
        ) : forwards.length === 0 ? (
          <p className="mt-3 text-[13px] text-[#737373]">No forwards yet.</p>
        ) : (
          <ul className="mt-2 divide-y divide-[#f4f4f5]">
            {forwards.map((f) => (
              <li key={f.forwardId} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[13px]">
                <span>
                  <span className="font-mono text-[#171717]">{f.sourceAddress}</span>
                  <span className="text-[#737373]"> → {f.targets.join(', ')}</span>
                </span>
                <button
                  type="button"
                  className="text-[12.5px] font-medium text-[#dc2626] hover:underline"
                  onClick={() =>
                    void mailApi
                      .deleteForward(f.forwardId)
                      .then(() => {
                        fb.ok(`Forward from ${f.sourceAddress} removed`);
                        return load();
                      })
                      .catch((err) => fb.fail(err, 'Unable to remove forward'))
                  }
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Domains & DNS
// ---------------------------------------------------------------------------

export function DomainsSection({
  overview,
  reload,
  ensureStepUp,
  fb,
}: {
  overview: MailOverviewDto;
  reload: () => Promise<void>;
  ensureStepUp: () => Promise<boolean>;
  fb: Feedback;
}) {
  type Check = Awaited<ReturnType<typeof mailApi.checkDns>>;
  const [checks, setChecks] = useState<Record<string, Check | 'error'>>({});
  const [busy, setBusy] = useState<string | null>(null);

  async function check(id: string) {
    try {
      const c = await mailApi.checkDns(id);
      setChecks((prev) => ({ ...prev, [id]: c }));
    } catch {
      setChecks((prev) => ({ ...prev, [id]: 'error' }));
    }
  }

  useEffect(() => {
    for (const d of overview.domains) if (!d.registeredElsewhere) void check(d.mailDomainId);
  }, [overview.domains]);

  async function apply(id: string, name: string, replaceMx: boolean) {
    setBusy(id);
    try {
      const res = await mailApi.applyDns(id, replaceMx);
      if (res.dns === 'MX_CONFLICT') {
        const ok = window.confirm(
          `${name} receives email at ${res.otherMx.join(', ')}.\n\nSwitch it to Zoiko Mail? Mail stops arriving at the old service once DNS updates.`,
        );
        if (ok) return void (await apply(id, name, true));
      } else if (res.dns === 'APPLIED') fb.ok(`DNS records for ${name} are set up`);
      else if (res.dns === 'EXTERNAL') fb.ok(`${name} uses other nameservers: add the records below at your DNS provider`);
      await check(id);
      await reload();
    } catch (err) {
      fb.fail(err, 'Unable to set up DNS records');
    } finally {
      setBusy(null);
    }
  }

  async function findExisting(id: string, name: string) {
    setBusy(`import:${id}`);
    try {
      const { imported } = await mailApi.importMailboxes(id);
      if (imported.length === 0) fb.ok(`No other mailboxes found for ${name}`);
      else fb.ok(`Added ${imported.length} existing mailbox${imported.length === 1 ? '' : 'es'}: ${imported.join(', ')}`);
      await reload();
    } catch (err) {
      fb.fail(err, 'Unable to look for existing mailboxes');
    } finally {
      setBusy(null);
    }
  }

  async function remove(id: string, name: string) {
    if (!window.confirm(`Remove email from ${name}? Its email DNS records are removed too.`)) return;
    if (!(await ensureStepUp())) return;
    try {
      await mailApi.removeDomain(id);
      fb.ok(`Email removed from ${name}`);
      await reload();
    } catch (err) {
      fb.fail(err, 'Unable to remove email');
    }
  }

  if (overview.domains.filter((d) => !d.registeredElsewhere).length === 0) {
    return (
      <p className={`${card} text-[13px] text-[#737373]`}>
        No domains registered with us have email yet. Add one from the Overview. Domains registered elsewhere are under{' '}
        <Link href="/email?tab=domains" className="font-medium text-[#4d7c0f] hover:underline">
          Own domains
        </Link>
        .
      </p>
    );
  }
  const pill = (state: string) => {
    const ok = state === 'OK';
    const label = { OK: 'OK', MISSING: 'Missing', CONFLICT: 'Different value', MISMATCH: 'Different value', UNKNOWN: '…' }[state] ?? state;
    return (
      <span
        className={`rounded-full px-2 py-0.5 font-sans text-[11px] font-medium ${
          ok ? 'bg-[#ecfccb] text-[#3f6212]' : state === 'UNKNOWN' ? 'bg-[#f5f5f5] text-[#737373]' : 'bg-[#fef3c7] text-[#92400e]'
        }`}
      >
        {label}
      </span>
    );
  };
  return (
    <div className="space-y-4">
      {overview.domains.map((d) => {
        if (d.registeredElsewhere) return null; // managed under Own domains, one page per domain
        const c = checks[d.mailDomainId];
        const external = (c && c !== 'error' ? c.dnsMode : d.dnsMode) === 'EXTERNAL';
        const zoneIssues = c && c !== 'error' ? c.records.some((r) => r.zone !== 'OK') : false;
        return (
          <div key={d.mailDomainId} className={card}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-mono text-[15px] font-semibold text-[#171717]">{d.domainName}</h2>
              <div className="flex items-center gap-3">
                <StatusPill status={d.status} />
                <button type="button" className="text-[12.5px] font-medium text-[#dc2626] hover:underline" onClick={() => void remove(d.mailDomainId, d.domainName)}>
                  Remove email
                </button>
              </div>
            </div>

            {c && c !== 'error' && (
              <p className={`mt-2 rounded-[8px] px-3 py-2 text-[12.5px] ${c.receivingReady ? 'bg-[#f7fee7] text-[#3f6212]' : 'bg-[#fffbeb] text-[#92400e]'}`}>
                {c.receivingReady
                  ? c.allLive
                    ? 'Email is fully set up: receiving, sending and security records are live.'
                    : 'Email works. Some optional records are still updating (this can take up to 48 hours).'
                  : external
                    ? 'This domain uses other nameservers. Add the records below at your DNS provider, then check again.'
                    : c.otherMx.length
                      ? `This domain still receives email at ${c.otherMx.join(', ')}.`
                      : 'DNS records are set up and are spreading across the internet. This usually takes a few minutes, up to 48 hours.'}
              </p>
            )}
            {c && c !== 'error' && (c.issues?.length ?? 0) > 0 && (
              <ul className="mt-2 list-disc space-y-1 rounded-[8px] bg-[#fef2f2] py-2 pl-7 pr-3 text-[12.5px] text-[#b91c1c]">
                {c.issues!.map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
            )}

            <div className="mt-3 flex flex-wrap gap-2">
              {!external && (zoneIssues || (c && c !== 'error' && c.otherMx.length > 0)) && (
                <Button variant="primary" loading={busy === d.mailDomainId} loadingText="Setting up" onClick={() => void apply(d.mailDomainId, d.domainName, false)}>
                  Set up DNS automatically
                </Button>
              )}
              <Button variant="secondary" onClick={() => void check(d.mailDomainId)}>
                Check DNS
              </Button>
              <Button
                variant="secondary"
                loading={busy === `import:${d.mailDomainId}`}
                loadingText="Looking"
                onClick={() => void findExisting(d.mailDomainId, d.domainName)}
              >
                Find existing mailboxes
              </Button>
              {d.domainId && (
                <Link href={`/domains/${d.domainId}`} className="self-center text-[12.5px] font-medium text-[#4d7c0f] hover:underline">
                  Open domain &amp; DNS manager
                </Link>
              )}
            </div>

            <div className="mt-3 hidden overflow-x-auto md:block">
              <table className="w-full text-left text-[12.5px]">
                <thead className="text-[11.5px] uppercase tracking-wide text-[#737373]">
                  <tr>
                    <th className="py-1.5 pr-3">Type</th>
                    <th className="py-1.5 pr-3">Name</th>
                    <th className="py-1.5 pr-3">Value</th>
                    <th className="py-1.5 pr-3">Purpose</th>
                    {!external && <th className="py-1.5 pr-3">In Zoiko DNS</th>}
                    <th className="py-1.5">Live</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f4f4f5] font-mono">
                  {c === 'error' ? (
                    <tr>
                      <td colSpan={6} className="py-2 font-sans text-[#737373]">Unable to check DNS right now.</td>
                    </tr>
                  ) : !c ? (
                    <tr>
                      <td colSpan={6} className="py-2 font-sans text-[#737373]">Checking DNS…</td>
                    </tr>
                  ) : (
                    c.records.map(({ record: r, zone, live }) => (
                      <tr key={`${r.type}-${r.name}-${r.value}`}>
                        <td className="py-1.5 pr-3">{r.type}</td>
                        <td className="py-1.5 pr-3">{r.name}</td>
                        <td className="py-1.5 pr-3">
                          <div
                            tabIndex={0}
                            title={r.value}
                            className="max-w-[360px] overflow-x-auto whitespace-nowrap rounded-[5px] border border-[#eeeeee] bg-[#fafafa] px-2 py-1 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden focus:outline-none focus:ring-1 focus:ring-[#84cc16]"
                          >
                            {r.priority !== undefined ? `${r.priority} ` : ''}
                            {r.value}
                          </div>
                        </td>
                        <td className="py-1.5 pr-3 font-sans text-[#737373]">{r.purpose}</td>
                        {!external && <td className="py-1.5 pr-3">{pill(zone)}</td>}
                        <td className="py-1.5">{pill(live)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {/* Mobile cards */}
            <div className="mt-3 space-y-2.5 md:hidden">
              {c === 'error' ? (
                <p className="text-[12.5px] text-[#737373]">Unable to check DNS right now.</p>
              ) : !c ? (
                <p className="text-[12.5px] text-[#737373]">Checking DNS…</p>
              ) : (
                c.records.map(({ record: r, zone, live }) => (
                  <div key={`${r.type}-${r.name}-${r.value}`} className="rounded-[8px] border border-[#eeeeee] bg-white p-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="rounded-[5px] bg-[#f4f4f5] px-1.5 py-0.5 text-[11.5px] font-semibold text-[#171717]">{r.type}</span>
                        <span className="font-mono text-[12px] text-[#525252]">{r.name}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {!external && pill(zone)}
                        {pill(live)}
                      </div>
                    </div>
                    <div
                      tabIndex={0}
                      title={r.value}
                      className="mt-1.5 overflow-x-auto whitespace-nowrap rounded-[5px] border border-[#eeeeee] bg-[#fafafa] px-2 py-1 font-mono text-[12px] text-[#171717] [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden focus:outline-none focus:ring-1 focus:ring-[#84cc16]"
                    >
                      {r.priority !== undefined ? `${r.priority} ` : ''}
                      {r.value}
                    </div>
                    <p className="mt-1 text-[11.5px] text-[#737373]">{r.purpose}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Billing: plan, buy / add / renew, reduce, cancel, history with invoices
// ---------------------------------------------------------------------------

export function BillingSection({
  billing,
  reload,
  ensureStepUp,
  fb,
}: {
  billing: MailBillingDto;
  reload: () => Promise<void>;
  ensureStepUp: () => Promise<boolean>;
  fb: Feedback;
}) {
  const sub = billing.subscription;
  const [plans, setPlans] = useState<MailPlanDto[]>([]);
  const [renewEdit, setRenewEdit] = useState(false);
  const [renewSeats, setRenewSeats] = useState(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    mailApi
      .plans()
      .then(setPlans)
      .catch((e) => fb.fail(e, 'Unable to load plans'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const plan = plans.find((p) => p.code === sub?.planCode);
  const renewalCount = sub ? (sub.pendingSeats ?? sub.seats) : 0;
  const unitPrice = plan && sub ? (sub.interval === 'MONTH' ? plan.priceMonthMinor : plan.priceYearMinor) : null;
  const usedPct = sub && sub.seats > 0 ? Math.min(100, Math.round((billing.seatsUsed / sub.seats) * 100)) : 0;

  async function update(input: { seats?: number; cancelAtPeriodEnd?: boolean }, okMsg: string) {
    if (input.cancelAtPeriodEnd === true && !(await ensureStepUp())) return false;
    setSaving(true);
    try {
      await mailApi.updateSubscription(input);
      fb.ok(okMsg);
      await reload();
      return true;
    } catch (err) {
      fb.fail(err, 'Unable to update your plan');
      return false;
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      {sub && (
        <div className={`${card} p-0`}>
          {/* Plan header */}
          <div className="flex flex-wrap items-start justify-between gap-4 px-6 pt-6">
            <div className="flex items-start gap-4">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] bg-[#ecfccb] text-[#3f6212]">
                <Inbox className="h-5 w-5" />
              </span>
              <div>
                <h2 className="text-[17px] font-semibold text-[#171717]">{plan?.name ?? 'Email plan'}</h2>
                <p className="mt-0.5 text-[13px] text-[#737373]">
                  {plan ? `${plan.storageGb} GB per mailbox · ` : ''}Billed {sub.interval === 'MONTH' ? 'monthly' : 'yearly'}
                  {unitPrice !== null && plan ? ` · ${money(unitPrice, plan.currency)} per mailbox` : ''}
                </p>
              </div>
            </div>
            <StatusPill status={sub.status} />
          </div>

          {/* Key facts */}
          <div className="mt-5 grid gap-px border-y border-[#f4f4f5] bg-[#f4f4f5] sm:grid-cols-3">
            <div className="bg-white px-6 py-4">
              <div className="text-[12px] font-medium uppercase tracking-wide text-[#a3a3a3]">Mailboxes</div>
              <div className="mt-1 text-[20px] font-semibold text-[#171717]">
                {billing.seatsUsed} <span className="text-[14px] font-normal text-[#737373]">of {sub.seats} in use</span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#f4f4f5]">
                <div className={`h-full rounded-full ${usedPct >= 100 ? 'bg-[#f59e0b]' : 'bg-[#65a30d]'}`} style={{ width: `${usedPct}%` }} />
              </div>
              <div className="mt-1 text-[12px] text-[#737373]">
                {sub.seats - billing.seatsUsed > 0 ? `${plural(sub.seats - billing.seatsUsed, 'mailbox')} free to create` : 'All mailboxes are in use'}
              </div>
            </div>
            <div className="bg-white px-6 py-4">
              <div className="text-[12px] font-medium uppercase tracking-wide text-[#a3a3a3]">{sub.cancelAtPeriodEnd ? 'Ends on' : 'Renews on'}</div>
              <div className="mt-1 text-[20px] font-semibold text-[#171717]">{day(sub.currentPeriodEnd)}</div>
              <div className="mt-1 text-[12px] text-[#737373]">
                {sub.cancelAtPeriodEnd ? 'Auto-renew is off' : 'Auto-renew is on · saved card'}
              </div>
            </div>
            <div className="bg-white px-6 py-4">
              <div className="text-[12px] font-medium uppercase tracking-wide text-[#a3a3a3]">Next renewal</div>
              <div className="mt-1 text-[20px] font-semibold text-[#171717]">
                {sub.cancelAtPeriodEnd ? '—' : unitPrice !== null && plan ? money(unitPrice * renewalCount, plan.currency) : '…'}
              </div>
              <div className="mt-1 text-[12px] text-[#737373]">
                {sub.cancelAtPeriodEnd ? 'Nothing will be charged' : `${plural(renewalCount, 'mailbox')} + tax`}
                {sub.pendingSeats !== null && !sub.cancelAtPeriodEnd ? ` (changed from ${sub.seats})` : ''}
              </div>
            </div>
          </div>

          {/* Renewal settings */}
          {sub.status === 'ACTIVE' && (
            <div className="px-6 py-5">
              {!renewEdit ? (
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-[13.5px] font-medium text-[#171717]">Mailboxes at renewal</div>
                    <div className="text-[12.5px] text-[#737373]">
                      {plural(renewalCount, 'mailbox')} will renew on {day(sub.currentPeriodEnd)}. Lower it to pay for fewer next period.
                    </div>
                  </div>
                  {!sub.cancelAtPeriodEnd && (
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setRenewSeats(renewalCount);
                        setRenewEdit(true);
                      }}
                    >
                      Change
                    </Button>
                  )}
                  {sub.cancelAtPeriodEnd ? (
                    <Button variant="primary" loading={saving} loadingText="Saving" onClick={() => void update({ cancelAtPeriodEnd: false }, 'Auto-renew is back on')}>
                      Turn auto-renew back on
                    </Button>
                  ) : (
                    <button
                      type="button"
                      className="h-9 rounded-[8px] px-3 text-[13px] font-medium text-[#dc2626] hover:bg-[#fef2f2]"
                      onClick={() => {
                        if (
                          window.confirm(
                            `Cancel email on your renewal date (${day(sub.currentPeriodEnd)})?\n\nEverything keeps working until then. On that date your mailboxes and all their mail are deleted, so back up anything you need first. You can resume the plan any time before then.`,
                          )
                        ) {
                          void update({ cancelAtPeriodEnd: true }, `Your email plan will end on ${day(sub.currentPeriodEnd)}`);
                        }
                      }}
                    >
                      Cancel plan
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-end gap-4 rounded-[10px] bg-[#fafafa] p-4">
                  <div>
                    <div className="mb-1 text-[12.5px] font-medium text-[#404040]">Mailboxes at renewal</div>
                    <Stepper value={renewSeats} min={Math.max(1, billing.seatsUsed)} max={sub.seats} onChange={setRenewSeats} />
                    <div className="mt-1 text-[12px] text-[#737373]">
                      Between {Math.max(1, billing.seatsUsed)} (in use) and {sub.seats}. To go higher, add mailboxes below.
                    </div>
                  </div>
                  {unitPrice !== null && plan && (
                    <div className="text-[13px] text-[#404040]">
                      Renews at <strong className="text-[#171717]">{money(unitPrice * renewSeats, plan.currency)}</strong> + tax
                    </div>
                  )}
                  <span className="flex-1" />
                  <Button variant="secondary" onClick={() => setRenewEdit(false)}>
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    loading={saving}
                    loadingText="Saving"
                    disabled={renewSeats === renewalCount}
                    onClick={() =>
                      void update({ seats: renewSeats }, `${plural(renewSeats, 'mailbox')} will renew on ${day(sub.currentPeriodEnd)}`).then(
                        (ok) => ok && setRenewEdit(false),
                      )
                    }
                  >
                    Save
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <BuyMailboxes key={`${sub?.seats ?? 0}-${sub?.status ?? 'none'}`} billing={billing} plans={plans} onPaid={reload} fb={fb} />

      <div className={card}>
        <div className="flex items-center justify-between">
          <h2 className="text-[15px] font-semibold text-[#171717]">Payment history</h2>
          {billing.charges.length > 0 && <span className="text-[12.5px] text-[#737373]">{billing.charges.length} payment{billing.charges.length === 1 ? '' : 's'}</span>}
        </div>
        {billing.charges.length === 0 ? (
          <p className="mt-3 text-[13px] text-[#737373]">No payments yet.</p>
        ) : (
          <><div className="mt-3 hidden overflow-x-auto md:block">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-[#f4f4f5] text-[11.5px] uppercase tracking-wide text-[#737373]">
                <tr>
                  <th className="py-2 pr-3 font-medium">Date</th>
                  <th className="py-2 pr-3 font-medium">Description</th>
                  <th className="py-2 pr-10 text-right font-medium">Amount</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 text-right font-medium">Invoice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f4f4f5]">
                {billing.charges.map((c) => (
                  <tr key={c.chargeId}>
                    <td className="whitespace-nowrap py-3 pr-3 text-[#404040]">{day(c.paidAt ?? c.createdAt)}</td>
                    <td className="py-3 pr-3 text-[#171717]">
                      {c.kind === 'SEATS_ADD'
                        ? `${plural(c.seatsCharged, 'mailbox')} added (prorated)`
                        : `${plural(c.seats, 'mailbox')}, ${c.interval === 'MONTH' ? 'monthly' : 'yearly'}`}
                      {c.kind === 'RENEWAL' ? ' · renewal' : ''}
                      {c.failureReason ? <span className="block text-[12px] text-[#b91c1c]">{c.failureReason}</span> : null}
                    </td>
                    <td className="py-3 pr-10 text-right font-medium tabular-nums text-[#171717]">{money(c.totalMinor, c.currency)}</td>
                    <td className="py-3 pr-3">
                      <StatusPill status={c.status} />
                    </td>
                    <td className="py-3 text-right">
                      {c.status === 'PAID' ? (
                        <a href={mailApi.invoiceUrl(c.chargeId)} className="font-medium text-[#4d7c0f] hover:underline">
                          {c.invoiceNumber ?? 'Download'}
                        </a>
                      ) : (
                        <span className="text-[#a3a3a3]">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* Mobile cards */}
          <div className="mt-3 space-y-2.5 md:hidden">
            {billing.charges.map((c) => (
              <div key={c.chargeId} className="rounded-[8px] border border-[#eeeeee] bg-white p-3">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-[13px] font-medium text-[#171717]">
                    {c.kind === 'SEATS_ADD'
                      ? `${plural(c.seatsCharged, 'mailbox')} added (prorated)`
                      : `${plural(c.seats, 'mailbox')}, ${c.interval === 'MONTH' ? 'monthly' : 'yearly'}`}
                    {c.kind === 'RENEWAL' ? ' · renewal' : ''}
                  </span>
                  <span className="shrink-0 font-medium tabular-nums text-[13px] text-[#171717]">{money(c.totalMinor, c.currency)}</span>
                </div>
                {c.failureReason ? <p className="mt-1 text-[12px] text-[#b91c1c]">{c.failureReason}</p> : null}
                <div className="mt-2 flex items-center justify-between gap-2 text-[12px] text-[#737373]">
                  <span className="flex items-center gap-2">
                    <StatusPill status={c.status} />
                    {day(c.paidAt ?? c.createdAt)}
                  </span>
                  {c.status === 'PAID' ? (
                    <a href={mailApi.invoiceUrl(c.chargeId)} className="font-medium text-[#4d7c0f] hover:underline">
                      {c.invoiceNumber ?? 'Download'}
                    </a>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
          </>
        )}
      </div>
    </div>
  );
}

/** − n + number picker that never goes outside [min, max]. */
function Stepper({ value, min, max, onChange }: { value: number; min: number; max: number; onChange: (n: number) => void }) {
  const clamp = (n: number) => Math.min(max, Math.max(min, Math.round(n)));
  const btn =
    'flex h-10 w-10 items-center justify-center text-[18px] text-[#404040] hover:bg-[#f4f4f5] disabled:cursor-not-allowed disabled:text-[#d4d4d4] disabled:hover:bg-transparent';
  return (
    <div className="inline-flex h-10 items-center overflow-hidden rounded-[8px] border border-[#d4d4d4] bg-white">
      <button type="button" aria-label="Fewer" className={btn} disabled={value <= min} onClick={() => onChange(clamp(value - 1))}>
        −
      </button>
      <input
        type="number"
        inputMode="numeric"
        aria-label="Number of mailboxes"
        min={min}
        max={max}
        value={value}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) onChange(clamp(n));
        }}
        className="h-10 w-14 border-x border-[#e5e5e5] text-center text-[14px] font-semibold text-[#171717] [appearance:textfield] focus:outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
      <button type="button" aria-label="More" className={btn} disabled={value >= max} onClick={() => onChange(clamp(value + 1))}>
        +
      </button>
    </div>
  );
}

const MAX_SEATS = 500;

function BuyMailboxes({ billing, plans, onPaid, fb }: { billing: MailBillingDto; plans: MailPlanDto[]; onPaid: () => Promise<void>; fb: Feedback }) {
  const sub = billing.subscription;
  const blocked = sub?.status === 'PAST_DUE' || sub?.status === 'SUSPENDED';
  // Existing plan: you choose how many to ADD (the total is worked out). Otherwise: how many to buy.
  const adding = Boolean(sub) && !blocked;
  const [planCode, setPlanCode] = useState(sub?.planCode ?? '');
  const [interval, setBillingInterval] = useState<'MONTH' | 'YEAR'>(sub?.interval ?? 'YEAR');
  const [count, setCount] = useState(blocked && sub ? sub.seats : 1);
  const [quote, setQuote] = useState<MailQuoteDto | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [payment, setPayment] = useState<{ chargeId: string; clientSecret: string; totalMinor: number; currency: string; taxMinor: number } | null>(null);
  const [config, setConfig] = useState<{ configured: boolean; publishableKey: string | null }>({ configured: false, publishableKey: null });
  const [confirmFn, setConfirmFn] = useState<(() => Promise<string>) | null>(null);
  const [busy, setBusy] = useState(false);

  const maxCount = adding ? Math.max(1, MAX_SEATS - (sub?.seats ?? 0)) : MAX_SEATS;
  const totalSeats = adding ? (sub?.seats ?? 0) + count : count;

  useEffect(() => {
    if (!planCode && plans[0]) setPlanCode(plans[0].code);
  }, [plans, planCode]);

  useEffect(() => {
    getPaymentConfig().then(setConfig).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!planCode || count < 1 || totalSeats > MAX_SEATS) return;
    let live = true;
    setQuoting(true);
    setQuoteError(null);
    const t = setTimeout(() => {
      mailApi
        .quote({ planCode, seats: totalSeats, interval })
        .then((q) => live && setQuote(q))
        .catch((e) => {
          if (!live) return;
          setQuote(null);
          setQuoteError(e instanceof Error ? e.message : 'Unable to price this');
        })
        .finally(() => live && setQuoting(false));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [planCode, totalSeats, count, interval]);

  const bindConfirm = useMemo(() => (fn: (() => Promise<string>) | null) => setConfirmFn(() => fn), []);
  const plan = plans.find((p) => p.code === planCode);
  const title = !sub ? 'Buy mailboxes' : blocked ? 'Renew your email plan' : 'Add more mailboxes';
  const subtitle = !sub
    ? 'Choose a plan and how many mailboxes you need.'
    : blocked
      ? 'Your plan is unpaid. Pay to restore your mailboxes.'
      : `Added mailboxes join your current plan and renew with it on ${day(sub.currentPeriodEnd)}. You only pay for the time left.`;

  async function startPayment() {
    setBusy(true);
    try {
      const r = await mailApi.startCheckout({ planCode, seats: totalSeats, interval });
      setPayment({ chargeId: r.charge.chargeId, clientSecret: r.clientSecret, totalMinor: r.charge.totalMinor, currency: r.charge.currency, taxMinor: r.charge.taxMinor });
    } catch (err) {
      fb.fail(err, 'Unable to start payment');
    } finally {
      setBusy(false);
    }
  }

  async function pay() {
    if (!payment || !confirmFn) return;
    setBusy(true);
    try {
      await confirmFn();
      await mailApi.completeCheckout(payment.chargeId);
      fb.ok(adding ? `${plural(count, 'mailbox')} added. You can create them under Email users.` : 'Payment complete. Your mailboxes are ready.');
      setPayment(null);
      await onPaid();
    } catch (err) {
      fb.fail(err, 'Payment failed');
    } finally {
      setBusy(false);
    }
  }

  const unit = plan ? (interval === 'MONTH' ? plan.priceMonthMinor : plan.priceYearMinor) : null;
  const ready = Boolean(quote) && !quoting && !quoteError;

  return (
    <div className={`${card} p-0`}>
      <div className="border-b border-[#f4f4f5] px-6 py-5">
        <h2 className="text-[15px] font-semibold text-[#171717]">{title}</h2>
        <p className="mt-0.5 text-[13px] text-[#737373]">{subtitle}</p>
      </div>
      {!payment ? (
        <div className="grid gap-0 lg:grid-cols-[1fr_340px]">
          {/* Choices */}
          <div className="space-y-5 px-6 py-5">
            {!sub ? (
              <div>
                <div className="mb-2 text-[12.5px] font-medium text-[#404040]">Plan</div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {plans.map((p) => (
                    <button
                      key={p.code}
                      type="button"
                      onClick={() => setPlanCode(p.code)}
                      className={`rounded-[10px] border p-4 text-left transition-colors ${
                        p.code === planCode
                          ? 'border-[#65a30d] bg-[#f7fee7] ring-1 ring-[#65a30d] dark:bg-[#1f2913]'
                          : 'border-[#e5e5e5] hover:border-[#a3a3a3] dark:border-[#2c3127] dark:bg-[#191c16] dark:hover:border-[#4d5940]'
                      }`}
                    >
                      <div className="text-[14px] font-semibold text-[#171717]">{p.name}</div>
                      <div className="text-[12.5px] text-[#737373]">{p.storageGb} GB per mailbox</div>
                      <div className="mt-2 text-[13px] text-[#171717]">
                        {money(interval === 'MONTH' ? p.priceMonthMinor : p.priceYearMinor, p.currency)}
                        <span className="text-[#737373]"> /mailbox/{interval === 'MONTH' ? 'month' : 'year'}</span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-3 rounded-[10px] bg-[#fafafa] px-4 py-3 text-[13px]">
                <span className="text-[#737373]">Plan</span>
                <span className="font-medium text-[#171717]">
                  {plan?.name ?? sub.planCode}
                  {plan ? ` · ${plan.storageGb} GB` : ''} · {sub.interval === 'MONTH' ? 'monthly' : 'yearly'}
                </span>
              </div>
            )}

            {!sub && (
              <div>
                <div className="mb-2 text-[12.5px] font-medium text-[#404040]">Billing</div>
                <div className="inline-flex rounded-[10px] border border-[#e5e5e5] p-1">
                  {(['YEAR', 'MONTH'] as const).map((iv) => (
                    <button
                      key={iv}
                      type="button"
                      onClick={() => setBillingInterval(iv)}
                      className={`rounded-[8px] px-4 py-1.5 text-[13px] font-medium ${interval === iv ? 'bg-[#171717] text-white' : 'text-[#525252] hover:bg-[#f4f4f5]'}`}
                    >
                      {iv === 'YEAR' ? 'Yearly' : 'Monthly'}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <div className="mb-2 text-[12.5px] font-medium text-[#404040]">{adding ? 'Mailboxes to add' : 'Number of mailboxes'}</div>
              <div className="flex flex-wrap items-center gap-4">
                <Stepper value={count} min={blocked && sub ? sub.seats : 1} max={maxCount} onChange={setCount} />
                {adding && sub && (
                  <span className="text-[13px] text-[#525252]">
                    {sub.seats} now → <strong className="text-[#171717]">{totalSeats} total</strong>
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Order summary */}
          <div className="border-t border-[#f4f4f5] bg-[#fafafa] px-6 py-5 lg:border-l lg:border-t-0">
            <div className="text-[13px] font-semibold text-[#171717]">Order summary</div>
            <dl className="mt-3 space-y-2 text-[13px]">
              <div className="flex justify-between gap-3">
                <dt className="text-[#525252]">
                  {plan?.name ?? 'Email'} × {quote?.seatsCharged ?? count}
                </dt>
                <dd className="tabular-nums text-[#171717]">{unit !== null && plan ? `${money(unit, plan.currency)} each` : ''}</dd>
              </div>
              {quote && (
                <div className="flex justify-between gap-3 text-[12.5px] text-[#737373]">
                  <dt>{quote.kind === 'SEATS_ADD' ? 'Prorated until' : 'Covers until'}</dt>
                  <dd>{day(quote.periodEnd)}</dd>
                </div>
              )}
              <div className="flex justify-between gap-3 text-[12.5px] text-[#737373]">
                <dt>Tax</dt>
                <dd>Calculated at payment</dd>
              </div>
            </dl>
            <div className="mt-4 flex items-baseline justify-between border-t border-[#e5e5e5] pt-3">
              <span className="text-[13px] font-medium text-[#171717]">Due today</span>
              <span className="text-[22px] font-semibold tabular-nums text-[#171717]">
                {quoting || !quote ? '…' : money(quote.subtotalMinor, quote.currency)}
              </span>
            </div>
            {quoteError && <p className="mt-2 text-[12.5px] text-[#b45309]">{quoteError}</p>}
            <Button className="mt-4 w-full" variant="primary" loading={busy} loadingText="Preparing" disabled={!ready} onClick={() => void startPayment()}>
              Continue to payment
            </Button>
            <p className="mt-2 text-center text-[11.5px] text-[#737373]">
              Your email plan renews automatically. To stop it, cancel any time in Plan &amp; billing. It keeps working until
              the renewal date.
            </p>
          </div>
        </div>
      ) : (
        <div className="space-y-4 px-6 py-5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[#fafafa] px-4 py-3 text-[13px]">
            <span className="text-[#404040]">
              {adding ? `Adding ${plural(count, 'mailbox')} (${totalSeats} total)` : `${plural(totalSeats, 'mailbox')}, ${interval === 'MONTH' ? 'monthly' : 'yearly'}`}
            </span>
            <span className="font-semibold text-[#171717]">
              {money(payment.totalMinor, payment.currency)}
              {payment.taxMinor > 0 ? <span className="font-normal text-[#737373]"> incl. {money(payment.taxMinor, payment.currency)} tax</span> : null}
            </span>
          </div>
          <StripePaymentBox
            configured={config.configured}
            publishableKey={config.publishableKey}
            clientSecret={payment.clientSecret}
            loading={false}
            error={null}
            onBindConfirm={bindConfirm}
            note="Your email plan renews automatically with this card. To stop it, cancel in Plan & billing before the renewal date. Email keeps working until then."
          />
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" disabled={busy} onClick={() => setPayment(null)}>
              Back
            </Button>
            <Button variant="primary" loading={busy} loadingText="Paying" disabled={!confirmFn} onClick={() => void pay()}>
              Pay {money(payment.totalMinor, payment.currency)}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
