// Calendar for webmail users, over CalDAV on the reseller's mail server (Openprovider: SOGo at
// https://mail.op-email.eu/SOGo/dav/). Signs in with the same mailbox address + password as webmail.
// Plain fetch + small XML/iCalendar handling: we only need list calendars, list events in a range,
// and create/update/delete simple events.
import { randomUUID } from 'node:crypto';
import { WebmailAuthError, WebmailUnavailableError, type WebmailCredentials } from './connector.js';

export interface CalendarInfo {
  id: string; // href of the collection
  name: string;
  color: string | null;
}

export interface CalendarEvent {
  id: string; // href of the event resource
  calendarId: string;
  uid: string;
  title: string;
  start: string; // ISO (UTC) or YYYY-MM-DD when allDay
  end: string;
  allDay: boolean;
  location: string | null;
  description: string | null;
  recurring: boolean;
}

export interface CalendarEventInput {
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location?: string | null;
  description?: string | null;
}

export interface CalendarConnector {
  listCalendars(creds: WebmailCredentials): Promise<CalendarInfo[]>;
  listEvents(creds: WebmailCredentials, calendarId: string, from: Date, to: Date): Promise<CalendarEvent[]>;
  createEvent(creds: WebmailCredentials, calendarId: string, input: CalendarEventInput): Promise<CalendarEvent>;
  updateEvent(creds: WebmailCredentials, eventId: string, input: CalendarEventInput): Promise<CalendarEvent>;
  deleteEvent(creds: WebmailCredentials, eventId: string): Promise<void>;
}

export class CalendarNotFoundError extends Error {}
export class CalendarUnsupportedError extends Error {}

/* ---------------- XML helpers (namespace-prefix tolerant) ---------------- */

const tag = (name: string) => new RegExp(`<(?:[\\w-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`, 'gi');

function all(xml: string, name: string): string[] {
  return [...xml.matchAll(tag(name))].map((m) => m[1] ?? '');
}
function first(xml: string, name: string): string | null {
  return all(xml, name)[0] ?? null;
}
function hasEmpty(xml: string, name: string): boolean {
  return new RegExp(`<(?:[\\w-]+:)?${name}(?:\\s[^>]*)?/?>`, 'i').test(xml);
}
function unxml(s: string): string {
  return s
    .replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#13;/g, '\r')
    .replace(/&amp;/g, '&')
    .trim();
}

/* ---------------- iCalendar helpers ---------------- */

function unfold(ics: string): string[] {
  return ics.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
}
function icsUnescape(v: string): string {
  return v.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
}
function icsEscape(v: string): string {
  return v.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** Offset (ms) of a time zone at a given instant. */
function tzOffset(tz: string, at: Date): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(at);
    const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - at.getTime();
  } catch {
    return 0;
  }
}

interface IcsTime {
  value: string;
  allDay: boolean;
}

function parseIcsTime(params: string, raw: string): IcsTime | null {
  const v = raw.trim();
  if (/VALUE=DATE(?!-)/i.test(params) || /^\d{8}$/.test(v)) {
    const m = /^(\d{4})(\d{2})(\d{2})/.exec(v);
    return m ? { value: `${m[1]}-${m[2]}-${m[3]}`, allDay: true } : null;
  }
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v);
  if (!m) return null;
  const utc = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!);
  if (m[7] === 'Z') return { value: new Date(utc).toISOString(), allDay: false };
  const tz = /TZID=("?)([^;:"]+)\1/i.exec(params)?.[2];
  // Local wall time in tz → UTC (two passes handle DST edges well enough).
  let t = utc;
  if (tz) {
    t = utc - tzOffset(tz, new Date(utc));
    t = utc - tzOffset(tz, new Date(t));
  }
  return { value: new Date(t).toISOString(), allDay: false };
}

