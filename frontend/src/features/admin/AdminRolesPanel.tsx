'use client';

import { Select } from '@/components/ui/ListSelect';
import React, { useCallback, useEffect, useState } from 'react';
import {
  createAdminAccount,
  fetchAdminAccounts,
  revokeAdminAccount,
  setAdminAccountRole,
  type AdminAccountRow,
} from '@/lib/admin-api';
import { ADMIN_ROLE_HELP, ADMIN_ROLE_LABEL, type AdminRole } from '@/lib/admin-permissions';
import { Pagination, usePagination } from '@/components/ui/Pagination';
import { ErrorState } from '@/components/ui/StateViews';

const EMPTY_FORM = { firstName: '', lastName: '', email: '', password: '', adminRole: 'support' as AdminRole };

/** Super admins create, re-role and revoke administrators. */
export function AdminRolesPanel({
  currentUserId,
  onNotice,
  onError,
}: {
  currentUserId: string;
  onNotice: (m: string) => void;
  onError: (m: string) => void;
}) {
  const [admins, setAdmins] = useState<AdminAccountRow[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setAdmins(await fetchAdminAccounts());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load administrators');
      onError(err instanceof Error ? err.message : 'Unable to load administrators');
    }
  }, [onError]);

  useEffect(() => {
    void load();
  }, [load]);

  async function change(row: AdminAccountRow, role: AdminRole) {
    if (role === row.adminRole) return;
    if (!window.confirm(`Change ${row.email} from ${ADMIN_ROLE_LABEL[row.adminRole]} to ${ADMIN_ROLE_LABEL[role]}?`)) return;
    setBusyId(row.userId);
    try {
      await setAdminAccountRole(row.userId, role);
      onNotice(`${row.email} is now ${ADMIN_ROLE_LABEL[role]}.`);
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to change the role');
    } finally {
      setBusyId(null);
    }
  }

  async function revoke(row: AdminAccountRow) {
    if (
      !window.confirm(
        `Revoke admin access for ${row.email}?\n\nThe account becomes a normal customer and is signed out everywhere. You can grant access again later by creating them as an admin.`,
      )
    )
      return;
    setBusyId(row.userId);
    try {
      await revokeAdminAccount(row.userId);
      onNotice(`${row.email} is no longer an administrator.`);
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to revoke the administrator');
    } finally {
      setBusyId(null);
    }
  }

  async function submitCreate(e: React.FormEvent) {
    e.preventDefault();
    if (creating) return;
    if (!form.email.trim() || form.password.length < 8) {
      onError('Enter an email and a password of at least 8 characters.');
      return;
    }
    setCreating(true);
    try {
      const created = await createAdminAccount({
        email: form.email.trim(),
        password: form.password,
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        adminRole: form.adminRole,
      });
      onNotice(`${created.email} added as ${ADMIN_ROLE_LABEL[created.adminRole]}. Share the password securely; they sign in at /admin/signin.`);
      setForm(EMPTY_FORM);
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to create the administrator');
    } finally {
      setCreating(false);
    }
  }

  const inputCls = 'h-9 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-2.5 text-[13px] text-[#171717]';
  const adminsPage = usePagination(admins ?? [], 10);

  return (
    <section className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
      <h2 className="text-[16px] font-semibold text-[#171717]">Administrators</h2>
      <p className="mt-0.5 text-[12.5px] text-[#737373]">Each administrator can only do what their role allows. Create, re-role and revoke are all saved in the audit log.</p>

      <ul className="mt-3 grid gap-2 sm:grid-cols-3">
        {(Object.keys(ADMIN_ROLE_LABEL) as AdminRole[]).map((r) => (
          <li key={r} className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] px-3 py-2">
            <div className="text-[13px] font-semibold text-[#171717]">{ADMIN_ROLE_LABEL[r]}</div>
            <div className="mt-0.5 text-[12px] text-[#525252]">{ADMIN_ROLE_HELP[r]}</div>
          </li>
        ))}
      </ul>

      <form onSubmit={submitCreate} className="mt-4 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-4">
        <div className="text-[13.5px] font-semibold text-[#171717]">Add an administrator</div>
        <p className="mt-0.5 text-[12px] text-[#737373]">Creates a verified admin (or promotes an existing customer). They sign in with this email and password at /admin/signin.</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <input className={inputCls} placeholder="First name" value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} />
          <input className={inputCls} placeholder="Last name" value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} />
          <input className={inputCls} type="email" placeholder="Email" autoComplete="off" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <input className={inputCls} type="password" placeholder="Temporary password (min 8)" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          <Select
            value={form.adminRole}
            onChange={(e) => setForm({ ...form, adminRole: e.target.value as AdminRole })}
            className={inputCls}
            aria-label="Role for the new administrator"
          >
            {(Object.keys(ADMIN_ROLE_LABEL) as AdminRole[]).map((r) => (
              <option key={r} value={r}>
                {ADMIN_ROLE_LABEL[r]}
              </option>
            ))}
          </Select>
          <button
            type="submit"
            disabled={creating}
            className="h-9 rounded-[8px] bg-[#171717] px-4 text-[13px] font-semibold text-white hover:bg-[#000] disabled:opacity-60"
          >
            {creating ? 'Adding…' : 'Add administrator'}
          </button>
        </div>
      </form>

      {!admins ? (
        error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : (
          <p className="mt-4 text-[13px] text-[#737373]">Loading administrators…</p>
        )
      ) : (
        <ul className="mt-4 divide-y divide-[#f0f0f0] rounded-[8px] border border-[#e5e5e5]">
          {adminsPage.pageItems.map((a) => (
            <li key={a.userId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <span className="min-w-0">
                <span className="block truncate text-[14px] font-medium text-[#171717]">{a.displayName}</span>
                <span className="block truncate font-mono text-[12px] text-[#737373]">{a.email}</span>
              </span>
              {a.userId === currentUserId ? (
                <span className="text-[12.5px] text-[#737373]">{ADMIN_ROLE_LABEL[a.adminRole]} (you)</span>
              ) : (
                <span className="flex items-center gap-2">
                  <Select
                    value={a.adminRole}
                    disabled={busyId === a.userId}
                    onChange={(e) => void change(a, e.target.value as AdminRole)}
                    className="h-9 rounded-[8px] border border-[#e5e5e5] bg-white px-2 text-[13px] text-[#171717]"
                    aria-label={`Role for ${a.email}`}
                  >
                    {(Object.keys(ADMIN_ROLE_LABEL) as AdminRole[]).map((r) => (
                      <option key={r} value={r}>
                        {ADMIN_ROLE_LABEL[r]}
                      </option>
                    ))}
                  </Select>
                  <button
                    type="button"
                    disabled={busyId === a.userId}
                    onClick={() => void revoke(a)}
                    className="h-9 rounded-[8px] border border-[#e5e5e5] bg-white px-3 text-[12.5px] font-medium text-[#b91c1c] hover:bg-[#fef2f2] disabled:opacity-60"
                  >
                    Revoke
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {admins && (
        <Pagination
          page={adminsPage.page}
          pageCount={adminsPage.pageCount}
          onPageChange={adminsPage.setPage}
          total={adminsPage.total}
          from={adminsPage.from}
          to={adminsPage.to}
          label="administrators"
        />
      )}
    </section>
  );
}
