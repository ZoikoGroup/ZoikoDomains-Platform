import { describe, expect, it } from 'vitest';
import { buildIcs, CalDavConnector, CalendarNotFoundError, parseEvents } from '../src/webmail/calendar.js';
import { WebmailAuthError } from '../src/webmail/connector.js';

const creds = { address: 'support@example.com', password: 'pw' };
const HOME = '/SOGo/dav/support%40example.com/Calendar/';

/** Tiny in-memory CalDAV server (SOGo-shaped responses). */
function fakeDav() {
  const store = new Map<string, string>();
  const calls: Array<{ method: string; path: string; headers: Record<string, string> }> = [];
  const fetchImpl = (async (input: URL | string, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ method: init.method ?? 'GET', path: url.pathname, headers });
    if (headers.Authorization !== `Basic ${Buffer.from('support@example.com:pw').toString('base64')}`) {
      return new Response('', { status: 401 });
    }
    const body = String(init.body ?? '');
    switch (init.method) {
      case 'PROPFIND':
        return new Response(
          `<?xml version="1.0"?><D:multistatus xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav" xmlns:x1="http://apple.com/ns/ical/">
<D:response><D:href>${HOME}</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
<D:response><D:href>${HOME}personal/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/><C:calendar/></D:resourcetype><D:displayname>Personal Calendar</D:displayname><x1:calendar-color>#AECB2FFF</x1:calendar-color></D:prop></D:propstat></D:response>
</D:multistatus>`,
          { status: 207 },
        );
      case 'REPORT': {
        const rows = [...store.entries()]
          .filter(([p]) => p.startsWith(url.pathname))
          .map(([p, ics]) => `<D:response><D:href>${p}</D:href><D:propstat><D:prop><C:calendar-data>${ics.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</C:calendar-data></D:prop></D:propstat></D:response>`);
        return new Response(`<D:multistatus xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">${rows.join('')}</D:multistatus>`, { status: 207 });
      }
      case 'PUT':
        if (headers['If-None-Match'] === '*' && store.has(url.pathname)) return new Response('', { status: 412 });
        store.set(url.pathname, body);
        return new Response('', { status: 201 });
      case 'DELETE':
        if (!store.delete(url.pathname)) return new Response('', { status: 404 });
        return new Response(null, { status: 204 });
      default: {
        const ics = store.get(url.pathname);
        return ics ? new Response(ics, { status: 200 }) : new Response('', { status: 404 });
      }
    }
  }) as typeof fetch;
  return { store, calls, fetchImpl };
}

describe('CalDavConnector', () => {
  it('lists only calendar collections, with name and colour', async () => {
    const dav = fakeDav();
    const c = new CalDavConnector({ baseUrl: 'https://mail.test/SOGo/dav/', fetchImpl: dav.fetchImpl });
    const cals = await c.listCalendars(creds);
    expect(cals).toEqual([{ id: `${HOME}personal/`, name: 'Personal Calendar', color: '#AECB2F' }]);
    expect(dav.calls[0]).toMatchObject({ method: 'PROPFIND', path: HOME });
  });

  it('creates, lists, updates and deletes an event', async () => {
    const dav = fakeDav();
    const c = new CalDavConnector({ baseUrl: 'https://mail.test/SOGo/dav/', fetchImpl: dav.fetchImpl });
    const cal = `${HOME}personal/`;
    const created = await c.createEvent(creds, cal, {
      title: 'Standup, daily; team',
      start: '2026-12-15T09:00:00Z',
      end: '2026-12-15T09:30:00Z',
      allDay: false,
      location: 'Room 1',
    });
    expect(created.id.startsWith(cal)).toBe(true);

    let events = await c.listEvents(creds, cal, new Date('2026-12-14T00:00:00Z'), new Date('2026-12-21T00:00:00Z'));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ title: 'Standup, daily; team', start: '2026-12-15T09:00:00.000Z', location: 'Room 1', allDay: false });

    // outside the range
    expect(await c.listEvents(creds, cal, new Date('2027-01-01'), new Date('2027-01-08'))).toHaveLength(0);

    await c.updateEvent(creds, created.id, { title: 'Holiday', start: '2026-12-16', end: '2026-12-17', allDay: true });
    events = await c.listEvents(creds, cal, new Date('2026-12-14T00:00:00Z'), new Date('2026-12-21T00:00:00Z'));
    expect(events[0]).toMatchObject({ title: 'Holiday', start: '2026-12-16', end: '2026-12-17', allDay: true, uid: created.uid });

    await c.deleteEvent(creds, created.id);
    expect(dav.store.size).toBe(0);
  });

  it('refuses hrefs outside the signed-in user calendar home', async () => {
    const dav = fakeDav();
    const c = new CalDavConnector({ baseUrl: 'https://mail.test/SOGo/dav/', fetchImpl: dav.fetchImpl });
    await expect(c.deleteEvent(creds, '/SOGo/dav/other%40example.com/Calendar/personal/x.ics')).rejects.toBeInstanceOf(CalendarNotFoundError);
    await expect(c.deleteEvent(creds, 'https://evil.test/SOGo/dav/support%40example.com/Calendar/x.ics')).rejects.toBeInstanceOf(CalendarNotFoundError);
    expect(dav.calls).toHaveLength(0);
  });

  it('maps 401 to a sign-in error', async () => {
    const dav = fakeDav();
    const c = new CalDavConnector({ baseUrl: 'https://mail.test/SOGo/dav/', fetchImpl: dav.fetchImpl });
    await expect(c.listCalendars({ ...creds, password: 'wrong' })).rejects.toBeInstanceOf(WebmailAuthError);
  });
});

describe('iCalendar parsing', () => {
  it('converts TZID times to UTC and handles folded lines', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'UID:abc',
      'DTSTART;TZID=Asia/Kolkata:20261215T100000',
      'DTEND;TZID=Asia/Kolkata:20261215T110000',
      'SUMMARY:Long',
      '  title',
      'RRULE:FREQ=WEEKLY',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    const [e] = parseEvents(ics, '/x.ics', '/cal/');
    expect(e).toMatchObject({ start: '2026-12-15T04:30:00.000Z', end: '2026-12-15T05:30:00.000Z', title: 'Long title', recurring: true });
  });

  it('round-trips escaped text through buildIcs', () => {
    const ics = buildIcs('u1', { title: 'a, b; c\\d', start: '2026-01-01', end: '2026-01-02', allDay: true, description: 'line1\nline2' });
    const [e] = parseEvents(ics, '/x.ics', '/cal/');
    expect(e).toMatchObject({ title: 'a, b; c\\d', description: 'line1\nline2', start: '2026-01-01', end: '2026-01-02', allDay: true });
  });
});