function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Parses each VEVENT of a calendar object (with server-side expansion, one per occurrence). */
export function parseEvents(ics: string, href: string, calendarId: string): CalendarEvent[] {
  const out: CalendarEvent[] = [];
  let cur: Record<string, { params: string; value: string }> | null = null;
  for (const line of unfold(ics)) {
    if (/^BEGIN:VEVENT$/i.test(line)) cur = {};
    else if (/^END:VEVENT$/i.test(line) && cur) {
      const start = cur.DTSTART ? parseIcsTime(cur.DTSTART.params, cur.DTSTART.value) : null;
      if (start) {
        let end = cur.DTEND ? parseIcsTime(cur.DTEND.params, cur.DTEND.value) : null;
        if (!end) {
          end = start.allDay
            ? { value: addDays(start.value, 1), allDay: true }
            : { value: new Date(Date.parse(start.value) + 3600_000).toISOString(), allDay: false };
        }
        out.push({
          id: href,
          calendarId,
          uid: cur.UID?.value ?? href,
          title: icsUnescape(cur.SUMMARY?.value ?? '(No title)'),
          start: start.value,
          end: end.value,
          allDay: start.allDay,
          location: cur.LOCATION ? icsUnescape(cur.LOCATION.value) : null,
          description: cur.DESCRIPTION ? icsUnescape(cur.DESCRIPTION.value) : null,
          recurring: Boolean(cur.RRULE || cur['RECURRENCE-ID']),
        });
      }
      cur = null;
    } else if (cur) {
      const m = /^([A-Z-]+)((?:;[^:]*)?):(.*)$/i.exec(line);
      if (m) {
        const key = m[1]!.toUpperCase();
        if (!cur[key]) cur[key] = { params: m[2] ?? '', value: m[3] ?? '' };
      }
    }
  }
  return out;
}

function icsStamp(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

export function buildIcs(uid: string, input: CalendarEventInput): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Zoiko//Webmail Calendar//EN', 'BEGIN:VEVENT'];
  lines.push(`UID:${uid}`, `DTSTAMP:${icsStamp(new Date())}`);
  if (input.allDay) {
    lines.push(`DTSTART;VALUE=DATE:${input.start.slice(0, 10).replace(/-/g, '')}`);
    lines.push(`DTEND;VALUE=DATE:${input.end.slice(0, 10).replace(/-/g, '')}`);
  } else {
    lines.push(`DTSTART:${icsStamp(new Date(input.start))}`, `DTEND:${icsStamp(new Date(input.end))}`);
  }
  lines.push(`SUMMARY:${icsEscape(input.title)}`);
  if (input.location) lines.push(`LOCATION:${icsEscape(input.location)}`);
  if (input.description) lines.push(`DESCRIPTION:${icsEscape(input.description)}`);
  lines.push('END:VEVENT', 'END:VCALENDAR', '');
  return lines.join('\r\n');
}

/* ---------------- CalDAV connector ---------------- */

export interface CalDavConfig {
  /** DAV root, e.g. https://mail.op-email.eu/SOGo/dav/ ; the calendar home is <root><address>/Calendar/ */
  baseUrl: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export class CalDavConnector implements CalendarConnector {
  private readonly root: URL;
  private readonly fetch: typeof fetch;
  constructor(private readonly cfg: CalDavConfig) {
    this.root = new URL(cfg.baseUrl.endsWith('/') ? cfg.baseUrl : `${cfg.baseUrl}/`);
    this.fetch = cfg.fetchImpl ?? fetch;
  }

  private home(creds: WebmailCredentials): URL {
    return new URL(`${encodeURIComponent(creds.address)}/Calendar/`, this.root);
  }

  /** Only hrefs on the same server, inside this user's calendar home, may be touched. */
  private own(creds: WebmailCredentials, href: string): URL {
    const url = new URL(href, this.root);
    const home = this.home(creds);
    if (url.origin !== home.origin || !decodeURIComponent(url.pathname).startsWith(decodeURIComponent(home.pathname))) {
      throw new CalendarNotFoundError('Calendar not found.');
    }
    return url;
  }

  private async req(
    creds: WebmailCredentials,
    method: string,
    url: URL,
    body?: string,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; text: string; headers: Headers }> {
    let res: Response;
    try {
      res = await this.fetch(url, {
        method,
        headers: {
          Authorization: `Basic ${Buffer.from(`${creds.address}:${creds.password}`).toString('base64')}`,
          ...(body ? { 'Content-Type': method === 'PUT' ? 'text/calendar; charset=utf-8' : 'application/xml; charset=utf-8' } : {}),
          ...headers,
        },
        body,
        redirect: 'follow',
        signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 15_000),
      });
    } catch {
      throw new WebmailUnavailableError('The calendar server could not be reached. Try again shortly.');
    }
    const text = await res.text();
    if (res.status === 401) throw new WebmailAuthError();
    if (res.status === 404 || res.status === 410) throw new CalendarNotFoundError('Not found.');
    if (res.status >= 500) throw new WebmailUnavailableError('The calendar server had a problem. Try again shortly.');
    return { status: res.status, text, headers: res.headers };
  }

