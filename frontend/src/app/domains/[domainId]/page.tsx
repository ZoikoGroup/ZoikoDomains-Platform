'use client';

import { BackButton } from '@/components/ui/PageBackButton';
import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import type { DomainContactDto } from '@zoiko/shared';
import { AlertTriangle, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Loader } from '@/components/ui/Loader';
import { Input } from '@/components/ui/Input';
import { DomainShell } from '@/features/domain/DomainShell';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import { useStepUp } from '@/features/auth/useStepUp';
import { DomainEmailCard } from '@/features/email/DomainEmailCard';
import { MoveDnsToZoikoModal } from '@/features/dns/MoveDnsToZoiko';
import { createQuote, pushDomainToCustomer, updateDomainSettings } from '@/lib/domain-api';
import {
  deleteManagedDomain,
  getDomainAuthCode,
  getDefaultNameservers,
  getDomainManagementBundle,
  getDomainVerificationStatus,
  resendRegistrantVerification,
  updateDomainContacts,
  type DomainManagementBundleDto,
  type DomainVerificationStatus,
} from '@/lib/domain-dns-api';

const EMPTY_CONTACT: DomainContactDto = {
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  organization: '',
  addressLine1: '',
  city: '',
  stateRegion: '',
  postalCode: '',
  country: 'US',
};

/** The account profile as a domain contact: this is what the app registers a domain with. */
function contactFromProfile(user: {
  firstName?: string;
  lastName?: string;
  email: string;
  phone?: string;
  companyName?: string;
  accountType?: 'personal' | 'business';
  addressLine1?: string;
  city?: string;
  stateRegion?: string;
  postalCode?: string;
  country?: string;
}): DomainContactDto {
  return {
    ...EMPTY_CONTACT,
    firstName: user.firstName ?? '',
    lastName: user.lastName ?? '',
    email: user.email ?? '',
    phone: user.phone ?? '',
    organization: user.accountType === 'business' ? (user.companyName ?? '') : '',
    addressLine1: user.addressLine1 ?? '',
    city: user.city ?? '',
    stateRegion: user.stateRegion ?? '',
    postalCode: user.postalCode ?? '',
    country: (user.country ?? 'US').toUpperCase(),
  };
}

function ExpiryRing({ expiresAt }: { expiresAt: string | null }) {
  const target = expiresAt ? new Date(expiresAt) : null;
  const now = new Date();
  const daysLeft = target ? Math.max(0, Math.ceil((target.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))) : 365;
  const progress = Math.min(1, Math.max(0.08, daysLeft / 365));
  const radius = 32;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - progress);

  return (
    <div className="relative flex h-20 w-20 shrink-0 items-center justify-center">
      <svg className="h-20 w-20 -rotate-90" viewBox="0 0 80 80">
        <circle cx="40" cy="40" r={radius} fill="none" stroke="#e5e7eb" strokeWidth="6" />
        <circle
          cx="40"
          cy="40"
          r={radius}
          fill="none"
          stroke="#65a30d"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
        />
      </svg>
      <svg
        className="absolute h-8 w-8 text-[#4d7c0f]"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="10" />
        <line x1="2" y1="12" x2="22" y2="12" />
        <line x1="12" y1="2" x2="12" y2="22" />
        <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
        <path d="M3.6 7.5h16.8" />
        <path d="M3.6 16.5h16.8" />
      </svg>
    </div>
  );
}

function ToggleSwitch({
  checked,
  disabled,
  onChange,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
        checked ? 'bg-[#65a30d]' : 'bg-[#d4d4d4]'
      }`}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-6' : 'translate-x-1'
        }`}
      />
    </button>
  );
}

