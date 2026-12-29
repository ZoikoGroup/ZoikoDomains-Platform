'use client';

import React, { useEffect, useRef, useState } from 'react';

type Hsv = { h: number; s: number; v: number };

function hexToHsv(hex: string | undefined): Hsv {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex ?? '').trim());
  if (!m) return { h: 220, s: 0, v: 0.1 };
  const n = parseInt(m[1]!, 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: Math.round(((h * 60) + 360) % 360), s: max ? d / max : 0, v: max };
}

function hsvToHex({ h, s, v }: Hsv): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    const c = v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, '0');
  };
  return `#${f(5)}${f(3)}${f(1)}`;
}

/** A colour picker: a square to choose the shade, a bar for the hue, and a box for a hex code. */
export function ColorPopover({ value, onChange, onReset }: { value?: string; onChange: (hex: string) => void; onReset: () => void }) {
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(value));
  const [hex, setHex] = useState(() => (value && /^#[0-9a-f]{6}$/i.test(value) ? value : hsvToHex(hexToHsv(value))));

  useEffect(() => setHex(hsvToHex(hsv)), [hsv]);

  const apply = (next: Hsv) => {
    setHsv(next);
    onChange(hsvToHex(next));
  };
  const latest = useRef(hsv);
  latest.current = hsv;
  // Drag on the element that was pressed; read the newest colour so the other two values are never stale.
  const drag = (fn: (x: number, y: number, cur: Hsv) => Hsv) => (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (ev: { clientX: number; clientY: number }) => {
      const r = el.getBoundingClientRect();
      const x = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width));
      const y = Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height));
      apply(fn(x, y, latest.current));
    };
    move(e);
    const onMove = (ev: PointerEvent) => move(ev);
    const up = () => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', up);
  };

  return (
    <div className="absolute left-0 top-11 z-10 w-[208px] rounded-xl border border-neutral-200 bg-white p-2.5 shadow-lg">
      <div
        onPointerDown={drag((x, y, c) => ({ ...c, s: x, v: 1 - y }))}
        className="relative h-[120px] w-full cursor-crosshair touch-none rounded-lg"
        style={{ background: `linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,hsl(${hsv.h} 100% 50%))` }}
      >
        <span className="pointer-events-none absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow" style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: hsvToHex(hsv) }} />
      </div>
      <div
        onPointerDown={drag((x, _y, c) => ({ ...c, h: Math.round(x * 359) }))}
        className="relative mt-2.5 h-3 w-full cursor-pointer touch-none rounded-full"
        style={{ background: 'linear-gradient(to right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)' }}
      >
        <span className="pointer-events-none absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow" style={{ left: `${(hsv.h / 359) * 100}%`, background: `hsl(${hsv.h} 100% 50%)` }} />
      </div>
      <div className="mt-2.5 flex items-center gap-2">
        <span className="size-7 shrink-0 rounded-md border border-neutral-300" style={{ background: hsvToHex(hsv) }} />
        <input
          value={hex}
          onChange={(e) => {
            const v = e.target.value;
            setHex(v);
            if (/^#[0-9a-f]{6}$/i.test(v)) apply(hexToHsv(v));
          }}
          spellCheck={false}
          aria-label="Hex colour"
          className="h-7 w-full rounded-md border border-neutral-200 px-2 text-[12px] uppercase text-neutral-800 outline-none focus:border-neutral-400"
        />
      </div>
      <button type="button" onClick={onReset} className="mt-2 w-full rounded-md border border-neutral-200 py-1 text-[11px] font-medium text-neutral-700 hover:bg-neutral-50">
        Default colour
      </button>
    </div>
  );
}
