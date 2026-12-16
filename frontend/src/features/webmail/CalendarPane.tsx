'use client';
// Calendar view inside webmail: the mailbox's calendars on the mail server (CalDAV), month and
// week views, and a simple editor to add, change and delete events.
import { DateTimeInput } from '@/components/ui/DateTimeInput';
import { Select } from '@/components/ui/ListSelect';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, MapPin, Plus, Repeat, Trash2, X } from 'lucide-react';
import { calendarApi, WebmailApiError, type WmCalendar, type WmEvent, type WmEventInput } from '@/lib/webmail-api';

type Mode = 'month' | 'week';
const DAY = 86_400_000;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const HOUR_PX = 44;
const FALLBACK_COLOR = '#65a30d';

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
/** Monday of the week containing d. */
const startOfWeek = (d: Date) => addDays(startOfDay(d), -((d.getDay() + 6) % 7));
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fromYmd = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y!, m! - 1, d!);
};
const hm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const timeLabel = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** Local start/end of an event (all-day end is exclusive). */
function span(e: WmEvent): { s: Date; e: Date } {
  return e.allDay ? { s: fromYmd(e.start), e: fromYmd(e.end) } : { s: new Date(e.start), e: new Date(e.end) };
}
function onDay(e: WmEvent, day: Date): boolean {
  const { s, e: en } = span(e);
  const d0 = day.getTime();
  const d1 = addDays(day, 1).getTime();
  return s.getTime() < d1 && (en.getTime() > d0 || (en.getTime() === s.getTime() && s.getTime() >= d0));
}

interface Draft {
  id: string | null;
  calendarId: string;
  title: string;
  allDay: boolean;
  date: string;
  endDate: string;
  startTime: string;
  endTime: string;
  location: string;
  description: string;
  recurring: boolean;
}

function draftFor(day: Date, calendarId: string, hour = 9): Draft {
  return {
    id: null,
    calendarId,
    title: '',
    allDay: false,
    date: ymd(day),
    endDate: ymd(day),
    startTime: `${String(hour).padStart(2, '0')}:00`,
    endTime: `${String(Math.min(hour + 1, 23)).padStart(2, '0')}:${hour >= 23 ? '59' : '00'}`,
    location: '',
    description: '',
    recurring: false,
  };
}

function draftFromEvent(ev: WmEvent): Draft {
  const { s, e } = span(ev);
  const endDay = ev.allDay ? addDays(e, -1) : e;
  return {
    id: ev.id,
    calendarId: ev.calendarId,
    title: ev.title,
    allDay: ev.allDay,
    date: ymd(s),
    endDate: ymd(endDay < s ? s : endDay),
    startTime: hm(s),
    endTime: hm(e),
    location: ev.location ?? '',
    description: ev.description ?? '',
    recurring: ev.recurring,
  };
}

