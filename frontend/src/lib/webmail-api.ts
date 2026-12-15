// Client for the Zoiko webmail API (/v1/webmail/*). Signed in with the mailbox address and
// password; the session is an HttpOnly cookie, separate from the Zoiko Domains account session.

const API_BASE = process.env.NEXT_PUBLIC_API_URL
  ? `${process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, '')}/v1`
  : '/api/v1';

export class WebmailApiError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null) {
    super(message);
  }
}

async function wm<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_BASE}/webmail${path}`, {
    ...init,
    credentials: 'include',
    cache: 'no-store',
    headers: init.body ? { 'Content-Type': 'application/json', ...(init.headers ?? {}) } : init.headers,
  });
  if (!res.ok) {
    let message = 'Something went wrong. Try again.';
    let code: string | null = null;
    try {
      const body = (await res.json()) as { detail?: string; title?: string };
      message = body.detail ?? message;
      code = body.title ?? null;
    } catch {
      /* not JSON */
    }
    throw new WebmailApiError(message, res.status, code);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export interface WmAddress {
  name: string;
  address: string;
}
export type WmSpecial = 'inbox' | 'sent' | 'drafts' | 'trash' | 'junk' | 'spam' | 'archive';
export interface WmFolder {
  path: string;
  name: string;
  special: WmSpecial | null;
  total: number;
  unseen: number;
}
export interface WmSummary {
  uid: number;
  /** Folder the message lives in. */
  folder: string;
  from: WmAddress | null;
  to: WmAddress[];
  subject: string;
  date: string | null;
  seen: boolean;
  flagged: boolean;
  hasAttachments: boolean;
  size: number;
}
export interface WmMessage extends WmSummary {
  cc: WmAddress[];
  replyTo: WmAddress[];
  messageId: string | null;
  references: string[];
  html: string | null;
  text: string | null;
  blockedImages: number;
  attachments: Array<{ index: number; filename: string; contentType: string; size: number }>;
}
/** Advanced search; every field optional, combined with AND. */
export interface WmFilter {
  from?: string;
  to?: string;
  contact?: string;
  subject?: string;
  words?: string;
  larger?: number;
  smaller?: number;
  withinDays?: number;
  unread?: boolean;
  starred?: boolean;
  attachment?: boolean;
}

/** Pseudo folder: every folder except Trash and Junk. */
export const WM_ALL_FOLDERS = '*';

function filterQuery(f: WmFilter): string {
  const p = new URLSearchParams();
  for (const k of ['from', 'to', 'contact', 'subject', 'words'] as const) if (f[k]?.trim()) p.set(k, f[k]!.trim());
  for (const k of ['larger', 'smaller', 'withinDays'] as const) if (f[k]) p.set(k, String(Math.round(f[k]!)));
  for (const k of ['unread', 'starred', 'attachment'] as const) if (f[k]) p.set(k, '1');
  const s = p.toString();
  return s ? `&${s}` : '';
}

export interface WmAccount {
  address: string;
  displayName: string;
  active: boolean;
}

export interface WmOutgoing {
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  html?: string;
  draftUid?: number;
  /** Positions of the draft's own attachments to keep (read from the mail server). */
  keepAttachments?: number[];
  inReplyTo?: string;
  references?: string[];
  attachments: Array<{ filename: string; contentType: string; contentBase64: string }>;
}

export interface WmSession {
  address: string;
  displayName: string;
}

export interface WmCalendar {
  id: string;
  name: string;
  color: string | null;
}
export interface WmEvent {
  id: string;
  calendarId: string;
  uid: string;
  title: string;
  /** ISO time, or YYYY-MM-DD when allDay (end is exclusive). */
  start: string;
  end: string;
  allDay: boolean;
  location: string | null;
  description: string | null;
  recurring: boolean;
}
export interface WmEventInput {
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location?: string | null;
  description?: string | null;
}

export const calendarApi = {
  calendars: () => wm<{ calendars: WmCalendar[] }>('/calendars').then((r) => r.calendars),
  events: (calendar: string, from: Date, to: Date) =>
    wm<{ events: WmEvent[] }>(
      `/calendar/events?${new URLSearchParams({ calendar, from: from.toISOString(), to: to.toISOString() })}`,
    ).then((r) => r.events),
  create: (calendar: string, event: WmEventInput) =>
    wm<{ event: WmEvent }>('/calendar/events', { method: 'POST', body: JSON.stringify({ calendar, event }) }).then((r) => r.event),
  update: (id: string, event: WmEventInput) =>
    wm<{ event: WmEvent }>('/calendar/events', { method: 'PUT', body: JSON.stringify({ id, event }) }).then((r) => r.event),
  remove: (id: string) => wm<void>(`/calendar/events?${new URLSearchParams({ id })}`, { method: 'DELETE' }),
};

export interface WmTwoFactorChallenge {
  requiresTwoFactor: true;
  challenge: string;
}

export const webmail = {
  /** Sends a 6-digit code to the mailbox's recovery email (same reply whether or not it exists). */
  forgotPassword: (address: string) =>
    wm<{ ok: boolean; devCode?: string }>('/password/forgot', { method: 'POST', body: JSON.stringify({ address }) }),
  resetPassword: (address: string, code: string, password: string) =>
    wm<{ ok: boolean }>('/password/reset', { method: 'POST', body: JSON.stringify({ address, code, password }) }),
  /** Signs in, or asks for a two-factor code when the mailbox has 2FA on. */
  login: (address: string, password: string) =>
    wm<WmSession | WmTwoFactorChallenge>('/login', { method: 'POST', body: JSON.stringify({ address, password }) }),
  loginTwoFactor: (challenge: string, code: string) =>
    wm<WmSession>('/login/2fa', { method: 'POST', body: JSON.stringify({ challenge, code }) }),
  twoFactorStatus: () => wm<{ enabled: boolean; backupCodesLeft: number }>('/2fa'),
  twoFactorSetup: () => wm<{ secret: string; otpauthUrl: string; qrDataUrl: string }>('/2fa/setup', { method: 'POST', body: '{}' }),
  twoFactorEnable: (secret: string, code: string) =>
    wm<{ enabled: true; backupCodes: string[] }>('/2fa/enable', { method: 'POST', body: JSON.stringify({ secret, code }) }),
  twoFactorDisable: (password: string, code: string) =>
    wm<{ enabled: false }>('/2fa/disable', { method: 'POST', body: JSON.stringify({ password, code }) }),
  twoFactorBackupCodes: (code: string) =>
    wm<{ backupCodes: string[] }>('/2fa/backup-codes', { method: 'POST', body: JSON.stringify({ code }) }),
  /** Sign out of the current mailbox; `next` is the mailbox switched to, if another is signed in. */
  logout: () => wm<{ ok: boolean; next: WmSession | null }>('/logout', { method: 'POST', body: '{}' }),
  logoutAll: () => wm<{ ok: boolean }>('/logout-all', { method: 'POST', body: '{}' }),
  accounts: () => wm<{ accounts: WmAccount[] }>('/accounts').then((r) => r.accounts),
  switchAccount: (address: string) =>
    wm<WmSession>('/accounts/switch', { method: 'POST', body: JSON.stringify({ address }) }),
  session: () => wm<WmSession>('/session'),
  /** One-click sign-in with a ticket from "Open webmail" in Zoiko Domains. */
  sso: (ticket: string) => wm<WmSession>('/sso', { method: 'POST', body: JSON.stringify({ ticket }) }),
  changePassword: (current: string, password: string) =>
    wm<{ ok: boolean }>('/password/change', { method: 'POST', body: JSON.stringify({ current, password }) }),
  folders: () => wm<{ folders: WmFolder[] }>('/folders').then((r) => r.folders),
  messages: (folder: string, page: number, q?: string, filter: WmFilter = {}) =>
    wm<{ total: number; page: number; pageSize: number; messages: WmSummary[] }>(
      `/messages?folder=${encodeURIComponent(folder)}&page=${page}&pageSize=50${q ? `&q=${encodeURIComponent(q)}` : ''}${filterQuery(filter)}`,
    ),
  createFolder: (name: string) => wm<{ path: string }>('/folders', { method: 'POST', body: JSON.stringify({ name }) }),
  deleteFolder: (path: string) => wm<{ ok: boolean }>('/folders/delete', { method: 'POST', body: JSON.stringify({ path }) }),
  message: (folder: string, uid: number, images: boolean) =>
    wm<{ message: WmMessage }>(`/messages/${uid}?folder=${encodeURIComponent(folder)}&images=${images ? 1 : 0}`).then(
      (r) => r.message,
    ),
  attachmentUrl: (folder: string, uid: number, index: number) =>
    `${API_BASE}/webmail/messages/${uid}/attachments/${index}?folder=${encodeURIComponent(folder)}`,
  flags: (folder: string, uids: number[], change: { seen?: boolean; flagged?: boolean }) =>
    wm<{ ok: boolean }>('/messages/flags', { method: 'POST', body: JSON.stringify({ folder, uids, ...change }) }),
  move: (folder: string, uids: number[], to: string) =>
    wm<{ ok: boolean }>('/messages/move', { method: 'POST', body: JSON.stringify({ folder, uids, to }) }),
  remove: (folder: string, uids: number[]) =>
    wm<{ ok: boolean }>('/messages/delete', { method: 'POST', body: JSON.stringify({ folder, uids }) }),
  send: (msg: WmOutgoing) => wm<{ ok: boolean; messageId: string }>('/send', { method: 'POST', body: JSON.stringify(msg) }),
  /** Save a draft (replacing `draftUid` when given). */
  saveDraft: (msg: WmOutgoing) => wm<{ ok: boolean; folder: string; uid: number | null }>('/drafts', { method: 'POST', body: JSON.stringify(msg) }),
  deleteDrafts: (uids: number[]) => wm<{ ok: boolean }>('/drafts/delete', { method: 'POST', body: JSON.stringify({ uids }) }),
};
