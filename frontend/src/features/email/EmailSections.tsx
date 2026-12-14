'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, AtSign, Copy, Eye, EyeOff, Forward, Globe, Inbox, Monitor, Plus, Trash2 } from 'lucide-react';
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
    return <Banner tone="info">Your email plan ends on {day(s.currentPeriodEnd)}. You can resume it in Billing.</Banner>;
  }
  return null;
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
          <div className="mt-2 text-[26px] font-semibold text-[#171717]">
            {used}/{total}
          </div>
          <div className="text-[12.5px] text-[#737373]">mailboxes used</div>
          <div className="mt-3 h-1.5 rounded-full bg-[#f4f4f5]">
            <div className="h-1.5 rounded-full bg-[#84cc16]" style={{ width: `${pct}%` }} />
          </div>
          <div className="mt-3 flex gap-3 text-[12.5px] font-medium">
            <Link href="/email?tab=users" className="text-[#4d7c0f] hover:underline">Manage users</Link>
            <Link href="/email?tab=billing" className="text-[#4d7c0f] hover:underline">{total === 0 ? 'Buy mailboxes' : 'Add mailboxes'}</Link>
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
            // Production: https://mail.zoikodomains.com. Locally NEXT_PUBLIC_WEBMAIL_URL=/webmail.
            href={process.env.NEXT_PUBLIC_WEBMAIL_URL || `https://${overview.mailHost}`}
            target="_blank"
            rel="noreferrer"
            className="mt-4 inline-flex h-9 items-center rounded-[8px] bg-[#171717] px-4 text-[13px] font-semibold text-white hover:bg-[#262626]"
          >
            Open webmail
          </a>
          <p className="mt-2 font-mono text-[12px] text-[#737373]">{overview.mailHost}</p>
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
              <li key={d.mailDomainId} className="flex items-center justify-between py-2.5 text-[13px]">
                <span className="flex items-center gap-2 font-mono text-[#171717]">
                  <Globe className="h-4 w-4 text-[#737373]" strokeWidth={1.75} /> {d.domainName}
                </span>
                <span className="flex items-center gap-3">
                  <span className="text-[#737373]">{plural(d.mailboxCount, 'mailbox')}</span>
                  <StatusPill status={d.status} />
                </span>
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