function toInput(d: Draft): WmEventInput | string {
  if (!d.title.trim()) return 'Add a title.';
  if (d.allDay) {
    if (d.endDate < d.date) return 'The end date is before the start date.';
    return { title: d.title.trim(), allDay: true, start: d.date, end: ymd(addDays(fromYmd(d.endDate), 1)), location: d.location || null, description: d.description || null };
  }
  const start = new Date(`${d.date}T${d.startTime}`);
  const end = new Date(`${d.endDate}T${d.endTime}`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 'Enter a valid date and time.';
  if (end <= start) return 'The end must be after the start.';
  return { title: d.title.trim(), allDay: false, start: start.toISOString(), end: end.toISOString(), location: d.location || null, description: d.description || null };
}

export function CalendarPane({ onError }: { onError?: (message: string) => void }) {
  const [mode, setMode] = useState<Mode>('month');
  const [cursor, setCursor] = useState(() => startOfDay(new Date()));
  const [calendars, setCalendars] = useState<WmCalendar[] | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [events, setEvents] = useState<WmEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const range = useMemo(() => {
    if (mode === 'week') {
      const from = startOfWeek(cursor);
      return { from, to: addDays(from, 7) };
    }
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const from = startOfWeek(first);
    return { from, to: addDays(from, 42) };
  }, [mode, cursor]);

  useEffect(() => {
    calendarApi
      .calendars()
      .then(setCalendars)
      .catch((e: unknown) => {
        setCalendars([]);
        setError(e instanceof WebmailApiError ? e.message : 'Could not load your calendars.');
      });
  }, []);

  const load = useCallback(async () => {
    if (!calendars?.length) return;
    setLoading(true);
    setError(null);
    try {
      const lists = await Promise.all(calendars.map((c) => calendarApi.events(c.id, range.from, range.to)));
      setEvents(lists.flat());
    } catch (e) {
      setError(e instanceof WebmailApiError ? e.message : 'Could not load events.');
    } finally {
      setLoading(false);
    }
  }, [calendars, range]);

  useEffect(() => {
    void load();
  }, [load]);

  const colorOf = useMemo(() => {
    const m = new Map(calendars?.map((c) => [c.id, c.color ?? FALLBACK_COLOR]) ?? []);
    return (id: string) => m.get(id) ?? FALLBACK_COLOR;
  }, [calendars]);

  const visible = events.filter((e) => !hidden.has(e.calendarId));
  const today = startOfDay(new Date());
  const defaultCal = calendars?.[0]?.id ?? '';

  function step(dir: number) {
    setCursor((c) => (mode === 'week' ? addDays(c, 7 * dir) : new Date(c.getFullYear(), c.getMonth() + dir, 1)));
  }

  function openNew(day: Date, hour?: number) {
    if (!defaultCal) return;
    setFormError(null);
    setDraft(draftFor(day, defaultCal, hour));
  }
  function openEvent(ev: WmEvent) {
    setFormError(null);
    setDraft(draftFromEvent(ev));
  }

  async function save() {
    if (!draft) return;
    const input = toInput(draft);
    if (typeof input === 'string') return setFormError(input);
    setSaving(true);
    setFormError(null);
    try {
      if (draft.id) await calendarApi.update(draft.id, input);
      else await calendarApi.create(draft.calendarId, input);
      setDraft(null);
      await load();
    } catch (e) {
      setFormError(e instanceof WebmailApiError ? e.message : 'Could not save the event.');
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!draft?.id || !window.confirm('Delete this event?')) return;
    setSaving(true);
    try {
      await calendarApi.remove(draft.id);
      setDraft(null);
      await load();
    } catch (e) {
      const msg = e instanceof WebmailApiError ? e.message : 'Could not delete the event.';
      setFormError(msg);
      onError?.(msg);
    } finally {
      setSaving(false);
    }
  }

  const title =
    mode === 'month'
      ? cursor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
      : `${range.from.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} – ${addDays(range.to, -1).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`;

  const chip = (ev: WmEvent) => (
    <button
      key={`${ev.id}-${ev.start}`}
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        openEvent(ev);
      }}
      title={ev.title}
      className="flex w-full items-center gap-1 truncate rounded-[4px] px-1 py-[1px] text-left text-[11.5px] hover:bg-[var(--wm-hover2)]"
    >
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: colorOf(ev.calendarId) }} />
      {!ev.allDay && <span className="shrink-0 text-[var(--wm-muted)]">{timeLabel(new Date(ev.start))}</span>}
      <span className="truncate">{ev.title}</span>
    </button>
  );

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--wm-panel)]">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--wm-line)] px-4 py-2.5">
        <button
          type="button"
          onClick={() => openNew(mode === 'week' ? startOfWeek(cursor) : today)}
          disabled={!defaultCal}
          className="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-[var(--wm-accent)] px-3 text-[13px] font-semibold text-[#171717] hover:bg-[var(--wm-accent-hover)] disabled:opacity-50"
        >
          <Plus className="h-4 w-4" /> New event
        </button>
        <button type="button" onClick={() => setCursor(today)} className="h-8 rounded-[8px] border border-[var(--wm-line)] px-3 text-[13px] hover:bg-[var(--wm-hover)]">
          Today
        </button>
        <button type="button" aria-label="Previous" onClick={() => step(-1)} className="flex h-8 w-8 items-center justify-center rounded-[8px] hover:bg-[var(--wm-hover)]">
          <ChevronLeft className="h-4 w-4" />
        </button>
        <button type="button" aria-label="Next" onClick={() => step(1)} className="flex h-8 w-8 items-center justify-center rounded-[8px] hover:bg-[var(--wm-hover)]">
          <ChevronRight className="h-4 w-4" />
        </button>
        <h2 className="mr-auto text-[15px] font-semibold">{title}</h2>
        {loading && <span className="text-[12px] text-[var(--wm-muted)]">Loading…</span>}
        <div className="flex rounded-[8px] border border-[var(--wm-line)] p-0.5 text-[12.5px]">
          {(['week', 'month'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`rounded-[6px] px-3 py-1 capitalize ${mode === m ? 'bg-[var(--wm-hover2)] font-semibold' : 'text-[var(--wm-muted)]'}`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>

      {/* Calendar list */}
      {calendars && calendars.length > 1 && (
        <div className="flex flex-wrap gap-3 border-b border-[var(--wm-line)] px-4 py-1.5 text-[12.5px]">
          {calendars.map((c) => (
            <label key={c.id} className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={!hidden.has(c.id)}
                onChange={() =>
                  setHidden((h) => {
                    const n = new Set(h);
                    if (n.has(c.id)) n.delete(c.id);
                    else n.add(c.id);
                    return n;
                  })
                }
                style={{ accentColor: c.color ?? FALLBACK_COLOR }}
              />
              {c.name}
            </label>
          ))}
        </div>
      )}

      {error && <div className="border-b border-[var(--wm-line)] bg-red-50 px-4 py-2 text-[13px] text-red-700">{error}</div>}

      {mode === 'month' ? (
        <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-[auto_repeat(6,minmax(0,1fr))] overflow-auto">
          {WEEKDAYS.map((d) => (
            <div key={d} className="border-b border-[var(--wm-line)] px-2 py-1 text-[11.5px] font-medium uppercase text-[var(--wm-muted)]">
              {d}
            </div>
          ))}
          {Array.from({ length: 42 }, (_, i) => addDays(range.from, i)).map((day) => {
            const dayEvents = visible.filter((e) => onDay(e, day));
            const inMonth = day.getMonth() === cursor.getMonth();
            return (
              <div
                key={day.toISOString()}
                onClick={() => openNew(day)}
                className={`min-h-[84px] cursor-pointer overflow-hidden border-b border-r border-[var(--wm-line2)] p-1 hover:bg-[var(--wm-hover)] ${inMonth ? '' : 'bg-[var(--wm-bg)] text-[var(--wm-faint)]'}`}
              >
                <div className="mb-0.5 flex">
                  <span
                    className={`flex h-6 w-6 items-center justify-center rounded-full text-[12px] ${sameDay(day, today) ? 'bg-[var(--wm-accent)] font-semibold text-[#171717]' : ''}`}
                  >
                    {day.getDate()}
                  </span>
                </div>
                {dayEvents.slice(0, 3).map(chip)}
                {dayEvents.length > 3 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setCursor(day);
                      setMode('week');
                    }}
                    className="px-1 text-[11px] text-[var(--wm-muted)] hover:underline"
                  >
                    +{dayEvents.length - 3} more
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* Day headers + all-day row */}
          <div className="grid grid-cols-[56px_repeat(7,minmax(0,1fr))] border-b border-[var(--wm-line)]">
            <div />
            {Array.from({ length: 7 }, (_, i) => addDays(range.from, i)).map((day) => (
              <div key={day.toISOString()} className="border-l border-[var(--wm-line2)] px-1 py-1 text-center">
                <div className="text-[11px] uppercase text-[var(--wm-muted)]">{WEEKDAYS[i(day)]}</div>
                <div
                  className={`mx-auto flex h-7 w-7 items-center justify-center rounded-full text-[14px] ${sameDay(day, today) ? 'bg-[var(--wm-accent)] font-semibold text-[#171717]' : ''}`}
                >
                  {day.getDate()}
                </div>
                <div className="mt-0.5 space-y-0.5">{visible.filter((e) => e.allDay && onDay(e, day)).map(chip)}</div>
              </div>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="relative grid grid-cols-[56px_repeat(7,minmax(0,1fr))]" style={{ height: HOUR_PX * 24 }}>
              <div>
                {HOURS.map((h) => (
                  <div key={h} className="pr-1 text-right text-[10.5px] text-[var(--wm-faint)]" style={{ height: HOUR_PX }}>
                    {h === 0 ? '' : timeLabel(new Date(2000, 0, 1, h))}
                  </div>
                ))}
              </div>
              {Array.from({ length: 7 }, (_, i) => addDays(range.from, i)).map((day) => {
                const timed = visible.filter((e) => !e.allDay && onDay(e, day));
                return (
                  <div key={day.toISOString()} className="relative border-l border-[var(--wm-line2)]">
                    {HOURS.map((h) => (
                      <div
                        key={h}
                        onClick={() => openNew(day, h)}
                        className="cursor-pointer border-b border-[var(--wm-line2)] hover:bg-[var(--wm-hover)]"
                        style={{ height: HOUR_PX }}
                      />
                    ))}
                    {timed.map((ev) => {
                      const { s, e } = span(ev);
                      const dayStart = day.getTime();
                      const top = Math.max(0, (s.getTime() - dayStart) / 3_600_000) * HOUR_PX;
                      const bottom = Math.min(24, (e.getTime() - dayStart) / 3_600_000) * HOUR_PX;
                      const color = colorOf(ev.calendarId);
                      return (
                        <button
                          key={`${ev.id}-${ev.start}`}
                          type="button"
                          onClick={() => openEvent(ev)}
                          className="absolute left-0.5 right-0.5 overflow-hidden rounded-[6px] px-1.5 py-0.5 text-left text-[11.5px] leading-tight text-[#171717]"
                          style={{ top, height: Math.max(18, bottom - top - 1), background: `${color}33`, borderLeft: `3px solid ${color}` }}
                        >
                          <div className="truncate font-semibold">{ev.title}</div>
                          <div className="truncate opacity-75">
                            {timeLabel(s)} – {timeLabel(e)}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {calendars && calendars.length === 0 && !error && (
        <p className="px-4 py-3 text-[13px] text-[var(--wm-muted)]">No calendars were found for this mailbox.</p>
      )}

      {draft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--wm-overlay)] p-4" onClick={() => !saving && setDraft(null)}>
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
            className="w-full max-w-md space-y-3 rounded-[12px] bg-[var(--wm-panel)] p-5 text-[13.5px] shadow-xl"
          >
            <div className="flex items-center">
              <h3 className="flex-1 text-[15px] font-semibold">{draft.id ? 'Edit event' : 'New event'}</h3>
              <button type="button" aria-label="Close" onClick={() => setDraft(null)} className="rounded p-1 hover:bg-[var(--wm-hover)]">
                <X className="h-4 w-4" />
              </button>
            </div>
            {draft.recurring && (
              <p className="flex items-center gap-1.5 rounded-[8px] bg-[var(--wm-chip)] px-2 py-1.5 text-[12.5px]">
                <Repeat className="h-3.5 w-3.5" /> This is a repeating event. It can be deleted here; changing it isn&apos;t supported yet.
              </p>
            )}
            <input
              autoFocus
              required
              maxLength={300}
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              placeholder="Title"
              className="h-9 w-full rounded-[8px] border border-[var(--wm-line)] bg-transparent px-3 outline-none focus:border-[var(--wm-muted)]"
            />
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={draft.allDay} onChange={(e) => setDraft({ ...draft, allDay: e.target.checked })} /> All day
            </label>
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <DateTimeInput type="date" required value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value, endDate: e.target.value > draft.endDate ? e.target.value : draft.endDate })} className={field} />
              {!draft.allDay && <DateTimeInput type="time" required value={draft.startTime} onChange={(e) => setDraft({ ...draft, startTime: e.target.value })} className={field} />}
              <DateTimeInput type="date" required value={draft.endDate} onChange={(e) => setDraft({ ...draft, endDate: e.target.value })} className={field} />
              {!draft.allDay && <DateTimeInput type="time" required value={draft.endTime} onChange={(e) => setDraft({ ...draft, endTime: e.target.value })} className={field} />}
            </div>
            {!draft.id && calendars && calendars.length > 1 && (
              <Select value={draft.calendarId} onChange={(e) => setDraft({ ...draft, calendarId: e.target.value })} className={`${field} w-full`}>
                {calendars.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            )}
            <div className="flex items-center gap-2">
              <MapPin className="h-4 w-4 text-[var(--wm-muted)]" />
              <input maxLength={500} value={draft.location} onChange={(e) => setDraft({ ...draft, location: e.target.value })} placeholder="Location" className={`${field} flex-1`} />
            </div>
            <textarea
              maxLength={5000}
              rows={3}
              value={draft.description}
              onChange={(e) => setDraft({ ...draft, description: e.target.value })}
              placeholder="Description"
              className="w-full rounded-[8px] border border-[var(--wm-line)] bg-transparent px-3 py-2 outline-none focus:border-[var(--wm-muted)]"
            />
            {formError && <p className="text-[12.5px] text-red-600">{formError}</p>}
            <div className="flex items-center gap-2">
              {draft.id && (
                <button type="button" onClick={() => void remove()} disabled={saving} className="inline-flex items-center gap-1 rounded-[8px] px-2 py-1.5 text-red-600 hover:bg-red-50 disabled:opacity-50">
                  <Trash2 className="h-4 w-4" /> Delete
                </button>
              )}
              <span className="flex-1" />
              <button type="button" onClick={() => setDraft(null)} className="rounded-[8px] px-3 py-1.5 hover:bg-[var(--wm-hover)]">
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || draft.recurring}
                className="rounded-[8px] bg-[var(--wm-accent)] px-4 py-1.5 font-semibold text-[#171717] hover:bg-[var(--wm-accent-hover)] disabled:opacity-50"
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}

const field = 'h-9 rounded-[8px] border border-[var(--wm-line)] bg-transparent px-2 outline-none focus:border-[var(--wm-muted)]';
/** Monday-first weekday index. */
const i = (d: Date) => (d.getDay() + 6) % 7;
