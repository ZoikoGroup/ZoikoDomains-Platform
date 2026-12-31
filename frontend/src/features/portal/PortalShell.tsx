'use client';
import { timeAgo } from '@/lib/time-ago';
import { useBackClose } from '@/lib/useBackClose';
import { UserAvatar } from '@/components/ui/UserAvatar';

import React, {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import Link from 'next/link';
import { isBuilderHref, openBuilderWindow } from '@/lib/builder-window';
import { searchAdminCustomers } from '@/lib/admin-api';
import { adminCanOpenTab } from '@/lib/admin-permissions';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  BarChart3,
  Bell,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  ChevronRight,
  FileText,
  Globe,
  Headphones,
  HelpCircle,
  Home,
  Layers,
  LayoutGrid,
  Link2,
  Mail,
  Inbox,
  LogOut,
  Megaphone,
  Menu,
  Percent,
  Plus,
  Receipt,
  RotateCw,
  Scale,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Tag,
  User,
  Users,
  X,
} from 'lucide-react';
import type { AuthUser, NotificationDto } from '@zoiko/shared';
import { ThemeToggle } from '@/components/ThemeProvider';
import { BrandMark } from '@/components/ui/BrandMark';
import { Loader } from '@/components/ui/Loader';
import { authAdapter } from '@/lib/auth-adapter';
import { getCartItems, subscribeCart } from '@/lib/cart-store';
import {
  listManagedDomains,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type ManagedDomainDto,
} from '@/lib/domain-api';
import {
  listPendingRegistrantVerifications,
  type PendingRegistrantVerification,
} from '@/lib/domain-dns-api';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  message: string;
}

export interface PortalContextValue {
  user: AuthUser;
  notifications: NotificationDto[];
  unreadCount: number;
  refreshNotifications: () => Promise<void>;
  refreshUser: () => Promise<void>;
  notify: (toast: Omit<ToastMessage, 'id'>) => void;
  /** Domains whose ICANN registrant email is not yet verified (drives verification banners). */
  pendingVerifications: PendingRegistrantVerification[];
  refreshVerifications: () => Promise<void>;
}

export const PortalContext = createContext<PortalContextValue | null>(null);

export function usePortal(): PortalContextValue {
  const ctx = useContext(PortalContext);
  if (!ctx) throw new Error('usePortal must be used inside PortalShell');
  return ctx;
}

type HeaderMenu = 'notifications' | 'ecosystem' | 'profile' | null;

let cachedPortalUser: AuthUser | null = null;
let cachedPortalNotifications: NotificationDto[] = [];
let lastPortalSyncAt = 0;
const PORTAL_SYNC_TTL_MS = 60_000;
const CUSTOMER_ONLY_PREFIXES = [
  '/overview',
  '/dashboard',
  '/domains',
  '/cart',
  '/checkout',
  '/transfers',
  '/renewals',
  '/dns-security',
  '/bulk',
  '/connections',
  '/billing',
  '/support',
];

