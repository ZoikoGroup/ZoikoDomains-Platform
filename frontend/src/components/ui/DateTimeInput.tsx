'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react';

type Kind = 'date' | 'time' | 'datetime-local';

const pad = (n: number) => String(n).padStart(2, '0');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

function parseDate(v: string): { y: number; m: number; d: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  return m ? { y: Number(m[1]), m: Number(m[2]) - 1, d: Number(m[3]) } : null;
}
function parseTime(v: string): { h: number; min: number } | null {
  const m = /(?:^|T)(\d{2}):(\d{2})/.exec(v);
  return m ? { h: Number(m[1]), min: Number(m[2]) } : null;
}
const toDate = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;

function display(kind: Kind, value: string): string {
  const d = parseDate(value);
  const t = parseTime(value);
  // Fixed format (not locale based) so the server and the browser always render the same text.
  const dateText = d ? `${pad(d.d)} ${MONTHS[d.m]!.slice(0, 3)} ${d.y}` : '';
  const timeText = t ? `${pad(t.h)}:${pad(t.min)}` : '';
  if (kind === 'date') return dateText;
  if (kind === 'time') return timeText;
  return d ? `${dateText}, ${timeText || '00:00'}` : '';
}

export interface DateTimeInputProps {
  type: Kind;
  value?: string;
  onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  className?: string;
  required?: boolean;
  disabled?: boolean;
  id?: string;
  name?: string;
  placeholder?: string;
  'aria-label'?: string;
}

/**
 * Drop-in replacement for <input type="date | time | datetime-local">. It opens a green themed
 * picker instead of the browser's blue one. Values use the same formats as the native inputs
 * ("2026-12-16", "14:30", "2026-12-16T14:30") and `onChange` reads `e.target.value` as before.
 */