function DomainDetailContent() {
  const params = useParams<{ domainId: string }>();
  const router = useRouter();
  const { user, refreshNotifications, notify, refreshVerifications } = usePortal();
  const [resendingVerification, setResendingVerification] = useState(false);
  const [verifyStatus, setVerifyStatus] = useState<DomainVerificationStatus | null>(null);
  const [checkingVerification, setCheckingVerification] = useState(false);
  const { ensureStepUp, stepUpModal } = useStepUp(user);

  const [bundle, setBundle] = useState<DomainManagementBundleDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [pushTarget, setPushTarget] = useState('');
  const [pushUpdateContacts, setPushUpdateContacts] = useState(true);
  const [pushError, setPushError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [defaultNs, setDefaultNs] = useState<string[]>([]);
  useEffect(() => {
    getDefaultNameservers().then(setDefaultNs).catch(() => setDefaultNs([]));
  }, []);
  const [moveOpen, setMoveOpen] = useState(false);
  const [authCode, setAuthCode] = useState<string | null>(null);
  const [editingOwnership, setEditingOwnership] = useState(false);
  const [contact, setContact] = useState<DomainContactDto>(EMPTY_CONTACT);

  const loadBundle = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await getDomainManagementBundle(params.domainId);
      setBundle(data);
      // No separate owner saved: the domain was registered with the account profile.
      setContact(data.domain.contacts?.registrant ?? contactFromProfile(user));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load domain details');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.domainId]);

  useEffect(() => {
    void loadBundle();
  }, [loadBundle]);

  useEffect(() => {
    let active = true;
    getDomainVerificationStatus(params.domainId)
      .then((s) => {
        if (!active) return;
        setVerifyStatus(s);
        // The fresh per-domain read also corrects the shared snapshot, so refresh the global
        // banner — this clears it promptly once the owner has verified.
        void refreshVerifications();
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [params.domainId, refreshVerifications]);

  async function handleCheckVerification() {
    setCheckingVerification(true);
    try {
      const s = await getDomainVerificationStatus(params.domainId, true);
      setVerifyStatus(s);
      await refreshVerifications();
      notify({
        type: s.status === 'VERIFIED' ? 'success' : 'info',
        message:
          s.status === 'VERIFIED'
            ? 'Contact email is verified.'
            : s.status === 'UNKNOWN'
              ? 'No contact-email verification is pending for this domain.'
              : 'Contact email is still not verified.',
      });
    } catch (err) {
      notify({ type: 'error', message: err instanceof Error ? err.message : 'Unable to check status.' });
    } finally {
      setCheckingVerification(false);
    }
  }

  async function runAction(key: string, fn: () => Promise<void>, successMessage: string) {
    setBusy(key);
    try {
      await fn();
      notify({ type: 'success', message: successMessage });
      await loadBundle();
      await refreshNotifications();
    } catch (err) {
      notify({ type: 'error', message: err instanceof Error ? err.message : 'Action failed' });
    } finally {
      setBusy(null);
    }
  }

  async function handleRenewNow() {
    if (!bundle) return;
    setBusy('renew');
    try {
      const quote = await createQuote({
        domainName: bundle.domain.nameALabel,
        operation: 'RENEW',
        years: 1,
      });
      router.push(`/checkout/${quote.quoteId}`);
    } catch (err) {
      notify({ type: 'error', message: err instanceof Error ? err.message : 'Unable to prepare renewal quote' });
    } finally {
      setBusy(null);
    }
  }

  async function handleRestoreNow() {
    if (!bundle) return;
    setBusy('restore-domain');
    try {
      const quote = await createQuote({
        domainName: bundle.domain.nameALabel,
        operation: 'RESTORE',
        years: 1,
      });
      router.push(`/checkout/${quote.quoteId}`);
    } catch (err) {
      notify({ type: 'error', message: err instanceof Error ? err.message : 'Unable to prepare restore quote' });
    } finally {
      setBusy(null);
    }
  }

  if (loading && !bundle) {
    return <Loader />;
  }

  if (!bundle) {
    return (
      <div className="space-y-4">
        <div className="rounded-[10px] border border-[#fecaca] bg-[#fef2f2] px-4 py-3 text-[13.5px] text-[#b91c1c]">
          {loadError ?? 'Domain not found'}
        </div>
        <BackButton href="/domains" label="Back to My Domains" text="My Domains" />
      </div>
    );
  }

  const { domain, contactVerificationStatus } = bundle;
  const registrant = domain.contacts?.registrant;
  const formattedExpiry = domain.expiresAt ? new Date(domain.expiresAt).toISOString().slice(0, 10) : '—';
  const daysLeft = domain.expiresAt
    ? Math.max(0, Math.ceil((new Date(domain.expiresAt).getTime() - Date.now()) / (1000 * 60 * 60 * 24)))
    : null;

  async function handleResendVerification() {
    setResendingVerification(true);
    try {
      const res = await resendRegistrantVerification(domain.domainId);
      notify({
        type: 'success',
        message: `Verification email sent to ${res.sentTo}. Ask them to click the link inside (check spam).`,
      });
      await refreshVerifications();
      await getDomainVerificationStatus(domain.domainId, true).then(setVerifyStatus).catch(() => undefined);
    } catch (err) {
      notify({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to resend the verification email.',
      });
    } finally {
      setResendingVerification(false);
    }
  }

  const vStatus = verifyStatus?.status;
  const verified = vStatus === 'VERIFIED';
  const vBadge =
    vStatus === 'VERIFIED'
      ? { label: 'Verified', cls: 'bg-[#dcfce7] text-[#166534]' }
      : vStatus === 'PENDING'
        ? { label: 'Pending', cls: 'bg-[#fef3c7] text-[#92400e]' }
        : vStatus === 'FAILED'
          ? { label: 'Action needed', cls: 'bg-[#fef2f2] text-[#b91c1c]' }
          : { label: 'Not pending', cls: 'bg-[#f4f4f5] text-[#525252]' };

  return (
    <div className="space-y-5">
      {verifyStatus && verifyStatus.status !== 'NOT_REQUIRED' && (
        <div
          className={`rounded-[12px] border p-5 ${
            vStatus === 'FAILED'
              ? 'border-[#f5c2c2] bg-[#fef2f2]'
              : vStatus === 'PENDING'
                ? 'border-[#fcd9a8] bg-[#fff7ed]'
                : 'border-[#e5e5e5] bg-white'
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              {verified ? (
                <ShieldCheck className="mt-0.5 h-5 w-5 flex-shrink-0 text-[#4d7c0f]" />
              ) : (
                <AlertTriangle
                  className={`mt-0.5 h-5 w-5 flex-shrink-0 ${vStatus === 'FAILED' ? 'text-[#b91c1c]' : 'text-[#c2410c]'}`}
                />
              )}
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-[15.5px] font-semibold text-[#171717]">Contact email verification</h2>
                  <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11.5px] font-medium ${vBadge.cls}`}>
                    {vBadge.label}
                  </span>
                </div>
                <p className="mt-1 text-[12.5px] text-[#525252]">
                  {verified
                    ? `The registrant email${verifyStatus.email ? ` (${verifyStatus.email})` : ''} is confirmed. No action needed.`
                    : vStatus === 'UNKNOWN'
                      ? 'No contact-email verification is currently pending for this domain.'
                      : `ICANN requires the registrant email${verifyStatus.email ? ` (${verifyStatus.email})` : ''} to be confirmed${
                          verifyStatus.deadline ? ` by ${new Date(verifyStatus.deadline).toDateString()}` : ''
                        }. Click the link in the verification email (check spam), or resend it.`}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!verified && (
                <Button
                  type="button"
                  variant="secondary"
                  loading={resendingVerification}
                  loadingText="Sending..."
                  onClick={() => void handleResendVerification()}
                >
                  Resend verification email
                </Button>
              )}
              <Button
                type="button"
                variant="secondary"
                loading={checkingVerification}
                loadingText="Checking..."
                onClick={() => void handleCheckVerification()}
              >
                Check status
              </Button>
            </div>
          </div>
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
        {/* Left column: Expiration ring + Auto-renewal + Lifecycle */}
        <div className="space-y-4">
          <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 space-y-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <div className="flex items-center gap-4">
              <ExpiryRing expiresAt={domain.expiresAt} />
              <div>
                <p className="text-[12.5px] font-medium text-[#737373]">Expiration date</p>
                <p className="mt-0.5 text-[22px] font-semibold tracking-[-0.01em] text-[#171717]">
                  {formattedExpiry}
                </p>
                {daysLeft !== null && (
                  <p className="text-[12px] text-[#525252]">{daysLeft} days remaining</p>
                )}
                <button
                  type="button"
                  disabled={busy === 'renew'}
                  onClick={() => void handleRenewNow()}
                  className="mt-1 cursor-pointer text-[13.5px] font-medium text-[#4d7c0f] hover:underline disabled:opacity-50"
                >
                  {busy === 'renew' ? 'Preparing quote...' : 'Renew'}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-[#eeeeee] pt-4">
              <span className="text-[14px] font-medium text-[#171717]">Auto-renewal</span>
              <ToggleSwitch
                checked={domain.autoRenew}
                disabled={busy === 'autoRenew'}
                label="Toggle auto-renewal"
                onChange={() =>
                  void runAction(
                    'autoRenew',
                    async () => {
                      await updateDomainSettings(domain.domainId, { autoRenew: !domain.autoRenew });
                    },
                    `Auto-renewal ${!domain.autoRenew ? 'enabled' : 'disabled'}.`,
                  )
                }
              />
            </div>

          </div>

          <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-5 space-y-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <h2 className="text-[14.5px] font-semibold text-[#171717]">Domain Lifecycle</h2>
            <p className="text-[12.5px] text-[#525252]">
              {domain.lifecycleState === 'DELETED'
                ? 'This domain is in redemption. Restoring it incurs a registry restore fee, shown at checkout before you pay.'
                : 'Disable Domain Lock before deleting this domain.'}
            </p>
            {domain.lifecycleState === 'DELETED' ? (
              <Button
                fullWidth
                loading={busy === 'restore-domain'}
                loadingText="Preparing"
                onClick={() => void handleRestoreNow()}
              >
                Restore Domain
              </Button>
            ) : (
              <Button
                variant="secondary"
                fullWidth
                disabled={domain.registrarLock}
                loading={busy === 'delete-domain'}
                loadingText="Deleting"
                onClick={() =>
                  void runAction(
                    'delete-domain',
                    async () => {
                      await deleteManagedDomain(domain.domainId);
                    },
                    'Domain marked deleted.',
                  )
                }
              >
                {domain.registrarLock ? 'Unlock Domain to Delete' : 'Delete Domain'}
              </Button>
            )}
          </div>
        </div>

        {/* Right column: DNS/Nameservers, Ownership & Privacy, Transfer & Auth Code */}
        <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 space-y-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          {/* Nameservers summary */}
          <div>
            <div className="flex items-center justify-between">
              <h2 className="text-[15.5px] font-semibold text-[#171717]">DNS / Nameservers</h2>
              <Link
                href={`/domains/${domain.domainId}/nameservers`}
                className="text-[13.5px] font-medium text-[#4d7c0f] hover:underline"
              >
                Edit
              </Link>
            </div>
            <ul className="mt-2 space-y-1 text-[13.5px] text-[#525252]">
              {domain.nameservers && domain.nameservers.length > 0 ? (
                domain.nameservers.map((ns) => <li key={ns}>{ns}</li>)
              ) : defaultNs.length > 0 ? (
                <>
                  {defaultNs.map((ns) => (
                    <li key={ns} className="font-[family-name:var(--font-mono)] text-[#171717]">{ns}</li>
                  ))}
                  <li className="text-[12px] text-[#737373]">Zoiko DNS (default)</li>
                </>
              ) : (
                <li>Zoiko DNS (default)</li>
              )}
            </ul>
            {(() => {
              const ns = (domain.nameservers ?? []).map((n) => n.toLowerCase().replace(/\.$/, ''));
              const def = new Set(defaultNs.map((n) => n.toLowerCase()));
              const custom = ns.length > 0 && !(ns.length === def.size && ns.every((n) => def.has(n)));
              if (!custom || domain.lifecycleState !== 'ACTIVE') return null;
              return (
                <div className="mt-3 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-3 text-[13px] text-[#525252]">
                  <p>This domain uses another DNS host. Move it to Zoiko DNS to manage records, email and security here.</p>
                  <Button className="mt-2" onClick={() => setMoveOpen(true)}>
                    Move DNS to Zoiko
                  </Button>
                </div>
              );
            })()}
            {moveOpen && (
              <MoveDnsToZoikoModal
                domainId={domain.domainId}
                onClose={() => setMoveOpen(false)}
                onMoved={() => {
                  notify({ type: 'success', message: 'DNS moved to Zoiko' });
                  void loadBundle();
                }}
              />
            )}
          </div>

          <DomainEmailCard
            domainId={domain.domainId}
            domainName={domain.nameALabel}
            active={domain.lifecycleState === 'ACTIVE'}
            notify={notify}
          />

          <div className="border-t border-[#eeeeee] pt-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[15.5px] font-semibold text-[#171717]">Starter Website</h2>
              <p className="mt-0.5 text-[13px] text-[#525252]">
                Build and publish a free single-page starter homepage for {domain.nameULabel}.
              </p>
            </div>
            <Link href={`/website-builder?domainId=${encodeURIComponent(domain.domainId)}`} target="_blank" rel="noopener noreferrer">
              <Button type="button">Open Website Builder</Button>
            </Link>
          </div>

          {/* Ownership + Privacy + DNSSEC */}
          <div className="border-t border-[#eeeeee] pt-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h2 className="text-[15.5px] font-semibold text-[#171717]">Domain Ownership</h2>
                {contactVerificationStatus && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#ecfccb] px-2 py-0.5 text-[11.5px] font-medium text-[#4d7c0f]">
                    <ShieldCheck className="h-3 w-3" />
                    {contactVerificationStatus === 'ACT' ? 'Verified' : contactVerificationStatus}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setEditingOwnership((prev) => !prev)}
                className="cursor-pointer text-[13.5px] font-medium text-[#4d7c0f] hover:underline"
              >
                {editingOwnership ? 'Close' : 'Edit'}
              </button>
            </div>

            {!editingOwnership ? (
              registrant ? (
                <div className="space-y-1 text-[13.5px] text-[#525252]">
                  <p>Email: {registrant.email}</p>
                  <p>First name: {registrant.firstName}</p>
                  <p>Last name: {registrant.lastName}</p>
                  <p>Phone number: {registrant.phone}</p>
                </div>
              ) : (
                <div className="space-y-1 text-[13.5px] text-[#525252]">
                  <p className="text-[12.5px] text-[#737373]">From your account profile</p>
                  <p>Name: {[contact.firstName, contact.lastName].filter(Boolean).join(' ') || '—'}</p>
                  {contact.organization && <p>Organization: {contact.organization}</p>}
                  <p>Email: {contact.email || '—'}</p>
                  <p>Phone number: {contact.phone || '—'}</p>
                </div>
              )
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAction(
                    'save-contacts',
                    async () => {
                      await updateDomainContacts(domain.domainId, { registrant: contact, applyToAllRoles: true });
                      setEditingOwnership(false);
                    },
                    'Domain ownership contacts updated.',
                  );
                }}
                className="grid gap-3 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-4 sm:grid-cols-2"
              >
                <Input label="First Name" value={contact.firstName} onChange={(e) => setContact({ ...contact, firstName: e.target.value })} required />
                <Input label="Last Name" value={contact.lastName} onChange={(e) => setContact({ ...contact, lastName: e.target.value })} required />
                <Input label="Email" type="email" value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} required />
                <Input label="Phone" value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} required />
                <Input label="Address Line 1" value={contact.addressLine1} onChange={(e) => setContact({ ...contact, addressLine1: e.target.value })} required />
                <Input label="City" value={contact.city} onChange={(e) => setContact({ ...contact, city: e.target.value })} required />
                <Input label="Postal Code" value={contact.postalCode} onChange={(e) => setContact({ ...contact, postalCode: e.target.value })} required />
                <Input label="Country (2-letter)" maxLength={2} value={contact.country} onChange={(e) => setContact({ ...contact, country: e.target.value.toUpperCase() })} required />
                <div className="sm:col-span-2 rounded-[6px] border border-[#fde047] bg-[#fefce8] px-3 py-2 text-[12px] text-[#713f12] dark:border-[#f59e0b]/40 dark:bg-[#272213] dark:text-[#fde68a]">
                  Per ICANN policy, changing the domain owner (name, organization, or email) applies a 60-day transfer lock and sends security notices to both the previous and new registrant.
                </div>
                <div className="sm:col-span-2">
                  <Button type="submit" loading={busy === 'save-contacts'} loadingText="Saving">
                    Save Ownership Contact
                  </Button>
                </div>
              </form>
            )}

            <div className="flex items-center justify-between gap-3 pt-2">
              <span className="min-w-0">
                <span className="block text-[14px] text-[#171717]">Privacy protection</span>
                {bundle?.privacyAllowed === false && (
                  <span className="mt-0.5 block text-[12px] text-[#737373]">
                    {bundle.privacyUnavailableReason ?? 'WHOIS privacy is not available for this type of domain.'}
                  </span>
                )}
              </span>
              <ToggleSwitch
                checked={domain.privacyEnabled}
                disabled={busy === 'privacyEnabled' || (bundle?.privacyAllowed === false && !domain.privacyEnabled)}
                label="Toggle WHOIS privacy protection"
                onChange={() =>
                  void runAction(
                    'privacyEnabled',
                    async () => {
                      await updateDomainSettings(domain.domainId, { privacyEnabled: !domain.privacyEnabled });
                    },
                    `Privacy protection ${!domain.privacyEnabled ? 'enabled' : 'disabled'}.`,
                  )
                }
              />
            </div>

            <div className="flex items-center justify-between">
              <span className="text-[14px] text-[#171717]">DNSSEC protection</span>
              <div className="flex items-center gap-3">
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[12px] font-medium ${
                    domain.dnssecEnabled ? 'bg-[#ecfccb] text-[#4d7c0f]' : 'bg-[#fef3c7] text-[#b45309]'
                  }`}
                >
                  {domain.dnssecEnabled ? 'Enabled' : 'Not enabled'}
                </span>
                <Link
                  href={`/domains/${domain.domainId}/dnssec`}
                  className="text-[13.5px] font-medium text-[#4d7c0f] hover:underline"
                >
                  Configure
                </Link>
              </div>
            </div>
          </div>

          {/* Transfer & Authorization code */}
          <div className="border-t border-[#eeeeee] pt-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[15.5px] font-semibold text-[#171717]">Transfer</h2>
              <Link href="/transfers" className="text-[13.5px] font-medium text-[#4d7c0f] hover:underline">
                Transfer Center
              </Link>
            </div>
            {domain.transferLockUntil && new Date(domain.transferLockUntil).getTime() > Date.now() && (
              <div className="rounded-[8px] border border-[#fde047] bg-[#fefce8] px-3 py-2 text-[12.5px] text-[#713f12] dark:border-[#f59e0b]/40 dark:bg-[#272213] dark:text-[#fde68a]">
                ICANN 60-day transfer lock active until{' '}
                <strong>{new Date(domain.transferLockUntil).toDateString()}</strong> following a domain owner change.
              </div>
            )}

            {/* Internal Transfer to another Zoiko Customer ID / Email */}
            <div className="rounded-[10px] border border-[#e5e5e5] bg-[#fafafa] p-4 space-y-3">
              <div>
                <div className="text-[13.5px] font-semibold text-[#171717]">
                  Internal Transfer
                </div>
                <p className="mt-0.5 text-[12.5px] text-[#525252]">
                  Transfer this domain to another Zoiko Domains customer. Once accepted by the recipient, it cannot be cancelled.
                </p>
              </div>
              <Link
                href="/transfers?tab=push"
                className="inline-flex items-center rounded-[8px] border border-[#e5e5e5] bg-white px-3.5 py-2 text-[13px] font-medium text-[#171717] hover:bg-[#f4f4f5]"
              >
                Go to Internal Transfer
              </Link>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-[14px] text-[#171717]">Domain lock</span>
              <ToggleSwitch
                checked={domain.registrarLock}
                disabled={busy === 'registrarLock'}
                label="Toggle domain lock"
                onChange={() =>
                  void runAction(
                    'registrarLock',
                    async () => {
                      await updateDomainSettings(domain.domainId, { registrarLock: !domain.registrarLock });
                    },
                    `Domain lock ${!domain.registrarLock ? 'enabled' : 'disabled'}.`,
                  )
                }
              />
            </div>

            <div className="pt-1">
              <p className="text-[13.5px] text-[#525252]">Authorization code</p>
              {authCode ? (
                <div className="mt-2 flex items-center justify-between gap-2 rounded-[8px] border border-[#d4d4d4] bg-[#fafafa] px-3 py-2">
                  <code className="text-[13.5px] font-semibold text-[#171717]">{authCode}</code>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      onClick={() => setAuthCode(null)}
                    >
                      Hide
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        void navigator.clipboard?.writeText(authCode);
                        setAuthCode(null);
                        notify({ type: 'success', message: 'Authorization code copied to clipboard and hidden.' });
                      }}
                    >
                      Copy
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="mt-2">
                  <Button
                    variant="secondary"
                    loading={busy === 'auth-code'}
                    loadingText="Getting code"
                    onClick={() =>
                      ensureStepUp(
                        'revealing the transfer auth code',
                        () =>
                          void runAction(
                            'auth-code',
                            async () => {
                              setAuthCode(await getDomainAuthCode(domain.domainId));
                            },
                            'Authorization code retrieved.',
                          ),
                        { maxAgeSec: 5 * 60 },
                      )
                    }
                  >
                    Get code
                  </Button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {stepUpModal}
    </div>
  );
}

export default function DomainDetailPage() {
  const { domainId } = useParams<{ domainId: string }>();
  return (
    <PortalShell>
      <DomainShell domainId={domainId} active="overview">
        <DomainDetailContent />
      </DomainShell>
    </PortalShell>
  );
}
