export type AdminRole = 'super_admin' | 'support' | 'finance';

export const ADMIN_ROLES: readonly AdminRole[] = ['super_admin', 'support', 'finance'];

export type AdminPermission =
  | 'overview.view'
  | 'customers.view'
  | 'customers.export'
  | 'customers.notes'
  | 'domains.manage' // lock / nameservers
  | 'domains.extend' // complimentary years (gives value away)
  | 'domains.operate' // transfers / registrar reconciliation
  | 'accounts.signout'
  | 'accounts.security' // suspend, reactivate, disable 2FA
  | 'tickets.manage'
  | 'abuse.manage'
  | 'orders.view'
  | 'billing.manage' // refunds, reconciliation, financial reports
  | 'fraud.manage' // review held orders, manage the blocklist
  | 'jobs.view' // background job history, failed renewals
  | 'jobs.run' // run jobs now, retry renewals (can charge cards): super admin only
  | 'registrar.view' // registrar API log, balance
  | 'registrar.manage' // force-sync a domain, set balance alert limits: super admin only
  | 'icann.manage' // ICANN contact verification, WDRP, clientHold/serverHold/UDRP locks, RGP restore
  | 'pricing' // prices, intro offers, add-ons, coupons, mail plans
  | 'system.manage' // monitoring, ticker, incident notices
  | 'audit.view'
  | 'admins.manage';

const SUPPORT: AdminPermission[] = [
  'overview.view',
  'customers.view',
  'customers.export',
  'customers.notes',
  'domains.manage',
  'domains.operate',
  'accounts.signout',
  'tickets.manage',
  'abuse.manage',
  'orders.view',
  'fraud.manage',
  'jobs.view',
  'registrar.view',
  'icann.manage',
];

const FINANCE: AdminPermission[] = [
  'overview.view',
  'customers.view',
  'customers.notes',
  'domains.extend',
  'orders.view',
  'billing.manage',
  'fraud.manage',
  'jobs.view',
  'registrar.view',
  'pricing',
];

export const ROLE_PERMISSIONS: Record<AdminRole, ReadonlySet<AdminPermission> | 'all'> = {
  super_admin: 'all',
  support: new Set(SUPPORT),
  finance: new Set(FINANCE),
};

/** An admin with no role set (created before roles existed) is a super admin. */
export function effectiveAdminRole(user: { role?: string; adminRole?: AdminRole | null }): AdminRole | null {
  if (user.role !== 'admin') return null;
  return user.adminRole ?? 'super_admin';
}

export function adminCan(user: { role?: string; adminRole?: AdminRole | null }, permission: AdminPermission): boolean {
  const role = effectiveAdminRole(user);
  if (!role) return false;
  const perms = ROLE_PERMISSIONS[role];
  return perms === 'all' || perms.has(permission);
}

export function adminPermissionList(role: AdminRole): AdminPermission[] {
  const perms = ROLE_PERMISSIONS[role];
  if (perms === 'all') {
    return [...SUPPORT, ...FINANCE, 'accounts.security', 'system.manage', 'audit.view', 'admins.manage'].filter(
      (p, i, a) => a.indexOf(p) === i,
    ) as AdminPermission[];
  }
  return [...perms];
}
