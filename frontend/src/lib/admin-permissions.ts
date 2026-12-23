import type { AuthUser } from '@zoiko/shared';

export type AdminRole = NonNullable<AuthUser['adminRole']>;

export const ADMIN_ROLE_LABEL: Record<AdminRole, string> = {
  super_admin: 'Super admin',
  support: 'Support',
  finance: 'Finance',
};

export const ADMIN_ROLE_HELP: Record<AdminRole, string> = {
  super_admin: 'Everything, including suspending accounts, audit log, monitoring and managing other admins.',
  support: 'Customers, notes, domain lock and nameservers, sign-out, tickets, abuse reports, orders.',
  finance: 'Orders, refunds, reconciliation, pricing, coupons, reports, free domain extensions.',
};

/** Which roles may open each admin tab. Mirrors the backend rules (the backend is what enforces them). */
const TAB_ROLES: Record<string, AdminRole[]> = {
  overview: ['super_admin', 'support', 'finance'],
  'customer-lookup': ['super_admin', 'support', 'finance'],
  directory: ['super_admin', 'support', 'finance'],
  orders: ['super_admin', 'support', 'finance'],
  fraud: ['super_admin', 'support', 'finance'],
  jobs: ['super_admin', 'support', 'finance'],
  registrar: ['super_admin', 'support', 'finance'],
  icann: ['super_admin', 'support'],
  transfers: ['super_admin', 'support', 'finance'],
  tickets: ['super_admin', 'support'],
  abuse: ['super_admin', 'support'],
  sites: ['super_admin', 'support'],
  reports: ['super_admin', 'finance'],
  reconciliation: ['super_admin', 'finance'],
  pricing: ['super_admin', 'finance'],
  coupons: ['super_admin', 'finance'],
  intro: ['super_admin', 'finance'],
  'mail-plans': ['super_admin', 'finance'],
  'zalfie-payments': ['super_admin', 'finance'],
  'zalfie-controls': ['super_admin', 'finance'],
  'zalfie-abuse': ['super_admin', 'support', 'finance'],
  'mail-domains': ['super_admin', 'support'],
  ticker: ['super_admin'],
  audit: ['super_admin'],
  monitoring: ['super_admin'],
  admins: ['super_admin'],
};

export function adminRoleOf(user: { role?: string; adminRole?: AdminRole } | null | undefined): AdminRole | null {
  if (!user || user.role !== 'admin') return null;
  return user.adminRole ?? 'super_admin';
}

export function adminCanOpenTab(user: { role?: string; adminRole?: AdminRole } | null | undefined, tab: string): boolean {
  const role = adminRoleOf(user);
  if (!role) return false;
  return (TAB_ROLES[tab] ?? ['super_admin']).includes(role);
}
