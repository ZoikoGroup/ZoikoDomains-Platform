'use client';

import React, { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCheck } from 'lucide-react';
import type { NotificationDto } from '@zoiko/shared';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import { markAllNotificationsRead, markNotificationRead } from '@/lib/domain-api';
import { timeAgo } from '@/lib/time-ago';
import { Pagination, usePagination } from '@/components/ui/Pagination';

function NotificationsContent() {
  const router = useRouter();
  const { notifications, unreadCount, refreshNotifications } = usePortal();
  const [filter, setFilter] = useState<'all' | 'action'>('all');

  const visible = useMemo(() => {
    if (filter === 'action') return notifications.filter((n) => n.actionRequired);
    return notifications;
  }, [notifications, filter]);

  const visiblePage = usePagination(visible, 10);

  async function handleOpen(item: NotificationDto) {
    if (!item.readAt) {
      await markNotificationRead(item.notificationId).catch(() => undefined);
      await refreshNotifications();
    }
    router.push(item.targetRoute || '/overview');
  }

  async function handleMarkAll() {
    await markAllNotificationsRead();
    await refreshNotifications();
  }

  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-5 px-0 py-5 sm:px-6 sm:py-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-[#171717]">
            Notifications
          </h1>
          <p className="mt-1 text-[14px] text-[#525252]">
            Security alerts, domain confirmations, renewal events, and billing updates
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 rounded-[8px] border border-[#e5e5e5] bg-white p-1">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`rounded-[6px] px-3 py-1 text-[12.5px] font-medium cursor-pointer ${
                filter === 'all' ? 'bg-[#D8EC36] text-[#181a15] font-semibold' : 'text-[#525252] hover:text-[#171717]'
              }`}
            >
              All ({notifications.length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('action')}
              className={`rounded-[6px] px-3 py-1 text-[12.5px] font-medium cursor-pointer ${
                filter === 'action' ? 'bg-[#D8EC36] text-[#181a15] font-semibold' : 'text-[#525252] hover:text-[#171717]'
              }`}
            >
              Action required ({notifications.filter((n) => n.actionRequired).length})
            </button>
          </div>

          {unreadCount > 0 && (
            <button
              type="button"
              onClick={() => void handleMarkAll()}
              className="inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-[#e5e5e5] bg-white px-3 text-[12.5px] font-medium text-[#4d7c0f] hover:bg-[#f4f4f5] cursor-pointer"
            >
              <CheckCheck className="h-3.5 w-3.5" strokeWidth={1.75} />
              Mark all read
            </button>
          )}
        </div>
      </div>

      <section className="divide-y divide-[#f0f0f2] rounded-[12px] border border-[#e5e5e5] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        {visible.length === 0 ? (
          <div className="px-6 py-10 text-center text-[13.5px] text-[#737373]">
            No notifications match this filter.
          </div>
        ) : (
          visiblePage.pageItems.map((item) => {
            const unread = !item.readAt;
            return (
              <button
                key={item.notificationId}
                type="button"
                onClick={() => void handleOpen(item)}
                className={`flex w-full items-start justify-between gap-4 px-6 py-4 text-left transition-colors hover:bg-[#fafafa] cursor-pointer ${
                  unread ? 'bg-[#f7faf2]' : 'bg-white'
                }`}
              >
                <div className="flex items-start gap-3">
                  <span
                    className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                      unread
                        ? item.actionRequired
                          ? 'bg-[#e11d48]'
                          : 'bg-[#65a30d]'
                        : 'bg-[#d4d4d8]'
                    }`}
                  />
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[14px] font-medium text-[#171717]">{item.title}</span>
                      {item.actionRequired && (
                        <span className="rounded-full bg-[#fdf2f4] px-2 py-0.5 text-[11px] font-medium text-[#be123c]">
                          Action required
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[13px] text-[#525252]">{item.detail}</p>
                  </div>
                </div>
                <time
                  dateTime={item.createdAt}
                  title={new Date(item.createdAt).toLocaleString()}
                  className="shrink-0 text-[11.5px] text-[#737373]"
                >
                  {timeAgo(item.createdAt)}
                </time>
              </button>
            );
          })
        )}
      </section>

      <Pagination
        page={visiblePage.page}
        pageCount={visiblePage.pageCount}
        onPageChange={visiblePage.setPage}
        total={visiblePage.total}
        from={visiblePage.from}
        to={visiblePage.to}
        label="notifications"
      />
    </div>
  );
}

export default function NotificationsPage() {
  return (
    <PortalShell>
      <NotificationsContent />
    </PortalShell>
  );
}