export function DateTimeInput({
  type,
  value = '',
  onChange,
  className = '',
  required,
  disabled,
  id,
  name,
  placeholder,
  'aria-label': ariaLabel,
}: DateTimeInputProps) {
  const [open, setOpen] = useState(false);
  // Open leftwards when the field sits in the right half of the screen, so the popup is never cut off.
  const [alignRight, setAlignRight] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const popId = useId();
  const parsedDate = parseDate(value);
  const parsedTime = parseTime(value);
  const today = new Date();
  const [view, setView] = useState(() => ({ y: parsedDate?.y ?? today.getFullYear(), m: parsedDate?.m ?? today.getMonth() }));
  const webmail = className.includes('--wm-');
  const showDate = type !== 'time';
  const showTime = type !== 'date';

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  function emit(next: string) {
    const target = { value: next, name, id } as { value: string; name?: string; id?: string };
    onChange?.({ target, currentTarget: target } as unknown as React.ChangeEvent<HTMLInputElement>);
  }

  function compose(date: string | null, time: { h: number; min: number } | null): string {
    if (type === 'date') return date ?? '';
    if (type === 'time') return time ? `${pad(time.h)}:${pad(time.min)}` : '';
    const d = date ?? (parsedDate ? toDate(parsedDate.y, parsedDate.m, parsedDate.d) : '');
    const t = time ?? parsedTime ?? { h: 0, min: 0 };
    return d ? `${d}T${pad(t.h)}:${pad(t.min)}` : '';
  }

  function pickDay(y: number, m: number, d: number) {
    emit(compose(toDate(y, m, d), null));
    if (type === 'date') setOpen(false);
  }

  function pickTime(h: number, min: number) {
    emit(compose(null, { h, min }));
  }

  function shiftMonth(delta: number) {
    setView((v) => {
      const d = new Date(v.y, v.m + delta, 1);
      return { y: d.getFullYear(), m: d.getMonth() };
    });
  }

  // Calendar cells for the viewed month (leading blanks to line up the weekday).
  const firstWeekday = new Date(view.y, view.m, 1).getDay();
  const daysInMonth = new Date(view.y, view.m + 1, 0).getDate();
  const cells: Array<number | null> = [...Array(firstWeekday).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  const isSelected = (d: number) => parsedDate?.y === view.y && parsedDate.m === view.m && parsedDate.d === d;
  const isToday = (d: number) => today.getFullYear() === view.y && today.getMonth() === view.m && today.getDate() === d;

  const skin = webmail
    ? 'border-[var(--wm-line)] bg-[var(--wm-panel,var(--wm-bg))] text-[var(--wm-text)]'
    : 'border-[#e5e5e5] bg-white text-[#171717]';
  const shown = display(type, value);

  return (
    <div ref={rootRef} className="relative block w-full" onKeyDown={(e) => e.key === 'Escape' && open && (e.preventDefault(), e.stopPropagation(), setOpen(false))}>
      {required && (
        // Keeps the browser's "please fill this in" check working on forms.
        <input required readOnly tabIndex={-1} aria-hidden="true" value={value} className="pointer-events-none absolute inset-0 h-full w-full opacity-0" />
      )}
      {name && <input type="hidden" name={name} value={value} />}
      <button
        type="button"
        id={id}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={popId}
        onClick={(e) => {
          if (disabled) return;
          const r = e.currentTarget.getBoundingClientRect();
          setAlignRight(r.left + r.width / 2 > window.innerWidth / 2);
          setOpen((o) => !o);
        }}
        className={`${className} flex w-full items-center justify-between gap-2 text-left disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer`}
      >
        <span className={`min-w-0 truncate ${shown ? '' : 'opacity-50'}`}>{shown || placeholder || (type === 'time' ? '--:--' : 'Select date')}</span>
        {type === 'time' ? (
          <Clock aria-hidden="true" strokeWidth={1.5} className="h-4 w-4 shrink-0 opacity-60" />
        ) : (
          <CalendarDays aria-hidden="true" strokeWidth={1.5} className="h-4 w-4 shrink-0 opacity-60" />
        )}
      </button>

      {open && (
        <div
          id={popId}
          role="dialog"
          className={`absolute ${alignRight ? 'right-0' : 'left-0'} z-40 mt-1 flex w-max gap-3 rounded-[10px] border p-3 text-[13px] shadow-[0_8px_24px_rgba(0,0,0,0.16)] ${skin}`}
        >
          {showDate && (
            <div className="w-[224px]">
              <div className="mb-2 flex items-center justify-between">
                <button type="button" aria-label="Previous month" onClick={() => shiftMonth(-1)} className="rounded-[6px] p-1 hover:bg-[#ecfccb] hover:text-[#3f6212] cursor-pointer">
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="font-semibold">
                  {MONTHS[view.m]} {view.y}
                </span>
                <button type="button" aria-label="Next month" onClick={() => shiftMonth(1)} className="rounded-[6px] p-1 hover:bg-[#ecfccb] hover:text-[#3f6212] cursor-pointer">
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
              <div className="grid grid-cols-7 gap-y-0.5 text-center">
                {WEEKDAYS.map((w) => (
                  <span key={w} className="py-1 text-[11px] font-medium opacity-60">
                    {w}
                  </span>
                ))}
                {cells.map((d, i) =>
                  d === null ? (
                    <span key={`b${i}`} />
                  ) : (
                    <button
                      key={d}
                      type="button"
                      onClick={() => pickDay(view.y, view.m, d)}
                      className={`h-8 rounded-[6px] text-[13px] cursor-pointer ${
                        isSelected(d)
                          ? 'bg-[#65a30d] font-semibold text-white'
                          : `hover:bg-[#ecfccb] hover:text-[#3f6212] ${isToday(d) ? 'ring-1 ring-[#65a30d]' : ''}`
                      }`}
                    >
                      {d}
                    </button>
                  ),
                )}
              </div>
              <div className="mt-2 flex items-center justify-between text-[12px]">
                <button
                  type="button"
                  onClick={() => {
                    setView({ y: today.getFullYear(), m: today.getMonth() });
                    pickDay(today.getFullYear(), today.getMonth(), today.getDate());
                  }}
                  className="font-medium text-[#4d7c0f] hover:underline cursor-pointer"
                >
                  Today
                </button>
                {!required && value && (
                  <button
                    type="button"
                    onClick={() => {
                      emit('');
                      setOpen(false);
                    }}
                    className="inline-flex items-center gap-1 opacity-70 hover:opacity-100 cursor-pointer"
                  >
                    <X className="h-3 w-3" /> Clear
                  </button>
                )}
              </div>
            </div>
          )}

          {showTime && (
            <div className="flex gap-1">
              {(['h', 'min'] as const).map((part) => (
                <div key={part} className="flex flex-col">
                  <span className="mb-1 text-center text-[11px] font-medium opacity-60">{part === 'h' ? 'Hour' : 'Min'}</span>
                  <div className="h-[232px] w-12 overflow-y-auto rounded-[6px] border border-black/10 py-0.5">
                    {Array.from({ length: part === 'h' ? 24 : 60 }, (_, n) => n).map((n) => {
                      const on = (part === 'h' ? parsedTime?.h : parsedTime?.min) === n;
                      return (
                        <button
                          key={n}
                          type="button"
                          ref={(el) => {
                            if (el && on && open) el.scrollIntoView({ block: 'nearest' });
                          }}
                          onClick={() => pickTime(part === 'h' ? n : (parsedTime?.h ?? 0), part === 'min' ? n : (parsedTime?.min ?? 0))}
                          className={`block h-7 w-full text-center text-[13px] cursor-pointer ${
                            on ? 'bg-[#65a30d] font-semibold text-white' : 'hover:bg-[#ecfccb] hover:text-[#3f6212]'
                          }`}
                        >
                          {pad(n)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
              {type === 'time' && (
                <div className="flex flex-col justify-end">
                  <button type="button" onClick={() => setOpen(false)} className="rounded-[6px] bg-[#D8EC36] px-2 py-1 text-[12px] font-semibold text-[#181a15] hover:bg-[#cbe028] cursor-pointer">
                    Done
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {type === 'datetime-local' && open && (
        <span className="sr-only" aria-live="polite">
          {shown}
        </span>
      )}
    </div>
  );
}