  async listCalendars(creds: WebmailCredentials): Promise<CalendarInfo[]> {
    const body = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/">
  <d:prop><d:resourcetype/><d:displayname/><a:calendar-color/></d:prop>
</d:propfind>`;
    const { text } = await this.req(creds, 'PROPFIND', this.home(creds), body, { Depth: '1' });
    const out: CalendarInfo[] = [];
    for (const r of all(text, 'response')) {
      const href = unxml(first(r, 'href') ?? '');
      const rt = first(r, 'resourcetype') ?? '';
      if (!href || !hasEmpty(rt, 'calendar')) continue;
      const color = unxml(first(r, 'calendar-color') ?? '');
      out.push({
        id: href,
        name: unxml(first(r, 'displayname') ?? '') || 'Calendar',
        color: /^#[0-9a-f]{6}/i.test(color) ? color.slice(0, 7) : null,
      });
    }
    return out;
  }

  async listEvents(creds: WebmailCredentials, calendarId: string, from: Date, to: Date): Promise<CalendarEvent[]> {
    const url = this.own(creds, calendarId);
    const range = `start="${icsStamp(from)}" end="${icsStamp(to)}"`;
    const body = `<?xml version="1.0" encoding="utf-8"?>
<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:prop><d:getetag/><c:calendar-data><c:expand ${range}/></c:calendar-data></d:prop>
  <c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range ${range}/></c:comp-filter></c:comp-filter></c:filter>
</c:calendar-query>`;
    const { text } = await this.req(creds, 'REPORT', url, body, { Depth: '1' });
    const events: CalendarEvent[] = [];
    for (const r of all(text, 'response')) {
      const href = unxml(first(r, 'href') ?? '');
      const data = first(r, 'calendar-data');
      if (!href || !data) continue;
      for (const e of parseEvents(unxml(data), href, calendarId)) {
        // Without server-side expansion a recurring master may fall outside the range; keep only overlaps.
        const s = Date.parse(e.allDay ? `${e.start}T00:00:00Z` : e.start);
        const en = Date.parse(e.allDay ? `${e.end}T00:00:00Z` : e.end);
        if (en > from.getTime() && s < to.getTime()) events.push(e);
      }
    }
    return events.sort((a, b) => a.start.localeCompare(b.start));
  }

  async createEvent(creds: WebmailCredentials, calendarId: string, input: CalendarEventInput): Promise<CalendarEvent> {
    const cal = this.own(creds, calendarId);
    const uid = randomUUID();
    const url = new URL(`${uid}.ics`, cal.href.endsWith('/') ? cal : new URL(`${cal.href}/`));
    await this.req(creds, 'PUT', url, buildIcs(uid, input), { 'If-None-Match': '*' });
    return this.toEvent(url.pathname, calendarId, uid, input);
  }

  async updateEvent(creds: WebmailCredentials, eventId: string, input: CalendarEventInput): Promise<CalendarEvent> {
    const url = this.own(creds, eventId);
    const { text } = await this.req(creds, 'GET', url);
    const existing = parseEvents(text, eventId, '')[0];
    if (!existing) throw new CalendarNotFoundError('Event not found.');
    if (/RRULE:/i.test(text)) {
      throw new CalendarUnsupportedError('Repeating events can only be changed in the full calendar for now.');
    }
    await this.req(creds, 'PUT', url, buildIcs(existing.uid, input));
    const calendarId = url.pathname.replace(/[^/]+$/, '');
    return this.toEvent(url.pathname, calendarId, existing.uid, input);
  }

  async deleteEvent(creds: WebmailCredentials, eventId: string): Promise<void> {
    await this.req(creds, 'DELETE', this.own(creds, eventId));
  }

  private toEvent(href: string, calendarId: string, uid: string, input: CalendarEventInput): CalendarEvent {
    return {
      id: href,
      calendarId,
      uid,
      title: input.title,
      start: input.allDay ? input.start.slice(0, 10) : new Date(input.start).toISOString(),
      end: input.allDay ? input.end.slice(0, 10) : new Date(input.end).toISOString(),
      allDay: input.allDay,
      location: input.location ?? null,
      description: input.description ?? null,
      recurring: false,
    };
  }
}