function isCustomerOnlyRoute(pathname: string): boolean {
  return CUSTOMER_ONLY_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function isValidPortalUser(session: AuthUser | null): session is AuthUser {
  return Boolean(session && session.emailVerified && session.onboardingCompleted);
}

function getInitials(user: AuthUser): string {
  const source = user.displayName?.trim() || user.email;
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function SearchSync({ onChange }: { onChange: (search: string) => void }) {
  const searchParams = useSearchParams();
  useEffect(() => {
    const qs = searchParams.toString();
    onChange(qs ? `?${qs}` : '');
  }, [searchParams, onChange]);
  return null;
}

export function PortalShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<AuthUser | null>(() => cachedPortalUser);
  const [checked, setChecked] = useState(() => isValidPortalUser(cachedPortalUser));

  const [notifications, setNotifications] = useState<NotificationDto[]>(
    () => cachedPortalNotifications,
  );
  const [currentSearch, setCurrentSearch] = useState('');
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(new Set());
  const [cartCount, setCartCount] = useState(0);
  const [sidebarHovered, setSidebarHovered] = useState(false);

  useEffect(() => {
    setCartCount(getCartItems().length);
    return subscribeCart(() => setCartCount(getCartItems().length));
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncSearch = () => setCurrentSearch(window.location.search);
    syncSearch();
    window.addEventListener('popstate', syncSearch);
    return () => window.removeEventListener('popstate', syncSearch);
  }, [pathname]);
  const [sidebarPinned, setSidebarPinned] = useState(false);
  const sidebarExpanded = sidebarPinned || sidebarHovered;
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [openHeaderMenu, setOpenHeaderMenu] = useState<HeaderMenu>(null);
  // Hardware / browser Back closes the mobile drawer or an open header menu instead of leaving the page.
  useBackClose(mobileMenuOpen, () => setMobileMenuOpen(false), 'portal-drawer');
  useBackClose(openHeaderMenu !== null, () => setOpenHeaderMenu(null), 'portal-menu');
  const [globalSearch, setGlobalSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [customerHits, setCustomerHits] = useState<Array<{ userId: string; name: string; email: string; customerId?: string }>>([]);
  const [searchActiveIdx, setSearchActiveIdx] = useState(0);
  const [cachedDomains, setCachedDomains] = useState<ManagedDomainDto[] | null>(null);
  const searchBoxRef = useRef<HTMLFormElement>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback(
    (toast: Omit<ToastMessage, 'id'>) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-4), { id, ...toast }]);
      const duration = toast.type === 'error' ? 6000 : 4000;
      const timer = setTimeout(() => {
        toastTimersRef.current.delete(id);
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, duration);
      toastTimersRef.current.set(id, timer);
    },
    [],
  );

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
    };
  }, []);
  const headerMenuRef = useRef<HTMLDivElement>(null);
  const globalSearchRef = useRef<HTMLInputElement>(null);

  const refreshNotifications = useCallback(async () => {
    try {
      const items = await listNotifications();
      cachedPortalNotifications = items;
      setNotifications(items);
    } catch {
      // Keep UI responsive; pages surface session/API errors when needed.
    }
  }, []);

  const [pendingVerifications, setPendingVerifications] = useState<PendingRegistrantVerification[]>([]);
  const refreshVerifications = useCallback(async () => {
    try {
      setPendingVerifications(await listPendingRegistrantVerifications());
    } catch {
      // Best-effort; the per-domain page still shows its own status.
    }
  }, []);

  // Any link to the Website Builder editor opens the builder's own window, never this one.
  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a');
      if (!a || a.target === '_blank') return;
      const href = a.getAttribute('href');
      if (href && href.startsWith('/') && isBuilderHref(href)) {
        e.preventDefault();
        e.stopPropagation();
        openBuilderWindow(href);
      }
    }
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);

  const refreshUser = useCallback(async () => {
    // Called after the user changed something (2FA, profile...): never answer from the 15s session cache.
    authAdapter.invalidateSessionCache();
    const session = await authAdapter.getSession();
    if (isValidPortalUser(session)) {
      cachedPortalUser = session;
      setUser(session);
    } else {
      cachedPortalUser = null;
    }
  }, []);

  useEffect(() => {
    let active = true;
    const isFresh =
      isValidPortalUser(cachedPortalUser) &&
      Date.now() - lastPortalSyncAt < PORTAL_SYNC_TTL_MS;
    if (isFresh) {
      return;
    }
    void authAdapter.getSession().then((session) => {
      if (!active) return;
      if (!session || !session.emailVerified) {
        cachedPortalUser = null;
        cachedPortalNotifications = [];
        lastPortalSyncAt = 0;
        router.replace(pathname.startsWith('/admin') ? '/admin/signin' : '/login');
        return;
      }
      if (!session.onboardingCompleted) {
        cachedPortalUser = null;
        lastPortalSyncAt = 0;
        router.replace('/onboarding');
        return;
      }
      cachedPortalUser = session;
      lastPortalSyncAt = Date.now();
      setUser(session);
      setChecked(true);
      try {
        const stored = window.localStorage.getItem(
          `zoiko_dismissed_notifications_${session.userId}`,
        );
        if (stored) {
          const parsed = JSON.parse(stored) as unknown;
          if (Array.isArray(parsed)) {
            setDismissedIds(new Set(parsed.filter((id): id is string => typeof id === 'string')));
          }
        }
      } catch {
        // Ignore storage errors
      }
      void refreshNotifications();
      void refreshVerifications();
    });
    return () => {
      active = false;
    };
  }, [router, refreshNotifications, refreshVerifications]);

  useEffect(() => {
    if (user?.role === 'admin' && isCustomerOnlyRoute(pathname)) {
      router.replace('/admin');
    }
  }, [user, pathname, router]);

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        globalSearchRef.current?.focus();
        setSearchOpen(true);
      }
    }
    document.addEventListener('keydown', handleShortcut);
    return () => document.removeEventListener('keydown', handleShortcut);
  }, []);

  useEffect(() => {
    if (!searchOpen) return;
    function handlePointerDown(event: MouseEvent) {
      if (searchBoxRef.current && !searchBoxRef.current.contains(event.target as Node)) {
        setSearchOpen(false);
      }
    }
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [searchOpen]);

  useEffect(() => {
    if (!openHeaderMenu) return;
    function handlePointerDown(event: MouseEvent) {
      if (headerMenuRef.current && !headerMenuRef.current.contains(event.target as Node)) {
        setOpenHeaderMenu(null);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpenHeaderMenu(null);
    }
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openHeaderMenu]);

  const visibleNotifications = useMemo(
    () => notifications.filter((n) => !dismissedIds.has(n.notificationId)),
    [notifications, dismissedIds],
  );

  const unreadCount = useMemo(
    () => visibleNotifications.filter((n) => !n.readAt).length,
    [visibleNotifications],
  );

  // Stable context value so consumers of usePortal() don't re-render on every PortalShell render.
  const portalValue = useMemo(
    () => ({
      // Non-null by the time the Provider renders (an earlier guard returns when user is null).
      user: user!,
      notifications: visibleNotifications,
      unreadCount,
      refreshNotifications,
      refreshUser,
      notify,
      pendingVerifications,
      refreshVerifications,
    }),
    [
      user,
      visibleNotifications,
      unreadCount,
      refreshNotifications,
      refreshUser,
      notify,
      pendingVerifications,
      refreshVerifications,
    ],
  );

  function handleDismissAll() {
    setDismissedIds((prev) => {
      const next = new Set(prev);
      for (const n of visibleNotifications) {
        next.add(n.notificationId);
      }
      if (user) {
        try {
          window.localStorage.setItem(
            `zoiko_dismissed_notifications_${user.userId}`,
            JSON.stringify(Array.from(next)),
          );
        } catch {
          // Ignore storage errors
        }
      }
      return next;
    });
    void markAllNotificationsRead().catch(() => undefined);
    setNotifications((prev) =>
      prev.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })),
    );
    setOpenHeaderMenu(null);
  }

  function handleDismissNotification(
    e: React.MouseEvent,
    notificationId: string,
  ) {
    e.stopPropagation();
    setDismissedIds((prev) => {
      const next = new Set(prev);
      next.add(notificationId);
      if (user) {
        try {
          window.localStorage.setItem(
            `zoiko_dismissed_notifications_${user.userId}`,
            JSON.stringify(Array.from(next)),
          );
        } catch {
          // Ignore storage errors
        }
      }
      return next;
    });
    void markNotificationRead(notificationId).catch(() => undefined);
    setNotifications((prev) =>
      prev.map((n) =>
        n.notificationId === notificationId
          ? { ...n, readAt: n.readAt ?? new Date().toISOString() }
          : n,
      ),
    );
  }

  async function handleSignOut() {
    cachedPortalUser = null;
    cachedPortalNotifications = [];
    lastPortalSyncAt = 0;
    await authAdapter.signOut();
    router.push(pathname.startsWith('/admin') ? '/admin/signin' : '/login');
  }

  async function handleMarkAllRead() {
    await markAllNotificationsRead();
    await refreshNotifications();
  }

  async function handleNotificationClick(item: NotificationDto) {
    if (!item.readAt) {
      await markNotificationRead(item.notificationId).catch(() => undefined);
      void refreshNotifications();
    }
    setOpenHeaderMenu(null);
    router.push(item.targetRoute || '/notifications');
  }

  const adminUser = user?.role === 'admin';
  useEffect(() => {
    const q = globalSearch.trim();
    if (!adminUser || q.length < 2) {
      setCustomerHits([]);
      return;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      void searchAdminCustomers(q)
        .then((list) => {
          if (cancelled) return;
          setCustomerHits(
            list.slice(0, 4).map((c) => ({
              userId: c.userId,
              name: c.displayName || `${c.firstName ?? ''} ${c.lastName ?? ''}`.trim() || c.email,
              email: c.email,
              customerId: c.customerId,
            })),
          );
        })
        .catch(() => !cancelled && setCustomerHits([]));
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [globalSearch, adminUser]);

  if (!checked || !user) {
    return <Loader fullScreen />;
  }

  if (user.role === 'admin' && isCustomerOnlyRoute(pathname)) {
    return <Loader fullScreen />;
  }

  const isAdmin = user.role === 'admin';
  const initials = getInitials(user);

  const allNavSections: Array<{
    title: string;
    items: Array<{
      href: string;
      label: string;
      icon: React.ReactNode;
      matchPrefix?: boolean;
      newWindow?: boolean;
      badge?: number;
      children?: Array<{ href: string; label: string }>;
    }>;
  }> = isAdmin
    ? [
        {
          title: 'ADMINISTRATION',
          items: [
            {
              href: '/admin?tab=overview',
              label: 'Overview & Registrar',
              icon: <Home className="h-[17px] w-[17px]" strokeWidth={1.75} />,
            },
            {
              href: '/admin?tab=customer-lookup',
              label: 'Customer Lookup',
              icon: <Search className="h-[17px] w-[17px]" strokeWidth={1.75} />,
            },
            {
              href: '/admin?tab=reports',
              label: 'Reports & Revenue',
              icon: <BarChart3 className="h-[17px] w-[17px]" strokeWidth={1.75} />,
            },
            {
              href: '/admin?tab=pricing',
              label: 'Pricing & Commissions',
              icon: <Percent className="h-[17px] w-[17px]" strokeWidth={1.75} />,
            },
            {
              href: '/admin?tab=coupons',
              label: 'Coupons',
              icon: <Tag className="h-[17px] w-[17px]" strokeWidth={1.75} />,
            },
            {
              href: '/admin?tab=intro',
              label: 'Intro Offers',
              icon: <Layers className="h-[17px] w-[17px]" strokeWidth={1.75} />,
            },
          ],
        },
        {
          title: 'OPERATIONS',
          items: [
            {
              href: '/admin?tab=orders',
              label: 'Orders & Payments',
              icon: <Receipt className="h-[17px] w-[17px]" strokeWidth={1.75} />,
            },
            {
              href: '/admin?tab=transfers',
              label: 'Transfers',
              icon: <ArrowLeftRight className="h-[17px] w-[17px]" strokeWidth={1.75} />,
            },
            {
              href: '/admin?tab=icann',
              label: 'ICANN & Holds',
              icon: <ShieldAlert className="h-[17px] w-[17px]" strokeWidth={1.75} />,
            },
            {
              href: '/admin?tab=mail-domains',
              label: 'Own Email Domains',
              icon: <Mail className="h-[17px] w-[17px]" strokeWidth={1.75} />,
            },
            {
              href: '/admin?tab=mail-plans',
              label: 'Email Plans',
              icon: <Inbox className="h-[17px] w-[17px]" strokeWidth={1.75} />,
            },
            {
              href: '/admin?tab=directory',
              label: 'Customers & Domains',
              icon: <Users className="h-[17px] w-[17px]" strokeWidth={1.75} />,
            },
            {
              href: '/admin?tab=reconciliation',
              label: 'Reconciliation',
              icon: <Scale className="h-[17px] w-[17px]" strokeWidth={1.75} />,
            },
            {
              href: '/admin?tab=tickets',
              label: 'Support Tickets',
              icon: <Headphones className="h-[17px] w-[17px]" strokeWidth={1.75} />,
            },
            {
              href: '/admin?tab=abuse',
              label: 'Abuse Reports',
              icon: <ShieldAlert className="h-[17px] w-[17px]" strokeWidth={1.75} />,
            },
            {
              href: '/admin?tab=ticker',
              label: 'Site Ticker',
              icon: <Megaphone className="h-[17px] w-[17px]" strokeWidth={1.75} />,
            },
            {
              href: '/admin?tab=audit',
              label: 'Audit Log',
              icon: <FileText className="h-[17px] w-[17px]" strokeWidth={1.75} />,
            },
          ],
        },
        {
          title: 'SYSTEM & ACCOUNT',
          items: [
            {
              href: '/admin?tab=monitoring',
              label: 'Monitoring & Alerts',
              icon: <AlertCircle className="h-[17px] w-[17px]" strokeWidth={1.75} />,
            },
            {
              href: '/admin?tab=admins',
              label: 'Admin Roles',
              icon: <Users className="h-[17px] w-[17px]" strokeWidth={1.75} />,
            },
            {
              href: '/status',
              label: 'Service Status',
              icon: <Activity className="h-[17px] w-[17px]" strokeWidth={1.75} />,
            },
            {
              href: '/account',
              label: 'Account & Security',
              icon: <ShieldCheck className="h-[17px] w-[17px]" strokeWidth={1.75} />,
            },
          ],
        },
      ]
    : [
    {
      title: 'WORKSPACE',
      items: [
        {
          href: '/overview',
          label: 'Overview',
          icon: <Home className="h-[17px] w-[17px]" strokeWidth={1.75} />,
        },
      ],
    },
    {
      title: 'DOMAIN MANAGEMENT',
      items: [
        {
          href: '/domains',
          label: 'My Domains',
          icon: <Globe className="h-[17px] w-[17px]" strokeWidth={1.75} />,
          matchPrefix: true,
          children: [
            { href: '/domains', label: 'All Domains' },
            { href: '/account', label: 'Contacts & Verification' },
          ],
        },
        {
          href: '/renewals',
          label: 'Renewals & Recovery',
          icon: <RotateCw className="h-[17px] w-[17px]" strokeWidth={1.75} />,
          children: [
            { href: '/renewals', label: 'Upcoming Renewals' },
            { href: '/renewals?tab=expired', label: 'Expired Domains' },
            { href: '/renewals?tab=auto', label: 'Auto-Renewal' },
            { href: '/renewals?tab=history', label: 'Renewal History' },
          ],
        },
        {
          href: '/transfers',
          label: 'Transfers',
          icon: <ArrowLeftRight className="h-[17px] w-[17px]" strokeWidth={1.75} />,
          matchPrefix: true,
          children: [
            { href: '/transfers', label: 'Transfer to Zoiko' },
            { href: '/transfers?tab=outbound', label: 'Transfer from Zoiko' },
            { href: '/transfers?tab=status', label: 'Transfer Status' },
          ],
        },
        {
          href: '/dns-security',
          label: 'DNS & Security',
          icon: <Shield className="h-[17px] w-[17px]" strokeWidth={1.75} />,
          matchPrefix: true,
          children: [
            { href: '/dns-security', label: 'DNS Records' },
            { href: '/dns-security?section=nameservers', label: 'Nameservers' },
            { href: '/dns-security?section=dnssec', label: 'DNSSEC' },
          ],
        },
        {
          href: '/bulk',
          label: 'Bulk Tools',
          icon: <Layers className="h-[17px] w-[17px]" strokeWidth={1.75} />,
          matchPrefix: true,
          children: [
            { href: '/bulk', label: 'Bulk Search' },
            { href: '/bulk?tab=register', label: 'Bulk Registration' },
            { href: '/bulk?tab=transfer', label: 'Bulk Transfer' },
            { href: '/bulk?tab=dns', label: 'Bulk DNS' },
            { href: '/bulk?tab=history', label: 'Bulk History' },
          ],
        },
        {
          href: '/email',
          label: 'Email',
          icon: <Mail className="h-[17px] w-[17px]" strokeWidth={1.75} />,
          matchPrefix: true,
          children: [
            { href: '/email', label: 'Overview' },
            { href: '/email?tab=domains', label: 'Email Domains' },
            { href: '/email?tab=users', label: 'All Mailboxes' },
            { href: '/email?tab=billing', label: 'Plan & Billing' },
            // Standalone Zoiko Mail product (local: set NEXT_PUBLIC_WEBMAIL_URL; prod: mail.zoikodomains.com).
            { href: process.env.NEXT_PUBLIC_WEBMAIL_URL || 'https://mail.zoikodomains.com', label: 'Open Webmail' },
          ],
        },
        {
          href: '/connections',
          label: 'Connections',
          icon: <Link2 className="h-[17px] w-[17px]" strokeWidth={1.75} />,
          matchPrefix: true,
          children: [
            { href: '/connections', label: 'Connect a Website' },
            { href: '/connections?tab=email', label: 'Use Another Email Provider' },
            { href: '/connections?tab=domain-forwarding', label: 'Domain Forwarding' },
            { href: '/connections?tab=email-forwarding', label: 'Email Forwarding' },
          ],
        },
        {
          href: '/website-builder',
          label: 'Website Builder',
          icon: <Sparkles className="h-[17px] w-[17px]" strokeWidth={1.75} />,
          matchPrefix: true,
          newWindow: true,
        },
      ],
    },
    {
      title: 'ACCOUNT & BILLING',
      items: [
        {
          href: '/billing/orders',
          label: 'Billing & Orders',
          icon: <Receipt className="h-[17px] w-[17px]" strokeWidth={1.75} />,
          matchPrefix: true,
          children: [
            { href: '/billing/orders', label: 'Orders & Invoices' },
            { href: '/billing/orders?tab=payment-methods', label: 'Payment Methods' },
            { href: '/billing/orders?tab=tax-details', label: 'Billing & Tax Details' },
            { href: '/billing/orders?tab=refunds', label: 'Refunds & Credits' },
            { href: '/account', label: 'Account Settings' },
          ],
        },
      ],
    },
    {
      title: 'SUPPORT',
      items: [
        {
          href: '/support',
          label: 'Help & Support',
          icon: <Headphones className="h-[17px] w-[17px]" strokeWidth={1.75} />,
          matchPrefix: true,
          children: [
            { href: '/support', label: 'Help Center' },
            { href: '/support?tab=contact', label: 'Contact Support' },
            { href: '/support?tab=requests', label: 'My Support Requests' },
            { href: '/support?tab=abuse', label: 'Report Abuse' },
          ],
        },
        {
          href: '/status',
          label: 'Service Status',
          icon: <Activity className="h-[17px] w-[17px]" strokeWidth={1.75} />,
        },
      ],
    },
  ];

  // Each admin only sees the sections their role allows (the backend enforces the same rules).
  const navSections = isAdmin
    ? allNavSections.map((sec) => ({
        ...sec,
        items: sec.items.filter((i) => {
          const m = /^\/admin\?tab=([\w-]+)/.exec(i.href);
          return !m || adminCanOpenTab(user, m[1]!);
        }),
      }))
    : allNavSections;

  const searchableItems: Array<{ href: string; label: string; group: string; keywords: string }> = [];
  for (const section of navSections) {
    for (const item of section.items) {
      searchableItems.push({
        href: item.href,
        label: item.label,
        group: section.title,
        keywords: `${section.title} ${item.label} ${item.href}`.toLowerCase(),
      });
      if (item.children) {
        for (const child of item.children) {
          searchableItems.push({
            href: child.href,
            label: child.label,
            group: item.label,
            keywords: `${section.title} ${item.label} ${child.label} ${child.href}`.toLowerCase(),
          });
        }
      }
    }
  }
  if (!isAdmin) {
    searchableItems.push(
      { href: '/docs', label: 'Documentation & Guides', group: 'SUPPORT', keywords: 'docs guide help faq documentation' },
      { href: '/cart', label: 'Shopping Cart', group: 'ACCOUNT & BILLING', keywords: 'cart checkout basket' },
      { href: '/notifications', label: 'Notifications', group: 'ACCOUNT & BILLING', keywords: 'notifications alerts bell' },
    );
  } else {
    searchableItems.push(
      { href: '/notifications', label: 'Notifications', group: 'SYSTEM & ACCOUNT', keywords: 'notifications alerts' },
    );
  }

  const searchQueryLower = globalSearch.trim().toLowerCase();
  const searchSuggestions: Array<{ href: string; label: string; meta: string }> = [];
  if (isAdmin && searchQueryLower) {
    for (const h of customerHits) {
      searchSuggestions.push({
        href: `/admin?tab=customer-lookup&customer=${encodeURIComponent(h.userId)}`,
        label: `${h.name} · ${h.email}`,
        meta: h.customerId ? `CUSTOMER ${h.customerId}` : 'CUSTOMER',
      });
    }
  }
  if (!isAdmin && cachedDomains && searchQueryLower) {
    for (const d of cachedDomains) {
      if (d.nameULabel.toLowerCase().includes(searchQueryLower)) {
        searchSuggestions.push({
          href: `/domains/${d.domainId}`,
          label: d.nameULabel,
          meta: 'Your domain',
        });
      }
    }
  }
  const pageMatches = searchQueryLower
    ? searchableItems.filter((item) => item.keywords.includes(searchQueryLower))
    : searchableItems.slice(0, 6);
  const seenHrefs = new Set<string>(searchSuggestions.map((o) => o.href));
  for (const p of pageMatches) {
    if (seenHrefs.has(p.href)) continue;
    seenHrefs.add(p.href);
    searchSuggestions.push({ href: p.href, label: p.label, meta: p.group });
    if (searchSuggestions.length >= 10) break;
  }
  if (searchQueryLower) {
    if (isAdmin) {
      searchSuggestions.push({
        href: `/admin?tab=directory&q=${encodeURIComponent(globalSearch.trim())}`,
        label: `Search customers & domains for "${globalSearch.trim()}"`,
        meta: 'ADMIN DIRECTORY',
      });
    } else {
      searchSuggestions.push({
        href: `/domains/search?q=${encodeURIComponent(globalSearch.trim())}`,
        label: `Search domain availability for "${globalSearch.trim()}"`,
        meta: 'DOMAIN SEARCH',
      });
    }
  }

  function navigateSearchTarget(href: string) {
    setSearchOpen(false);
    if (isAdmin && href.startsWith('/admin?tab=')) {
      const [, q = ''] = href.split('?');
      const params = new URLSearchParams(q);
      const tabId = params.get('tab') ?? 'overview';
      const searchQ = params.get('q') ?? '';
      setCurrentSearch(q ? `?${q}` : '');
      window.dispatchEvent(
        new CustomEvent('zoiko-admin-tab', { detail: { tab: tabId, q: searchQ } }),
      );
    }
    if (isBuilderHref(href)) {
      openBuilderWindow(href);
      return;
    }
    router.push(href);
  }

  function handleGlobalSearchFocus() {
    setSearchOpen(true);
    setSearchActiveIdx(0);
    if (!isAdmin && cachedDomains === null) {
      void listManagedDomains()
        .then((list) => setCachedDomains(list))
        .catch(() => setCachedDomains([]));
    }
  }

  function handleGlobalSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const chosen = searchSuggestions[searchActiveIdx] ?? searchSuggestions[0];
    if (chosen) {
      navigateSearchTarget(chosen.href);
      return;
    }
    const cleaned = globalSearch.trim();
    if (isAdmin) {
      navigateSearchTarget(
        cleaned ? `/admin?tab=directory&q=${encodeURIComponent(cleaned)}` : '/admin?tab=directory',
      );
      return;
    }
    navigateSearchTarget(
      cleaned ? `/domains/search?q=${encodeURIComponent(cleaned)}` : '/domains/search',
    );
  }

  // A domain's pages live under /domains/<id>/..., but each tab belongs to a different area of
  // the menu: DNS pages light up "DNS & Security", the Email tab "Email", the rest "Domains".
  const domainTab = /^\/domains\/(?!search(?:\/|$))[^/]+(?:\/([^/]+))?/.exec(pathname)?.[1] ?? null;
  const domainId = /^\/domains\/(?!search(?:\/|$))([^/]+)/.exec(pathname)?.[1] ?? null;
  const onDomainPage = domainId !== null;
  const DNS_TABS = ['dns', 'nameservers', 'dnssec', 'history'];
  const domainArea = !onDomainPage
    ? null
    : domainTab && DNS_TABS.includes(domainTab)
      ? '/dns-security'
      : domainTab === 'email'
        ? '/email'
        : '/domains';
  /** Menu sub-item that matches the open domain tab (e.g. "Nameservers"). */
  const DOMAIN_CHILD: Record<string, string> = {
    '/dns-security': 'dns',
    '/dns-security?section=nameservers': 'nameservers',
    '/dns-security?section=dnssec': 'dnssec',
    '/email?tab=domains': 'email',
  };

  function isNavActive(href: string, matchPrefix = false) {
    const [cleanHref, query = ''] = href.split('#')[0]!.split('?');
    const base = cleanHref ?? href;
    if (domainArea) return base === domainArea;
    if (base === '/admin' && query) {
      return (
        pathname === '/admin' &&
        (currentSearch === `?${query}` || (query === 'tab=overview' && !currentSearch))
      );
    }
    if (base === '/domains' && pathname === '/domains/search') return false;
    if (pathname === base) return true;
    if (matchPrefix && pathname.startsWith(`${base}/`)) return true;
    return false;
  }

  function toggleGroup(label: string) {
    setOpenGroups((prev) => ({ ...prev, [label]: !prev[label] }));
  }

  function renderSidebarContent(forceExpanded = false) {
    if (!user) return null;
    const expanded = forceExpanded || sidebarExpanded;

    return (
      <div className="flex h-full flex-col justify-between">
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Top white logo header bar matching topbar height (seamless with navbar) */}
          <div className="flex h-14 shrink-0 items-center overflow-hidden border-b border-[#e5e5e5] bg-white px-[18px]">
            <Link
              href={isAdmin ? '/admin' : '/overview'}
              onClick={() => setMobileMenuOpen(false)}
              className="flex items-center focus:outline-none"
            >
              <img
                src="/brand/PNG/zoikodomains-icon-png.png"
                alt="Zoiko Domains"
                className={`h-8 w-8 shrink-0 rounded-[7px] object-contain ${
                  expanded ? 'hidden' : 'block'
                }`}
              />
              <span className={expanded ? 'block' : 'hidden'}>
                <BrandMark size="sm" tone="light" />
              </span>
            </Link>
          </div>

          <div className="scrollbar-none flex-1 space-y-4 overflow-x-hidden overflow-y-auto px-3 pt-3">
            {isAdmin ? (
              <Link
                href="/admin?tab=overview"
                aria-label="Admin Console"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setCurrentSearch('?tab=overview');
                  window.dispatchEvent(new CustomEvent('zoiko-admin-tab', { detail: 'overview' }));
                }}
                className={`flex h-10 items-center justify-center rounded-[8px] bg-[#D8EC36] text-[13.5px] font-semibold text-[#181a15] shadow-[0_1px_2px_rgba(0,0,0,0.2)] hover:bg-[#cbe028] ${
                  expanded ? 'w-full gap-2 px-3' : 'mx-auto w-10 px-0'
                }`}
              >
                <ShieldCheck className="h-4 w-4 shrink-0" strokeWidth={2.25} />
                {expanded && <span className="whitespace-nowrap">Admin Console</span>}
              </Link>
            ) : (
              <Link
                href="/domains/search"
                aria-label="Find a Domain"
                onClick={() => setMobileMenuOpen(false)}
                className={`flex h-10 items-center justify-center rounded-[8px] bg-[#D8EC36] text-[13.5px] font-semibold text-[#181a15] shadow-[0_1px_2px_rgba(0,0,0,0.2)] hover:bg-[#cbe028] ${
                  expanded ? 'w-full gap-2 px-3' : 'mx-auto w-10 px-0'
                }`}
              >
                <Plus className="h-4 w-4 shrink-0" strokeWidth={2.25} />
                {expanded && <span className="whitespace-nowrap">Find a Domain</span>}
              </Link>
            )}

            <nav aria-label="Primary navigation" className="space-y-3">
              {navSections.map((section) => (
                <div key={section.title}>
                  {expanded && (
                    <div className="mb-1.5 whitespace-nowrap px-2.5 text-[10.5px] font-semibold tracking-[0.06em] text-[#7a8072]">
                      {section.title}
                    </div>
                  )}
                  <div className="space-y-0.5">
                    {section.items.map((item) => {
                      const active = isNavActive(item.href, item.matchPrefix);
                      const hasChildren = Boolean(item.children && item.children.length > 0);
                      const isGroupOpen =
                        expanded && hasChildren && (openGroups[item.label] ?? active);

                      if (hasChildren && expanded) {
                        return (
                          <div key={item.label}>
                            <button
                              type="button"
                              aria-expanded={isGroupOpen}
                              onClick={() => toggleGroup(item.label)}
                              className={`flex h-9 w-full items-center justify-between rounded-[8px] px-2.5 text-[13px] font-medium cursor-pointer ${
                                active
                                  ? 'bg-[#D8EC36]/15 text-[#D8EC36]'
                                  : 'text-[#c8cdc2] hover:bg-white/[0.06] hover:text-white'
                              }`}
                            >
                              <span className="flex min-w-0 items-center">
                                <span
                                  className={`shrink-0 ${
                                    active ? 'text-[#D8EC36]' : 'text-[#9ca394]'
                                  }`}
                                >
                                  {item.icon}
                                </span>
                                <span className="ml-2.5 truncate">{item.label}</span>
                              </span>
                              <ChevronDown
                                className={`h-3.5 w-3.5 shrink-0 ${
                                  isGroupOpen ? 'rotate-180' : ''
                                } ${active ? 'text-[#D8EC36]' : 'text-[#7a8072]'}`}
                                strokeWidth={2}
                              />
                            </button>

                            {isGroupOpen && (
                              <div className="mt-0.5 space-y-0.5 pl-4">
                                {item.children!.map((child) => {
                                  const [childBasePath, childQuery = ''] = child.href.split('#')[0]!.split('?');
                                  const childBase = childBasePath ?? child.href;
                                  const childActive = domainArea
                                    ? DOMAIN_CHILD[child.href] !== undefined && DOMAIN_CHILD[child.href] === domainTab
                                    : childQuery
                                      ? pathname === childBase && currentSearch === `?${childQuery}`
                                      : pathname === childBase && !currentSearch && !child.href.includes('#');
                                  return (
                                    <Link
                                      key={child.href}
                                      href={
                                        // Inside a domain, DNS menu items open that domain's page directly.
                                        domainId && child.href.startsWith('/dns-security') && DOMAIN_CHILD[child.href]
                                          ? `/domains/${domainId}${DOMAIN_CHILD[child.href] === 'dns' ? '/dns' : `/${DOMAIN_CHILD[child.href]}`}`
                                          : child.href
                                      }
                                      onClick={() => {
                                        setMobileMenuOpen(false);
                                        setCurrentSearch(childQuery ? `?${childQuery}` : '');
                                      }}
                                      className={`block rounded-r-[6px] border-l-2 py-1.5 pl-4 pr-2 text-[12.5px] transition-colors ${
                                        childActive
                                          ? 'border-[#D8EC36] bg-white/[0.04] font-semibold text-white'
                                          : 'border-white/10 text-[#9ca394] hover:border-white/30 hover:text-white'
                                      }`}
                                    >
                                      {child.label}
                                    </Link>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      }

                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          {...(item.newWindow ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                          aria-label={item.newWindow ? `${item.label} (opens in a new window)` : item.label}
                          aria-current={active ? 'page' : undefined}
                          onClick={() => {
                            setMobileMenuOpen(false);
                            const [, q = ''] = item.href.split('?');
                            if (item.href.startsWith('/admin?tab=')) {
                              const tabId = new URLSearchParams(q).get('tab');
                              setCurrentSearch(q ? `?${q}` : '');
                              if (tabId) {
                                window.dispatchEvent(new CustomEvent('zoiko-admin-tab', { detail: tabId }));
                              }
                            }
                          }}
                          className={`relative flex h-9 items-center rounded-[8px] px-2.5 text-[13px] font-medium ${
                            expanded ? 'justify-between' : 'justify-center'
                          } ${
                            active
                              ? 'bg-[#D8EC36]/20 text-white ring-1 ring-[#D8EC36]/30'
                              : 'text-[#c8cdc2] hover:bg-white/[0.06] hover:text-white'
                          }`}
                        >
                          <span className="flex min-w-0 items-center">
                            <span className={`shrink-0 ${active ? 'text-[#D8EC36]' : 'text-[#9ca394]'}`}>
                              {item.icon}
                            </span>
                            {expanded && (
                              <span className="ml-2.5 whitespace-nowrap">{item.label}</span>
                            )}
                          </span>
                          {item.badge !== undefined && expanded && (
                            <span className="rounded-full bg-[#D8EC36] px-1.5 py-0.5 font-[family-name:var(--font-mono)] text-[10.5px] font-semibold tabular-nums text-[#181a15]">
                              {item.badge > 9 ? '9+' : item.badge}
                            </span>
                          )}
                          {item.badge !== undefined && !expanded && (
                            <span
                              aria-hidden="true"
                              className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#D8EC36]"
                            />
                          )}
                        </Link>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>
          </div>
        </div>

        <div className="mt-4 space-y-2 px-3 pb-4">
          {!forceExpanded && (
            <button
              type="button"
              onClick={() => setSidebarPinned((v) => !v)}
              aria-label={sidebarPinned ? 'Auto-collapse sidebar' : 'Keep sidebar expanded'}
              className={`flex h-8 w-full items-center rounded-[8px] px-2.5 text-[12px] font-medium text-[#9ca394] transition-colors hover:bg-white/[0.06] hover:text-white cursor-pointer ${
                expanded ? 'justify-start gap-2.5' : 'justify-center'
              }`}
            >
              {sidebarPinned ? (
                <ChevronsLeft className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              ) : (
                <ChevronsRight className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              )}
              <span className={expanded ? 'whitespace-nowrap' : 'hidden'}>
                {sidebarPinned ? 'Auto-collapse' : 'Keep open'}
              </span>
            </button>
          )}

          <Link
            href="/account"
            onClick={() => setMobileMenuOpen(false)}
            className={`flex items-center rounded-[10px] border border-white/10 bg-white/[0.05] hover:border-white/20 hover:bg-white/[0.08] ${
              expanded ? 'gap-2.5 p-2.5' : 'justify-center p-1.5'
            }`}
          >
            <UserAvatar
              userId={user.userId}
              initials={initials}
              className="h-8 w-8 text-[12px]"
              fallbackBgClass="bg-[#D8EC36] text-[#181a15]"
            />
            {expanded && (
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px] font-semibold text-white">
                  {user.displayName}
                </div>
                <div className="truncate font-[family-name:var(--font-mono)] text-[11px] text-[#9ca394]">
                  {user.email}
                </div>
              </div>
            )}
            {expanded && (
              <ChevronRight className="h-4 w-4 shrink-0 text-[#9ca394]" strokeWidth={1.75} />
            )}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <PortalContext.Provider value={portalValue}>
      <Suspense fallback={null}>
        <SearchSync onChange={setCurrentSearch} />
      </Suspense>
      <div className="flex min-h-screen bg-[#f4f5f4] text-[#171717]">
        {/* Desktop left sidebar: dark graphite, sticky to viewport, lightweight width transition */}
        <aside
          onMouseEnter={() => setSidebarHovered(true)}
          onMouseLeave={() => setSidebarHovered(false)}
          className={`sticky top-0 hidden h-screen shrink-0 flex-col justify-between overflow-hidden bg-[#121212] transition-[width] duration-150 ease-out lg:flex ${
            sidebarExpanded ? 'w-[236px]' : 'w-[68px]'
          }`}
        >
          {renderSidebarContent(false)}
        </aside>

        {/* Mobile drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true">
            <div
              className="fixed inset-0 bg-black/40"
              onClick={() => setMobileMenuOpen(false)}
            />
            <aside className="relative z-10 flex h-full w-[252px] max-w-[85vw] flex-col justify-between overflow-y-auto bg-[#121212] shadow-xl">
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
                className="absolute right-3 top-3.5 z-10 rounded-[6px] p-1 text-[#9ca394] hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
              {renderSidebarContent(true)}
            </aside>
          </div>
        )}

        {/* Right shell: topbar + main workspace */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 shrink-0 border-b border-[#e5e5e5] bg-white px-3 sm:px-6">
            <div className="flex h-14 w-full items-center justify-between gap-2 sm:gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
              <button
                type="button"
                aria-label="Open navigation menu"
                onClick={() => setMobileMenuOpen(true)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] text-[#525252] hover:bg-[#f4f4f5] hover:text-[#171717] lg:hidden cursor-pointer"
              >
                <Menu className="h-5 w-5" strokeWidth={1.75} />
              </button>

              <form ref={searchBoxRef} onSubmit={handleGlobalSearchSubmit} className="relative w-full max-w-[620px]">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#737373]"
                  strokeWidth={1.75}
                />
                <input
                  ref={globalSearchRef}
                  type="text"
                  value={globalSearch}
                  onFocus={handleGlobalSearchFocus}
                  onChange={(e) => {
                    setGlobalSearch(e.target.value);
                    setSearchOpen(true);
                    setSearchActiveIdx(0);
                  }}
                  onKeyDown={(e) => {
                    if (!searchOpen) return;
                    if (e.key === 'Escape') {
                      setSearchOpen(false);
                    } else if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setSearchActiveIdx((i) =>
                        searchSuggestions.length > 0 ? (i + 1) % searchSuggestions.length : 0,
                      );
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setSearchActiveIdx((i) =>
                        searchSuggestions.length > 0
                          ? (i - 1 + searchSuggestions.length) % searchSuggestions.length
                          : 0,
                      );
                    }
                  }}
                  placeholder={
                    isAdmin
                      ? 'Search admin pages, orders, customers, or monitoring...'
                      : 'Search pages, your domains, DNS, billing, or help...'
                  }
                  aria-label={isAdmin ? 'Search admin console' : 'Search website'}
                  aria-expanded={searchOpen}
                  className="h-9 w-full rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] pl-9 pr-3 text-[13px] text-[#171717] placeholder:text-[#a3a3a3] transition-colors focus:border-[#181a15] focus:bg-white focus:outline-none sm:pr-16"
                />
                <span className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 items-center gap-1 sm:inline-flex">
                  <kbd className="rounded border border-[#e5e5e5] bg-white px-1.5 py-0.5 font-[family-name:var(--font-mono)] text-[10px] text-[#525252]">
                    Ctrl
                  </kbd>
                  <kbd className="rounded border border-[#e5e5e5] bg-white px-1.5 py-0.5 font-[family-name:var(--font-mono)] text-[10px] text-[#525252]">
                    K
                  </kbd>
                </span>

                {searchOpen && searchSuggestions.length > 0 && (
                  <div
                    role="listbox"
                    aria-label="Website search results"
                    className="absolute left-0 right-0 top-[42px] z-50 max-h-[340px] overflow-y-auto rounded-[10px] border border-[#e5e5e5] bg-white p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.12)]"
                  >
                    {searchSuggestions.map((item, idx) => (
                      <button
                        key={`${item.href}-${idx}`}
                        type="button"
                        role="option"
                        aria-selected={idx === searchActiveIdx}
                        onMouseEnter={() => setSearchActiveIdx(idx)}
                        onClick={() => navigateSearchTarget(item.href)}
                        className={`flex w-full items-center justify-between gap-3 rounded-[7px] px-3 py-2 text-left text-[13px] transition-colors cursor-pointer ${
                          idx === searchActiveIdx
                            ? 'bg-[#f4f9ec] text-[#171717]'
                            : 'text-[#171717] hover:bg-[#f4f4f5]'
                        }`}
                      >
                        <span className="truncate font-medium">{item.label}</span>
                        <span className="shrink-0 font-[family-name:var(--font-mono)] text-[10.5px] uppercase text-[#737373]">
                          {item.meta}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </form>
            </div>

            <div ref={headerMenuRef} className="relative flex shrink-0 items-center gap-0.5 sm:gap-2">
              {/* Notifications anchor + popover */}
              <div className="relative">
                <button
                  type="button"
                  aria-label={
                    unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'
                  }
                  aria-expanded={openHeaderMenu === 'notifications'}
                  aria-haspopup="menu"
                  onClick={() =>
                    setOpenHeaderMenu((prev) =>
                      prev === 'notifications' ? null : 'notifications',
                    )
                  }
                  className={`relative flex h-9 w-9 items-center justify-center rounded-full transition-colors duration-150 cursor-pointer ${
                    openHeaderMenu === 'notifications'
                      ? 'bg-[#f4f4f5] text-[#171717]'
                      : 'text-[#334155] hover:bg-[#f4f4f5] hover:text-[#171717]'
                  }`}
                >
                  <Bell className="h-[18px] w-[18px]" strokeWidth={1.75} />
                  {unreadCount > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute right-0.5 top-0.5 flex h-[16px] min-w-[16px] items-center justify-center rounded-full bg-[#D8EC36] px-1 text-[10px] font-bold leading-none tabular-nums text-[#181a15] ring-2 ring-white dark:ring-[#161616]"
                    >
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </button>

                {openHeaderMenu === 'notifications' && (
                  <div
                    role="menu"
                    aria-label="Notifications"
                    className="fixed inset-x-3 top-[60px] z-50 rounded-[12px] border border-[#e5e5e5] bg-white shadow-[0_12px_32px_rgba(0,0,0,0.12)] sm:absolute sm:inset-x-auto sm:right-0 sm:top-[50px] sm:w-[340px]"
                  >
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -top-[7px] right-3 hidden h-3 w-3 rotate-45 border-l border-t border-[#e5e5e5] bg-white sm:block"
                    />
                    <div className="flex items-center justify-between gap-2 border-b border-[#eeeeee] px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="text-[13.5px] font-semibold text-[#171717]">
                          Notifications
                        </span>
                        {unreadCount > 0 && (
                          <span className="rounded-full bg-[#ecfccb] px-2 py-0.5 font-[family-name:var(--font-mono)] text-[11px] font-medium tabular-nums text-[#4d7c0f]">
                            {unreadCount} new
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        {unreadCount > 0 && (
                          <button
                            type="button"
                            onClick={() => void handleMarkAllRead()}
                            className="inline-flex items-center gap-1 text-[12px] font-medium text-[#4d7c0f] hover:underline underline-offset-4 cursor-pointer"
                          >
                            <CheckCheck className="h-3.5 w-3.5" strokeWidth={1.75} />
                            Mark read
                          </button>
                        )}
                        {visibleNotifications.length > 0 && (
                          <button
                            type="button"
                            onClick={handleDismissAll}
                            className="text-[12px] font-medium text-[#737373] hover:text-[#171717] hover:underline underline-offset-4 cursor-pointer"
                          >
                            Dismiss all
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="max-h-[300px] divide-y divide-[#f4f4f5] overflow-y-auto">
                      {visibleNotifications.length === 0 ? (
                        <div className="px-4 py-8 text-center text-[13px] text-[#737373]">
                          No active notifications.
                        </div>
                      ) : (
                        visibleNotifications.slice(0, 6).map((item) => {
                          const unread = !item.readAt;
                          return (
                            <div
                              key={item.notificationId}
                              className={`group relative flex items-start gap-2.5 px-4 py-3 transition-colors duration-150 hover:bg-[#fafafa] ${
                                unread ? 'bg-[#f7faf2]' : 'bg-white'
                              }`}
                            >
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => void handleNotificationClick(item)}
                                className="flex min-w-0 flex-1 items-start gap-3 text-left cursor-pointer"
                              >
                                <span
                                  className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                                    unread
                                      ? item.actionRequired
                                        ? 'bg-[#e11d48]'
                                        : 'bg-[#65a30d]'
                                      : 'bg-[#d4d4d8]'
                                  }`}
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="truncate text-[13px] font-medium text-[#171717]">
                                      {item.title}
                                    </span>
                                    <span className="shrink-0 font-[family-name:var(--font-mono)] text-[10px] uppercase text-[#737373]">
                                      {item.category}
                                    </span>
                                  </div>
                                  <p className="mt-0.5 text-[12px] leading-[17px] text-[#525252]">
                                    {item.detail}
                                  </p>
                                  <time
                                    dateTime={item.createdAt}
                                    title={new Date(item.createdAt).toLocaleString()}
                                    className="mt-1 block text-[11px] text-[#a3a3a3]"
                                  >
                                    {timeAgo(item.createdAt)}
                                  </time>
                                </div>
                              </button>
                              <button
                                type="button"
                                aria-label={`Dismiss ${item.title}`}
                                title="Dismiss notification"
                                onClick={(e) =>
                                  handleDismissNotification(e, item.notificationId)
                                }
                                className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[#a3a3a3] transition-colors hover:bg-[#eeeeee] hover:text-[#171717] cursor-pointer"
                              >
                                <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>

                    <div className="border-t border-[#eeeeee] px-4 py-2.5 text-center">
                      <Link
                        href="/notifications"
                        onClick={() => setOpenHeaderMenu(null)}
                        className="text-[12.5px] font-medium text-[#4d7c0f] hover:underline underline-offset-4"
                      >
                        View all notifications
                      </Link>
                    </div>
                  </div>
                )}
              </div>

              {/* Theme Switcher */}
              <ThemeToggle />

              {/* Cart (customer only) */}
              {!isAdmin && (
                <Link
                  href="/cart"
                  aria-label={cartCount > 0 ? `View cart (${cartCount} items)` : 'View cart'}
                  className="relative flex h-9 w-9 items-center justify-center rounded-full text-[#334155] transition-colors hover:bg-[#f4f4f5] hover:text-[#171717]"
                >
                  <ShoppingCart className="h-[18px] w-[18px]" strokeWidth={1.75} />
                  {cartCount > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute right-0.5 top-0.5 flex h-[16px] min-w-[16px] items-center justify-center rounded-full bg-[#D8EC36] px-1 text-[10px] font-bold leading-none tabular-nums text-[#181a15] ring-2 ring-white dark:ring-[#161616]"
                    >
                      {cartCount > 9 ? '9+' : cartCount}
                    </span>
                  )}
                </Link>
              )}

              {/* Help (customer only) */}
              {!isAdmin && (
                <Link
                  href="/support"
                  aria-label="Help & Support"
                  className="hidden h-9 w-9 items-center justify-center rounded-full text-[#334155] transition-colors hover:bg-[#f4f4f5] hover:text-[#171717] sm:flex"
                >
                  <HelpCircle className="h-[18px] w-[18px]" strokeWidth={1.75} />
                </Link>
              )}

              {/* Ecosystem / Apps switcher dropdown (customer only) */}
              {!isAdmin && (
              <div className="relative">
                <button
                  type="button"
                  aria-label="Zoiko Ecosystem products"
                  aria-expanded={openHeaderMenu === 'ecosystem'}
                  aria-haspopup="menu"
                  onClick={() =>
                    setOpenHeaderMenu((prev) =>
                      prev === 'ecosystem' ? null : 'ecosystem',
                    )
                  }
                  className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors duration-150 cursor-pointer ${
                    openHeaderMenu === 'ecosystem'
                      ? 'bg-[#f4f4f5] text-[#171717]'
                      : 'text-[#334155] hover:bg-[#f4f4f5] hover:text-[#171717]'
                  }`}
                >
                  <LayoutGrid className="h-[18px] w-[18px]" strokeWidth={1.75} />
                </button>

                {openHeaderMenu === 'ecosystem' && (
                  <div
                    role="menu"
                    aria-label="Zoiko Ecosystem"
                    className="fixed inset-x-3 top-[60px] z-50 rounded-[12px] border border-[#e5e5e5] bg-white shadow-[0_12px_32px_rgba(0,0,0,0.12)] sm:absolute sm:inset-x-auto sm:right-0 sm:top-[50px] sm:w-[290px]"
                  >
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -top-[7px] right-3 hidden h-3 w-3 rotate-45 border-l border-t border-[#e5e5e5] bg-white sm:block"
                    />
                    <div className="border-b border-[#eeeeee] px-4 py-3">
                      <div className="text-[13.5px] font-semibold text-[#171717]">
                        Zoiko Ecosystem
                      </div>
                      <div className="text-[11.5px] text-[#737373]">
                        Connected Zoiko platforms
                      </div>
                    </div>

                    <div className="divide-y divide-[#f4f4f5] p-1.5">
                      {[
                        {
                          name: 'Zoiko Mail',
                          url: 'https://zoikomail.com',
                          domain: 'zoikomail.com',
                          description: 'Business email & calendar',
                          icon: '/ecosystem/zoikomail-icon.ico',
                        },
                        {
                          name: 'Zoiko Cloud',
                          url: 'https://zoikocloud.com',
                          domain: 'zoikocloud.com',
                          description: 'Cloud infrastructure & hosting',
                          icon: '/ecosystem/zoikocloud-icon.png',
                        },
                        {
                          name: 'Zoiko iD',
                          url: 'https://zoikoid.com',
                          domain: 'zoikoid.com',
                          description: 'Identity & access',
                          icon: '/ecosystem/zoikoid-icon.png',
                        },
                      ].map((product) => (
                        <a
                          key={product.domain}
                          href={product.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          role="menuitem"
                          onClick={() => setOpenHeaderMenu(null)}
                          className="flex items-center justify-between gap-3 rounded-[8px] px-2.5 py-2.5 transition-colors hover:bg-[#f7faf2]"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <img
                              src={product.icon}
                              alt={product.name}
                              className="h-8 w-8 shrink-0 rounded-[8px] border border-[#e5e5e5] bg-white object-contain p-1"
                            />
                            <div className="min-w-0">
                              <div className="truncate text-[13px] font-semibold text-[#171717]">
                                {product.name}
                              </div>
                              <div className="truncate text-[11.5px] text-[#737373]">
                                {product.description}
                              </div>
                            </div>
                          </div>
                          <ArrowRight
                            className="h-4 w-4 shrink-0 text-[#D8EC36] transition-transform duration-150 group-hover:translate-x-0.5"
                            strokeWidth={2.25}
                          />
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </div>
              )}

              {/* Profile anchor + popover */}
              <div className="relative">
                <button
                  type="button"
                  aria-label="Account profile menu"
                  aria-expanded={openHeaderMenu === 'profile'}
                  aria-haspopup="menu"
                  onClick={() =>
                    setOpenHeaderMenu((prev) => (prev === 'profile' ? null : 'profile'))
                  }
                  className="flex items-center gap-1 rounded-full py-0.5 pl-0.5 pr-1.5 transition-colors hover:bg-[#f4f4f5] cursor-pointer"
                >
                  <UserAvatar
                    userId={user.userId}
                    initials={initials}
                    className="h-8 w-8 text-[11.5px]"
                    fallbackBgClass="bg-[#181a15] text-white"
                  />
                  <ChevronDown className="h-3.5 w-3.5 text-[#525252]" strokeWidth={2} />
                </button>

                {/* Profile popover */}
                {openHeaderMenu === 'profile' && (
                  <div
                    role="menu"
                    aria-label="Account profile"
                    className="absolute right-0 top-[50px] z-50 w-[268px] max-w-[calc(100vw-1.5rem)] rounded-[12px] border border-[#e5e5e5] bg-white p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.1)]"
                  >
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -top-[7px] right-[34px] h-3 w-3 rotate-45 border-l border-t border-[#e5e5e5] bg-white"
                    />
                  <div className="border-b border-[#eeeeee] px-3 py-2.5">
                    <div className="truncate text-[13.5px] font-semibold text-[#171717]">
                      {user.displayName}
                    </div>
                    <div className="truncate font-[family-name:var(--font-mono)] text-[11.5px] text-[#737373]">
                      {user.email}
                    </div>
                    {isAdmin ? (
                      <div className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-[#ecfccb] px-2 py-0.5 font-[family-name:var(--font-mono)] text-[10.5px] font-semibold text-[#4d7c0f]">
                        Administrator
                      </div>
                    ) : (
                      user.customerId && (
                        <div className="mt-1 font-[family-name:var(--font-mono)] text-[11px] text-[#525252]">
                          Customer ID: <span className="font-medium text-[#171717]">{user.customerId}</span>
                        </div>
                      )
                    )}
                  </div>

                  <div className="py-1">
                    <Link
                      href="/account?tab=profile"
                      role="menuitem"
                      onClick={() => setOpenHeaderMenu(null)}
                      className="flex w-full items-center gap-2.5 rounded-[8px] px-3 py-2 text-[13px] font-medium text-[#171717] transition-colors hover:bg-[#f4f4f5]"
                    >
                      <User className="h-4 w-4 text-[#525866]" strokeWidth={1.75} />
                      Account details
                    </Link>
                    <Link
                      href="/account?tab=security"
                      role="menuitem"
                      onClick={() => setOpenHeaderMenu(null)}
                      className="flex w-full items-center justify-between rounded-[8px] px-3 py-2 text-[13px] font-medium text-[#171717] transition-colors hover:bg-[#f4f4f5]"
                    >
                      <span className="flex items-center gap-2.5">
                        <ShieldCheck className="h-4 w-4 text-[#525866]" strokeWidth={1.75} />
                        Security &amp; 2FA
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 font-[family-name:var(--font-mono)] text-[10.5px] ${
                          user.twoFactorEnabled
                            ? 'bg-[#ecfccb] text-[#4d7c0f]'
                            : 'bg-[#fef3e2] text-[#9a5b13]'
                        }`}
                      >
                        {user.twoFactorEnabled ? 'On' : 'Off'}
                      </span>
                    </Link>
                    <Link
                      href="/account?tab=notifications"
                      role="menuitem"
                      onClick={() => setOpenHeaderMenu(null)}
                      className="flex w-full items-center gap-2.5 rounded-[8px] px-3 py-2 text-[13px] font-medium text-[#171717] transition-colors hover:bg-[#f4f4f5]"
                    >
                      <Bell className="h-4 w-4 text-[#525866]" strokeWidth={1.75} />
                      Notification preferences
                    </Link>
                    {isAdmin ? (
                      <Link
                        href="/admin"
                        role="menuitem"
                        onClick={() => setOpenHeaderMenu(null)}
                        className="flex w-full items-center gap-2.5 rounded-[8px] px-3 py-2 text-[13px] font-medium text-[#171717] transition-colors hover:bg-[#f4f4f5]"
                      >
                        <ShieldCheck className="h-4 w-4 text-[#525866]" strokeWidth={1.75} />
                        Admin Console
                      </Link>
                    ) : (
                      <>
                        <Link
                          href="/domains"
                          role="menuitem"
                          onClick={() => setOpenHeaderMenu(null)}
                          className="flex w-full items-center gap-2.5 rounded-[8px] px-3 py-2 text-[13px] font-medium text-[#171717] transition-colors hover:bg-[#f4f4f5]"
                        >
                          <Globe className="h-4 w-4 text-[#525866]" strokeWidth={1.75} />
                          My domains
                        </Link>
                        <Link
                          href="/renewals?tab=auto"
                          role="menuitem"
                          onClick={() => setOpenHeaderMenu(null)}
                          className="flex w-full items-center gap-2.5 rounded-[8px] px-3 py-2 text-[13px] font-medium text-[#171717] transition-colors hover:bg-[#f4f4f5]"
                        >
                          <RotateCw className="h-4 w-4 text-[#525866]" strokeWidth={1.75} />
                          Auto-Renewal
                        </Link>
                        <Link
                          href="/billing/orders"
                          role="menuitem"
                          onClick={() => setOpenHeaderMenu(null)}
                          className="flex w-full items-center gap-2.5 rounded-[8px] px-3 py-2 text-[13px] font-medium text-[#171717] transition-colors hover:bg-[#f4f4f5]"
                        >
                          <Receipt className="h-4 w-4 text-[#525866]" strokeWidth={1.75} />
                          Billing &amp; orders
                        </Link>
                        <Link
                          href="/support"
                          role="menuitem"
                          onClick={() => setOpenHeaderMenu(null)}
                          className="flex w-full items-center gap-2.5 rounded-[8px] px-3 py-2 text-[13px] font-medium text-[#171717] transition-colors hover:bg-[#f4f4f5]"
                        >
                          <Headphones className="h-4 w-4 text-[#525866]" strokeWidth={1.75} />
                          Help &amp; support
                        </Link>
                      </>
                    )}
                  </div>

                  <div className="border-t border-[#eeeeee] pt-1">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenHeaderMenu(null);
                        void handleSignOut();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-[8px] px-3 py-2 text-left text-[13px] font-medium text-[#dc2626] transition-colors hover:bg-[#fef3f2] cursor-pointer"
                    >
                      <LogOut className="h-4 w-4" strokeWidth={1.75} />
                      Sign out
                    </button>
                  </div>
                </div>
              )}
              </div>
            </div>
            </div>
          </header>

          <main className="flex-1 px-4 pb-10 pt-5 sm:px-6">
            {pendingVerifications.length > 0 && (() => {
              const first = pendingVerifications[0];
              const single = pendingVerifications.length === 1 ? first : null;
              return (
                <div className="mb-4 w-full rounded-[10px] border border-[#f5c2c2] bg-[#fef2f2] px-4 py-3 text-[13px] text-[#b91c1c]">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                    <div>
                      <p className="font-semibold">
                        {single
                          ? `Verify the contact email for ${single.domainName}`
                          : `${pendingVerifications.length} domains need contact-email verification`}
                      </p>
                      <p className="mt-0.5 text-[12.5px] text-[#991b1b]">
                        ICANN requires the registrant email to be confirmed, or the registry may suspend the domain.{' '}
                        {single ? (
                          <Link href={`/domains/${single.domainId}`} className="font-semibold underline">
                            Review &amp; resend
                          </Link>
                        ) : (
                          <Link href="/domains" className="font-semibold underline">
                            Review domains
                          </Link>
                        )}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })()}
            <div className="w-full">{children}</div>
          </main>
        </div>

        {/* Floating toast stack */}
        {toasts.length > 0 && (
          <div
            aria-live="polite"
            className="fixed bottom-4 left-4 right-4 z-50 flex flex-col gap-2.5 sm:bottom-5 sm:left-auto sm:right-5 sm:w-[360px]"
          >
            {toasts.map((t) => (
              <div
                key={t.id}
                role={t.type === 'error' ? 'alert' : 'status'}
                className={`flex items-start gap-3 rounded-[10px] border bg-white px-4 py-3 shadow-[0_10px_25px_rgba(0,0,0,0.08)] ${
                  t.type === 'error'
                    ? 'border-[#fecaca] text-[#991b1b]'
                    : t.type === 'success'
                      ? 'border-[#a7f3d0] text-[#065f46]'
                      : 'border-[#e5e5e5] text-[#171717]'
                }`}
              >
                {t.type === 'error' ? (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#dc2626]" />
                ) : (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#0a7c78]" />
                )}
                <p className="flex-1 text-[13.5px] font-medium leading-[19px] text-[#171717]">
                  {t.message}
                </p>
                <button
                  type="button"
                  onClick={() => dismissToast(t.id)}
                  aria-label="Dismiss notification"
                  className="cursor-pointer rounded-[4px] p-0.5 text-[#737373] transition-colors hover:bg-[#f4f4f5] hover:text-[#171717]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </PortalContext.Provider>
  );
}
