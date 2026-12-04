'use client';

import React, { useState } from 'react';
import { Pencil, X } from 'lucide-react';
import { UpdateProfileSchema, type AuthUser } from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import {
  ContactProfileFields,
  type ContactProfileDraft,
} from '@/features/auth/ContactProfileFields';
import { COUNTRIES } from '@/features/auth/countries';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import { authAdapter } from '@/lib/auth-adapter';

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
  const { user, refreshUser } = usePortal();
  const [editing, setEditing] = useState(false);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [profile, setProfile] = useState<ContactProfileDraft>(() => buildDraftFromUser(user).profile);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [saving, setSaving] = useState(false);

  function startEditing() {
    const initial = buildDraftFromUser(user);
    setFirstName(initial.firstName);
    setLastName(initial.lastName);
    setProfile(initial.profile);
    setErrors({});
    setSaveError(null);
    setSaveSuccess(false);
    setEditing(true);
  }

  function clearError(field: string) {
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaveError(null);
    setSaveSuccess(false);

    const payload = {
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      accountType: profile.accountType,
      companyName: profile.accountType === 'business' ? profile.companyName.trim() : undefined,
      country: profile.country,
      phoneCountryCode: profile.dialCountryCode,
      phoneDialCode: profile.phoneDialCode,
      phoneNumber: profile.phoneNumber.trim(),
      addressLine1: profile.addressLine1.trim(),
      city: profile.city.trim(),
      stateRegion: profile.stateRegion.trim(),
      postalCode: profile.postalCode.trim(),
    };

    const parsed = UpdateProfileSchema.safeParse(payload);
    if (!parsed.success) {
      const nextErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? 'form');
        if (!nextErrors[key]) nextErrors[key] = issue.message;
      }
      setErrors(nextErrors);
      return;
    }

    setSaving(true);
    try {
      await authAdapter.updateProfile(parsed.data);
      await refreshUser();
      setEditing(false);
      setSaveSuccess(true);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to save profile');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e5e5e5] pb-3.5">
        <div>
          <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-[#171717]">
            Account
          </h1>
          <p className="mt-0.5 text-[13px] text-[#525252]">
            Verified identity, registrant contact details, and two-factor authentication
          </p>
        </div>

        {!editing && (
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

      {saveSuccess && (
        <div className="rounded-[10px] border border-[#65a30d]/30 bg-[#f4f9ec] px-4 py-2.5 text-[13px] font-medium text-[#4d7c0f]">
          Profile details updated.
        </div>
      )}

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

        {!editing ? (
          <dl className="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <dt className="text-[12px] text-[#737373]">Account type</dt>
              <dd className="mt-1 text-[14px] font-medium capitalize text-[#171717]">
                {user.accountType ?? 'Personal'}
                {user.companyName ? ` · ${user.companyName}` : ''}
              </dd>
            </div>
            <div>
              <dt className="text-[12px] text-[#737373]">Customer ID</dt>
              <dd className="mt-1 font-[family-name:var(--font-mono)] text-[13px] font-medium tabular-nums text-[#171717]">
                {user.customerId ?? '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[12px] text-[#737373]">Country / Phone</dt>
              <dd className="mt-1 font-[family-name:var(--font-mono)] text-[13px] text-[#171717]">
                {user.country ?? 'US'}{user.phone ? ` · ${user.phone}` : ''}
              </dd>
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <dt className="text-[12px] text-[#737373]">Billing &amp; registrant address</dt>
              <dd className="mt-1 text-[13px] text-[#171717]">
                {user.addressLine1
                  ? `${user.addressLine1}, ${user.city ?? ''}${user.stateRegion ? ` ${user.stateRegion}` : ''} ${user.postalCode ?? ''}`
                  : 'On file'}
              </dd>
            </div>
          </dl>
        ) : (
          <form onSubmit={(e) => void handleSave(e)} className="mt-5 space-y-4">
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

            <div className="flex items-center justify-end gap-2.5 border-t border-[#eeeeee] pt-4">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setEditing(false)}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={saving} loadingText="Saving">
                Save changes
              </Button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}

export default function AccountPage() {
  return (
    <PortalShell>
      <AccountContent />
    </PortalShell>
  );
}
