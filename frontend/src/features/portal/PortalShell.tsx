'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Bell,
  CheckCheck,
  ChevronsLeft,
  ChevronsRight,
  Globe,
  Home,
  LogOut,
  Menu,
  Receipt,
  RotateCw,
  Search,
  ShieldCheck,
  User,
  X,
} from 'lucide-react';
import type { AuthUser, NotificationDto } from '@zoiko/shared';
import { BrandMark } from '@/components/ui/BrandMark';
import { authAdapter } from '@/lib/auth-adapter';
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '@/lib/domain-api';

interface PortalContextValue {
  user: AuthUser;
  notifications: NotificationDto[];
  unreadCount: number;
  refreshNotifications: () => Promise<void>;
}

const PortalContext = createContext<PortalContextValue | null>(null);

export function usePortal(): PortalContextValue {
  const ctx = useContext(PortalContext);
  if (!ctx) throw new Error('usePortal must be used inside PortalShell');
  return ctx;
}

type HeaderMenu = 'notifications' | 'profile' | null;

export function PortalShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [checked, setChecked] = useState(false);

  const [notifications, setNotifications] = useState<NotificationDto[]>([]);
  const [sidebarHovered, setSidebarHovered] = useState(false);
  const [sidebarPinned, setSidebarPinned] = useState(false);
  const sidebarExpanded = sidebarPinned || sidebarHovered;
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [openHeaderMenu, setOpenHeaderMenu] = useState<HeaderMenu>(null);
  const headerMenuRef = useRef<HTMLDivElement>(null);

  const refreshNotifications = useCallback(async () => {
    try {
      const items = await listNotifications();
      setNotifications(items);
    } catch {
      // Keep UI responsive; pages surface session/API errors when needed.
    }
  }, []);

  useEffect(() => {
    let active = true;
    void authAdapter.getSession().then((session) => {
      if (!active) return;
      if (!session || !session.emailVerified) {
        router.replace('/login');
        return;
      }
      if (!session.onboardingCompleted) {
        router.replace('/onboarding');
        return;
      }
      setUser(session);
      setChecked(true);
      void refreshNotifications();
    });
    return () => {
      active = false;
    };
  }, [router, refreshNotifications]);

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

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.readAt).length,
    [notifications],
  );

  async function handleSignOut() {
    await authAdapter.signOut();
    router.push('/login');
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

  if (!checked || !user) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f1f2f4] p-6">
        <p className="text-[14px] text-[#525252]">Loading workspace</p>
      </main>
    );
  }

  const primaryNav: Array<{ href: string; label: string; icon: React.ReactNode; matchPrefix?: boolean }> = [
    {
      href: '/overview',
      label: 'Overview',
      icon: <Home className="h-[19px] w-[19px]" strokeWidth={1.75} />,
    },
    {
      href: '/domains/search',
      label: 'Domain search',
      icon: <Search className="h-[19px] w-[19px]" strokeWidth={1.75} />,
    },
    {
      href: '/domains',
      label: 'My domains',
      icon: <Globe className="h-[19px] w-[19px]" strokeWidth={1.75} />,
      matchPrefix: true,
    },
    {
      href: '/renewals',
      label: 'Renewals',
      icon: <RotateCw className="h-[19px] w-[19px]" strokeWidth={1.75} />,
    },
    {
      href: '/billing/orders',
      label: 'Billing & orders',
      icon: <Receipt className="h-[19px] w-[19px]" strokeWidth={1.75} />,
      matchPrefix: true,
    },
  ];

  const utilityNav: Array<{ href: string; label: string; icon: React.ReactNode }> = [
    {
      href: '/notifications',
      label: 'Notifications',
      icon: <Bell className="h-[19px] w-[19px]" strokeWidth={1.75} />,
    },
    {
      href: '/account',
      label: 'Account',
      icon: <User className="h-[19px] w-[19px]" strokeWidth={1.75} />,
    },
  ];

  function isNavActive(href: string, matchPrefix = false) {
    if (href === '/domains' && pathname === '/domains/search') return false;
    if (pathname === href) return true;
    if (matchPrefix && pathname.startsWith(`${href}/`)) return true;
    return false;
  }

  function renderNavLink(
    item: { href: string; label: string; icon: React.ReactNode; matchPrefix?: boolean },
    forceExpanded = false,
  ) {
    const active = isNavActive(item.href, item.matchPrefix);
    const showLabel = forceExpanded || sidebarExpanded;

    return (
      <Link
        key={item.href}
        href={item.href}
        aria-label={item.label}
        aria-current={active ? 'page' : undefined}
        onClick={() => setMobileMenuOpen(false)}
        className={`group relative flex h-11 w-full items-center justify-start overflow-hidden rounded-[10px] px-[12.5px] transition-[background-color,color,box-shadow] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          active
            ? 'bg-white text-[#0a7c78] shadow-[0_1px_3px_rgba(0,0,0,0.08)]'
            : 'text-[#525866] hover:bg-white/60 hover:text-[#171717]'
        }`}
      >
        <span className="shrink-0">{item.icon}</span>
        <span
          className={`overflow-hidden whitespace-nowrap text-[13.5px] font-medium transition-[max-width,opacity,margin] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            showLabel ? 'ml-3 max-w-[145px] opacity-100' : 'ml-0 max-w-0 opacity-0'
          } ${
            active ? 'text-[#171717]' : 'text-[#525866] group-hover:text-[#171717]'
          }`}
        >
          {item.label}
        </span>
      </Link>
    );
  }

  return (
    <PortalContext.Provider
      value={{ user, notifications, unreadCount, refreshNotifications }}
    >
      <div className="flex min-h-screen flex-col bg-[#f1f2f4] text-[#171717]">
        {/* Top frame bar */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-4 bg-[#f1f2f4] px-4 lg:px-5">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              className="flex h-9 w-9 items-center justify-center rounded-[8px] text-[#525252] hover:bg-white/70 hover:text-[#171717] lg:hidden cursor-pointer"
            >
              <Menu className="h-5 w-5" strokeWidth={1.75} />
            </button>

            <Link href="/overview" className="focus:outline-none">
              <BrandMark size="sm" />
            </Link>
          </div>

          <div ref={headerMenuRef} className="relative flex items-center gap-2.5">
            {/* Notifications icon button */}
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
              className={`relative flex h-10 w-10 items-center justify-center rounded-full border transition-colors duration-150 cursor-pointer ${
                openHeaderMenu === 'notifications'
                  ? 'border-[#0a7c78] bg-white text-[#0a7c78] shadow-[0_1px_3px_rgba(0,0,0,0.08)]'
                  : 'border-[#d8dce3] bg-white/80 text-[#334155] hover:border-[#c6ccd6] hover:bg-white hover:text-[#171717]'
              }`}
            >
              <Bell className="h-[18px] w-[18px]" strokeWidth={1.75} />
              {unreadCount > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#e11d48] px-1 text-[10.5px] font-semibold leading-none tabular-nums text-white ring-2 ring-[#f1f2f4]"
                >
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>

            {/* Profile icon button */}
            <button
              type="button"
              aria-label="Account profile menu"
              aria-expanded={openHeaderMenu === 'profile'}
              aria-haspopup="menu"
              onClick={() =>
                setOpenHeaderMenu((prev) => (prev === 'profile' ? null : 'profile'))
              }
              className={`flex h-10 w-10 items-center justify-center rounded-full border transition-colors duration-150 cursor-pointer ${
                openHeaderMenu === 'profile'
                  ? 'border-[#0a7c78] bg-white text-[#0a7c78] shadow-[0_1px_3px_rgba(0,0,0,0.08)]'
                  : 'border-[#d8dce3] bg-white/80 text-[#334155] hover:border-[#c6ccd6] hover:bg-white hover:text-[#171717]'
              }`}
            >
              <User className="h-[18px] w-[18px]" strokeWidth={1.75} />
            </button>

            {/* Notifications popover */}
            {openHeaderMenu === 'notifications' && (
              <div
                role="menu"
                aria-label="Notifications"
                className="absolute right-0 top-12 z-50 w-[330px] rounded-[12px] border border-[#e5e5e5] bg-white shadow-[0_12px_32px_rgba(0,0,0,0.1)]"
              >
                <div className="flex items-center justify-between border-b border-[#eeeeee] px-4 py-3">
                  <div className="flex items-center gap-2">
                    <span className="text-[13.5px] font-semibold text-[#171717]">
                      Notifications
                    </span>
                    {unreadCount > 0 && (
                      <span className="rounded-full bg-[#fdf2f4] px-2 py-0.5 font-[family-name:var(--font-mono)] text-[11px] font-medium tabular-nums text-[#be123c]">
                        {unreadCount} new
                      </span>
                    )}
                  </div>
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleMarkAllRead()}
                      className="inline-flex items-center gap-1 text-[12px] font-medium text-[#0a6662] hover:underline underline-offset-4 cursor-pointer"
                    >
                      <CheckCheck className="h-3.5 w-3.5" strokeWidth={1.75} />
                      Mark read
                    </button>
                  )}
                </div>

                <div className="max-h-[300px] divide-y divide-[#f4f4f5] overflow-y-auto">
                  {notifications.length === 0 ? (
                    <div className="px-4 py-8 text-center text-[13px] text-[#737373]">
                      No notifications recorded yet.
                    </div>
                  ) : (
                    notifications.slice(0, 6).map((item) => {
                      const unread = !item.readAt;
                      return (
                        <button
                          key={item.notificationId}
                          type="button"
                          role="menuitem"
                          onClick={() => void handleNotificationClick(item)}
                          className={`flex w-full items-start gap-3 px-4 py-3 text-left transition-colors duration-150 hover:bg-[#fafafa] cursor-pointer ${
                            unread ? 'bg-[#f8fbfb]' : 'bg-white'
                          }`}
                        >
                          <span
                            className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                              unread
                                ? item.actionRequired
                                  ? 'bg-[#e11d48]'
                                  : 'bg-[#0a7c78]'
                                : 'bg-[#d4d4d8]'
                            }`}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-[13px] font-medium text-[#171717]">
                                {item.title}
                              </span>
                              <span className="shrink-0 font-[family-name:var(--font-mono)] text-[10.5px] uppercase text-[#737373]">
                                {item.category}
                              </span>
                            </div>
                            <p className="mt-0.5 text-[12px] leading-[17px] text-[#525252]">
                              {item.detail}
                            </p>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>

                <div className="border-t border-[#eeeeee] px-4 py-2.5 text-center">
                  <Link
                    href="/notifications"
                    onClick={() => setOpenHeaderMenu(null)}
                    className="text-[12.5px] font-medium text-[#0a6662] hover:underline underline-offset-4"
                  >
                    View all notifications
                  </Link>
                </div>
              </div>
            )}

            {/* Profile popover */}
            {openHeaderMenu === 'profile' && (
              <div
                role="menu"
                aria-label="Account profile"
                className="absolute right-0 top-12 z-50 w-[268px] rounded-[12px] border border-[#e5e5e5] bg-white p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.1)]"
              >
                <div className="border-b border-[#eeeeee] px-3 py-2.5">
                  <div className="truncate text-[13.5px] font-semibold text-[#171717]">
                    {user.displayName}
                  </div>
                  <div className="truncate font-[family-name:var(--font-mono)] text-[11.5px] text-[#737373]">
                    {user.email}
                  </div>
                </div>

                <div className="py-1">
                  <Link
                    href="/account"
                    role="menuitem"
                    onClick={() => setOpenHeaderMenu(null)}
                    className="flex w-full items-center gap-2.5 rounded-[8px] px-3 py-2 text-[13px] font-medium text-[#171717] transition-colors hover:bg-[#f4f4f5]"
                  >
                    <User className="h-4 w-4 text-[#525866]" strokeWidth={1.75} />
                    Account details
                  </Link>
                  <Link
                    href="/account"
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
                          ? 'bg-[#e8f5f0] text-[#0a6662]'
                          : 'bg-[#fef3e2] text-[#9a5b13]'
                      }`}
                    >
                      {user.twoFactorEnabled ? 'On' : 'Off'}
                    </span>
                  </Link>
                  <Link
                    href="/domains"
                    role="menuitem"
                    onClick={() => setOpenHeaderMenu(null)}
                    className="flex w-full items-center gap-2.5 rounded-[8px] px-3 py-2 text-[13px] font-medium text-[#171717] transition-colors hover:bg-[#f4f4f5]"
                  >
                    <Globe className="h-4 w-4 text-[#525866]" strokeWidth={1.75} />
                    My domains
                  </Link>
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
        </header>

        <div className="flex flex-1">
          {/* Desktop left sidebar: expands on hover, auto-collapses on mouse leave */}
          <aside
            aria-label="Primary navigation"
            onMouseEnter={() => setSidebarHovered(true)}
            onMouseLeave={() => setSidebarHovered(false)}
            className={`hidden shrink-0 flex-col justify-between overflow-hidden px-3 pb-4 pt-2 transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] lg:flex ${
              sidebarExpanded ? 'w-[216px]' : 'w-[68px]'
            }`}
          >
            <div className="flex w-full flex-col gap-1.5">
              {primaryNav.map((item) => renderNavLink(item))}
              <div role="separator" className="my-2.5 h-px w-full bg-[#dcdfe4]" />
              {utilityNav.map((item) => renderNavLink(item))}
            </div>

            <div className="flex w-full flex-col">
              <button
                type="button"
                onClick={() => setSidebarPinned((v) => !v)}
                aria-label={sidebarPinned ? 'Auto-collapse sidebar' : 'Keep sidebar expanded'}
                className="flex h-10 w-full items-center justify-start overflow-hidden rounded-[10px] px-[12.5px] text-[#525866] transition-colors duration-150 hover:bg-white/60 hover:text-[#171717] cursor-pointer"
              >
                {sidebarPinned ? (
                  <ChevronsLeft className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75} />
                ) : (
                  <ChevronsRight className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75} />
                )}
                <span
                  className={`overflow-hidden whitespace-nowrap text-[13px] font-medium transition-[max-width,opacity,margin] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    sidebarExpanded ? 'ml-3 max-w-[140px] opacity-100' : 'ml-0 max-w-0 opacity-0'
                  }`}
                >
                  {sidebarPinned ? 'Auto-collapse' : 'Keep open'}
                </span>
              </button>
            </div>
          </aside>

          {/* Mobile drawer */}
          {mobileMenuOpen && (
            <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true">
              <div
                className="fixed inset-0 bg-black/30"
                onClick={() => setMobileMenuOpen(false)}
              />
              <aside className="relative z-10 flex w-[240px] flex-col justify-between bg-[#f1f2f4] p-4 shadow-xl">
                <div>
                  <div className="mb-5 flex items-center justify-between">
                    <BrandMark size="sm" />
                    <button
                      type="button"
                      aria-label="Close navigation menu"
                      onClick={() => setMobileMenuOpen(false)}
                      className="rounded-[6px] p-1 text-[#525252] hover:bg-white/70 hover:text-[#171717] cursor-pointer"
                    >
                      <X className="h-4 w-4" strokeWidth={1.75} />
                    </button>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {primaryNav.map((item) => renderNavLink(item, true))}
                    <div role="separator" className="my-2.5 h-px w-full bg-[#dcdfe4]" />
                    {utilityNav.map((item) => renderNavLink(item, true))}
                  </div>
                </div>
              </aside>
            </div>
          )}

          <main className="min-w-0 flex-1 rounded-tl-[16px] border-l border-t border-[#e2e4e9] bg-[#fafafa] px-4 py-6 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-[1200px]">{children}</div>
          </main>
        </div>
      </div>
    </PortalContext.Provider>
  );
}