export function StatusPill({ status }: { status: string }) {
  const map: Record<string, [string, string]> = {
    ACTIVE: ['Active', 'bg-[#dcfce7] text-[#166534]'],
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

export function AddDomainSection({ existing, onDone, fb }: { existing: string[]; onDone: () => void; fb: Feedback }) {
  const [domains, setDomains] = useState<ManagedDomainDto[] | null>(null);
  const [choice, setChoice] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    listManagedDomains()
      .then((all) => setDomains(all.filter((d) => d.lifecycleState === 'ACTIVE' && !existing.includes(d.nameALabel))))
      .catch((e) => fb.fail(e, 'Unable to load your domains'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!choice) return;
    setBusy(true);
    try {
      let res = await mailApi.enableDomain(choice);
      if (res.dns === 'MX_CONFLICT') {
        const ok = window.confirm(
          `${res.domain.domainName} already receives email at ${res.otherMx.join(', ')}.\n\n` +
            'Switch its email to Zoiko Mail? Mail will stop arriving at the old service once DNS updates.',
        );
        if (ok) res = await mailApi.applyDns(res.domain.mailDomainId, true);
      }
      fb.ok(
        res.dns === 'APPLIED'
          ? `Email added to ${res.domain.domainName}. DNS records were set up automatically.`
          : res.dns === 'EXTERNAL'
            ? `Email added to ${res.domain.domainName}. It uses other nameservers: add the DNS records shown under Domains & DNS.`
            : `Email added to ${res.domain.domainName}. Its existing email was left as it is; you can switch it under Domains & DNS.`,
      );
      onDone();
    } catch (err) {
      fb.fail(err, 'Unable to add email to this domain');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className={card}>
      <h2 className="text-[15px] font-semibold text-[#171717]">Add email to a domain</h2>
      <p className="mt-0.5 text-[13px] text-[#737373]">
        Choose one of your domains. If it uses Zoiko nameservers, we set up its mail DNS records (MX, SPF, DKIM, DMARC) automatically.
      </p>
      {domains === null ? (
        <p className="mt-3 text-[13px] text-[#737373]">Loading your domains…</p>
      ) : domains.length === 0 ? (
        <p className="mt-3 text-[13px] text-[#737373]">
          No active domains without email. <Link href="/domains" className="font-medium text-[#4d7c0f] hover:underline">Register a domain</Link> first.
        </p>
      ) : (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className={`${labelCls} min-w-[260px]`}>
            Domain
            <select className={inputCls} value={choice} onChange={(e) => setChoice(e.target.value)}>
              <option value="">Select a domain…</option>
              {domains.map((d) => (
                <option key={d.domainId} value={d.nameALabel}>
                  {d.nameULabel}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" variant="primary" loading={busy} loadingText="Adding" disabled={!choice}>
            Add email
          </Button>
        </div>
      )}
    </form>
  );
}

// ---------------------------------------------------------------------------
// Email users (mailboxes + aliases)
// ---------------------------------------------------------------------------

export function UsersSection({
  overview,
  mailboxes,
  reload,
  ensureStepUp,
  fb,
}: {
  overview: MailOverviewDto;
  mailboxes: MailboxDto[];
  reload: () => Promise<void>;
  ensureStepUp: () => Promise<boolean>;
  fb: Feedback;
}) {
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ mailDomainId: '', localPart: '', displayName: '', password: '', recoveryEmail: '' });
  const [recFor, setRecFor] = useState<string | null>(null);
  const [recEmail, setRecEmail] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [aliasFor, setAliasFor] = useState<string | null>(null);
  const [aliasPart, setAliasPart] = useState('');
  const [pwFor, setPwFor] = useState<string | null>(null);
  const [newPw, setNewPw] = useState('');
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
    const { recoveryEmail, ...rest } = form;
    const input = recoveryEmail.trim() ? { ...rest, recoveryEmail: recoveryEmail.trim() } : rest;
    const ok = await run('create', () => mailApi.createMailbox(input), `Mailbox ${form.localPart}@${domainName(form.mailDomainId)} created`, 'Unable to create mailbox');
    if (ok) {
      setForm({ mailDomainId: form.mailDomainId, localPart: '', displayName: '', password: '', recoveryEmail: '' });
      setCreating(false);
    }
  }

  async function remove(m: MailboxDto) {
    if (!window.confirm(`Delete ${m.address}? All its mail is removed permanently.`)) return;
    if (!(await ensureStepUp())) return;
    await run(m.mailboxId, () => mailApi.deleteMailbox(m.mailboxId), `${m.address} deleted`, 'Unable to delete mailbox');
  }

  return (
    <div className="space-y-4">
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[15px] font-semibold text-[#171717]">Email users</h2>
            <p className="text-[13px] text-[#737373]">
              {overview.seatsUsed} of {overview.seatsPurchased} mailboxes used
              {seatsLeft <= 0 && overview.seatsPurchased > 0 ? ' · all in use' : ''}
            </p>
          </div>
          {seatsLeft > 0 && overview.domains.length > 0 ? (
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
          <p className="mt-3 text-[13px] text-[#737373]">Add email to a domain first (Overview).</p>
        )}

        {creating && (
          <form onSubmit={(e) => void create(e)} className="mt-4 grid gap-3 rounded-[10px] bg-[#fafafa] p-4 sm:grid-cols-2">
            <label className={labelCls}>
              Email address
              <div className="flex items-center gap-1">
                <input className={inputCls} placeholder="name" value={form.localPart} onChange={(e) => setForm({ ...form, localPart: e.target.value })} />
                <span className="text-[13px] text-[#737373]">@</span>
                <select className={inputCls} value={form.mailDomainId} onChange={(e) => setForm({ ...form, mailDomainId: e.target.value })}>
                  <option value="">domain</option>
                  {overview.domains.map((d) => (
                    <option key={d.mailDomainId} value={d.mailDomainId}>
                      {d.domainName}
                    </option>
                  ))}
                </select>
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
            <label className={`${labelCls} sm:col-span-2`}>
              Recovery email <span className="font-normal text-[#a3a3a3]">(optional)</span>
              <input
                type="email"
                className={inputCls}
                placeholder="personal@example.com"
                value={form.recoveryEmail}
                onChange={(e) => setForm({ ...form, recoveryEmail: e.target.value })}
              />
              <span className="text-[12px] font-normal text-[#737373]">
                Lets the user reset a forgotten password from the webmail sign-in page. Use an address outside this mailbox.
              </span>
            </label>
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

      {mailboxes.length > 0 && (
        <div className={card}>
          <ul className="divide-y divide-[#f4f4f5]">
            {mailboxes.map((m) => (
              <li key={m.mailboxId} className="py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-mono text-[13.5px] font-medium text-[#171717]">{m.address}</div>
                    <div className="text-[12.5px] text-[#737373]">
                      {m.displayName} · {Math.round(m.usedMb / 1024)} of {m.storageGb} GB used
                    </div>
                    <div className="text-[12px] text-[#a3a3a3]">
                      Recovery email: {m.recoveryEmail ?? 'not set'}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[12.5px] font-medium">
                    <StatusPill status={m.status} />
                    <button type="button" className="text-[#4d7c0f] hover:underline" onClick={() => { setPwFor(m.mailboxId); setNewPw(''); }}>
                      Reset password
                    </button>
                    <button type="button" className="text-[#4d7c0f] hover:underline" onClick={() => { setRecFor(m.mailboxId); setRecEmail(m.recoveryEmail ?? ''); }}>
                      Recovery email
                    </button>
                    <button type="button" className="text-[#4d7c0f] hover:underline" onClick={() => { setAliasFor(m.mailboxId); setAliasPart(''); }}>
                      Add alias
                    </button>
                    <button
                      type="button"
                      className="text-[#525252] hover:underline"
                      disabled={busy === m.mailboxId}
                      onClick={() =>
                        void run(
                          m.mailboxId,
                          () => mailApi.updateMailbox(m.mailboxId, { suspended: m.status === 'ACTIVE' }),
                          m.status === 'ACTIVE' ? `${m.address} suspended` : `${m.address} resumed`,
                          'Unable to update mailbox',
                        )
                      }
                    >
                      {m.status === 'ACTIVE' ? 'Suspend' : 'Resume'}
                    </button>
                    <button type="button" aria-label={`Delete ${m.address}`} className="text-[#dc2626] hover:underline" onClick={() => void remove(m)}>
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {m.aliases.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {m.aliases.map((a) => (
                      <span key={a.aliasId} className="inline-flex items-center gap-1 rounded-full bg-[#f4f4f5] px-2.5 py-0.5 font-mono text-[12px] text-[#404040]">
                        {a.address}
                        <button
                          type="button"
                          aria-label={`Remove alias ${a.address}`}
                          className="text-[#a3a3a3] hover:text-[#dc2626]"
                          onClick={() => void run(a.aliasId, () => mailApi.removeAlias(a.aliasId), `Alias ${a.address} removed`, 'Unable to remove alias')}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                {aliasFor === m.mailboxId && (
                  <form
                    className="mt-2 flex flex-wrap items-center gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run('alias', () => mailApi.addAlias(m.mailboxId, aliasPart), `Alias added to ${m.address}`, 'Unable to add alias').then(
                        (ok) => ok && setAliasFor(null),
                      );
                    }}
                  >
                    <input className={`${inputCls} max-w-[180px]`} placeholder="info" value={aliasPart} onChange={(e) => setAliasPart(e.target.value)} />
                    <span className="font-mono text-[12.5px] text-[#737373]">@{m.address.split('@')[1]}</span>
                    <Button type="submit" variant="primary" loading={busy === 'alias'} loadingText="Adding" disabled={!aliasPart}>
                      Add
                    </Button>
                    <Button type="button" variant="secondary" onClick={() => setAliasFor(null)}>
                      Cancel
                    </Button>
                  </form>
                )}

                {recFor === m.mailboxId && (
                  <form
                    className="mt-2 flex flex-wrap items-center gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(
                        'rec',
                        () => mailApi.updateMailbox(m.mailboxId, { recoveryEmail: recEmail.trim() }),
                        recEmail.trim() ? `Recovery email saved for ${m.address}` : `Recovery email removed for ${m.address}`,
                        'Unable to save recovery email',
                      ).then((ok) => ok && setRecFor(null));
                    }}
                  >
                    <input
                      type="email"
                      className={`${inputCls} max-w-[260px]`}
                      placeholder="personal@example.com (empty to remove)"
                      value={recEmail}
                      onChange={(e) => setRecEmail(e.target.value)}
                    />
                    <Button type="submit" variant="primary" loading={busy === 'rec'} loadingText="Saving">
                      Save
                    </Button>
                    <Button type="button" variant="secondary" onClick={() => setRecFor(null)}>
                      Cancel
                    </Button>
                  </form>
                )}

                {pwFor === m.mailboxId && (
                  <form
                    className="mt-2 flex flex-wrap items-center gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run('pw', () => mailApi.setPassword(m.mailboxId, newPw), `Password changed for ${m.address}`, 'Unable to change password').then(
                        (ok) => ok && setPwFor(null),
                      );
                    }}
                  >
                    <PasswordInput className="w-full max-w-[240px]" autoComplete="new-password" placeholder="New password" value={newPw} onChange={(e) => setNewPw(e.target.value)} />
                    <Button type="submit" variant="primary" loading={busy === 'pw'} loadingText="Saving" disabled={mailPasswordProblems(newPw).length > 0}>
                      Save
                    </Button>
                    <Button type="button" variant="secondary" onClick={() => setPwFor(null)}>
                      Cancel
                    </Button>
                    {newPw && mailPasswordProblems(newPw).length > 0 && (
                      <span className="text-[12px] text-[#b45309]">Needs {mailPasswordProblems(newPw).join(', ')}</span>
                    )}
                  </form>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Forwards
// ---------------------------------------------------------------------------

export function ForwardsSection({ overview, fb }: { overview: MailOverviewDto; fb: Feedback }) {
  const [forwards, setForwards] = useState<MailForwardDto[] | null>(null);
  const [form, setForm] = useState({ mailDomainId: '', localPart: '', targets: '' });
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
                <select className={inputCls} value={form.mailDomainId} onChange={(e) => setForm({ ...form, mailDomainId: e.target.value })}>
                  <option value="">domain</option>
                  {overview.domains.map((d) => (
                    <option key={d.mailDomainId} value={d.mailDomainId}>
                      {d.domainName}
                    </option>
                  ))}
                </select>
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
        <h2 className="text-[15px] font-semibold text-[#171717]">Forwards</h2>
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
    for (const d of overview.domains) void check(d.mailDomainId);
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

  if (overview.domains.length === 0) {
    return <p className={`${card} text-[13px] text-[#737373]`}>No domains have email yet. Add one from the Overview.</p>;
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

            <div className="mt-3 flex flex-wrap gap-2">
              {!external && (zoneIssues || (c && c !== 'error' && c.otherMx.length > 0)) && (
                <Button variant="primary" loading={busy === d.mailDomainId} loadingText="Setting up" onClick={() => void apply(d.mailDomainId, d.domainName, false)}>
                  Set up DNS automatically
                </Button>
              )}
              <Button variant="secondary" onClick={() => void check(d.mailDomainId)}>
                Check DNS
              </Button>
              {d.domainId && (
                <Link href={`/domains/${d.domainId}`} className="self-center text-[12.5px] font-medium text-[#4d7c0f] hover:underline">
                  Open domain &amp; DNS manager
                </Link>
              )}
            </div>

            <div className="mt-3 overflow-x-auto">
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
                        <td className="break-all py-1.5 pr-3">
                          {r.priority !== undefined ? `${r.priority} ` : ''}
                          {r.value}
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
  const [reduceTo, setReduceTo] = useState('');

  async function update(input: { seats?: number; cancelAtPeriodEnd?: boolean }, okMsg: string) {
    if (input.cancelAtPeriodEnd === true && !(await ensureStepUp())) return;
    try {
      await mailApi.updateSubscription(input);
      fb.ok(okMsg);
      await reload();
    } catch (err) {
      fb.fail(err, 'Unable to update your plan');
    }
  }

  return (
    <div className="space-y-4">
      {sub && (
        <div className={card}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-[15px] font-semibold text-[#171717]">Your email plan</h2>
              <p className="mt-1 text-[13px] text-[#404040]">
                {plural(sub.seats, 'mailbox')}, billed {sub.interval === 'MONTH' ? 'monthly' : 'yearly'} ·{' '}
                {sub.cancelAtPeriodEnd ? 'ends' : 'renews'} on <strong>{day(sub.currentPeriodEnd)}</strong>
              </p>
              {sub.pendingSeats !== null && (
                <p className="mt-1 text-[12.5px] text-[#737373]">Changes to {plural(sub.pendingSeats, 'mailbox')} at renewal.</p>
              )}
              <p className="mt-1 text-[12.5px] text-[#737373]">{billing.seatsUsed} in use.</p>
            </div>
            <StatusPill status={sub.status} />
          </div>
          {sub.status === 'ACTIVE' && (
            <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-[#f4f4f5] pt-4">
              <label className={labelCls}>
                Mailboxes from next renewal
                <input
                  className={`${inputCls} w-[120px]`}
                  type="number"
                  min={billing.seatsUsed}
                  max={sub.seats}
                  placeholder={String(sub.pendingSeats ?? sub.seats)}
                  value={reduceTo}
                  onChange={(e) => setReduceTo(e.target.value)}
                />
              </label>
              <Button
                variant="secondary"
                disabled={!reduceTo}
                onClick={() => void update({ seats: Number(reduceTo) }, 'Mailbox count updated for your next renewal').then(() => setReduceTo(''))}
              >
                Save
              </Button>
              <span className="flex-1" />
              {sub.cancelAtPeriodEnd ? (
                <Button variant="secondary" onClick={() => void update({ cancelAtPeriodEnd: false }, 'Your email plan will renew')}>
                  Resume plan
                </Button>
              ) : (
                <button
                  type="button"
                  className="text-[12.5px] font-medium text-[#dc2626] hover:underline"
                  onClick={() => {
                    if (window.confirm(`Cancel email at the end of the period (${day(sub.currentPeriodEnd)})? Mailboxes are then suspended and deleted after 30 days.`)) {
                      void update({ cancelAtPeriodEnd: true }, 'Your email plan will end at the end of the period');
                    }
                  }}
                >
                  Cancel plan
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <BuyMailboxes billing={billing} onPaid={reload} fb={fb} />

      <div className={card}>
        <h2 className="text-[15px] font-semibold text-[#171717]">Payments</h2>
        {billing.charges.length === 0 ? (
          <p className="mt-3 text-[13px] text-[#737373]">No payments yet.</p>
        ) : (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="text-[11.5px] uppercase tracking-wide text-[#737373]">
                <tr>
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">What</th>
                  <th className="py-2 pr-3">Amount</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Invoice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f4f4f5]">
                {billing.charges.map((c) => (
                  <tr key={c.chargeId}>
                    <td className="py-2 pr-3">{day(c.paidAt ?? c.createdAt)}</td>
                    <td className="py-2 pr-3">
                      {c.kind === 'SEATS_ADD' ? `${plural(c.seatsCharged, 'mailbox')} added` : `${plural(c.seats, 'mailbox')}, ${c.interval === 'MONTH' ? 'monthly' : 'yearly'}`}
                      {c.kind === 'RENEWAL' ? ' (renewal)' : ''}
                      {c.failureReason ? <span className="block text-[12px] text-[#b91c1c]">{c.failureReason}</span> : null}
                    </td>
                    <td className="py-2 pr-3 tabular-nums">{money(c.totalMinor, c.currency)}</td>
                    <td className="py-2 pr-3">
                      <StatusPill status={c.status} />
                    </td>
                    <td className="py-2">
                      {c.status === 'PAID' ? (
                        <a href={mailApi.invoiceUrl(c.chargeId)} className="font-medium text-[#4d7c0f] hover:underline">
                          {c.invoiceNumber ?? 'Download'}
                        </a>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function BuyMailboxes({ billing, onPaid, fb }: { billing: MailBillingDto; onPaid: () => Promise<void>; fb: Feedback }) {
  const sub = billing.subscription;
  const blocked = sub?.status === 'PAST_DUE' || sub?.status === 'SUSPENDED';
  const [plans, setPlans] = useState<MailPlanDto[]>([]);
  const [planCode, setPlanCode] = useState(sub?.planCode ?? '');
  const [interval, setBillingInterval] = useState<'MONTH' | 'YEAR'>(sub?.interval ?? 'YEAR');
  const [seats, setSeats] = useState(sub ? (blocked ? sub.seats : sub.seats + 1) : 1);
  const [quote, setQuote] = useState<MailQuoteDto | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [payment, setPayment] = useState<{ chargeId: string; clientSecret: string; totalMinor: number; currency: string; taxMinor: number } | null>(null);
  const [config, setConfig] = useState<{ configured: boolean; publishableKey: string | null }>({ configured: false, publishableKey: null });
  const [confirmFn, setConfirmFn] = useState<(() => Promise<string>) | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    mailApi.plans().then((p) => {
      setPlans(p);
      setPlanCode((c) => c || p[0]?.code || '');
    }).catch((e) => fb.fail(e, 'Unable to load plans'));
    getPaymentConfig().then(setConfig).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!planCode || seats < 1) return;
    let live = true;
    setQuoteError(null);
    const t = setTimeout(() => {
      mailApi
        .quote({ planCode, seats, interval })
        .then((q) => live && setQuote(q))
        .catch((e) => {
          if (!live) return;
          setQuote(null);
          setQuoteError(e instanceof Error ? e.message : 'Unable to price this');
        });
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [planCode, seats, interval]);

  const bindConfirm = useMemo(() => (fn: (() => Promise<string>) | null) => setConfirmFn(() => fn), []);
  const plan = plans.find((p) => p.code === planCode);
  const title = !sub ? 'Buy mailboxes' : blocked ? 'Renew your email plan' : 'Add mailboxes';

  async function startPayment() {
    setBusy(true);
    try {
      const r = await mailApi.startCheckout({ planCode, seats, interval });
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
      fb.ok('Payment complete. Your mailboxes are ready.');
      setPayment(null);
      await onPaid();
    } catch (err) {
      fb.fail(err, 'Payment failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={card}>
      <h2 className="text-[15px] font-semibold text-[#171717]">{title}</h2>
      {!payment ? (
        <>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <label className={labelCls}>
              Plan
              <select className={inputCls} value={planCode} disabled={Boolean(sub)} onChange={(e) => setPlanCode(e.target.value)}>
                {plans.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.name} · {p.storageGb} GB
                  </option>
                ))}
              </select>
            </label>
            <label className={labelCls}>
              {sub && !blocked ? 'Total mailboxes' : 'Mailboxes'}
              <input className={inputCls} type="number" min={1} max={500} value={seats} onChange={(e) => setSeats(Math.max(1, Math.round(Number(e.target.value) || 1)))} />
            </label>
            <label className={labelCls}>
              Billing
              <select className={inputCls} value={interval} disabled={Boolean(sub)} onChange={(e) => setBillingInterval(e.target.value as 'MONTH' | 'YEAR')}>
                <option value="YEAR">Yearly{plan ? ` · ${money(plan.priceYearMinor, plan.currency)}/mailbox` : ''}</option>
                <option value="MONTH">Monthly{plan ? ` · ${money(plan.priceMonthMinor, plan.currency)}/mailbox` : ''}</option>
              </select>
            </label>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-[10px] bg-[#fafafa] px-4 py-3 text-[13px]">
            {quoteError ? (
              <span className="text-[#b45309]">{quoteError}</span>
            ) : quote ? (
              <span className="text-[#404040]">
                {quote.kind === 'SEATS_ADD'
                  ? `${plural(quote.seatsCharged, 'mailbox')} added until ${day(quote.periodEnd)} (prorated): `
                  : `${plural(quote.seatsCharged, 'mailbox')} until ${day(quote.periodEnd)}: `}
                <strong className="text-[#171717]">{money(quote.subtotalMinor, quote.currency)}</strong> + tax
              </span>
            ) : (
              <span className="text-[#737373]">Calculating…</span>
            )}
            <Button variant="primary" loading={busy} loadingText="Preparing" disabled={!quote} onClick={() => void startPayment()}>
              Continue to payment
            </Button>
          </div>
        </>
      ) : (
        <div className="mt-3 space-y-3">
          <StripePaymentBox
            configured={config.configured}
            publishableKey={config.publishableKey}
            clientSecret={payment.clientSecret}
            loading={false}
            error={null}
            onBindConfirm={bindConfirm}
            note="Your card is saved for automatic renewals. You can cancel any time before the renewal date."
          />
          <div className="flex flex-wrap items-center justify-between gap-3 text-[13px]">
            <span className="text-[#404040]">
              Total {money(payment.totalMinor, payment.currency)}
              {payment.taxMinor > 0 ? ` (incl. ${money(payment.taxMinor, payment.currency)} tax)` : ''}
            </span>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setPayment(null)}>
                Back
              </Button>
              <Button variant="primary" loading={busy} loadingText="Paying" disabled={!confirmFn} onClick={() => void pay()}>
                Pay {money(payment.totalMinor, payment.currency)}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
