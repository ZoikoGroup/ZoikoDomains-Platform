'use client';

import { Select } from '@/components/ui/ListSelect';
import { PageBackButton } from '@/components/ui/PageBackButton';
import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  UserAvatar,
  setStoredAvatar,
  useUserAvatar,
} from '@/components/ui/UserAvatar';
import {
  Banknote,
  Bell,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Globe,
  Hash,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  MapPin,
  Monitor,
  Pencil,
  Phone,
  ShieldCheck,
  Smartphone,
  Trash2,
  User,
  X,
} from 'lucide-react';
import {
  ChangePasswordSchema,
  UpdateProfileSchema,
  type AuthSessionDeviceDto,
  type AuthUser,
  type EmailDeliveryHistoryItemDto,
  type EmailPreferencesDto,
  type OAuthConnectionDto,
  type SocialProvider,
  type StepUpMethod,
  currencyForCountry,
  taxIdRuleForCountry,
} from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Loader } from '@/components/ui/Loader';
import { ErrorState } from '@/components/ui/StateViews';
import { PasswordStrengthMeter } from '@/components/ui/PasswordStrengthMeter';
import {
  ContactProfileFields,
  type ContactProfileDraft,
} from '@/features/auth/ContactProfileFields';
import { COUNTRIES } from '@/features/auth/countries';
import { formatPhoneValue, parseStoredPhone, PhoneField, phoneValueError, type PhoneValue } from '@/features/auth/PhoneField';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import { authAdapter } from '@/lib/auth-adapter';

type AccountTab = 'profile' | 'security' | 'notifications';

const ACCOUNT_TABS: Array<{ id: AccountTab; label: string; icon: React.ComponentType<{ className?: string; strokeWidth?: number }> }> = [
  { id: 'profile', label: 'Profile', icon: User },
  { id: 'security', label: 'Security', icon: ShieldCheck },
  { id: 'notifications', label: 'Notification Preferences', icon: Bell },
];

function parseAccountTab(value: string | null): AccountTab {
  if (value === 'security' || value === 'notifications') return value;
  return 'profile';
}

function buildDraftFromUser(user: AuthUser): {
  firstName: string;
  lastName: string;
  profile: ContactProfileDraft;
} {
  const nameParts = (user.displayName ?? '').trim().split(/\s+/);
  const firstName = user.firstName ?? nameParts[0] ?? '';
  const lastName = user.lastName ?? nameParts.slice(1).join(' ');
  const countryCode = user.country || 'US';
  const matchedCountry =
    COUNTRIES.find((c) => c.code === countryCode) ?? COUNTRIES.find((c) => c.code === 'US')!;

  let phoneDialCode = matchedCountry.dialCode;
  let phoneNumber = '';
  if (user.phone) {
    const trimmed = user.phone.trim();
    const spaceIdx = trimmed.indexOf(' ');
    if (trimmed.startsWith('+') && spaceIdx > 0) {
      phoneDialCode = trimmed.slice(0, spaceIdx);
      phoneNumber = trimmed.slice(spaceIdx + 1).trim();
    } else {
      phoneNumber = trimmed;
    }
  }
  const dialCountry =
    COUNTRIES.find((c) => c.code === countryCode && c.dialCode === phoneDialCode) ??
    COUNTRIES.find((c) => c.dialCode === phoneDialCode) ??
    matchedCountry;

  return {
    firstName,
    lastName,
    profile: {
      accountType: user.accountType ?? 'personal',
      companyName: user.companyName ?? '',
      country: countryCode,
      dialCountryCode: dialCountry.code,
      phoneDialCode,
      phoneNumber,
      addressLine1: user.addressLine1 ?? '',
      city: user.city ?? '',
      stateRegion: user.stateRegion ?? '',
      postalCode: user.postalCode ?? '',
      acceptedTerms: true,
    },
  };
}

function AccountContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const activeTab = parseAccountTab(searchParams.get('tab'));

  const { user, refreshUser, notify } = usePortal();

  // Profile state
  const [editing, setEditing] = useState(false);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [profile, setProfile] = useState<ContactProfileDraft>(() => buildDraftFromUser(user).profile);
  const [secondaryPhone, setSecondaryPhone] = useState<PhoneValue>(() => {
    const p = buildDraftFromUser(user).profile;
    return parseStoredPhone(user.secondaryPhone, { dialCountryCode: p.dialCountryCode, dialCode: p.phoneDialCode });
  });
  const [taxId, setTaxId] = useState(user.taxId ?? '');
  const [defaultCurrency, setDefaultCurrency] = useState<'USD' | 'EUR' | 'GBP' | 'INR' | 'CAD' | 'AUD'>(
    (user.defaultCurrency as 'USD' | 'EUR' | 'GBP' | 'INR' | 'CAD' | 'AUD') || 'USD',
  );
  // Changing country moves the currency to that country's, unless a different currency was
  // picked on purpose (i.e. it no longer matched the previous country's currency).
  const previousCountry = useRef(profile.country);
  useEffect(() => {
    const prev = previousCountry.current;
    previousCountry.current = profile.country;
    // Only for the customer's own edits, not when the form is reset from saved data.
    if (prev === profile.country || !editing) return;
    setDefaultCurrency((cur) => (cur === currencyForCountry(prev) ? currencyForCountry(profile.country) : cur));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to country changes only
  }, [profile.country]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Security: 2FA & Password state
  const [twoFactorMethod, setTwoFactorMethod] = useState<'authenticator' | 'email'>(
    user.twoFactorMethod === 'email' ? 'email' : 'authenticator',
  );
  const [twoFactorSaving, setTwoFactorSaving] = useState(false);
  const [totpSetup, setTotpSetup] = useState<{
    secret: string;
    otpauthUrl: string;
    qrDataUrl: string;
  } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [totpDisableCode, setTotpDisableCode] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordErrors, setPasswordErrors] = useState<Record<string, string>>({});
  const [passwordFormError, setPasswordFormError] = useState<string | null>(null);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [copiedCustomerId, setCopiedCustomerId] = useState(false);
  const [editingUsername, setEditingUsername] = useState(false);
  const [usernameInput, setUsernameInput] = useState(user.username ?? '');
  const [usernameSaving, setUsernameSaving] = useState(false);
  const [socialConnections, setSocialConnections] = useState<OAuthConnectionDto[]>([]);
  const [socialLoading, setSocialLoading] = useState(true);
  const [socialExpanded, setSocialExpanded] = useState(false);
  const [revokingConnectionId, setRevokingConnectionId] = useState<string | null>(null);
  const [stepUpVerified, setStepUpVerified] = useState(false);
  const [stepUpExpiresAt, setStepUpExpiresAt] = useState<string | null>(null);
  const [stepUpModalOpen, setStepUpModalOpen] = useState(false);
  const [stepUpMethod, setStepUpMethod] = useState<StepUpMethod>(
    user.totpConfigured ? 'totp' : 'email_otp',
  );
  const [stepUpCode, setStepUpCode] = useState('');
  const [stepUpPreviewCode, setStepUpPreviewCode] = useState<string | null>(null);
  const [stepUpSending, setStepUpSending] = useState(false);
  const [stepUpVerifying, setStepUpVerifying] = useState(false);
  const [stepUpReason, setStepUpReason] = useState('performing a sensitive action');
  const [stepUpError, setStepUpError] = useState<string | null>(null);
  const pendingActionRef = useRef<(() => void) | null>(null);
  const [sessions, setSessions] = useState<AuthSessionDeviceDto[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [revokingSessionId, setRevokingSessionId] = useState<string | null>(null);

  // Notification preferences state
  const [emailPrefs, setEmailPrefs] = useState<EmailPreferencesDto | null>(null);
  const [prefsLoading, setPrefsLoading] = useState(true);
  const [prefsSaving, setPrefsSaving] = useState(false);
  const [emailHistory, setEmailHistory] = useState<EmailDeliveryHistoryItemDto[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const loadEmailHistory = useCallback(() => {
    setHistoryLoading(true);
    setHistoryError(null);
    authAdapter
      .getEmailHistory()
      .then((deliveries) => setEmailHistory(deliveries))
      .catch((err) => setHistoryError(err instanceof Error ? err.message : 'Unable to load email history'))
      .finally(() => setHistoryLoading(false));
  }, []);

  useEffect(() => {
    setTwoFactorMethod(
      user.twoFactorMethod === 'email' ? 'email' : 'authenticator',
    );
  }, [user.twoFactorMethod]);

  useEffect(() => {
    let active = true;
    authAdapter
      .getEmailPreferences()
      .then((prefs) => {
        if (active) setEmailPrefs(prefs);
      })
      .catch(() => {
        // Keep UI responsive; defaults shown if unavailable
      })
      .finally(() => {
        if (active) setPrefsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    loadEmailHistory();
  }, [loadEmailHistory]);

  useEffect(() => {
    setUsernameInput(user.username ?? '');
  }, [user.username]);

  useEffect(() => {
    let active = true;
    authAdapter
      .listSocialConnections()
      .then((list) => {
        if (active) setSocialConnections(list);
      })
      .catch(() => {
        // Keep UI responsive
      })
      .finally(() => {
        if (active) setSocialLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (activeTab !== 'security') return;
    let active = true;
    setSessionsLoading(true);
    authAdapter
      .listSessions()
      .then((rows) => {
        if (active) setSessions(rows);
      })
      .catch(() => {
        // Keep UI responsive
      })
      .finally(() => {
        if (active) setSessionsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [activeTab]);

  useEffect(() => {
    let active = true;
    authAdapter
      .getStepUpStatus()
      .then((status) => {
        if (!active) return;
        setStepUpVerified(status.verified);
        setStepUpExpiresAt(status.expiresAt ?? null);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  async function sendStepUpEmailCode() {
    setStepUpSending(true);
    setStepUpError(null);
    try {
      const res = await authAdapter.requestStepUpOtp();
      setStepUpPreviewCode(res.devPreviewCode ?? null);
      notify({ type: 'success', message: `Verification code sent to ${res.email}.` });
    } catch (err) {
      setStepUpError(err instanceof Error ? err.message : 'Unable to send verification code.');
    } finally {
      setStepUpSending(false);
    }
  }

  function openStepUpPrompt(reason: string, onVerified?: () => void) {
    pendingActionRef.current = onVerified ?? null;
    setStepUpReason(reason);
    setStepUpCode('');
    setStepUpError(null);
    setStepUpPreviewCode(null);
    const defaultMethod: StepUpMethod = user.totpConfigured ? 'totp' : 'email_otp';
    setStepUpMethod(defaultMethod);
    setStepUpModalOpen(true);
    if (defaultMethod === 'email_otp') {
      void sendStepUpEmailCode();
    }
  }

  function runWithStepUp(reason: string, action: () => void) {
    // Ask the server: it alone knows whether the verification cookie is still valid
    // (it expires, and is lost when the backend restarts), so local state can be stale.
    void authAdapter
      .getStepUpStatus()
      .then((status) => {
        setStepUpVerified(status.verified);
        setStepUpExpiresAt(status.expiresAt ?? null);
        if (status.verified) action();
        else openStepUpPrompt(reason, action);
      })
      .catch(() => openStepUpPrompt(reason, action));
  }

  async function handleVerifyStepUp(e: React.FormEvent) {
    e.preventDefault();
    const clean = stepUpCode.replace(/\D/g, '');
    if (clean.length !== 6) {
      setStepUpError('Enter the 6-digit verification code.');
      return;
    }
    setStepUpVerifying(true);
    setStepUpError(null);
    try {
      const res = await authAdapter.verifyStepUp(stepUpMethod, clean);
      setStepUpVerified(true);
      setStepUpExpiresAt(res.expiresAt);
      setStepUpModalOpen(false);
      setStepUpCode('');
      notify({ type: 'success', message: "Identity verified. You're cleared for 10 minutes." });
      const next = pendingActionRef.current;
      pendingActionRef.current = null;
      if (next) next();
    } catch (err) {
      setStepUpError(err instanceof Error ? err.message : 'Invalid verification code.');
    } finally {
      setStepUpVerifying(false);
    }
  }

  function handleCopyCustomerId() {
    if (!user.customerId) return;
    void navigator.clipboard?.writeText(user.customerId);
    setCopiedCustomerId(true);
    setTimeout(() => setCopiedCustomerId(false), 1800);
  }

  async function handleSaveUsername(e: React.FormEvent) {
    e.preventDefault();
    const clean = usernameInput.trim();
    if (clean.length < 3) {
      notify({ type: 'error', message: 'Username must be at least 3 characters.' });
      return;
    }
    setUsernameSaving(true);
    try {
      await authAdapter.updateUsername(clean);
      await refreshUser();
      setEditingUsername(false);
      notify({ type: 'success', message: 'Username updated.' });
    } catch (err) {
      notify({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to update username.',
      });
    } finally {
      setUsernameSaving(false);
    }
  }

  async function handleRevokeSocial(connectionId: string, provider: SocialProvider) {
    setRevokingConnectionId(connectionId);
    try {
      await authAdapter.revokeSocialConnection(connectionId);
      setSocialConnections((prev) => prev.filter((c) => c.connectionId !== connectionId));
      notify({
        type: 'success',
        message: `${provider === 'google' ? 'Google' : 'GitHub'} login revoked.`,
      });
    } catch (err) {
      notify({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to revoke social login.',
      });
    } finally {
      setRevokingConnectionId(null);
    }
  }

  async function handleRevokeDeviceSession(session: AuthSessionDeviceDto) {
    if (session.current) {
      await handleSignOut();
      return;
    }
    setRevokingSessionId(session.sessionId);
    try {
      await authAdapter.revokeSession(session.sessionId);
      setSessions((prev) => prev.filter((s) => s.sessionId !== session.sessionId));
      notify({
        type: 'success',
        message: `Signed out ${session.deviceName}.`,
      });
    } catch (err) {
      notify({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to sign out device.',
      });
    } finally {
      setRevokingSessionId(null);
    }
  }

  function selectTab(tab: AccountTab) {
    if (tab !== 'profile') setEditing(false);
    router.push(`/account?tab=${tab}`, { scroll: false });
  }

  function startEditing() {
    runWithStepUp('editing your personal information', () => {
      const initial = buildDraftFromUser(user);
      setFirstName(initial.firstName);
      setLastName(initial.lastName);
      setProfile(initial.profile);
      setSecondaryPhone(
        parseStoredPhone(user.secondaryPhone, {
          dialCountryCode: initial.profile.dialCountryCode,
          dialCode: initial.profile.phoneDialCode,
        }),
      );
      setTaxId(user.taxId ?? '');
      setDefaultCurrency(
        (user.defaultCurrency as 'USD' | 'EUR' | 'GBP' | 'INR' | 'CAD' | 'AUD') || 'USD',
      );
      setErrors({});
      setSaveError(null);
      setEditing(true);
    });
  }

  function clearError(field: string) {
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  function clearPasswordError(field: string) {
    setPasswordErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSaveError(null);

    const payload = {
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      accountType: profile.accountType,
      companyName: profile.accountType === 'business' ? profile.companyName.trim() : undefined,
      // Empty string removes a saved tax ID.
      taxId: profile.accountType === 'business' ? taxId.trim() : undefined,
      country: profile.country,
      phoneCountryCode: profile.dialCountryCode,
      phoneDialCode: profile.phoneDialCode,
      phoneNumber: profile.phoneNumber.trim(),
      addressLine1: profile.addressLine1.trim(),
      city: profile.city.trim(),
      stateRegion: profile.stateRegion.trim(),
      postalCode: profile.postalCode.trim(),
      secondaryPhone: formatPhoneValue(secondaryPhone),
      defaultCurrency,
    };

    const parsed = UpdateProfileSchema.safeParse(payload);
    const secondaryError = phoneValueError(secondaryPhone);
    if (!parsed.success || secondaryError) {
      const nextErrors: Record<string, string> = {};
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          const key = String(issue.path[0] ?? 'form');
          if (!nextErrors[key]) nextErrors[key] = issue.message;
        }
      }
      if (secondaryError) nextErrors.secondaryPhone = secondaryError;
      setErrors(nextErrors);
      return;
    }

    setSaving(true);
    try {
      await authAdapter.updateProfile(parsed.data);
      await refreshUser();
      setEditing(false);
      notify({
        type: 'success',
        message: 'Profile details updated.',
      });
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to save profile');
    } finally {
      setSaving(false);
    }
  }

  async function handleTwoFactorUpdate(enabled: boolean, method: 'authenticator' | 'email') {
    setTwoFactorSaving(true);
    try {
      await authAdapter.completeTwoFactor(
        enabled
          ? { twoFactorEnabled: true, twoFactorMethod: method }
          : { twoFactorEnabled: false },
      );
      await refreshUser();
      notify({
        type: 'success',
        message: enabled
          ? `Two-factor authentication enabled (${method}).`
          : 'Two-factor authentication disabled.',
      });
    } catch (err) {
      notify({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to update two-factor settings.',
      });
    } finally {
      setTwoFactorSaving(false);
    }
  }

  async function handleStartTotpSetup() {
    setTwoFactorSaving(true);
    try {
      const setup = await authAdapter.setupTotp();
      setTotpSetup(setup);
      setTotpCode('');
    } catch (err) {
      notify({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to start authenticator setup.',
      });
    } finally {
      setTwoFactorSaving(false);
    }
  }

  async function handleEnableTotp() {
    if (!totpSetup) return;
    const clean = totpCode.replace(/\D/g, '');
    if (clean.length !== 6) {
      notify({ type: 'error', message: 'Enter the 6-digit code from your authenticator app.' });
      return;
    }
    setTwoFactorSaving(true);
    try {
      await authAdapter.enableTotp(totpSetup.secret, clean);
      setTotpSetup(null);
      setTotpCode('');
      await refreshUser();
      notify({ type: 'success', message: 'Authenticator app 2FA is now enabled.' });
    } catch (err) {
      notify({
        type: 'error',
        message: err instanceof Error ? err.message : 'Invalid 6-digit authenticator code.',
      });
    } finally {
      setTwoFactorSaving(false);
    }
  }

  async function handleDisableTotp() {
    const clean = totpDisableCode.replace(/\D/g, '');
    if (clean.length !== 6) {
      notify({ type: 'error', message: 'Enter your current 6-digit authenticator code to disable 2FA.' });
      return;
    }
    setTwoFactorSaving(true);
    try {
      await authAdapter.disableTotp(clean);
      setTotpDisableCode('');
      await refreshUser();
      notify({ type: 'success', message: 'Authenticator app 2FA has been disabled.' });
    } catch (err) {
      notify({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to disable 2FA.',
      });
    } finally {
      setTwoFactorSaving(false);
    }
  }

  async function executePasswordChange(data: {
    currentPassword: string;
    newPassword: string;
    confirmPassword: string;
  }) {
    setPasswordSaving(true);
    try {
      await authAdapter.changePassword(data);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordErrors({});
      await refreshUser();
      notify({
        type: 'success',
        message: 'Password updated successfully.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to update password';
      if (msg.toLowerCase().includes("verify it's you")) {
        setStepUpVerified(false);
        openStepUpPrompt('changing your password', () => void executePasswordChange(data));
        return;
      }
      setPasswordFormError(msg);
    } finally {
      setPasswordSaving(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPasswordFormError(null);

    const parsed = ChangePasswordSchema.safeParse({
      currentPassword,
      newPassword,
      confirmPassword,
    });

    if (!parsed.success) {
      const nextErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? 'form');
        if (!nextErrors[key]) nextErrors[key] = issue.message;
      }
      setPasswordErrors(nextErrors);
      return;
    }

    runWithStepUp('changing your password', () => {
      void executePasswordChange(parsed.data);
    });
  }

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await authAdapter.signOut();
      router.push('/login');
    } finally {
      setSigningOut(false);
    }
  }

  async function handleSaveEmailPrefs() {
    if (!emailPrefs) return;
    setPrefsSaving(true);
    try {
      const updated = await authAdapter.updateEmailPreferences({
        domainRegistrationOn: emailPrefs.domainRegistrationOn,
        dnsAndSslAlertsOn: emailPrefs.dnsAndSslAlertsOn,
        productUpdatesOn: emailPrefs.productUpdatesOn,
        loginAlertsOn: emailPrefs.loginAlertsOn ?? true,
      });
      setEmailPrefs(updated);
      notify({
        type: 'success',
        message: 'Email preferences saved.',
      });
    } catch (err) {
      notify({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to save preferences.',
      });
    } finally {
      setPrefsSaving(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-5 px-0 py-5 sm:px-6 sm:py-8">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-[26px] font-semibold tracking-[-0.02em] text-[#171717]"><PageBackButton />
            Account
          </h1>
          <p className="mt-1 text-[14px] text-[#525252]">
            Manage your profile, account security, and email notification preferences
          </p>
        </div>

        {activeTab === 'profile' && !editing && (
          <Button
            type="button"
            variant="secondary"
            onClick={startEditing}
            className="h-9 px-3.5 text-[13px]"
          >
            <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Edit profile</span>
          </Button>
        )}
      </div>

      {/* Sub-navigation Tabs */}
      <nav aria-label="Account sections" className="border-b border-[#e5e5e5]">
        <div className="-mb-px flex flex-wrap gap-1.5 sm:gap-2">
          {ACCOUNT_TABS.map((tab) => {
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

      {/* Profile Tab */}
      {activeTab === 'profile' && (
        <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eeeeee] pb-4">
            <div>
              <h2 className="text-[16px] font-semibold text-[#171717]">{user.displayName}</h2>
              <p className="font-[family-name:var(--font-mono)] text-[12.5px] text-[#737373]">
                {user.email}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 font-[family-name:var(--font-mono)] text-[12px]">
              <span className="rounded-full bg-[#ecfccb] px-3 py-1 font-medium text-[#4d7c0f]">
                Email verified
              </span>
              <span className="rounded-full bg-[#f4f4f5] px-3 py-1 text-[#525252]">
                {user.twoFactorEnabled
                  ? `2FA enabled (${user.twoFactorMethod ?? 'authenticator'})`
                  : '2FA skipped'}
              </span>
            </div>
          </div>

          <ProfileAvatarPicker
            userId={user.userId}
            initials={
              (user.displayName || user.email || 'U')
                .split(/\s+/)
                .filter(Boolean)
                .slice(0, 2)
                .map((p) => p[0]?.toUpperCase() ?? '')
                .join('') || 'U'
            }
            onSaved={(msg) => notify({ type: 'success', message: msg })}
            onError={(msg) => notify({ type: 'error', message: msg })}
          />

          {!editing ? (
            <div className="mt-2 divide-y divide-[#eeeeee]">
              {[
                {
                  icon: User,
                  label: 'Full name',
                  value: user.displayName || '—',
                },
                ...(user.role === 'admin'
                  ? []
                  : [
                      {
                        icon: Hash,
                        label: 'Customer ID',
                        value: user.customerId ?? '—',
                        mono: true,
                        readOnlyCopy: true,
                      },
                    ]),
                {
                  icon: MapPin,
                  label: 'Address',
                  value: user.addressLine1
                    ? `${user.addressLine1}, ${user.city ?? ''}${user.stateRegion ? `, ${user.stateRegion}` : ''}${user.postalCode ? ` ${user.postalCode}` : ''}${user.country ? ` · ${user.country}` : ''}`
                    : user.country ?? 'Not set',
                },
                {
                  icon: Building2,
                  label: 'Organization',
                  value:
                    user.accountType === 'business' && user.companyName
                      ? user.companyName
                      : user.companyName || 'Personal account',
                },
                ...(user.accountType === 'business' && user.taxId
                  ? [
                      {
                        icon: Building2,
                        label: taxIdRuleForCountry(user.country)?.label ?? 'Tax ID',
                        value: user.taxId,
                        mono: true,
                      },
                    ]
                  : []),
                {
                  icon: Mail,
                  label: 'Email',
                  value: user.email,
                  verified: user.emailVerified,
                  mono: true,
                },
                {
                  icon: Phone,
                  label: 'Primary mobile phone',
                  value: user.phone || 'Not set',
                  mono: Boolean(user.phone),
                },
                {
                  icon: Smartphone,
                  label: 'Secondary mobile phone',
                  value: user.secondaryPhone || 'Not set',
                  mono: Boolean(user.secondaryPhone),
                },
                {
                  icon: Banknote,
                  label: 'Default currency',
                  value: user.defaultCurrency ?? 'USD',
                  mono: true,
                },
              ].map((row) => {
                const RowIcon = row.icon;
                return (
                  <div
                    key={row.label}
                    className="flex items-center justify-between gap-4 py-3.5 first:pt-4 last:pb-1"
                  >
                    <div className="flex min-w-0 items-start gap-3.5">
                      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[#f4f4f5] text-[#525252]">
                        <RowIcon className="h-4 w-4" strokeWidth={1.75} />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[13.5px] font-medium text-[#171717]">
                            {row.label}
                          </span>
                          {row.verified && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#ecfccb] px-2 py-0.5 text-[10.5px] font-semibold tracking-[0.03em] text-[#4d7c0f]">
                              <CheckCircle2 className="h-3 w-3" strokeWidth={2.2} />
                              VERIFIED
                            </span>
                          )}
                        </div>
                        <div
                          className={`mt-0.5 truncate text-[13px] ${
                            row.value === 'Not set' ? 'text-[#a3a3a3]' : 'text-[#525252]'
                          } ${row.mono ? 'font-[family-name:var(--font-mono)]' : ''}`}
                        >
                          {row.value}
                        </div>
                      </div>
                    </div>
                    {row.readOnlyCopy ? (
                      <button
                        type="button"
                        onClick={handleCopyCustomerId}
                        title="Copy Customer ID (cannot be edited)"
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-[6px] border border-[#e5e5e5] px-2.5 py-1 text-[12px] font-medium text-[#525252] transition-colors hover:bg-[#fafafa] hover:text-[#171717] cursor-pointer"
                      >
                        {copiedCustomerId ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-[#4d7c0f]" strokeWidth={2} />
                            <span className="text-[#4d7c0f]">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" strokeWidth={1.75} />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={startEditing}
                        className="shrink-0 rounded-[6px] px-2.5 py-1 text-[12.5px] font-medium text-[#4d7c0f] transition-colors hover:bg-[#f4f9ec] cursor-pointer"
                      >
                        Edit
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <form onSubmit={(e) => void handleSaveProfile(e)} className="mt-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-[14px] font-semibold text-[#171717]">Edit profile</h3>
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#737373] hover:text-[#171717] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Cancel</span>
                </button>
              </div>

              {saveError && (
                <div
                  role="alert"
                  className="rounded-[8px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-3.5 py-2.5 text-[13px] text-[#dc2626]"
                >
                  {saveError}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Input
                  label="First name"
                  name="firstName"
                  value={firstName}
                  onChange={(e) => {
                    setFirstName(e.target.value);
                    clearError('firstName');
                  }}
                  error={errors.firstName}
                />
                <Input
                  label="Last name"
                  name="lastName"
                  value={lastName}
                  onChange={(e) => {
                    setLastName(e.target.value);
                    clearError('lastName');
                  }}
                  error={errors.lastName}
                />
              </div>

              <ContactProfileFields
                value={profile}
                onChange={setProfile}
                errors={errors}
                onClearError={clearError}
              />

              {profile.accountType === 'business' && (
                <div className="flex flex-col gap-1">
                  <Input
                    label={`${taxIdRuleForCountry(profile.country)?.label ?? 'Tax ID'} (optional)`}
                    name="taxId"
                    placeholder={taxIdRuleForCountry(profile.country)?.example ?? 'VAT / GST / tax number'}
                    value={taxId}
                    onChange={(e) => {
                      setTaxId(e.target.value);
                      clearError('taxId');
                    }}
                    error={errors.taxId}
                  />
                  <p className="text-[12px] text-[#737373]">
                    Shown on your invoices. Registered businesses may not be charged VAT/GST where reverse charge applies.
                  </p>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <PhoneField
                  label="Secondary mobile phone (optional)"
                  name="secondaryPhone"
                  value={secondaryPhone}
                  onChange={(next) => {
                    setSecondaryPhone(next);
                    clearError('secondaryPhone');
                  }}
                  error={errors.secondaryPhone}
                />
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="defaultCurrency"
                    className="text-[13px] font-medium text-[#171717]"
                  >
                    Default currency
                  </label>
                  <Select
                    id="defaultCurrency"
                    name="defaultCurrency"
                    value={defaultCurrency}
                    onChange={(e) =>
                      setDefaultCurrency(
                        e.target.value as 'USD' | 'EUR' | 'GBP' | 'INR' | 'CAD' | 'AUD',
                      )
                    }
                    className="h-10 rounded-[8px] border border-[#d4d4d4] bg-white px-3 text-[13.5px] text-[#171717] transition-colors focus:border-[#181a15] focus:outline-none"
                  >
                    <option value="USD">USD — US Dollar ($)</option>
                    <option value="INR">INR — Indian Rupee (₹)</option>
                    <option value="EUR">EUR — Euro (€)</option>
                    <option value="GBP">GBP — British Pound (£)</option>
                    <option value="CAD">CAD — Canadian Dollar ($)</option>
                    <option value="AUD">AUD — Australian Dollar ($)</option>
                  </Select>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 border-t border-[#eeeeee] pt-4">
                <Button type="button" variant="secondary" onClick={() => setEditing(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" loading={saving} loadingText="Saving">
                  Save changes
                </Button>
              </div>
            </form>
          )}
        </section>
      )}

      {/* Security Tab */}
      {activeTab === 'security' && (
        <div className="space-y-5">
          {/* Account Information */}
          <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eeeeee] pb-4">
              <div>
                <h2 className="text-[16px] font-semibold text-[#171717]">Account Information</h2>
                <p className="mt-0.5 text-[12.5px] text-[#737373]">
                  Use this information to identify yourself when contacting Zoiko Domains support.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {stepUpVerified && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#ecfccb] px-2.5 py-1 text-[11.5px] font-medium text-[#4d7c0f]">
                    <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2} />
                    Identity verified
                  </span>
                )}
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => openStepUpPrompt('verifying suspicious account activity')}
                  className="h-8 px-3 text-[12px]"
                >
                  <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Verify it&apos;s you</span>
                </Button>
              </div>
            </div>

            <div className="divide-y divide-[#eeeeee]">
              {/* Customer ID (read-only + copy, customers only) */}
              {user.role !== 'admin' && (
                <div className="flex items-center justify-between gap-4 py-3.5">
                  <div className="flex items-start gap-3.5">
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[#f4f4f5] text-[#525252]">
                      <Hash className="h-4 w-4" strokeWidth={1.75} />
                    </div>
                    <div>
                      <div className="text-[13.5px] font-medium text-[#171717]">Customer ID</div>
                      <div className="mt-0.5 font-[family-name:var(--font-mono)] text-[13px] text-[#525252] tabular-nums">
                        {user.customerId ?? '—'}{' '}
                        <span className="font-sans text-[11.5px] text-[#a3a3a3]">
                          (Unique · cannot be edited)
                        </span>
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyCustomerId}
                    aria-label="Copy Customer ID"
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-[6px] border border-[#e5e5e5] px-2.5 py-1 text-[12px] font-medium text-[#525252] transition-colors hover:bg-[#fafafa] hover:text-[#171717] cursor-pointer"
                  >
                    {copiedCustomerId ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#4d7c0f]" strokeWidth={2} />
                        <span className="text-[#4d7c0f]">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" strokeWidth={1.75} />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
              )}

              {/* Username (editable) */}
              <div className="py-3.5">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-start gap-3.5">
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[#f4f4f5] text-[#525252]">
                      <User className="h-4 w-4" strokeWidth={1.75} />
                    </div>
                    <div>
                      <div className="text-[13.5px] font-medium text-[#171717]">Username</div>
                      <div className="mt-0.5 font-[family-name:var(--font-mono)] text-[13px] text-[#525252]">
                        {user.username || (
                          <span className="font-sans text-[#a3a3a3]">Not set</span>
                        )}
                      </div>
                    </div>
                  </div>
                  {!editingUsername && (
                    <button
                      type="button"
                      onClick={() =>
                        runWithStepUp('changing your username', () => {
                          setUsernameInput(user.username ?? '');
                          setEditingUsername(true);
                        })
                      }
                      className="shrink-0 rounded-[6px] px-2.5 py-1 text-[12.5px] font-medium text-[#4d7c0f] transition-colors hover:bg-[#f4f9ec] cursor-pointer"
                    >
                      {user.username ? 'Change' : 'Set username'}
                    </button>
                  )}
                </div>

                {editingUsername && (
                  <form
                    onSubmit={(e) => void handleSaveUsername(e)}
                    className="mt-3 flex flex-wrap items-end gap-2.5 rounded-[10px] border border-[#e5e5e5] bg-[#fafafa] p-3.5 sm:ml-11"
                  >
                    <div className="w-full min-w-0 sm:min-w-[220px] sm:flex-1">
                      <Input
                        label="New username"
                        name="username"
                        placeholder="vigneshzoiko"
                        value={usernameInput}
                        onChange={(e) => setUsernameInput(e.target.value)}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => setEditingUsername(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      variant="primary"
                      loading={usernameSaving}
                      loadingText="Saving"
                    >
                      Save username
                    </Button>
                  </form>
                )}
              </div>

              {/* Password last updated */}
              <div className="flex items-center justify-between gap-4 py-3.5">
                <div className="flex items-start gap-3.5">
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[#f4f4f5] text-[#525252]">
                    <Lock className="h-4 w-4" strokeWidth={1.75} />
                  </div>
                  <div>
                    <div className="text-[13.5px] font-medium text-[#171717]">Password</div>
                    <div className="mt-0.5 text-[12.5px] text-[#525252]">
                      {user.passwordUpdatedAt
                        ? `Last updated ${new Date(user.passwordUpdatedAt).toLocaleString(undefined, {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                            hour: 'numeric',
                            minute: '2-digit',
                          })}`
                        : 'Last updated date unavailable'}
                    </div>
                  </div>
                </div>
                <a
                  href="#change-password-section"
                  className="shrink-0 rounded-[6px] px-2.5 py-1 text-[12.5px] font-medium text-[#4d7c0f] transition-colors hover:bg-[#f4f9ec]"
                >
                  Change
                </a>
              </div>

              {/* Social Login (OAuth) */}
              <div className="py-3.5">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-start gap-3.5">
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[#f4f4f5] text-[#525252]">
                      <Globe className="h-4 w-4" strokeWidth={1.75} />
                    </div>
                    <div>
                      <div className="text-[13.5px] font-medium text-[#171717]">Social Login</div>
                      <div className="mt-0.5 text-[12.5px] text-[#525252]">
                        {socialLoading
                          ? 'Loading connected OAuth accounts...'
                          : socialConnections.length > 0
                            ? `${socialConnections.length} OAuth account${socialConnections.length === 1 ? '' : 's'} connected (${socialConnections
                                .map((c) => (c.provider === 'google' ? 'Google' : 'GitHub'))
                                .join(', ')})`
                            : 'Manage how you sign in to Zoiko Domains with your social accounts.'}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSocialExpanded((prev) => !prev)}
                    className="shrink-0 rounded-[6px] px-2.5 py-1 text-[12.5px] font-medium text-[#4d7c0f] transition-colors hover:bg-[#f4f9ec] cursor-pointer"
                  >
                    {socialExpanded ? 'Hide' : 'Manage'}
                  </button>
                </div>

                {socialExpanded && (
                  <div className="mt-3 ml-11 space-y-3 rounded-[10px] border border-[#e5e5e5] bg-[#fafafa] p-4">
                    {socialConnections.length > 0 ? (
                      <div className="space-y-2">
                        {socialConnections.map((conn) => (
                          <div
                            key={conn.connectionId}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[#e5e5e5] bg-white px-3.5 py-2.5"
                          >
                            <div>
                              <div className="text-[13px] font-semibold capitalize text-[#171717]">
                                {conn.provider}
                              </div>
                              <div className="font-[family-name:var(--font-mono)] text-[12px] text-[#525252]">
                                {conn.providerEmail}
                              </div>
                              <div className="text-[11.5px] text-[#737373]">
                                Connected {new Date(conn.connectedAt).toLocaleDateString()}
                              </div>
                            </div>
                            <Button
                              type="button"
                              variant="secondary"
                              loading={revokingConnectionId === conn.connectionId}
                              loadingText="Revoking"
                              onClick={() => void handleRevokeSocial(conn.connectionId, conn.provider)}
                            >
                              Revoke
                            </Button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[12.5px] text-[#737373]">
                        No OAuth social accounts are currently linked.
                      </p>
                    )}

                    <p className="border-t border-[#e5e5e5] pt-3 text-[12.5px] text-[#737373]">
                      Signing in with Google or GitHub will be available with Zoiko iD single sign-on.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Two-Factor Authentication */}
          <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eeeeee] pb-4">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="h-4 w-4 text-[#4d7c0f]" strokeWidth={2} />
                <div>
                  <h2 className="text-[16px] font-semibold text-[#171717]">
                    Two-Factor Authentication
                  </h2>
                  <p className="text-[12.5px] text-[#737373]">
                    Add an extra layer of protection to your Zoiko Domains account.
                  </p>
                </div>
              </div>
              <span
                className={`rounded-full px-3 py-1 font-[family-name:var(--font-mono)] text-[12px] font-medium ${
                  user.twoFactorEnabled
                    ? 'bg-[#ecfccb] text-[#4d7c0f]'
                    : 'bg-[#f4f4f5] text-[#525252]'
                }`}
              >
                {user.twoFactorEnabled
                  ? `Enabled (${user.twoFactorMethod ?? 'authenticator'})`
                  : 'Not enabled'}
              </span>
            </div>

            <div className="mt-5 space-y-4">
              <div>
                <div className="text-[12.5px] font-medium text-[#171717]">Verification method</div>
                <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {[
                    {
                      id: 'authenticator' as const,
                      title: 'Authenticator app',
                      detail: 'Use a time-based code from your authenticator app.',
                    },
                    {
                      id: 'email' as const,
                      title: 'Email OTP',
                      detail: user.email
                        ? `Receive 6-digit verification codes at ${user.email}.`
                        : 'Receive 6-digit verification codes via email.',
                    },
                  ].map((option) => {
                    const selected = twoFactorMethod === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() => setTwoFactorMethod(option.id)}
                        className={`rounded-[10px] border p-3.5 text-left transition-colors cursor-pointer ${
                          selected
                            ? 'border-[#65a30d] bg-[#f4f9ec]'
                            : 'border-[#e5e5e5] bg-white hover:border-[#d4d4d8]'
                        }`}
                      >
                        <div className="text-[13.5px] font-semibold text-[#171717]">
                          {option.title}
                        </div>
                        <div className="mt-0.5 text-[12px] text-[#737373]">{option.detail}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {twoFactorMethod === 'authenticator' ? (
                <div className="space-y-4 border-t border-[#eeeeee] pt-4">
                  {user.totpConfigured ? (
                    <div className="space-y-3">
                      <div className="rounded-[10px] border border-[#bbf7d0] bg-[#f0fdf4] px-4 py-3 text-[13px] text-[#166534]">
                        Authenticator app is configured and enforced on every sign-in.
                      </div>
                      {(
                        <div className="flex flex-wrap items-end justify-between gap-3">
                          <div className="w-full max-w-[240px]">
                            <Input
                              label="Enter 6-digit code to disable"
                              type="text"
                              inputMode="numeric"
                              maxLength={6}
                              placeholder="123456"
                              value={totpDisableCode}
                              onChange={(e) => setTotpDisableCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            />
                          </div>
                          <Button
                            type="button"
                            variant="secondary"
                            loading={twoFactorSaving}
                            loadingText="Disabling"
                            onClick={() => void handleDisableTotp()}
                          >
                            Disable Authenticator 2FA
                          </Button>
                        </div>
                      )}
                    </div>
                  ) : totpSetup ? (
                    <div className="space-y-4 rounded-[10px] border border-[#e5e5e5] bg-[#fafafa] p-4">
                      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                        <img
                          src={totpSetup.qrDataUrl}
                          alt="Scan QR code with your authenticator app"
                          className="h-[160px] w-[160px] rounded-[8px] border border-[#e5e5e5] bg-white p-1.5"
                        />
                        <div className="flex-1 space-y-2.5">
                          <div className="text-[13.5px] font-semibold text-[#171717]">
                            1. Scan this QR code
                          </div>
                          <p className="text-[12.5px] text-[#525252]">
                            Open Google Authenticator, 1Password, or Authy and scan the QR code, or enter this setup key manually:
                          </p>
                          <div className="rounded-[6px] border border-[#e5e5e5] bg-white px-3 py-2 font-[family-name:var(--font-mono)] text-[12px] tracking-[0.06em] text-[#171717] break-all select-all">
                            {totpSetup.secret}
                          </div>
                          <div className="pt-1">
                            <Input
                              label="2. Enter the 6-digit verification code"
                              type="text"
                              inputMode="numeric"
                              maxLength={6}
                              placeholder="123456"
                              value={totpCode}
                              onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            />
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#e5e5e5] pt-3">
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => {
                            setTotpSetup(null);
                            setTotpCode('');
                          }}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          variant="primary"
                          loading={twoFactorSaving}
                          loadingText="Verifying"
                          onClick={() => runWithStepUp('pairing an authenticator app', () => void handleEnableTotp())}
                        >
                          Verify &amp; Enable 2FA
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p className="text-[12.5px] text-[#737373]">
                        Pair an authenticator app (Google Authenticator, 1Password, Authy) for 6-digit login codes.
                      </p>
                      <Button
                        type="button"
                        variant="primary"
                        loading={twoFactorSaving}
                        loadingText="Preparing QR"
                        onClick={() => void handleStartTotpSetup()}
                      >
                        Set up Authenticator App
                      </Button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#eeeeee] pt-4">
                  {user.twoFactorEnabled && (
                    <Button
                      type="button"
                      variant="secondary"
                      loading={twoFactorSaving}
                      loadingText="Updating"
                      onClick={() => runWithStepUp('changing two-factor settings', () => void handleTwoFactorUpdate(false, twoFactorMethod))}
                    >
                      Disable 2FA
                    </Button>
                  )}
                  {!user.twoFactorEnabled && (
                    <Button
                      type="button"
                      variant="primary"
                      loading={twoFactorSaving}
                      loadingText="Saving"
                      onClick={() => runWithStepUp('changing two-factor settings', () => void handleTwoFactorUpdate(true, twoFactorMethod))}
                    >
                      Enable 2FA
                    </Button>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* Change Password */}
          <section
            id="change-password-section"
            className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
          >
            <div className="flex items-center gap-2.5 border-b border-[#eeeeee] pb-4">
              <KeyRound className="h-4 w-4 text-[#4d7c0f]" strokeWidth={2} />
              <div>
                <h2 className="text-[16px] font-semibold text-[#171717]">Change Password</h2>
                <p className="text-[12.5px] text-[#737373]">
                  Use a strong password with at least 8 characters, one uppercase letter, and one
                  number.
                </p>
              </div>
            </div>

            <form onSubmit={(e) => void handleChangePassword(e)} className="mt-5 space-y-4">
              {passwordFormError && (
                <div
                  role="alert"
                  className="rounded-[8px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-3.5 py-2.5 text-[13px] text-[#dc2626]"
                >
                  {passwordFormError}
                </div>
              )}

              <div className="max-w-md space-y-4">
                <Input
                  label="Current password"
                  name="currentPassword"
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => {
                    setCurrentPassword(e.target.value);
                    clearPasswordError('currentPassword');
                  }}
                  error={passwordErrors.currentPassword}
                />

                <div>
                  <Input
                    label="New password"
                    name="newPassword"
                    type="password"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => {
                      setNewPassword(e.target.value);
                      clearPasswordError('newPassword');
                    }}
                    error={passwordErrors.newPassword}
                  />
                  <PasswordStrengthMeter password={newPassword} />
                </div>

                <Input
                  label="Confirm new password"
                  name="confirmPassword"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    clearPasswordError('confirmPassword');
                  }}
                  error={passwordErrors.confirmPassword}
                />
              </div>

              <div className="flex justify-end border-t border-[#eeeeee] pt-4">
                <Button
                  type="submit"
                  variant="primary"
                  loading={passwordSaving}
                  loadingText="Updating"
                >
                  Update password
                </Button>
              </div>
            </form>
          </section>

          {/* Active Devices & Sessions */}
          <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#eeeeee] pb-4">
              <div className="flex items-center gap-2.5">
                <Monitor className="h-4 w-4 text-[#4d7c0f]" strokeWidth={2} />
                <div>
                  <h2 className="text-[16px] font-semibold text-[#171717]">
                    Active Devices &amp; Sessions
                  </h2>
                  <p className="text-[12.5px] text-[#737373]">
                    Devices currently signed in as{' '}
                    <span className="font-[family-name:var(--font-mono)] text-[#171717]">
                      {user.email}
                    </span>
                  </p>
                </div>
              </div>
              <Button
                type="button"
                variant="secondary"
                loading={signingOut}
                loadingText="Signing out"
                onClick={() => void handleSignOut()}
              >
                <LogOut className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Sign out this device</span>
              </Button>
            </div>

            {sessionsLoading ? (
              <Loader size="sm" className="py-6" />
            ) : sessions.length === 0 ? (
              <p className="py-6 text-[13px] text-[#737373]">
                No active device session details available yet. Sign in again to record device info.
              </p>
            ) : (
              <div className="mt-3 divide-y divide-[#f4f4f5]">
                {sessions.map((session) => {
                  const isMobile = /iPhone|iPad|Android/i.test(session.deviceName);
                  const DeviceIcon = isMobile ? Smartphone : Monitor;
                  return (
                    <div
                      key={session.sessionId}
                      className="flex flex-wrap items-center justify-between gap-4 py-3.5"
                    >
                      <div className="flex items-start gap-3">
                        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[#f4f4f5] text-[#181a15]">
                          <DeviceIcon className="h-4 w-4" strokeWidth={1.85} />
                        </span>
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[13.5px] font-semibold text-[#171717]">
                              {session.deviceName}
                            </span>
                            {session.current && (
                              <span className="rounded-full bg-[#ecfccb] px-2.5 py-0.5 font-[family-name:var(--font-mono)] text-[11px] font-medium text-[#4d7c0f]">
                                Current device
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] text-[#737373]">
                            <span>
                              Signed in: {new Date(session.createdAt).toLocaleString()}
                            </span>
                            {session.location && <span>Location: {session.location}</span>}
                            {session.ipAddress && (
                              <span className="font-[family-name:var(--font-mono)]">
                                IP: {session.ipAddress}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <Button
                        type="button"
                        variant="secondary"
                        loading={revokingSessionId === session.sessionId}
                        loadingText="Signing out"
                        onClick={() => void handleRevokeDeviceSession(session)}
                        className="h-8 px-3 text-[12px]"
                      >
                        {session.current ? 'Sign out' : 'Revoke'}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Notification Preferences Tab */}
      {activeTab === 'notifications' && (
        <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex items-center gap-2 border-b border-[#eeeeee] pb-4">
            <Mail className="h-4 w-4 text-[#4d7c0f]" strokeWidth={2} />
            <div>
              <h2 className="text-[16px] font-semibold text-[#171717]">Email Notifications</h2>
              <p className="text-[12.5px] text-[#737373]">
                Critical security and billing notices are always enabled. Manage optional alerts
                below.
              </p>
            </div>
          </div>

          <div className="mt-5 space-y-6">
            {/* Always On (Locked) */}
            <div>
              <h3 className="text-[12px] font-semibold uppercase tracking-[0.05em] text-[#737373]">
                Always On (Security &amp; Billing)
              </h3>
              <div className="mt-2.5 divide-y divide-[#f4f4f5] rounded-[10px] border border-[#eeeeee] bg-[#fafafa] px-4">
                {[
                  {
                    title: 'Account & Security OTPs',
                    detail: 'Signup verification, password resets, and step-up identity checks.',
                  },
                  {
                    title: 'Billing & Payment Receipts',
                    detail:
                      'Order receipts, renewal receipts, and failed or released payment holds.',
                  },
                  {
                    title: 'Critical Domain Security & Expiry',
                    detail:
                      'Expiry reminders (30d, 7d, 1d), transfer lock disabled, EPP auth code viewed, ownership changes, transfers, and delete/restore.',
                  },
                ].map((item) => (
                  <div key={item.title} className="flex items-center justify-between gap-4 py-3">
                    <div>
                      <div className="text-[13.5px] font-medium text-[#171717]">{item.title}</div>
                      <div className="text-[12px] text-[#737373]">{item.detail}</div>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#ecfccb] px-2.5 py-0.5 font-[family-name:var(--font-mono)] text-[11px] font-medium text-[#4d7c0f]">
                      <Lock className="h-3 w-3" strokeWidth={2} />
                      Always On
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Optional Notifications */}
            <div>
              <h3 className="text-[12px] font-semibold uppercase tracking-[0.05em] text-[#737373]">
                Optional Notifications
              </h3>

              {prefsLoading || !emailPrefs ? (
                <Loader size="sm" className="py-4" />
              ) : (
                <>
                  <div className="mt-2.5 divide-y divide-[#f4f4f5] rounded-[10px] border border-[#e5e5e5] bg-white px-4">
                    {[
                      {
                        key: 'loginAlertsOn' as const,
                        title: 'Login & Sign-In Alerts',
                        detail:
                          'Immediate email alerts whenever your account is signed in to.',
                      },
                      {
                        key: 'domainRegistrationOn' as const,
                        title: 'Domain Registration Confirmations',
                        detail:
                          'Receive a confirmation email when a new domain registration completes.',
                      },
                      {
                        key: 'dnsAndSslAlertsOn' as const,
                        title: 'DNS Activity Alerts',
                        detail:
                          'Updates for nameserver changes and DNS zone resets/restores.',
                      },
                      {
                        key: 'productUpdatesOn' as const,
                        title: 'Product Updates & Announcements',
                        detail: 'Occasional Zoiko Domains feature updates and announcements.',
                      },
                    ].map((item) => {
                      const enabled = emailPrefs[item.key] ?? true;
                      return (
                        <div
                          key={item.key}
                          className="flex items-center justify-between gap-4 py-3.5"
                        >
                          <div>
                            <div className="text-[13.5px] font-medium text-[#171717]">
                              {item.title}
                            </div>
                            <div className="text-[12px] text-[#737373]">{item.detail}</div>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={enabled}
                            aria-label={item.title}
                            onClick={() =>
                              setEmailPrefs((prev) =>
                                prev ? { ...prev, [item.key]: !prev[item.key] } : prev,
                              )
                            }
                            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-150 cursor-pointer ${
                              enabled ? 'bg-[#65a30d]' : 'bg-[#d4d4d8]'
                            }`}
                          >
                            <span
                              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform duration-150 ${
                                enabled ? 'translate-x-[18px]' : 'translate-x-[3px]'
                              }`}
                            />
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  <div className="mt-4 flex justify-end">
                    <Button
                      type="button"
                      variant="primary"
                      loading={prefsSaving}
                      loadingText="Saving"
                      onClick={() => void handleSaveEmailPrefs()}
                    >
                      Save Preferences
                    </Button>
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="mt-8 border-t border-[#eeeeee] pt-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-[14px] font-semibold text-[#171717]">Recent Email History</h3>
                <p className="mt-0.5 text-[12px] text-[#737373]">
                  Log of emails sent to your account so you can verify authentic Zoiko Domains messages.
                </p>
              </div>
              {emailHistory.length > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await authAdapter.clearEmailHistory();
                      setEmailHistory([]);
                      notify({ type: 'success', message: 'Email history cleared.' });
                    } catch (err) {
                      notify({
                        type: 'error',
                        message: err instanceof Error ? err.message : 'Unable to clear email history',
                      });
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-1.5 text-[12px] font-medium text-[#525252] transition-colors hover:bg-[#fef2f2] hover:border-[#fecaca] hover:text-[#b91c1c] cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear all
                </button>
              )}
            </div>
            {historyLoading ? (
              <div className="py-5">
                <Loader size="sm" label="Loading email history" />
              </div>
            ) : historyError ? (
              <ErrorState message={historyError} onRetry={() => loadEmailHistory()} />
            ) : emailHistory.length === 0 ? (
              <p className="mt-3 text-[12.5px] text-[#737373]">No email deliveries recorded yet.</p>
            ) : (
              <div className="mt-3 divide-y divide-[#eeeeee] rounded-[10px] border border-[#e5e5e5]">
                {emailHistory.map((item) => {
                  const statusTone =
                    item.status === 'SENT'
                      ? 'bg-[#ecfccb] text-[#3f6212]'
                      : item.status === 'FAILED'
                        ? 'bg-[#fee2e2] text-[#991b1b]'
                        : 'bg-[#f4f4f5] text-[#525252]';
                  const statusLabel =
                    item.status === 'SENT'
                      ? 'Sent'
                      : item.status === 'DEV_NOOP'
                        ? 'Preview / Dev'
                        : item.status === 'SKIPPED_OPT_OUT'
                          ? 'Opted Out'
                          : 'Failed';
                  return (
                    <div key={item.deliveryId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium text-[#171717]">{item.subject}</div>
                        <div className="mt-0.5 text-[11.5px] text-[#737373]">
                          To {item.recipient} &middot; {new Date(item.createdAt).toLocaleString()}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${statusTone}`}>
                          {statusLabel}
                        </span>
                        <button
                          type="button"
                          aria-label={`Delete ${item.subject}`}
                          title="Delete email entry"
                          onClick={async () => {
                            try {
                              await authAdapter.deleteEmailHistoryItem(item.deliveryId);
                              setEmailHistory((prev) =>
                                prev.filter((x) => x.deliveryId !== item.deliveryId),
                              );
                            } catch (err) {
                              notify({
                                type: 'error',
                                message:
                                  err instanceof Error
                                    ? err.message
                                    : 'Unable to delete email entry',
                              });
                            }
                          }}
                          className="rounded-[6px] p-1.5 text-[#737373] transition-colors hover:bg-[#fef2f2] hover:text-[#b91c1c] cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Verify It's You Modal */}
      {stepUpModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="verify-its-you-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
        >
          <div className="max-h-[90vh] w-full max-w-[440px] overflow-y-auto rounded-[14px] border border-[#e5e5e5] bg-white p-5 shadow-xl sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-[9px] bg-[#ecfccb] text-[#4d7c0f]">
                  <ShieldCheck className="h-5 w-5" strokeWidth={2} />
                </div>
                <div>
                  <h3
                    id="verify-its-you-title"
                    className="text-[16px] font-semibold text-[#171717]"
                  >
                    Verify it&apos;s you
                  </h3>
                  <p className="text-[12.5px] text-[#737373]">
                    Required before {stepUpReason}.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setStepUpModalOpen(false);
                  pendingActionRef.current = null;
                }}
                aria-label="Close verification dialog"
                className="rounded-[6px] p-1 text-[#737373] hover:bg-[#f4f4f5] hover:text-[#171717] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4">
              <div className="text-[12px] font-medium text-[#525252]">
                Choose a verification method
              </div>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => {
                    setStepUpMethod('email_otp');
                    setStepUpCode('');
                    setStepUpError(null);
                    void sendStepUpEmailCode();
                  }}
                  className={`rounded-[10px] border p-3 text-left transition-colors cursor-pointer ${
                    stepUpMethod === 'email_otp'
                      ? 'border-[#65a30d] bg-[#f4f9ec]'
                      : 'border-[#e5e5e5] bg-white hover:border-[#d4d4d8]'
                  }`}
                >
                  <div className="text-[13px] font-semibold text-[#171717]">Email OTP</div>
                  <div className="mt-0.5 truncate text-[11.5px] text-[#737373]">
                    {user.email}
                  </div>
                </button>

                {user.totpConfigured && (
                  <button
                    type="button"
                    onClick={() => {
                      setStepUpMethod('totp');
                      setStepUpCode('');
                      setStepUpError(null);
                    }}
                    className={`rounded-[10px] border p-3 text-left transition-colors cursor-pointer ${
                      stepUpMethod === 'totp'
                        ? 'border-[#65a30d] bg-[#f4f9ec]'
                        : 'border-[#e5e5e5] bg-white hover:border-[#d4d4d8]'
                    }`}
                  >
                    <div className="text-[13px] font-semibold text-[#171717]">
                      Authenticator App
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-[#737373]">6-digit TOTP code</div>
                  </button>
                )}
              </div>
            </div>

            {stepUpError && (
              <div
                role="alert"
                className="mt-3 rounded-[8px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-3 py-2 text-[12.5px] text-[#dc2626]"
              >
                {stepUpError}
              </div>
            )}

            {stepUpPreviewCode && stepUpMethod === 'email_otp' && (
              <div className="mt-3 rounded-[8px] border border-[#d9f99d] bg-[#f7fee7] px-3 py-2 text-[12px] text-[#3f6212]">
                Dev preview OTP:{' '}
                <span className="font-[family-name:var(--font-mono)] font-semibold">
                  {stepUpPreviewCode}
                </span>
              </div>
            )}

            <form onSubmit={(e) => void handleVerifyStepUp(e)} className="mt-4 space-y-3.5">
              <Input
                label={
                  stepUpMethod === 'totp'
                    ? '6-digit authenticator code'
                    : '6-digit email verification code'
                }
                type="text"
                inputMode="numeric"
                maxLength={6}
                placeholder="123456"
                value={stepUpCode}
                onChange={(e) => setStepUpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              />

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                {stepUpMethod === 'email_otp' ? (
                  <button
                    type="button"
                    disabled={stepUpSending}
                    onClick={() => void sendStepUpEmailCode()}
                    className="text-[12.5px] font-medium text-[#4d7c0f] hover:underline disabled:opacity-50 cursor-pointer"
                  >
                    {stepUpSending ? 'Sending code...' : 'Resend email code'}
                  </button>
                ) : (
                  <span className="text-[12px] text-[#737373]">
                    Enter code from your authenticator app
                  </span>
                )}

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      setStepUpModalOpen(false);
                      pendingActionRef.current = null;
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    loading={stepUpVerifying}
                    loadingText="Verifying"
                  >
                    Verify &amp; continue
                  </Button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function ProfileAvatarPicker({
  userId,
  initials,
  onSaved,
  onError,
}: {
  userId: string;
  initials: string;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const currentAvatar = useUserAvatar(userId);

  function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      onError('Please choose an image file (PNG, JPG, or WebP).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const size = 160;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
        setStoredAvatar(userId, dataUrl);
        onSaved('Profile picture updated.');
      };
      img.onerror = () => onError('Unable to process that image file.');
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  }

  return (
    <div className="mt-4 rounded-[10px] border border-[#e5e5e5] bg-[#fafafa] p-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <UserAvatar
            userId={userId}
            initials={initials}
            className="h-14 w-14 text-[18px] ring-2 ring-[#e5e5e5]"
            fallbackBgClass="bg-[#181a15] text-white"
          />
          <div>
            <div className="text-[13.5px] font-semibold text-[#171717]">
              Profile picture
            </div>
            <p className="text-[12px] text-[#737373]">
              Upload a photo for your dashboard header and profile.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            onChange={handleUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="rounded-[7px] bg-[#D8EC36] px-3 py-1.5 text-[12.5px] font-semibold text-[#181a15] transition-colors hover:bg-[#cbe028] cursor-pointer"
          >
            Upload photo
          </button>
          {currentAvatar && (
            <button
              type="button"
              onClick={() => {
                setStoredAvatar(userId, null);
                onSaved('Switched back to initials avatar.');
              }}
              className="rounded-[7px] border border-[#e5e5e5] bg-white px-3 py-1.5 text-[12.5px] font-medium text-[#525252] transition-colors hover:bg-[#f4f4f5] hover:text-[#171717] cursor-pointer"
            >
              Remove photo
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default function AccountPage() {
  return (
    <PortalShell>
      <Suspense fallback={<Loader size="md" className="py-16" />}>
        <AccountContent />
      </Suspense>
    </PortalShell>
  );
}
