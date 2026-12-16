'use client';

import { Select } from '@/components/ui/ListSelect';
import React, { useCallback, useEffect, useState } from 'react';
import { fetchAdminAccounts, setAdminAccountRole, type AdminAccountRow } from '@/lib/admin-api';
import { ADMIN_ROLE_HELP, ADMIN_ROLE_LABEL, type AdminRole } from '@/lib/admin-permissions';

/** Super admins decide what each administrator may do. */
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

  const load = useCallback(async () => {
    try {
      setAdmins(await fetchAdminAccounts());
    } catch (err) {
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

  return (
    <section className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
      <h2 className="text-[16px] font-semibold text-[#171717]">Admin roles</h2>
      <p className="mt-0.5 text-[12.5px] text-[#737373]">Each administrator can only do what their role allows. Changes are saved in the audit log.</p>

      <ul className="mt-3 grid gap-2 sm:grid-cols-3">
        {(Object.keys(ADMIN_ROLE_LABEL) as AdminRole[]).map((r) => (
          <li key={r} className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] px-3 py-2">
            <div className="text-[13px] font-semibold text-[#171717]">{ADMIN_ROLE_LABEL[r]}</div>
            <div className="mt-0.5 text-[12px] text-[#525252]">{ADMIN_ROLE_HELP[r]}</div>
          </li>
        ))}
      </ul>

      {!admins ? (
        <p className="mt-4 text-[13px] text-[#737373]">Loading administrators…</p>
      ) : (
        <ul className="mt-4 divide-y divide-[#f0f0f0] rounded-[8px] border border-[#e5e5e5]">
          {admins.map((a) => (
            <li key={a.userId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <span className="min-w-0">
                <span className="block truncate text-[14px] font-medium text-[#171717]">{a.displayName}</span>
                <span className="block truncate font-mono text-[12px] text-[#737373]">{a.email}</span>
              </span>
              {a.userId === currentUserId ? (
                <span className="text-[12.5px] text-[#737373]">{ADMIN_ROLE_LABEL[a.adminRole]} (you)</span>
              ) : (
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
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
