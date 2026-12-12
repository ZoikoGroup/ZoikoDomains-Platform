'use client';

import React, { useEffect, useState } from 'react';

const AVATAR_EVENT = 'zoiko-avatar-updated';

export function getStoredAvatar(userId: string): string | null {
  if (typeof window === 'undefined' || !userId) return null;
  try {
    const val = window.localStorage.getItem(`zoiko_avatar_${userId}`);
    return val && val.startsWith('data:image/') ? val : null;
  } catch {
    return null;
  }
}

export function setStoredAvatar(userId: string, value: string | null): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    if (value) {
      window.localStorage.setItem(`zoiko_avatar_${userId}`, value);
    } else {
      window.localStorage.removeItem(`zoiko_avatar_${userId}`);
    }
    window.dispatchEvent(new CustomEvent(AVATAR_EVENT, { detail: { userId, value } }));
  } catch {
    // Ignore storage quota errors
  }
}

export function useUserAvatar(userId: string | undefined): string | null {
  const [avatar, setAvatar] = useState<string | null>(() =>
    userId ? getStoredAvatar(userId) : null,
  );

  useEffect(() => {
    if (!userId) {
      setAvatar(null);
      return;
    }
    setAvatar(getStoredAvatar(userId));
    function onUpdate(e: Event) {
      const custom = e as CustomEvent<{ userId: string; value: string | null }>;
      if (custom.detail?.userId === userId) {
        setAvatar(custom.detail.value);
      }
    }
    window.addEventListener(AVATAR_EVENT, onUpdate);
    return () => window.removeEventListener(AVATAR_EVENT, onUpdate);
  }, [userId]);

  return avatar;
}

export function UserAvatar({
  userId,
  initials,
  className = 'h-8 w-8 text-[11.5px]',
  fallbackBgClass = 'bg-[#181a15] text-white',
}: {
  userId?: string;
  initials: string;
  className?: string;
  fallbackBgClass?: string;
}) {
  const avatar = useUserAvatar(userId);

  if (avatar && avatar.startsWith('data:image/')) {
    return (
      <img
        src={avatar}
        alt="Profile avatar"
        className={`inline-block shrink-0 rounded-full object-cover ${className}`}
      />
    );
  }

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-bold ${fallbackBgClass} ${className}`}
    >
      {initials}
    </span>
  );
}
