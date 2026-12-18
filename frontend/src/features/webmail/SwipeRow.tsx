'use client';

import React, { useRef, useState } from 'react';
import { Archive, Trash2 } from 'lucide-react';

/**
 * A list row with Gmail-style swipe gestures (touch only — mouse/desktop is untouched).
 *   • swipe right  → archive  (green reveal, Archive icon on the left)
 *   • swipe left   → delete   (red reveal, Trash icon on the right)
 * Past the threshold the row slides off-screen and the action fires; otherwise it springs back.
 * Vertical drags are left to the scroll container.
 */
export function SwipeRow({
  children,
  onArchive,
  onDelete,
  className = '',
}: {
  children: React.ReactNode;
  /** Omit to disable the archive (right) swipe, e.g. when there is no Archive folder. */
  onArchive?: () => void;
  onDelete: () => void;
  className?: string;
}) {
  const [dx, setDx] = useState(0);
  const [animating, setAnimating] = useState(false);
  const start = useRef<{ x: number; y: number } | null>(null);
  // null = not yet decided, 'h' = horizontal swipe engaged, 'v' = vertical scroll.
  const axis = useRef<null | 'h' | 'v'>(null);

  const THRESHOLD = 88; // px to commit the action

  function onTouchStart(e: React.TouchEvent) {
    if (animating) return;
    const t = e.touches[0]!;
    start.current = { x: t.clientX, y: t.clientY };
    axis.current = null;
  }

  function onTouchMove(e: React.TouchEvent) {
    if (!start.current || animating) return;
    const t = e.touches[0]!;
    const deltaX = t.clientX - start.current.x;
    const deltaY = t.clientY - start.current.y;
    if (axis.current === null) {
      if (Math.abs(deltaX) < 8 && Math.abs(deltaY) < 8) return;
      axis.current = Math.abs(deltaX) > Math.abs(deltaY) ? 'h' : 'v';
    }
    if (axis.current !== 'h') return;
    // Don't allow a right (archive) swipe when there is nowhere to archive to.
    const clamped = !onArchive && deltaX > 0 ? 0 : deltaX;
    setDx(clamped);
  }

  function onTouchEnd() {
    if (!start.current) return;
    start.current = null;
    if (axis.current !== 'h') {
      axis.current = null;
      return;
    }
    axis.current = null;
    if (dx >= THRESHOLD && onArchive) {
      setAnimating(true);
      setDx(window.innerWidth);
      window.setTimeout(onArchive, 180);
    } else if (dx <= -THRESHOLD) {
      setAnimating(true);
      setDx(-window.innerWidth);
      window.setTimeout(onDelete, 180);
    } else {
      setDx(0);
    }
  }

  const right = dx > 0; // revealing archive
  const active = dx !== 0;

  return (
    <div className="relative overflow-hidden">
      {/* reveal behind the row */}
      {active && (
        <div
          className={`pointer-events-none absolute inset-0 flex items-center text-white ${
            right ? 'justify-start bg-[#15803d] pl-5' : 'justify-end bg-[#dc2626] pr-5'
          }`}
        >
          {right ? <Archive className="h-5 w-5" /> : <Trash2 className="h-5 w-5" />}
        </div>
      )}
      <div
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        style={{ transform: `translateX(${dx}px)`, transition: animating || dx === 0 ? 'transform .18s ease-out' : 'none' }}
        className={`relative touch-pan-y bg-[var(--wm-panel)] ${className}`}
      >
        {children}
      </div>
    </div>
  );
}
