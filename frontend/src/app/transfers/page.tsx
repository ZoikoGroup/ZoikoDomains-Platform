'use client';

import { PageBackButton } from '@/components/ui/PageBackButton';
import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  KeyRound,
  Lock,
  Unlock,
  CheckCircle2,
  AlertTriangle,
  XCircle,
} from 'lucide-react';
import type { TransferCheckDto } from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { InfoHint } from '@/components/ui/InfoHint';
import { Loader } from '@/components/ui/Loader';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/StateViews';
import { Pagination, usePagination } from '@/components/ui/Pagination';
import { SearchBox, ExportButton } from '@/components/ui/ListControls';
import { downloadCsv } from '@/lib/csv';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import {
  listManagedDomains,
  listOperations,
  reconcileOperation,
  updateDomainSettings,
  type ManagedDomainDto,
  type OperationDto,
} from '@/lib/domain-api';
import {
  acceptInternalTransfer,
  ApiRequestError,
  cancelInternalTransfer,
  checkTransfer,
  createQuote,
  declineInternalTransfer,
  getDomainMailSummary,
  listInternalTransfers,
  lookupInternalTransferRecipient,
  requestInternalTransfer,
  type InternalTransferDto,
} from '@/lib/domain-api';
import { getDomainAuthCode } from '@/lib/domain-dns-api';
import { transferRuleFor } from '@zoiko/shared';
import { useStepUp } from '@/features/auth/useStepUp';

/** Domain transfers require a FRESH step-up (max 5 minutes old), matching the backend. */
const TRANSFER_STEPUP_MAX_AGE_SEC = 5 * 60;

type TransferTab = 'inbound' | 'outbound' | 'push' | 'status';

/**
 * Whether the registry allows an automatic owner (registrant) change for this domain's extension.
 * The domain always moves to the new account regardless; this only concerns the WHOIS contact update.
 * Returns a note to show the user, or null when the TLD has no known restriction.
 */
function registrantChangeNote(domainName: string | undefined): { level: 'error' | 'warn'; text: string } | null {
  const name = (domainName ?? '').trim().toLowerCase().replace(/\.$/, '');
  if (!name) return null;
  // Openprovider: owner changes are not allowed for .ltd.uk.
  if (name.endsWith('.ltd.uk')) {
    return {
      level: 'error',
      text: 'The registry does not allow an automatic owner change for .ltd.uk domains. The domain will still move to the new account, but untick “update registrant details” — the WHOIS owner can’t be updated here.',
    };
  }
  // Other UK endings: the change can be refused if the domain has an active Nominet lock or process.
  if (/\.uk$/.test(name)) {
    return {
      level: 'warn',
      text: 'UK domains can refuse an automatic owner change if the domain has an active Nominet lock or process. If that happens the domain still moves to the new account; you can retry the registrant update later or untick “update registrant details”.',
    };
  }
  return null;
}

function parseTransferTab(value: string | null): TransferTab {
  if (value === 'outbound' || value === 'push' || value === 'status') return value;
  return 'inbound';
}

function TransfersContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const activeTab = parseTransferTab(searchParams.get('tab'));

  const { notify, user } = usePortal();
  const { ensureStepUp, stepUpModal } = useStepUp(user);
  const [domains, setDomains] = useState<ManagedDomainDto[]>([]);
  const [operations, setOperations] = useState<OperationDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [transferDomain, setTransferDomain] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [authCode, setAuthCode] = useState('');
  const transferRule = /\.[a-z]{2,}$/i.test(transferDomain.trim()) ? transferRuleFor(transferDomain) : null;
  const [transferring, setTransferring] = useState(false);
  const [check, setCheck] = useState<TransferCheckDto | null>(null);
  const [checking, setChecking] = useState(false);

  // Check the registry while the customer types (debounced), before they pay.
  useEffect(() => {
    const name = transferDomain.trim().toLowerCase();
    setCheck(null);
    if (!/^[^\s.]+(\.[^\s.]+)+$/.test(name)) {
      setChecking(false);
      return;
    }
    const ctrl = new AbortController();
    setChecking(true);
    const t = setTimeout(() => {
      checkTransfer(name, ctrl.signal)
        .then((r) => setCheck(r))
        .catch(() => setCheck(null))
        .finally(() => {
          if (!ctrl.signal.aborted) setChecking(false);
        });
    }, 700);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [transferDomain]);
  const blocked = (check?.blockers.length ?? 0) > 0;

  // Once the registry eligibility check completes for a domain, bring its result (and the
  // "Continue to Payment" button below it) into view — it can sit below the fold on laptops.
  const checkResultRef = useRef<HTMLDivElement>(null);
  const checkedName = check?.checked ? check.domainName : null;
  useEffect(() => {
    if (!checkedName) return;
    const el = checkResultRef.current;
    if (!el) return;
    const id = window.requestAnimationFrame(() => el.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
    return () => window.cancelAnimationFrame(id);
  }, [checkedName]);
  const [lockBusyId, setLockBusyId] = useState<string | null>(null);
  const [authCodeBusyId, setAuthCodeBusyId] = useState<string | null>(null);
  const [revealedCodes, setRevealedCodes] = useState<Record<string, string>>({});

  async function loadData() {
    setLoading(true);
    setLoadError(null);
    try {
      const [domainRows, opRows, internalRows] = await Promise.all([
        listManagedDomains(),
        listOperations(),
        listInternalTransfers().catch(() => [] as InternalTransferDto[]),
      ]);
      setDomains(domainRows);
      setOperations(opRows);
      setInternalTransfers(internalRows);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load transfer data');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, []);

  const [reconcilingId, setReconcilingId] = useState<string | null>(null);

  async function handleReconcile(operationId: string) {
    setReconcilingId(operationId);
    try {
      const updated = await reconcileOperation(operationId);
      setOperations((prev) => prev.map((op) => (op.id === updated.id ? updated : op)));
      notify({
        type: 'success',
        message: `Status refreshed for ${updated.domainName}.`,
      });
    } catch (err) {
      notify({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to refresh transfer status.',
      });
    } finally {
      setReconcilingId(null);
    }
  }

  const [pushDomainId, setPushDomainId] = useState('');
  const [pushCustomerId, setPushCustomerId] = useState('');
  const [recipientLookup, setRecipientLookup] = useState<{
    status: 'idle' | 'checking' | 'found' | 'error';
    name?: string;
    customerId?: string;
    message?: string;
  }>({ status: 'idle' });
  const [pushUpdateContacts, setPushUpdateContacts] = useState(true);
  const [pushAcceptedTerms, setPushAcceptedTerms] = useState(false);
  // Email on the selected domain: it does NOT transfer and is permanently deleted, so the sender
  // must acknowledge before sending.
  const [mailSummary, setMailSummary] = useState<{ hasEmail: boolean; mailboxCount: number }>({
    hasEmail: false,
    mailboxCount: 0,
  });
  const [deleteEmailAck, setDeleteEmailAck] = useState(false);
  // Receiver confirmation per pending request (must tick before Accept is enabled).
  const [acceptConfirmId, setAcceptConfirmId] = useState<string | null>(null);
  // Terms box: scrolled to and briefly highlighted if the user tries to submit without accepting.
  const termsRef = useRef<HTMLDivElement>(null);
  const [highlightTerms, setHighlightTerms] = useState(false);
  const [internalTransfers, setInternalTransfers] = useState<InternalTransferDto[]>([]);
  const [pushing, setPushing] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);
  const [pushSuccess, setPushSuccess] = useState<string | null>(null);
  // The internal-transfer request currently being accepted/declined/cancelled, so its row's
  // buttons disable while the call is in flight (prevents a double-click → 409 ALREADY_RESOLVED).
  const [internalBusyId, setInternalBusyId] = useState<string | null>(null);

  /**
   * Run an accept/decline/cancel on an internal transfer, then refresh the list. If the request
   * was already resolved elsewhere (or by a double-click), don't show a scary error — just refresh
   * so the row reflects its real status and tell the user plainly.
   */
  async function resolveInternalTransfer(id: string, label: string, fn: () => Promise<unknown>, successMessage?: string) {
    if (internalBusyId) return;
    setInternalBusyId(id);
    setPushError(null);
    setPushSuccess(null);
    try {
      await fn();
      if (successMessage) setPushSuccess(successMessage);
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === 'ALREADY_RESOLVED') {
        setPushSuccess(`This transfer request was already resolved. The list has been refreshed.`);
      } else {
        setPushError(err instanceof Error ? err.message : `Unable to ${label} transfer.`);
      }
    } finally {
      await listInternalTransfers().then(setInternalTransfers).catch(() => undefined);
      setInternalBusyId(null);
    }
  }

  function selectTab(tab: TransferTab) {
    router.push(tab === 'inbound' ? '/transfers' : `/transfers?tab=${tab}`, { scroll: false });
  }

  // Verify the recipient Customer ID as the sender types (debounced), so they see the receiver's
  // name before committing an irreversible transfer. Requires a full 6–9 digit Customer ID.
  useEffect(() => {
    const id = pushCustomerId.trim();
    if (!/^[0-9]{6,9}$/.test(id)) {
      setRecipientLookup({ status: 'idle' });
      return;
    }
    const ctrl = new AbortController();
    setRecipientLookup({ status: 'checking' });
    const t = setTimeout(() => {
      lookupInternalTransferRecipient(id, ctrl.signal)
        .then((r) => setRecipientLookup({ status: 'found', name: r.maskedName, customerId: r.customerId }))
        .catch((err: unknown) => {
          if (ctrl.signal.aborted) return;
          setRecipientLookup({
            status: 'error',
            message: err instanceof Error ? err.message : 'No account found for that Customer ID.',
          });
        });
    }, 500);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [pushCustomerId]);

  // When the sender picks a domain, find out whether it has email (which will be deleted on
  // transfer) so we can require an explicit acknowledgement.
  useEffect(() => {
    setDeleteEmailAck(false);
    setMailSummary({ hasEmail: false, mailboxCount: 0 });
    if (!pushDomainId) return;
    let active = true;
    getDomainMailSummary(pushDomainId)
      .then((s) => {
        if (active) setMailSummary(s);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [pushDomainId]);

  async function handleTransferSubmit(e: React.FormEvent) {
    e.preventDefault();
    setTransferring(true);
    try {
      // Transfers are paid (includes a 1-year extension): quote, then checkout with the auth code.
      const quote = await createQuote({
        domainName: transferDomain.trim().toLowerCase(),
        operation: 'TRANSFER',
        years: 1,
      });
      try {
        if (transferRule?.method === 'AUTH_CODE') sessionStorage.setItem(`transfer-auth:${quote.quoteId}`, authCode);
      } catch {
        /* storage unavailable: checkout asks for the code again */
      }
      router.push(`/checkout/${quote.quoteId}`);
    } catch (err) {
      notify({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to initiate transfer',
      });
    } finally {
      setTransferring(false);
    }
  }

  async function handleToggleLock(domain: ManagedDomainDto) {
    const nextLock = !domain.registrarLock;
    setLockBusyId(domain.domainId);
    try {
      await updateDomainSettings(domain.domainId, { registrarLock: nextLock });
      setDomains((prev) =>
        prev.map((d) =>
          d.domainId === domain.domainId ? { ...d, registrarLock: nextLock } : d,
        ),
      );
      notify({
        type: 'success',
        message: `Domain lock ${nextLock ? 'enabled' : 'disabled'} for ${domain.nameULabel || domain.nameALabel}.`,
      });
    } catch (err) {
      notify({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to update domain lock',
      });
    } finally {
      setLockBusyId(null);
    }
  }

  function handleFetchAuthCode(domain: ManagedDomainDto) {
    // Revealing the EPP auth code lets a domain be transferred away, so verify identity first.
    ensureStepUp(
      'revealing the transfer auth code',
      () => void fetchAuthCode(domain),
      { maxAgeSec: TRANSFER_STEPUP_MAX_AGE_SEC },
    );
  }

  async function fetchAuthCode(domain: ManagedDomainDto) {
    setAuthCodeBusyId(domain.domainId);
    try {
      const code = await getDomainAuthCode(domain.domainId);
      setRevealedCodes((prev) => ({ ...prev, [domain.domainId]: code }));
      notify({
        type: 'info',
        message: `Authorization code retrieved for ${domain.nameULabel || domain.nameALabel}.`,
      });
    } catch (err) {
      notify({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to retrieve authorization code',
      });
    } finally {
      setAuthCodeBusyId(null);
    }
  }

  function handleRequestInternalTransfer() {
    if (!pushDomainId) {
      setPushError('Please select a domain to transfer.');
      return;
    }
    if (!pushCustomerId.trim()) {
      setPushError('Enter the recipient Customer ID.');
      return;
    }
    if (recipientLookup.status !== 'found') {
      setPushError('Enter a valid recipient Customer ID and wait for it to be verified.');
      return;
    }
    if (mailSummary.hasEmail && mailSummary.mailboxCount > 0 && !deleteEmailAck) {
      setPushError('Acknowledge that email on this domain will be permanently deleted to continue.');
      return;
    }
    if (!pushAcceptedTerms) {
      setPushError('Please accept the Internal Transfer terms and conditions.');
      // Bring the terms box into view and flash it, in case it was scrolled past.
      termsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setHighlightTerms(true);
      window.setTimeout(() => setHighlightTerms(false), 1800);
      return;
    }
    setPushError(null);
    setPushSuccess(null);
    // Internal transfers move ownership away, so verify identity (fresh step-up) first.
    ensureStepUp('transferring this domain to another account', () => void submitInternalTransfer(), {
      maxAgeSec: TRANSFER_STEPUP_MAX_AGE_SEC,
    });
  }

  async function submitInternalTransfer() {
    setPushing(true);
    try {
      const res = await requestInternalTransfer(pushDomainId, {
        targetIdentifier: pushCustomerId.trim(),
        updateRegistrantDetails: pushUpdateContacts,
        acceptedTerms: true,
        deleteEmailAcknowledged: mailSummary.hasEmail ? deleteEmailAck : undefined,
      });
      setPushSuccess(
        `Internal transfer request sent to ${res.recipientCustomerId}. Waiting for recipient acceptance.`,
      );
      setPushDomainId('');
      setPushCustomerId('');
      setRecipientLookup({ status: 'idle' });
      setPushAcceptedTerms(false);
      setDeleteEmailAck(false);
      void listInternalTransfers().then(setInternalTransfers).catch(() => undefined);
    } catch (err) {
      setPushError(err instanceof Error ? err.message : 'Unable to send internal transfer request.');
    } finally {
      setPushing(false);
    }
  }

  const allTransferOps = operations.filter(
    (op) => String(op.action).toLowerCase() === 'transfer',
  );
  const [transferQuery, setTransferQuery] = useState('');
  const [transferSort, setTransferSort] = useState<'date-desc' | 'date-asc' | 'domain' | 'state'>(
    'date-desc',
  );
  const transferOps = useMemo(() => {
    const q = transferQuery.trim().toLowerCase();
    const rows = q
      ? allTransferOps.filter((op) => op.domainName.toLowerCase().includes(q))
      : allTransferOps.slice();
    const dateOf = (op: OperationDto) => new Date(op.createdAt).getTime();
    rows.sort((a, b) => {
      switch (transferSort) {
        case 'date-asc':
          return dateOf(a) - dateOf(b);
        case 'domain':
          return a.domainName.localeCompare(b.domainName);
        case 'state':
          return String(a.state).localeCompare(String(b.state));
        case 'date-desc':
        default:
          return dateOf(b) - dateOf(a);
      }
    });
    return rows;
  }, [allTransferOps, transferQuery, transferSort]);
  const transferOpsPage = usePagination(transferOps, 10);

  function exportTransfers() {
    downloadCsv(
      `transfer-requests-${new Date().toISOString().slice(0, 10)}`,
      [
        { header: 'Domain', value: (op: OperationDto) => op.domainName },
        { header: 'State', value: (op: OperationDto) => String(op.state) },
        { header: 'Detail', value: (op: OperationDto) => transferStateDetail(op) },
        { header: 'Date', value: (op: OperationDto) => new Date(op.createdAt).toISOString() },
      ],
      transferOps,
    );
  }
  const lockDomainsPage = usePagination(domains, 10);

  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-5 px-0 py-5 sm:px-6 sm:py-8">
      <div>
        <h1 className="flex items-center gap-2 text-[26px] font-semibold tracking-[-0.02em] text-[#171717]"><PageBackButton />
          Transfers
        </h1>
        <p className="mt-1 text-[14px] text-[#525252]">
          Transfer domains into Zoiko Domains, prepare domains for outbound transfer, and track transfer status.
        </p>
      </div>

      {/* Sub-navigation Tabs */}
      <nav aria-label="Transfer sections" className="border-b border-[#e5e5e5]">
        <div className="-mb-px flex flex-wrap gap-1">
          {[
            { id: 'inbound' as const, label: 'Transfer to Zoiko', icon: ArrowDownLeft },
            { id: 'outbound' as const, label: 'Transfer from Zoiko', icon: ArrowUpRight },
            { id: 'push' as const, label: 'Internal Transfer', icon: ArrowUpRight },
            { id: 'status' as const, label: 'Transfer Status', icon: ArrowLeftRight },
          ].map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => selectTab(tab.id)}
                className={`border-b-2 px-3 py-2 text-[13.5px] font-medium cursor-pointer ${
                  isActive
                    ? 'border-[#84cc16] text-[#171717]'
                    : 'border-transparent text-[#737373] hover:text-[#171717]'
                }`}
              >
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {activeTab === 'inbound' && (
        <form
          onSubmit={handleTransferSubmit}
          className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 space-y-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
        >
          <div className="border-b border-[#eeeeee] pb-3">
            <h2 className="text-[16px] font-semibold text-[#171717]">Transfer a Domain Into Zoiko</h2>
            <p className="mt-0.5 text-[12.5px] text-[#737373]">
              Most domains move with an EPP authorization code. UK domains (.uk, .co.uk, .org.uk…) move with an IPS tag instead.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Domain Name"
              labelRight={(
                <InfoHint title="Which domain to transfer" side="bottom">
                  Enter the full domain you already own elsewhere, e.g. example.com. Before it can move, it must be
                  <b> unlocked</b> at your current registrar and (for most TLDs) <b>older than 60 days</b>.
                </InfoHint>
              )}
              placeholder="example.com"
              required
              value={transferDomain}
              onChange={(e) => setTransferDomain(e.target.value)}
            />
            {transferRule?.method === 'IPS_TAG' ? (
              <div className="rounded-[10px] border border-[#d9f99d] bg-[#f7fee7] px-4 py-3 text-[12.5px] text-[#3f6212]">
                <div className="flex items-center gap-1.5">
                  <span className="font-semibold text-[#171717]">No authorization code needed</span>
                  <InfoHint title="What is an IPS tag?" side="bottom">
                    UK domains (.uk, .co.uk…) don&apos;t use an auth code. Instead, you move them by setting the
                    domain&apos;s <b>IPS tag</b> to the new registrar&apos;s tag.
                    <div className="mt-1"><b>How to do it:</b></div>
                    <ol className="mt-0.5 list-decimal space-y-0.5 pl-4">
                      <li>Place this transfer order first.</li>
                      <li>Log in to your current registrar and change the IPS tag to <b>{transferRule.ipsTag}</b>.</li>
                      <li>The transfer completes within a few hours of the change.</li>
                    </ol>
                  </InfoHint>
                </div>
                UK domains transfer with an IPS tag:{' '}
                <code className="font-[family-name:var(--font-mono)] font-semibold">{transferRule.ipsTag}</code>
                <div className="mt-1.5 font-semibold text-[#9a3412]">
                  Order here first. Change the tag at your current registrar only after this order is placed.
                </div>
              </div>
            ) : (
              <Input
                label="EPP / Authorization Code"
                labelRight={(
                  <InfoHint title="EPP / auth code" side="bottom">
                    A password that authorizes a domain transfer (also called <b>auth code</b>, <b>EPP code</b> or
                    <b> transfer key</b>).
                    <div className="mt-1"><b>How to get it:</b></div>
                    <ol className="mt-0.5 list-decimal space-y-0.5 pl-4">
                      <li>Log in to your current registrar (where the domain is now).</li>
                      <li>Unlock the domain and request the EPP / auth code.</li>
                      <li>They show it on screen or email it — paste it here.</li>
                    </ol>
                  </InfoHint>
                )}
                placeholder="Enter auth code from current registrar"
                required
                value={authCode}
                onChange={(e) => setAuthCode(e.target.value)}
              />
            )}
          </div>
          {transferRule && (
            <div className="rounded-[10px] border border-[#e5e5e5] bg-[#fafafa] p-4 text-[12.5px] text-[#525252]">
              <div className="font-semibold text-[#171717]">
                How to transfer {transferDomain.trim().toLowerCase()}
              </div>
              <ol className="mt-1.5 list-decimal space-y-1 pl-5">
                {transferRule.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
              <p className="mt-2 text-[12px] text-[#737373]">
                Usually completes {transferRule.typicalDuration}.{' '}
                {transferRule.addsYear
                  ? 'The price includes a 1-year extension of the expiry date.'
                  : 'The expiry date stays the same (no year is added).'}
              </p>
            </div>
          )}
          {checking && (
            <div className="flex items-center gap-2 text-[12.5px] text-[#737373]">
              <span className="h-3 w-3 animate-spin rounded-full border-2 border-[#d4d4d4] border-t-[#4d7c0f]" />
              Checking {transferDomain.trim().toLowerCase()} with the registry…
            </div>
          )}
          {!checking && check?.checked && (
            <div ref={checkResultRef} className="scroll-mt-4 space-y-2">
              {check.blockers.map((b) => (
                <div key={b.code} className="flex gap-2 rounded-[10px] border border-[#fecaca] bg-[#fef2f2] px-4 py-3 text-[12.5px] text-[#991b1b]">
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{b.message}</span>
                </div>
              ))}
              {check.warnings.map((w) => (
                <div key={w.code} className="flex gap-2 rounded-[10px] border border-[#fde68a] bg-[#fffbeb] px-4 py-3 text-[12.5px] text-[#92400e]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{w.message}</span>
                </div>
              ))}
              {!blocked && (
                <div className="flex gap-2 rounded-[10px] border border-[#d9f99d] bg-[#f7fee7] px-4 py-3 text-[12.5px] text-[#3f6212]">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    {check.domainName} is ready to transfer
                    {check.registrar ? ` from ${check.registrar}` : ''}.
                  </span>
                </div>
              )}
            </div>
          )}
          <TransferExpectations ipsTag={transferRule?.method === 'IPS_TAG' ? transferRule.ipsTag ?? null : null} />
          <label className="flex cursor-pointer items-start gap-2 text-[12.5px] text-[#404040]">
            <input
              type="checkbox"
              checked={acceptedTerms}
              onChange={(e) => setAcceptedTerms(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[#171717]"
              required
            />
            <span>
              I confirm I own this domain or am authorised by its owner to transfer it, and I have read the transfer terms above,
              including the refund rules.
            </span>
          </label>
          <Button
            type="submit"
            loading={transferring}
            loadingText="Preparing checkout"
            disabled={blocked || checking || !acceptedTerms}
          >
            Continue to Payment
          </Button>
          {blocked && (
            <p className="text-[12px] text-[#737373]">
              Fix the issue above at your current registrar, then type the domain again to re-check.
            </p>
          )}
        </form>
      )}

      {activeTab === 'outbound' && (
        <div className="space-y-5">
          <div className="rounded-[12px] border border-[#e5e5e5] bg-[#fafafa] p-5 text-[13px] text-[#525252]">
            <div className="font-semibold text-[#171717]">Before transferring a domain away from Zoiko</div>
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              <li>Disable the registrar transfer lock on the domain below.</li>
              <li>Retrieve and copy the EPP authorization code to provide to your receiving registrar.</li>
              <li>Ensure your registrant email is verified to approve any transfer confirmation notice.</li>
            </ol>
          </div>

          <section className="rounded-[12px] border border-[#e5e5e5] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <div className="flex items-center gap-2 border-b border-[#eeeeee] px-5 py-3.5">
              <KeyRound className="h-4 w-4 text-[#4d7c0f]" strokeWidth={2} />
              <h2 className="text-[15px] font-semibold text-[#171717]">
                Outbound Transfer Controls ({domains.length})
              </h2>
            </div>

            {loading ? (
              <SkeletonTable rows={6} cols={4} />
            ) : loadError ? (
              <ErrorState message={loadError} onRetry={() => void loadData()} />
            ) : domains.length === 0 ? (
              <div className="px-5 py-10 text-center">
                <p className="text-[13.5px] font-medium text-[#171717]">No domains in your portfolio yet.</p>
                <Link
                  href="/domains/search"
                  className="mt-3 inline-flex items-center gap-1.5 rounded-[8px] bg-[#D8EC36] px-4 py-2 text-[13px] font-semibold text-[#181a15] hover:bg-[#cbe028]"
                >
                  Find a Domain
                </Link>
              </div>
            ) : (
              <div className="divide-y divide-[#f4f4f5]">
                {domains.map((d) => {
                  const code = revealedCodes[d.domainId];
                  return (
                    <div key={d.domainId} className="space-y-3 px-5 py-4">
                      <div className="flex flex-wrap items-center justify-between gap-4">
                        <div>
                          <div className="font-[family-name:var(--font-mono)] text-[14px] font-semibold text-[#171717]">
                            {d.nameULabel || d.nameALabel}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[12px] text-[#525252]">
                            {d.registrarLock ? (
                              <>
                                <Lock className="h-3.5 w-3.5 text-[#4d7c0f]" strokeWidth={2} />
                                <span>Transfer locked (protected)</span>
                              </>
                            ) : (
                              <>
                                <Unlock className="h-3.5 w-3.5 text-[#9a5b13]" strokeWidth={2} />
                                <span>Unlocked (ready for outbound transfer)</span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            variant="secondary"
                            loading={lockBusyId === d.domainId}
                            loadingText="Updating"
                            onClick={() => void handleToggleLock(d)}
                            className="h-8 px-3 text-[12px]"
                          >
                            {d.registrarLock ? 'Unlock Domain' : 'Lock Domain'}
                          </Button>
                          <Button
                            type="button"
                            variant="primary"
                            loading={authCodeBusyId === d.domainId}
                            loadingText="Fetching"
                            onClick={() => void handleFetchAuthCode(d)}
                            className="h-8 px-3 text-[12px]"
                          >
                            Get Auth Code
                          </Button>
                        </div>
                      </div>

                      {code && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] px-3.5 py-2">
                          <span className="text-[12.5px] text-[#525252]">
                            EPP Auth Code:{' '}
                            <code className="font-[family-name:var(--font-mono)] font-semibold text-[#171717]">
                              {code}
                            </code>
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard?.writeText(code);
                                notify({ type: 'success', message: 'Authorization code copied.' });
                              }}
                              className="text-[12px] font-medium text-[#4d7c0f] hover:underline cursor-pointer"
                            >
                              Copy
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setRevealedCodes((prev) => {
                                  const next = { ...prev };
                                  delete next[d.domainId];
                                  return next;
                                })
                              }
                              className="text-[12px] font-medium text-[#737373] hover:text-[#171717] cursor-pointer"
                            >
                              Hide
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {activeTab === 'push' && (
        <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 space-y-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#eeeeee] pb-3">
            <div>
              <h2 className="text-[16px] font-semibold text-[#171717]">Internal Transfer</h2>
              <p className="mt-0.5 text-[12.5px] text-[#737373]">
                Transfer an active domain to another Zoiko Domains customer by their Customer ID. We verify the recipient before you send, and they must accept the request.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void listInternalTransfers().then(setInternalTransfers).catch(() => undefined)}
              className="text-[12.5px] font-medium text-[#4d7c0f] hover:underline"
            >
              Refresh requests
            </button>
          </div>

          {pushError && (
            <div className="rounded-[8px] border border-[#fecaca] bg-[#fef2f2] px-3.5 py-2.5 text-[13px] text-[#b91c1c]">
              {pushError}
            </div>
          )}
          {pushSuccess && (
            <div className="rounded-[8px] border border-[#bbf7d0] bg-[#f0fdf4] px-3.5 py-2.5 text-[13px] text-[#15803d]">
              {pushSuccess}
            </div>
          )}

          {internalTransfers.length > 0 && (
            <div className="space-y-2.5 rounded-[10px] border border-[#e5e5e5] bg-[#fafafa] p-4">
              <h3 className="text-[14px] font-semibold text-[#171717]">Internal Transfer Requests</h3>
              <div className="space-y-2">
                {[...internalTransfers]
                  .sort((a, b) => {
                    // Requests awaiting *your* acceptance come first, then by newest.
                    const aMine = a.status === 'PENDING' && a.toTenantId === user?.tenantId ? 0 : 1;
                    const bMine = b.status === 'PENDING' && b.toTenantId === user?.tenantId ? 0 : 1;
                    if (aMine !== bMine) return aMine - bMine;
                    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
                  })
                  .map((t) => (
                  <div
                    key={t.id}
                    className="flex flex-col gap-2.5 rounded-[8px] border border-[#e5e5e5] bg-white px-3.5 py-2.5 text-[13px]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <span className="font-[family-name:var(--font-mono)] font-medium text-[#171717]">
                          {t.domainName}
                        </span>{' '}
                        <span className="text-[#525252]">
                          → {t.recipientEmail} ({t.recipientCustomerId})
                        </span>
                        <div className="text-[11.5px] text-[#737373]">
                          Status: <strong>{t.status}</strong> · {new Date(t.createdAt).toLocaleString()}
                        </div>
                      </div>
                      {t.status === 'PENDING' && t.fromTenantId === user?.tenantId && (
                        <Button
                          type="button"
                          variant="secondary"
                          loading={internalBusyId === t.id}
                          loadingText="Cancelling"
                          disabled={internalBusyId !== null && internalBusyId !== t.id}
                          onClick={() =>
                            void resolveInternalTransfer(
                              t.id,
                              'cancel',
                              () => cancelInternalTransfer(t.id),
                              `Cancelled internal transfer for ${t.domainName}.`,
                            )
                          }
                        >
                          Cancel request
                        </Button>
                      )}
                    </div>
                    {t.status === 'PENDING' && t.toTenantId === user?.tenantId && (
                      <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-3 space-y-2.5">
                        <label className="flex items-start gap-2 text-[12px] text-[#525252]">
                          <input
                            type="checkbox"
                            checked={acceptConfirmId === t.id}
                            onChange={(e) => setAcceptConfirmId(e.target.checked ? t.id : null)}
                            className="mt-0.5"
                          />
                          <span>
                            I understand that on accepting: <b>no email or mailboxes</b> come with this
                            domain; the registrant/ownership details will be updated to me
                            {(t.domainName ?? '').toLowerCase().replace(/\.$/, '').endsWith('.uk')
                              ? ''
                              : '; and I must verify my email within 15 days (ICANN), with a 60-day transfer-out lock'}
                            .
                          </span>
                        </label>
                        <div className="flex gap-2">
                          <Button
                            type="button"
                            loading={internalBusyId === t.id}
                            loadingText="Accepting"
                            disabled={
                              acceptConfirmId !== t.id || (internalBusyId !== null && internalBusyId !== t.id)
                            }
                            onClick={() =>
                              void resolveInternalTransfer(
                                t.id,
                                'accept',
                                () => acceptInternalTransfer(t.id),
                                `Accepted internal transfer for ${t.domainName}.`,
                              )
                            }
                          >
                            Accept
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            disabled={internalBusyId !== null}
                            onClick={() =>
                              void resolveInternalTransfer(t.id, 'decline', () => declineInternalTransfer(t.id))
                            }
                          >
                            Decline
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {domains.filter((d) => d.lifecycleState === 'ACTIVE').length === 0 ? (
            <p className="text-[13.5px] text-[#525252]">You have no active domains eligible for internal transfer.</p>
          ) : (
            <div className="space-y-4 max-w-[580px]">
              <div>
                <label className="block text-[13px] font-medium text-[#171717]">Select Domain</label>
                <select
                  value={pushDomainId}
                  onChange={(e) => setPushDomainId(e.target.value)}
                  className="mt-1.5 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-2 text-[13.5px] text-[#171717] focus:border-[#181a15] focus:outline-none"
                >
                  <option value="">Choose an active domain...</option>
                  {domains
                    .filter((d) => d.lifecycleState === 'ACTIVE')
                    .map((d) => (
                      <option key={d.domainId} value={d.domainId}>
                        {d.nameULabel}
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <Input
                  label="Recipient Customer ID"
                  value={pushCustomerId}
                  onChange={(e) => setPushCustomerId(e.target.value.replace(/[^0-9]/g, ''))}
                  placeholder="e.g. 12345678"
                  inputMode="numeric"
                  autoComplete="off"
                />
                {recipientLookup.status === 'checking' && (
                  <div className="mt-1.5 flex items-center gap-2 text-[12.5px] text-[#737373]">
                    <span className="h-3 w-3 animate-spin rounded-full border-2 border-[#d4d4d4] border-t-[#4d7c0f]" />
                    Verifying Customer ID…
                  </div>
                )}
                {recipientLookup.status === 'found' && (
                  <div className="mt-1.5 flex items-center gap-2 rounded-[8px] border border-[#bbf7d0] bg-[#f0fdf4] px-3 py-2 text-[12.5px] text-[#15803d]">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>
                      Verified — recipient: <strong>{recipientLookup.name}</strong> (Customer ID {recipientLookup.customerId})
                    </span>
                  </div>
                )}
                {recipientLookup.status === 'error' && (
                  <div className="mt-1.5 flex items-center gap-2 rounded-[8px] border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[12.5px] text-[#b91c1c]">
                    <XCircle className="h-4 w-4 shrink-0" />
                    <span>{recipientLookup.message}</span>
                  </div>
                )}
              </div>

              <div className="space-y-1">
                <label className="flex items-start gap-2 text-[12.5px] text-[#525252]">
                  <input
                    type="checkbox"
                    checked={pushUpdateContacts}
                    onChange={(e) => setPushUpdateContacts(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span className="flex items-start gap-1.5">
                    <span>
                      Update registrant contact details at Openprovider to the new owner (ICANN: applies a 60-day
                      transfer-out lock and requires email verification within 15 days).
                    </span>
                    <InfoHint title="When to leave this on" side="top">
                      <b>Leave it on</b> if the new owner is a different person or company — ICANN requires the
                      registrant (WHOIS) details to match the real owner. This is the normal case.
                      <div className="mt-1"><b>Untick it only</b> if you&apos;re moving the domain between your own
                      accounts and want to keep the current registrant details and avoid the 60-day transfer lock.</div>
                    </InfoHint>
                  </span>
                </label>
                <p className="pl-6 text-[11.5px] text-[#737373]">
                  {pushUpdateContacts
                    ? 'The new owner’s name, email, phone and address will become the registrant. Keep this on when transferring to someone else.'
                    : 'Ownership moves, but the registrant (WHOIS) details stay as yours. Only do this for a move between your own accounts.'}
                </p>
                {pushUpdateContacts && (() => {
                  const selected = domains.find((d) => d.domainId === pushDomainId);
                  const note = registrantChangeNote(selected?.nameALabel ?? selected?.nameULabel);
                  if (!note) return null;
                  return (
                    <div
                      className={`ml-6 flex items-start gap-2 rounded-[8px] border px-3 py-2 text-[11.5px] ${
                        note.level === 'error'
                          ? 'border-[#fecaca] bg-[#fef2f2] text-[#991b1b]'
                          : 'border-[#fde68a] bg-[#fffbeb] text-[#92400e]'
                      }`}
                    >
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{note.text}</span>
                    </div>
                  );
                })()}
              </div>

              {mailSummary.hasEmail && mailSummary.mailboxCount > 0 && (
                <div className="rounded-[8px] border border-[#fecaca] bg-[#fef2f2] p-3.5 text-[12.5px] text-[#991b1b]">
                  <label className="flex items-start gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={deleteEmailAck}
                      onChange={(e) => setDeleteEmailAck(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span className="flex items-start gap-1.5">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>
                        This domain has {mailSummary.mailboxCount} active mailbox
                        {mailSummary.mailboxCount === 1 ? '' : 'es'}. Email does <b>not</b> transfer with
                        the domain — it and all its messages will be <b>permanently deleted</b> when the
                        transfer completes. I understand and want to proceed.
                      </span>
                    </span>
                  </label>
                </div>
              )}

              <div
                ref={termsRef}
                className={`scroll-mt-4 rounded-[8px] border bg-[#fafafa] p-3.5 text-[12px] text-[#525252] space-y-1.5 transition-shadow ${
                  highlightTerms ? 'border-[#dc2626] ring-2 ring-[#dc2626]/30' : 'border-[#e5e5e5]'
                }`}
              >
                <div className="font-semibold text-[#171717]">Internal Transfer Terms &amp; Conditions</div>
                <ul className="list-disc pl-4 space-y-1">
                  <li><strong>Irreversible once accepted:</strong> Once the recipient accepts the internal transfer, it cannot be cancelled or reversed.</li>
                  <li><strong>ICANN Change of Registrant:</strong> Updating registrant details triggers a 60-day transfer-out lock and requires the new owner to verify their email within 15 days.</li>
                  <li><strong>Eligibility:</strong> Only ACTIVE domains not under dispute or redemption can be transferred.</li>
                  <li><strong>What moves:</strong> the domain, its DNS records and any website move to the new owner. <strong>Email mailboxes stay with you</strong> (the current owner) and are not handed over; the new owner can set up fresh email.</li>
                </ul>
                <label className="flex items-start gap-2 pt-1.5 text-[12.5px] font-medium text-[#171717]">
                  <input
                    type="checkbox"
                    checked={pushAcceptedTerms}
                    onChange={(e) => setPushAcceptedTerms(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>I accept these terms and understand this transfer cannot be cancelled once accepted.</span>
                </label>
              </div>

              <Button
                type="button"
                loading={pushing}
                loadingText="Sending request..."
                disabled={
                  recipientLookup.status !== 'found' ||
                  !pushDomainId ||
                  !pushAcceptedTerms ||
                  (mailSummary.hasEmail && mailSummary.mailboxCount > 0 && !deleteEmailAck)
                }
                onClick={() => handleRequestInternalTransfer()}
              >
                Request Internal Transfer
              </Button>
            </div>
          )}
        </section>
      )}

      {activeTab === 'status' && (
        <div className="space-y-5">
          <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <h2 className="border-b border-[#eeeeee] pb-3 text-[15px] font-semibold text-[#171717]">
              Inbound Transfer Requests
            </h2>
            {loading ? (
              <SkeletonTable rows={6} cols={4} />
            ) : loadError ? (
              <ErrorState message={loadError} onRetry={() => void loadData()} />
            ) : allTransferOps.length === 0 ? (
              <p className="py-8 text-center text-[13.5px] text-[#737373]">
                No domain transfer requests submitted yet.
              </p>
            ) : (
              <>
              <div className="mt-4 flex flex-wrap items-center gap-2.5">
                <SearchBox
                  value={transferQuery}
                  onChange={setTransferQuery}
                  placeholder="Search by domain…"
                  className="min-w-[200px] flex-1"
                />
                <select
                  value={transferSort}
                  onChange={(e) => setTransferSort(e.target.value as typeof transferSort)}
                  aria-label="Sort transfer requests"
                  className="h-9 rounded-[8px] border border-[#e5e5e5] bg-white px-2.5 text-[13px] text-[#171717] outline-none focus:border-[#84cc16]"
                >
                  <option value="date-desc">Newest first</option>
                  <option value="date-asc">Oldest first</option>
                  <option value="domain">Domain A–Z</option>
                  <option value="state">State</option>
                </select>
                <ExportButton onClick={exportTransfers} disabled={transferOps.length === 0} />
              </div>
              {transferOps.length === 0 ? (
                <p className="py-8 text-center text-[13.5px] text-[#737373]">
                  No transfer requests match &ldquo;{transferQuery}&rdquo;.
                </p>
              ) : (
              <>
              <div className="mt-4 hidden overflow-x-auto md:block">
                <table className="w-full border-collapse text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-[#eeeeee] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6b7280]">
                      <th className="py-2.5 pr-4">Domain</th>
                      <th className="py-2.5 pr-4">State</th>
                      <th className="py-2.5 pr-4">Detail</th>
                      <th className="py-2.5 text-right">Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {transferOpsPage.pageItems.map((op) => (
                      <tr key={op.id} className="border-b border-[#f4f4f5] last:border-0">
                        <td className="py-3 pr-4 font-[family-name:var(--font-mono)] font-medium text-[#171717]">
                          {op.domainName}
                        </td>
                        <td className="py-3 pr-4">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-0.5 text-[12px] font-medium ${
                              op.state === 'CONFIRMED'
                                ? 'bg-[#ecfccb] text-[#4d7c0f]'
                                : op.state === 'REJECTED'
                                  ? 'bg-[#fef3f2] text-[#dc2626]'
                                  : 'bg-[#fef3e2] text-[#9a5b13]'
                            }`}
                          >
                            {transferStateLabel(op.state)}
                          </span>
                        </td>
                        <td className="py-3 pr-4 text-[#525252]">
                          {transferStateDetail(op)}
                          {op.state !== 'CONFIRMED' && op.state !== 'REJECTED' ? (
                            <button
                              type="button"
                              onClick={() => void handleReconcile(op.id)}
                              disabled={reconcilingId === op.id}
                              className="ml-2 inline-flex items-center rounded-full border border-[#d4d4d8] px-2.5 py-0.5 text-[11.5px] font-medium text-[#404040] transition hover:bg-[#f4f4f5] disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              {reconcilingId === op.id ? 'Checking…' : 'Check now'}
                            </button>
                          ) : null}
                        </td>
                        <td className="py-3 text-right font-[family-name:var(--font-mono)] text-[12px] text-[#737373]">
                          {new Date(op.createdAt).toLocaleDateString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {/* Mobile cards */}
              <div className="mt-4 space-y-2.5 md:hidden">
                {transferOpsPage.pageItems.map((op) => (
                  <div key={op.id} className="rounded-[12px] border border-[#eeeeee] bg-white p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0 break-all font-[family-name:var(--font-mono)] text-[13.5px] font-medium text-[#171717]">
                        {op.domainName}
                      </span>
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${
                          op.state === 'CONFIRMED'
                            ? 'bg-[#ecfccb] text-[#4d7c0f]'
                            : op.state === 'REJECTED'
                              ? 'bg-[#fef3f2] text-[#dc2626]'
                              : 'bg-[#fef3e2] text-[#9a5b13]'
                        }`}
                      >
                        {transferStateLabel(op.state)}
                      </span>
                    </div>
                    <p className="mt-2 text-[12.5px] text-[#525252]">{transferStateDetail(op)}</p>
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <p className="font-[family-name:var(--font-mono)] text-[12px] text-[#737373]">
                        {new Date(op.createdAt).toLocaleDateString()}
                      </p>
                      {op.state !== 'CONFIRMED' && op.state !== 'REJECTED' ? (
                        <button
                          type="button"
                          onClick={() => void handleReconcile(op.id)}
                          disabled={reconcilingId === op.id}
                          className="inline-flex items-center rounded-full border border-[#d4d4d8] px-2.5 py-0.5 text-[11.5px] font-medium text-[#404040] transition hover:bg-[#f4f4f5] disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {reconcilingId === op.id ? 'Checking…' : 'Check now'}
                        </button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
              <Pagination
                page={transferOpsPage.page}
                pageCount={transferOpsPage.pageCount}
                onPageChange={transferOpsPage.setPage}
                total={transferOpsPage.total}
                from={transferOpsPage.from}
                to={transferOpsPage.to}
                label="requests"
              />
              </>
              )}
              </>
            )}
          </section>

          <TransferExpectations status />

          <section className="rounded-[12px] border border-[#e5e5e5] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <div className="flex items-center gap-2 border-b border-[#eeeeee] px-5 py-3.5">
              <ArrowLeftRight className="h-4 w-4 text-[#4d7c0f]" strokeWidth={2} />
              <h2 className="text-[15px] font-semibold text-[#171717]">
                Domain Transfer Lock Status
              </h2>
            </div>
            {loading ? (
              <SkeletonTable rows={6} cols={4} />
            ) : loadError ? (
              <ErrorState message={loadError} onRetry={() => void loadData()} />
            ) : domains.length === 0 ? (
              <div className="px-5 py-8 text-center text-[13.5px] text-[#737373]">
                No domains in your portfolio yet.
              </div>
            ) : (
              <div className="divide-y divide-[#f4f4f5]">
                {lockDomainsPage.pageItems.map((d) => (
                  <div
                    key={d.domainId}
                    className="flex items-center justify-between gap-4 px-5 py-3.5"
                  >
                    <div>
                      <div className="font-[family-name:var(--font-mono)] text-[14px] font-semibold text-[#171717]">
                        {d.nameULabel || d.nameALabel}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[12px] text-[#525252]">
                        {d.registrarLock ? (
                          <>
                            <Lock className="h-3.5 w-3.5 text-[#4d7c0f]" strokeWidth={2} />
                            <span>Transfer locked (protected)</span>
                          </>
                        ) : (
                          <>
                            <Unlock className="h-3.5 w-3.5 text-[#9a5b13]" strokeWidth={2} />
                            <span>Unlocked (ready for outbound transfer)</span>
                          </>
                        )}
                      </div>
                    </div>
                    <Link
                      href={`/domains/${d.domainId}`}
                      className="text-[12.5px] font-medium text-[#4d7c0f] hover:underline"
                    >
                      Manage Domain
                    </Link>
                  </div>
                ))}
                <div className="px-5">
                  <Pagination
                    page={lockDomainsPage.page}
                    pageCount={lockDomainsPage.pageCount}
                    onPageChange={lockDomainsPage.setPage}
                    total={lockDomainsPage.total}
                    from={lockDomainsPage.from}
                    to={lockDomainsPage.to}
                    label="domains"
                  />
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {stepUpModal}
    </div>
  );
}

function transferStateLabel(state: string): string {
  switch (state) {
    case 'CONFIRMED':
      return 'Completed';
    case 'REJECTED':
      return 'Failed';
    case 'REVIEW_REQUIRED':
      return 'Under review';
    default:
      return 'In progress';
  }
}

function transferStateDetail(op: { state: string; domainName: string; reason?: string | null }): string {
  const rule = transferRuleFor(op.domainName);
  switch (op.state) {
    case 'CONFIRMED':
      return 'Completed. The domain is now in your account.';
    case 'REJECTED':
      return `The transfer did not complete${op.reason ? ` (${op.reason})` : ''}. Any payment has been refunded to your card automatically.`;
    case 'REVIEW_REQUIRED':
      return 'This is taking longer than usual. Our team is checking it; no action is needed. If it cannot complete, you are refunded in full.';
    case 'PENDING_EXTERNAL':
      return rule.method === 'IPS_TAG'
        ? `Waiting for your current registrar to change the IPS tag to ${rule.ipsTag}. Completes within a few hours of the change (up to ${rule.timeoutDays} days allowed).`
        : 'Waiting for your current registrar to release the domain. Usually up to 5 days; approving their transfer email makes it faster.';
    default:
      return 'Confirming the request with the registry. This usually takes a few minutes.';
  }
}

/** What happens after ordering a transfer: timing, charging and refunds, in plain words. */
function TransferExpectations({ ipsTag = null, status = false }: { ipsTag?: string | null; status?: boolean }) {
  return (
    <div className="rounded-[10px] border border-[#e5e5e5] bg-[#fafafa] px-4 py-3 text-[12.5px] leading-relaxed text-[#404040]">
      <div className="mb-1.5 text-[13px] font-semibold text-[#171717]">{status ? 'How transfers work' : 'What to expect'}</div>
      <ul className="list-disc space-y-1 pl-4">
        {ipsTag ? (
          <li>
            <strong>Time:</strong> UK domains complete within a few hours after your current registrar changes the IPS tag to{' '}
            <code className="font-semibold">{ipsTag}</code>. It must be changed within 45 days.
          </li>
        ) : status ? (
          <>
            <li>
              <strong>Most domains</strong> (with an authorization code) take <strong>up to 5 days</strong>. Approving the transfer
              email from your current registrar usually makes it a few hours.
            </li>
            <li>
              <strong>UK domains</strong> complete within a few hours after your current registrar changes the IPS tag.
            </li>
          </>
        ) : (
          <li>
            <strong>Time:</strong> usually <strong>up to 5 days</strong>. Your current registrar may email you to approve it;
            approving makes it a few hours.
          </li>
        )}
        <li>
          <strong>Updates:</strong> we check the status every 30 minutes and email you as soon as it completes or fails. Follow it
          under Transfers → Transfer Status.
        </li>
        <li>
          <strong>Payment:</strong> your card is charged once the transfer request is accepted. If it is refused straight away,
          nothing is charged.
        </li>
        <li>
          <strong>If it fails:</strong> that domain&apos;s amount is refunded to the same card automatically and we email you. Refunds
          usually show on your statement in 5–10 business days, depending on your bank.
        </li>
        <li>
          <strong>No refund once delivered:</strong> after the domain arrives in your account the transfer is complete and
          includes a one-year extension, so it cannot be refunded. Cancelling or reversing it at your old registrar afterwards does
          not create a refund.
        </li>
        <li>
          <strong>60-day lock:</strong> after the transfer completes, the domain cannot be transferred to another registrar for
          60 days (ICANN rule). Your website, email and DNS are not affected.
        </li>
        <li>
          <strong>One order at a time:</strong> while a transfer or registration for a domain is open, a second order for it is
          blocked, so you can never be charged twice.
        </li>
        <li>
          <strong>Your website and email keep working:</strong> we keep your current nameservers. If your DNS is hosted at your
          current registrar, copy your DNS records first, as some registrars remove them after a transfer out.
        </li>
      </ul>
    </div>
  );
}

export default function TransfersPage() {
  return (
    <PortalShell>
      <Suspense fallback={<Loader />}>
        <TransfersContent />
      </Suspense>
    </PortalShell>
  );
}
