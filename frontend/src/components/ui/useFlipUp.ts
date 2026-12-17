'use client';

import { useLayoutEffect, useState, type RefObject } from 'react';

/**
 * True when a dropdown list would run off the bottom of the window and there is more room above,
 * so the list should open upwards. Measured each time the list opens.
 */
export function useFlipUp(rootRef: RefObject<HTMLElement | null>, open: boolean, neededPx: number): boolean {
  const [flipUp, setFlipUp] = useState(false);
  useLayoutEffect(() => {
    if (!open) return;
    const r = rootRef.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom;
    const above = r.top;
    setFlipUp(below < neededPx && above > below);
  }, [open, rootRef, neededPx]);
  return flipUp;
}
