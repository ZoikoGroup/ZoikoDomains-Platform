'use client';

import { Select } from '@/components/ui/ListSelect';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Archive, Ban, ShieldCheck, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Eye, EyeOff, File as FileIcon, FileText, Folder, FolderPlus, Forward, Inbox, ListFilter, Loader2, Mail, MailOpen, Menu, MoreVertical, PanelRight, Paperclip, PenSquare, RefreshCw, Reply, ReplyAll, Send, Settings, ShieldAlert, Star, Trash2, X, CalendarDays } from 'lucide-react';
import { BrandMark } from '@/components/ui/BrandMark';
import { loadSignature, saveSignature, useWebmailPrefs, WEBMAIL_THEME_CSS, type Signature } from '@/features/webmail/prefs';
import { SignatureEditor } from '@/features/webmail/ComposeParts';
import { SearchBar, type ActiveSearch } from '@/features/webmail/SearchBar';
import { Avatar, SettingsPanel } from '@/features/webmail/SettingsPanel';
import { AccountList, SwitchingOverlay } from '@/features/webmail/Accounts';
import { Loader } from '@/components/ui/Loader';
import { ComposeWindow, EMPTY_DRAFT, type Draft } from '@/features/webmail/ComposeWindow';
import { ShortcutsDialog } from '@/features/webmail/Shortcuts';
import { SwipeRow } from '@/features/webmail/SwipeRow';
import { useBackClose } from '@/lib/useBackClose';
import {
  webmail,
  WebmailApiError,
  WM_ALL_FOLDERS,
  type WmAccount,
  type WmFilter,
  type WmFolder,
  type WmMessage,
  type WmSession,
  type WmSpecial,
  type WmSummary,
} from '@/lib/webmail-api';
import { ForgotPassword } from '@/features/webmail/ForgotPassword';
import { CalendarPane } from '@/features/webmail/CalendarPane';
import { ChangePassword } from '@/features/webmail/ChangePassword';
import { TwoFactorSettings } from '@/features/webmail/TwoFactorSettings';

const PAGE_SIZE = 50;

const FOLDER_ICON: Record<WmSpecial, React.ReactNode> = {
  inbox: <Inbox className="h-4 w-4" strokeWidth={1.75} />,
  sent: <Send className="h-4 w-4" strokeWidth={1.75} />,
  drafts: <FileText className="h-4 w-4" strokeWidth={1.75} />,
  trash: <Trash2 className="h-4 w-4" strokeWidth={1.75} />,
  spam: <ShieldAlert className="h-4 w-4" strokeWidth={1.75} />,
  junk: <Ban className="h-4 w-4" strokeWidth={1.75} />,
  archive: <Archive className="h-4 w-4" strokeWidth={1.75} />,
};

function who(a: { name: string; address: string } | null | undefined): string {
  if (!a) return '(unknown sender)';
  return a.name || a.address;
}

function shortDate(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return d.toLocaleDateString();
}

function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}



// ------------------------------------------------------------------------------------ sign in

/** Second sign-in step: a code from the authenticator app, or a one-time backup code. */
function TwoFactorStep({
  address,
  challenge,
  onSignedIn,
  onBack,
}: {
  address: string;
  challenge: string;
  onSignedIn: (s: WmSession) => void;
  onBack: (message?: string) => void;
}) {
  const [code, setCode] = useState('');
  const [backup, setBackup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSignedIn(await webmail.loginTwoFactor(challenge, code.trim()));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'That code is not correct.';
      // The sign-in expired (time or too many tries): start again from the password.
      if (/expired/i.test(message)) onBack(message);
      else setError(message);
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <h1 className="mt-6 text-[22px] font-semibold tracking-[-0.01em] text-[#171717]">Two-step verification</h1>
      <p className="mt-1 text-[13px] text-[#737373]">
        {backup
          ? `Enter one of the backup codes you saved for ${address}. Each code works once.`
          : `Open your authenticator app and enter the 6-digit code for ${address}.`}
      </p>
      <label className="mt-6 block text-[13px] font-medium text-[#404040]">
        {backup ? 'Backup code' : 'Code'}
        <input
          autoFocus
          required
          inputMode={backup ? 'text' : 'numeric'}
          autoComplete="one-time-code"
          maxLength={backup ? 20 : 6}
          value={code}
          onChange={(e) => setCode(backup ? e.target.value : e.target.value.replace(/\D/g, ''))}
          placeholder={backup ? 'xxxxx-xxxxx' : '123456'}
          className="mt-1.5 h-10 w-full rounded-[8px] border border-[#d4d4d4] px-3 text-[14px] tracking-[0.2em] outline-none focus:border-[#171717]"
        />
      </label>
      {error && <p className="mt-3 text-[13px] text-[#b91c1c]">{error}</p>}
      <button
        type="submit"
        disabled={busy || code.trim().length < 6}
        className="mt-5 h-10 w-full rounded-[8px] bg-[#171717] text-[14px] font-medium text-white disabled:opacity-50"
      >
        {busy ? 'Checking…' : 'Verify'}
      </button>
      <div className="mt-4 flex justify-between text-[13px]">
        <button type="button" onClick={() => onBack()} className="text-[#737373] hover:text-[#171717]">
          Back
        </button>
        <button
          type="button"
          onClick={() => {
            setBackup(!backup);
            setCode('');
            setError(null);
          }}
          className="text-[#171717] underline-offset-2 hover:underline"
        >
          {backup ? 'Use authenticator app' : 'Use a backup code'}
        </button>
      </div>
    </form>
  );
}

function SignIn({
  onSignedIn,
  adding = false,
  onCancel,
  initialAddress = '',
  initialNotice = null,
}: {
  onSignedIn: (s: WmSession) => void;
  initialAddress?: string;
  initialNotice?: string | null;
  /** Shown over the mailbox to add another account. */
  adding?: boolean;
  onCancel?: () => void;
}) {
  const [address, setAddress] = useState(initialAddress);
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forgot, setForgot] = useState(false);
  const [notice, setNotice] = useState<string | null>(initialNotice);
  /** Set once the password is right and the mailbox has two-factor on. */
  const [challenge, setChallenge] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const res = await webmail.login(address.trim(), password);
      if ('requiresTwoFactor' in res) setChallenge(res.challenge);
      else onSignedIn(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed');
    } finally {
      setBusy(false);
      setPassword('');
    }
  }

  return (
    <div
      className={
        adding
          ? 'fixed inset-0 z-[80] flex items-center justify-center bg-black/40 px-4'
          : 'flex min-h-screen items-center justify-center bg-[#f5f5f4] px-4'
      }
      onClick={adding ? onCancel : undefined}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-[400px] rounded-[14px] border border-[#e5e5e5] bg-white p-8 shadow-[0_1px_3px_rgba(0,0,0,0.05)]"
      >
        {adding && (
          <button type="button" onClick={onCancel} aria-label="Cancel" className="absolute right-4 top-4 rounded-[6px] p-1 text-[#737373] hover:bg-[#f4f4f5]">
            <X className="h-4 w-4" />
          </button>
        )}
        <BrandMark />
        {challenge ? (
          <TwoFactorStep
            address={address.trim()}
            challenge={challenge}
            onSignedIn={onSignedIn}
            onBack={(message) => {
              setChallenge(null);
              setError(message ?? null);
            }}
          />
        ) : forgot ? (
          <ForgotPassword
            initialAddress={address}
            onBack={() => setForgot(false)}
            onDone={(a) => {
              setAddress(a);
              setForgot(false);
              setNotice('Password changed. Sign in with your new password.');
            }}
          />
        ) : (
        <form onSubmit={submit}>
        <h1 className="mt-6 text-[22px] font-semibold tracking-[-0.01em] text-[#171717]">
          {adding ? 'Add another account' : 'Sign in to Zoiko Mail'}
        </h1>
        <p className="mt-1 text-[13px] text-[#737373]">Use your full email address and mailbox password.</p>
        <label className="mt-6 block text-[13px] font-medium text-[#404040]">
          Email address
          <input
            type="email"
            autoComplete="username"
            autoFocus={adding}
            required
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="you@yourdomain.com"
            className="mt-1.5 h-10 w-full rounded-[8px] border border-[#d4d4d4] px-3 text-[14px] outline-none focus:border-[#171717]"
          />
        </label>
        <label className="mt-4 block text-[13px] font-medium text-[#404040]">
          Password
          <span className="relative mt-1.5 block">
            <input
              type={showPw ? 'text' : 'password'}
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-10 w-full rounded-[8px] border border-[#d4d4d4] pl-3 pr-10 text-[14px] outline-none focus:border-[#171717]"
            />
            <button
              type="button"
              onClick={() => setShowPw((v) => !v)}
              aria-label={showPw ? 'Hide password' : 'Show password'}
              className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-[#737373] hover:text-[#171717]"
            >
              {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </span>
        </label>
        <div className="mt-2 flex justify-end">
          <button type="button" onClick={() => { setError(null); setForgot(true); }} className="text-[12.5px] font-medium text-[#4d7c0f] hover:underline">
            Forgot password?
          </button>
        </div>
        {notice && <p className="mt-3 rounded-[8px] bg-[#f7fee7] px-3 py-2 text-[13px] text-[#3f6212]">{notice}</p>}
        {error && <p className="mt-4 rounded-[8px] bg-[#fef2f2] px-3 py-2 text-[13px] text-[#b91c1c]">{error}</p>}
        <button
          type="submit"
          disabled={busy}
          className="mt-6 flex h-10 w-full items-center justify-center gap-2 rounded-[8px] bg-[#171717] text-[14px] font-semibold text-white hover:bg-[#262626] disabled:opacity-60"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} Sign in
        </button>
        </form>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------ reader

function MessageBody({ message }: { message: WmMessage }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const doc = useMemo(() => {
    if (!message.html) return null;
    return `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>
      body{margin:0;padding:4px 2px;font:14px/1.55 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#171717;background:#fff;word-wrap:break-word}
      img{max-width:100%;height:auto} img[data-blocked]{display:inline-block;background:#f4f4f5;min-width:16px;min-height:16px}
      table{max-width:100%} a{color:#4d7c0f} blockquote{margin:0 0 0 8px;padding-left:10px;border-left:3px solid #e5e5e5;color:#525252}
    </style></head><body>${message.html}</body></html>`;
  }, [message.html]);

  // Grow the frame to its content so the page scrolls, not the frame.
  function fit() {
    const f = ref.current;
    const h = f?.contentDocument?.documentElement?.scrollHeight;
    if (f && h) f.style.height = `${h + 16}px`;
  }

  if (!doc) {
    return <pre className="whitespace-pre-wrap break-words font-sans text-[14px] leading-relaxed text-[var(--wm-text)]">{message.text ?? ''}</pre>;
  }
  // HTML mail is designed for a white page, so it keeps a white card in dark mode too.
  // sandbox: no scripts, no forms; allow-same-origin only so we can measure the height.
  return (
    <div className="rounded-[10px] bg-white p-3">
      <iframe
        ref={ref}
        title="Message"
        srcDoc={doc}
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        onLoad={fit}
        className="w-full border-0"
        style={{ height: 200 }}
      />
    </div>
  );
}

// ------------------------------------------------------------------------------------ helpers

function quote(m: WmMessage): string {
  const header = `On ${m.date ? new Date(m.date).toLocaleString() : ''}, ${who(m.from)} <${m.from?.address ?? ''}> wrote:`;
  const body = (m.text ?? '').split('\n').map((l) => `> ${l}`).join('\n');
  return `\n\n${header}\n${body}`;
}

type View = { kind: 'folder'; path: string } | { kind: 'starred' };
type QuickFilter = 'all' | 'unread' | 'starred';
interface Row {
  key: string;
  latest: WmSummary;
  items: WmSummary[];
}

const keyOf = (m: { folder: string; uid: number }) => `${m.folder}\u0000${m.uid}`;
const threadKey = (subject: string) =>
  subject
    .replace(/^(\s*(re|fwd?|aw|sv|tr)\s*(\[\d+\])?\s*:\s*)+/i, '')
    .trim()
    .toLowerCase();

/** Messages grouped by folder, for actions that run per folder. */
function byFolder(items: WmSummary[]): Map<string, number[]> {
  const m = new Map<string, number[]>();
  for (const it of items) m.set(it.folder, [...(m.get(it.folder) ?? []), it.uid]);
  return m;
}

// ------------------------------------------------------------------------------------ main app

function Mailbox({
  session,
  onSignedOut,
  onSignOut,
  onSignOutAll,
  onSwitch,
  onAddAccount,
}: {
  session: WmSession;
  /** The session ended (expired or password changed). */
  onSignedOut: () => void;
  onSignOut: () => void;
  onSignOutAll: () => void;
  onSwitch: (address: string) => void;
  onAddAccount: () => void;
}) {
  const [prefs, setPrefs] = useWebmailPrefs();
  const [folders, setFolders] = useState<WmFolder[]>([]);
  const [view, setView] = useState<View>({ kind: 'folder', path: 'INBOX' });
  const [showCalendar, setShowCalendar] = useState(false);
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all');
  const [filterOpen, setFilterOpen] = useState(false);
  const [search, setSearch] = useState<ActiveSearch | null>(null);
  const [page, setPage] = useState(1);
  const [list, setList] = useState<{ total: number; messages: WmSummary[] } | null>(null);
  const [selected, setSelected] = useState<{ folder: string; uid: number } | null>(null);
  const [message, setMessage] = useState<WmMessage | null>(null);
  const [showImages, setShowImages] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [loadingList, setLoadingList] = useState(false);
  const [loadingMsg, setLoadingMsg] = useState(false);
  const [compose, setCompose] = useState<Draft | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [newFolder, setNewFolder] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [accounts, setAccounts] = useState<WmAccount[]>([]);
  const [accountMenu, setAccountMenu] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [signature, setSignature] = useState<Signature>(() => loadSignature(session.address));

  useEffect(() => {
    webmail
      .accounts()
      .then(setAccounts)
      .catch(() => setAccounts([{ address: session.address, displayName: session.displayName, active: true }]));
  }, [session.address, session.displayName]);

  const handle = useCallback(
    (err: unknown) => {
      if (err instanceof WebmailApiError && err.status === 401) return onSignedOut();
      setError(err instanceof Error ? err.message : 'Something went wrong');
    },
    [onSignedOut],
  );

  // What to ask the server for.
  const reqFolder = search ? search.folder : view.kind === 'folder' ? view.path : WM_ALL_FOLDERS;
  const reqFilter = useMemo<WmFilter>(
    () => ({
      ...(search?.filter ?? {}),
      ...(view.kind === 'starred' && !search ? { starred: true } : {}),
      ...(quickFilter === 'unread' ? { unread: true } : {}),
      ...(quickFilter === 'starred' ? { starred: true } : {}),
    }),
    [search, view.kind, quickFilter],
  );
  const reqKey = JSON.stringify([reqFolder, page, search?.q ?? '', reqFilter]);

  const loadFolders = useCallback(async () => {
    try {
      setFolders(await webmail.folders());
    } catch (err) {
      handle(err);
    }
  }, [handle]);

  const loadList = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoadingList(true);
      try {
        const r = await webmail.messages(reqFolder, page, search?.q || undefined, reqFilter);
        setList({ total: r.total, messages: r.messages });
      } catch (err) {
        handle(err);
      } finally {
        setLoadingList(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reqKey, handle],
  );

  useEffect(() => {
    void loadFolders();
  }, [loadFolders]);
  useEffect(() => {
    setChecked(new Set());
    void loadList();
  }, [loadList]);
  // New mail check every minute.
  useEffect(() => {
    const t = setInterval(() => {
      void loadList(true);
      void loadFolders();
    }, 60_000);
    return () => clearInterval(t);
  }, [loadList, loadFolders]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  const rows = useMemo<Row[]>(() => {
    const msgs = list?.messages ?? [];
    if (!prefs.grouped) return msgs.map((m) => ({ key: keyOf(m), latest: m, items: [m] }));
    const groups = new Map<string, Row>();
    for (const m of msgs) {
      const k = threadKey(m.subject) || keyOf(m);
      const g = groups.get(k);
      if (g) g.items.push(m);
      else groups.set(k, { key: keyOf(m), latest: m, items: [m] });
    }
    return [...groups.values()];
  }, [list, prefs.grouped]);

  const folderByPath = useMemo(() => new Map(folders.map((f) => [f.path, f])), [folders]);
  const special = (s: WmSpecial) => folders.find((f) => f.special === s);
  const archiveFolder = special('archive');
  const spamFolder = special('spam') ?? special('junk');
  const inboxPath = special('inbox')?.path ?? 'INBOX';
  const trashFolder = special('trash');
  const selectedRowIndex = selected ? rows.findIndex((r) => r.items.some((i) => i.folder === selected.folder && i.uid === selected.uid)) : -1;
  const thread = selectedRowIndex >= 0 ? rows[selectedRowIndex]! : null;

  /** A draft opens back in the compose window to keep writing. */
  async function openDraft(m: { folder: string; uid: number }) {
    try {
      const full = await webmail.message(m.folder, m.uid, true);
      const list = (l: Array<{ address: string }>) => l.map((a) => a.address).join(', ');
      setCompose({
        to: list(full.to),
        cc: list(full.cc),
        bcc: '',
        subject: full.subject,
        text: full.text ?? '',
        html: full.html ?? undefined,
        inReplyTo: undefined,
        references: full.references,
        draftUid: m.uid,
        draftAttachments: full.attachments.map((x) => ({ index: x.index, filename: x.filename, size: x.size })),
      });
    } catch (err) {
      handle(err);
    }
  }

  async function open(m: { folder: string; uid: number }, images = false) {
    if (folderByPath.get(m.folder)?.special === 'drafts') return openDraft(m);
    setSelected({ folder: m.folder, uid: m.uid });
    setShowImages(images);
    setLoadingMsg(true);
    setError(null);
    try {
      const full = await webmail.message(m.folder, m.uid, images);
      setMessage(full);
      setList((l) =>
        l ? { ...l, messages: l.messages.map((x) => (x.uid === m.uid && x.folder === m.folder ? { ...x, seen: true } : x)) } : l,
      );
      void loadFolders();
    } catch (err) {
      handle(err);
    } finally {
      setLoadingMsg(false);
    }
  }

  function closeReader() {
    setSelected(null);
    setMessage(null);
  }

  /** Swipe the top-bar avatar sideways to move to the next / previous signed-in account (Gmail-style). */
  const avatarSwipe = useRef<{ x: number; y: number } | null>(null);
  function cycleAccount(dir: 1 | -1) {
    if (accounts.length < 2) return;
    const i = accounts.findIndex((a) => a.active);
    const next = accounts[(i + dir + accounts.length) % accounts.length];
    if (next && !next.active) onSwitch(next.address);
  }
  const avatarTouch = {
    onTouchStart: (e: React.TouchEvent) => {
      const t = e.touches[0]!;
      avatarSwipe.current = { x: t.clientX, y: t.clientY };
    },
    onTouchEnd: (e: React.TouchEvent) => {
      const s = avatarSwipe.current;
      avatarSwipe.current = null;
      if (!s) return;
      const t = e.changedTouches[0]!;
      const dx = t.clientX - s.x;
      if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(t.clientY - s.y)) {
        e.preventDefault();
        cycleAccount(dx < 0 ? 1 : -1);
      }
    },
  };

  // Hardware / browser Back closes whatever overlay is open, newest first (mobile app behaviour).
  useBackClose(navOpen, () => setNavOpen(false), 'wm-nav');
  useBackClose(settingsOpen, () => setSettingsOpen(false), 'wm-settings');
  useBackClose(shortcutsOpen, () => setShortcutsOpen(false), 'wm-shortcuts');
  useBackClose(!!compose, () => setCompose(null), 'wm-compose');
  useBackClose(!!selected, closeReader, 'wm-reader');

  async function act(fn: () => Promise<unknown>, done: string, close = true) {
    try {
      await fn();
      setNotice(done);
      if (close) closeReader();
      setChecked(new Set());
      await Promise.all([loadList(true), loadFolders()]);
    } catch (err) {
      handle(err);
    }
  }

  // Actions on many messages (possibly across folders).
  const perFolder = (items: WmSummary[], fn: (folder: string, uids: number[]) => Promise<unknown>) => async () => {
    for (const [f, uids] of byFolder(items)) await fn(f, uids);
  };
  const doFlags = (items: WmSummary[], change: { seen?: boolean; flagged?: boolean }, done: string) =>
    act(perFolder(items, (f, u) => webmail.flags(f, u, change)), done, false);
  const doArchive = (items: WmSummary[]) =>
    archiveFolder &&
    act(perFolder(items.filter((i) => i.folder !== archiveFolder.path), (f, u) => webmail.move(f, u, archiveFolder.path)), 'Archived');
  const doMove = (items: WmSummary[], to: string) =>
    act(perFolder(items.filter((i) => i.folder !== to), (f, u) => webmail.move(f, u, to)), `Moved to ${folderByPath.get(to)?.name ?? to}`);
  const doDelete = (items: WmSummary[]) =>
    act(
      perFolder(items, (f, u) => webmail.remove(f, u)),
      items.every((i) => i.folder === trashFolder?.path) ? 'Deleted permanently' : 'Moved to Trash',
    );

  const checkedItems = rows.filter((r) => checked.has(r.key)).flatMap((r) => r.items);
  const openItem: WmSummary | null =
    message && selected ? (list?.messages.find((m) => m.folder === selected.folder && m.uid === selected.uid) ?? { ...message, folder: selected.folder }) : null;

  function reply(all: boolean) {
    if (!message) return;
    const others = [...message.to, ...message.cc].map((a) => a.address).filter((a) => a && a !== session.address.toLowerCase());
    const replyTo = (message.replyTo[0] ?? message.from)?.address ?? '';
    setCompose({
      to: replyTo,
      cc: all ? [...new Set(others)].join(', ') : '',
      bcc: '',
      subject: /^re:/i.test(message.subject) ? message.subject : `Re: ${message.subject}`,
      text: quote(message),
      inReplyTo: message.messageId ?? undefined,
      references: [...message.references, ...(message.messageId ? [message.messageId] : [])],
    });
  }

  function forward() {
    if (!message) return;
    setCompose({
      to: '',
      cc: '',
      bcc: '',
      subject: /^fwd?:/i.test(message.subject) ? message.subject : `Fwd: ${message.subject}`,
      text: `\n\n---------- Forwarded message ----------\nFrom: ${who(message.from)} <${message.from?.address ?? ''}>\nDate: ${
        message.date ? new Date(message.date).toLocaleString() : ''
      }\nSubject: ${message.subject}\nTo: ${message.to.map((a) => a.address).join(', ')}\n\n${message.text ?? ''}`,
    });
  }

  function go(v: View) {
    setNavOpen(false);
    setShowCalendar(false);
    setView(v);
    setSearch(null);
    setPage(1);
    setQuickFilter('all');
    closeReader();
  }

  async function createFolder() {
    const name = (newFolder ?? '').trim();
    if (!name) return setNewFolder(null);
    try {
      const r = await webmail.createFolder(name);
      setNewFolder(null);
      setNotice(`Folder “${name}” created`);
      await loadFolders();
      go({ kind: 'folder', path: r.path });
    } catch (err) {
      handle(err);
    }
  }

  async function deleteFolder(f: WmFolder) {
    if (!window.confirm(`Delete the folder “${f.name}” and all messages in it?`)) return;
    try {
      await webmail.deleteFolder(f.path);
      setNotice(`Folder “${f.name}” deleted`);
      if (view.kind === 'folder' && view.path === f.path) go({ kind: 'folder', path: 'INBOX' });
      await loadFolders();
    } catch (err) {
      handle(err);
    }
  }

  // ---------------------------------------------------------------- keyboard shortcuts
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyHandler.current = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') {
      setShortcutsOpen(false);
      setSettingsOpen(false);
      setFilterOpen(false);
      setAccountMenu(false);
      setNavOpen(false);
      return;
    }
    if (compose || settingsOpen || shortcutsOpen || showCalendar) return;
    const cur = openItem ? [openItem] : [];
    const step = (d: number) => {
      const i = selectedRowIndex === -1 ? (d > 0 ? 0 : -1) : selectedRowIndex + d;
      const r = rows[i];
      if (r) void open(r.latest);
    };
    switch (e.key) {
      case 'c':
        setCompose(EMPTY_DRAFT);
        break;
      case '/':
        searchRef.current?.focus();
        break;
      case 'j':
        step(1);
        break;
      case 'k':
        step(-1);
        break;
      case 'u':
        closeReader();
        break;
      case 'r':
        reply(false);
        break;
      case 'a':
        reply(true);
        break;
      case 'f':
        forward();
        break;
      case 's':
        if (openItem) {
          const flagged = !(message?.flagged ?? openItem.flagged);
          void doFlags(cur, { flagged }, flagged ? 'Starred' : 'Star removed').then(() => message && setMessage({ ...message, flagged }));
        }
        break;
      case 'e':
        if (cur.length) void doArchive(cur);
        break;
      case '#':
        if (cur.length) void doDelete(cur);
        break;
      case 'I':
        if (cur.length) void doFlags(cur, { seen: true }, 'Marked as read');
        break;
      case 'U':
        if (cur.length) void act(perFolder(cur, (f, u) => webmail.flags(f, u, { seen: false })), 'Marked as unread');
        break;
      case '?':
        setShortcutsOpen(true);
        break;
      default:
        return;
    }
    e.preventDefault();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keyHandler.current(e);
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  // ---------------------------------------------------------------- render
  const pages = list ? Math.max(1, Math.ceil(list.total / PAGE_SIZE)) : 1;
  const inbox = special('inbox');
  const sent = special('sent');
  const drafts = special('drafts');
  const primary = new Set([inbox?.path, sent?.path, drafts?.path]);
  const moreFolders = folders.filter((f) => !primary.has(f.path));
  const title = search
    ? search.q
      ? `Results for “${search.q}”`
      : 'Search results'
    : view.kind === 'starred'
      ? 'Starred'
      : folderByPath.get(view.path)?.name ?? 'Inbox';
  const showFolderTag = reqFolder === WM_ALL_FOLDERS;
  const isSentView = !search && view.kind === 'folder' && (folderByPath.get(view.path)?.special === 'sent' || folderByPath.get(view.path)?.special === 'drafts');

  const navItem = (active: boolean) =>
    `group flex w-full items-center gap-3 rounded-[8px] px-3 py-2 text-left text-[13.5px] ${
      active ? 'bg-[var(--wm-sel)] font-semibold text-[var(--wm-text)]' : 'text-[var(--wm-text2)] hover:bg-[var(--wm-hover)]'
    }`;
  const iconBtn = 'rounded-[6px] p-1.5 text-[var(--wm-muted)] hover:bg-[var(--wm-hover2)] hover:text-[var(--wm-text)] disabled:opacity-30';
  const btn =
    'inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--wm-line)] bg-[var(--wm-panel)] px-2.5 py-1.5 text-[12.5px] font-medium text-[var(--wm-text2)] hover:bg-[var(--wm-hover)]';
  const moveOptions = (exclude: string | null) =>
    folders
      .filter((f) => f.path !== exclude)
      .map((f) => (
        <option key={f.path} value={f.path}>
          {f.name}
        </option>
      ));

  const folderButton = (f: WmFolder) => {
    const active = !showCalendar && !search && view.kind === 'folder' && view.path === f.path;
    const custom = !f.special;
    return (
      <div key={f.path} className="relative">
        <button type="button" onClick={() => go({ kind: 'folder', path: f.path })} className={navItem(active)}>
          {f.special ? FOLDER_ICON[f.special] : <Folder className="h-4 w-4" strokeWidth={1.75} />}
          <span className="flex-1 truncate">{f.name}</span>
          {f.unseen > 0 && f.special !== 'sent' && f.special !== 'trash' && f.special !== 'drafts' && (
            <span className={`text-[12px] font-semibold text-[var(--wm-ink)] ${custom ? 'group-hover:hidden' : ''}`}>{f.unseen}</span>
          )}
        </button>
        {custom && (
          <button
            type="button"
            aria-label={`Delete folder ${f.name}`}
            onClick={() => void deleteFolder(f)}
            className="absolute right-2 top-1/2 hidden -translate-y-1/2 rounded-[6px] p-1 text-[var(--wm-faint)] hover:text-[#dc2626] [div:hover>&]:block"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    );
  };

  const listPane = (
    <section
      className={`${selected ? (prefs.readingPane ? 'hidden lg:flex' : 'hidden') : 'flex'} min-w-0 flex-col border-r border-[var(--wm-line)] bg-[var(--wm-panel)] ${
        prefs.readingPane ? 'w-full lg:w-[420px] lg:shrink-0' : 'flex-1'
      }`}
    >
      <div className="flex items-center gap-2 border-b border-[var(--wm-line)] px-4 py-2.5">
        <input
          type="checkbox"
          aria-label="Select all"
          checked={rows.length > 0 && rows.every((r) => checked.has(r.key))}
          onChange={(e) => setChecked(e.target.checked ? new Set(rows.map((r) => r.key)) : new Set())}
          className="h-4 w-4 accent-[#65a30d]"
        />
        {checked.size > 0 ? (
          <div className="flex flex-1 flex-wrap items-center gap-0.5">
            <span className="mr-1 text-[12.5px] text-[var(--wm-muted)]">{checked.size} selected</span>
            <button type="button" title="Mark as read" onClick={() => void doFlags(checkedItems, { seen: true }, 'Marked as read')} className={iconBtn}>
              <MailOpen className="h-4 w-4" />
            </button>
            <button type="button" title="Mark as unread" onClick={() => void doFlags(checkedItems, { seen: false }, 'Marked as unread')} className={iconBtn}>
              <Mail className="h-4 w-4" />
            </button>
            <button type="button" title="Star" onClick={() => void doFlags(checkedItems, { flagged: true }, 'Starred')} className={iconBtn}>
              <Star className="h-4 w-4" />
            </button>
            {archiveFolder && (
              <button type="button" title="Archive" onClick={() => void doArchive(checkedItems)} className={iconBtn}>
                <Archive className="h-4 w-4" />
              </button>
            )}
            <button type="button" title="Delete" onClick={() => void doDelete(checkedItems)} className={`${iconBtn} hover:text-[#dc2626]`}>
              <Trash2 className="h-4 w-4" />
            </button>
            <Select
              aria-label="Move selected to folder"
              value=""
              onChange={(e) => e.target.value && void doMove(checkedItems, e.target.value)}
              className="ml-1 h-[28px] rounded-[6px] border border-[var(--wm-line)] bg-[var(--wm-panel)] px-1.5 text-[12px] text-[var(--wm-text2)]"
            >
              <option value="">Move to…</option>
              {moveOptions(null)}
            </Select>
          </div>
        ) : (
          <div className="min-w-0 flex-1 truncate text-[15px] font-semibold">
            {title}
            {list && <span className="ml-2 text-[12px] font-normal text-[var(--wm-faint)]">{list.total}</span>}
          </div>
        )}
        <div className="relative flex items-center gap-0.5">
          <button type="button" aria-label="Refresh" onClick={() => void loadList()} className={iconBtn}>
            <RefreshCw className={`h-4 w-4 ${loadingList ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            aria-label="Filter"
            aria-expanded={filterOpen}
            onClick={() => setFilterOpen((v) => !v)}
            className={`${iconBtn} ${quickFilter !== 'all' ? 'bg-[var(--wm-chip)] text-[var(--wm-ink)]' : ''}`}
          >
            <ListFilter className="h-4 w-4" />
          </button>
          {filterOpen && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setFilterOpen(false)} />
              <div className="absolute right-0 top-9 z-40 w-[220px] rounded-[10px] border border-[var(--wm-line)] bg-[var(--wm-panel)] py-1.5 shadow-xl">
                <div className="px-4 py-1.5 text-[12px] text-[var(--wm-faint)]">Filters</div>
                {(
                  [
                    ['all', 'All emails'],
                    ['unread', 'Unread emails'],
                    ['starred', 'Starred emails'],
                  ] as const
                ).map(([k, l]) => (
                  <label key={k} className="flex cursor-pointer items-center justify-between px-4 py-2.5 text-[13.5px] text-[var(--wm-text)] hover:bg-[var(--wm-hover)]">
                    {l}
                    <input
                      type="radio"
                      name="wm-quick-filter"
                      checked={quickFilter === k}
                      onChange={() => {
                        setQuickFilter(k);
                        setPage(1);
                        setFilterOpen(false);
                      }}
                      className="h-4 w-4 accent-[#65a30d]"
                    />
                  </label>
                ))}
              </div>
            </>
          )}
          <button type="button" aria-label="Newer" disabled={page <= 1} onClick={() => setPage(page - 1)} className={iconBtn}>
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="text-[12px] text-[var(--wm-muted)]">
            {page}/{pages}
          </span>
          <button type="button" aria-label="Older" disabled={page >= pages} onClick={() => setPage(page + 1)} className={iconBtn}>
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto">
        {!list && (
          <li>
            <Loader size="md" label="Loading your mail" />
          </li>
        )}
        {list && rows.length === 0 && (
          <li className="p-10 text-center text-[13px] text-[var(--wm-faint)]">
            {search ? 'No messages match your search.' : quickFilter !== 'all' ? 'No messages match this filter.' : 'No messages here.'}
          </li>
        )}
        {rows.map((r, i) => {
          const m = r.latest;
          const unread = r.items.some((x) => !x.seen);
          const flagged = r.items.some((x) => x.flagged);
          const attach = r.items.some((x) => x.hasAttachments);
          const people = [...new Set(r.items.map((x) => (isSentView ? x.to.map((a) => a.name || a.address).join(', ') : who(x.from))))];
          const active = i === selectedRowIndex;
          return (
            <li key={r.key} className="border-b border-[var(--wm-line2)]">
              <SwipeRow
                onArchive={archiveFolder && !r.items.every((i) => i.folder === archiveFolder.path) ? () => void doArchive(r.items) : undefined}
                onDelete={() => void doDelete(r.items)}
              >
              <div className={`group flex items-start gap-3 px-4 py-3 ${active ? 'bg-[var(--wm-sel)]' : 'hover:bg-[var(--wm-hover)]'}`}>
              <input
                type="checkbox"
                aria-label="Select message"
                checked={checked.has(r.key)}
                onChange={(e) => {
                  const next = new Set(checked);
                  if (e.target.checked) next.add(r.key);
                  else next.delete(r.key);
                  setChecked(next);
                }}
                className="mt-1 h-4 w-4 shrink-0 accent-[#65a30d]"
              />
              <button type="button" onClick={() => void open(m)} className="flex min-w-0 flex-1 flex-col gap-0.5 text-left">
                <div className="flex items-center gap-2">
                  <span className={`flex-1 truncate text-[13.5px] ${unread ? 'font-semibold text-[var(--wm-text)]' : 'text-[var(--wm-text2)]'}`}>
                    {isSentView ? `To: ${people.join(', ')}` : people.join(', ')}
                    {r.items.length > 1 && <span className="ml-1.5 text-[12px] font-normal text-[var(--wm-faint)]">{r.items.length}</span>}
                  </span>
                  {attach && <Paperclip className="h-3.5 w-3.5 shrink-0 text-[var(--wm-faint)]" />}
                  <span className={`shrink-0 text-[12px] ${unread ? 'font-semibold text-[var(--wm-text)]' : 'text-[var(--wm-faint)]'}`}>{shortDate(m.date)}</span>
                </div>
                <div className="flex items-center gap-2">
                  {unread && <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--wm-dot)]" aria-label="Unread" />}
                  <span className={`flex-1 truncate text-[13px] ${unread ? 'font-medium text-[var(--wm-text)]' : 'text-[var(--wm-muted)]'}`}>{m.subject || '(no subject)'}</span>
                  {showFolderTag && (
                    <span className="shrink-0 rounded-[4px] bg-[var(--wm-hover2)] px-1.5 text-[11px] text-[var(--wm-muted)]">
                      {folderByPath.get(m.folder)?.name ?? m.folder}
                    </span>
                  )}
                </div>
              </button>
              <button
                type="button"
                aria-label={flagged ? 'Remove star' : 'Star'}
                onClick={() => void doFlags(r.items, { flagged: !flagged }, flagged ? 'Star removed' : 'Starred')}
                className={`mt-0.5 shrink-0 ${flagged ? 'text-[#f59e0b]' : 'text-[var(--wm-faint)] opacity-0 group-hover:opacity-100'}`}
              >
                <Star className={`h-4 w-4 ${flagged ? 'fill-[#f59e0b]' : ''}`} />
              </button>
              </div>
              </SwipeRow>
            </li>
          );
        })}
      </ul>
    </section>
  );

  const readerPane = (
    <main
      className={`${selected ? 'flex' : prefs.readingPane ? 'hidden lg:flex' : 'hidden'} min-w-0 flex-1 flex-col overflow-y-auto bg-[var(--wm-panel)]`}
    >
      {!selected && (
        <div className="m-auto flex flex-col items-center gap-2 text-[var(--wm-faint)]">
          <MailOpen className="h-10 w-10" strokeWidth={1.25} />
          <p className="text-[13px]">Select a message to read it.</p>
        </div>
      )}
      {selected && loadingMsg && !message && (
        <div className="m-auto">
          <Loader size="md" label="Opening message" />
        </div>
      )}
      {selected && message && openItem && (
        <div className="mx-auto w-full max-w-[880px] px-5 py-4">
          <div className="flex flex-wrap items-center gap-2 border-b border-[var(--wm-line)] pb-3">
            <button type="button" onClick={closeReader} className={`${btn} ${prefs.readingPane ? 'lg:hidden' : ''}`}>
              <ChevronLeft className="h-4 w-4" /> Back
            </button>
            <button type="button" onClick={() => reply(false)} className={btn}>
              <Reply className="h-4 w-4" /> Reply
            </button>
            <button type="button" onClick={() => reply(true)} className={btn}>
              <ReplyAll className="h-4 w-4" /> Reply all
            </button>
            <button type="button" onClick={forward} className={btn}>
              <Forward className="h-4 w-4" /> Forward
            </button>
            <span className="mx-1 h-5 w-px bg-[var(--wm-line)]" />
            <button
              type="button"
              onClick={() =>
                void doFlags([openItem], { flagged: !message.flagged }, message.flagged ? 'Star removed' : 'Starred').then(() =>
                  setMessage({ ...message, flagged: !message.flagged }),
                )
              }
              className={btn}
            >
              <Star className={`h-4 w-4 ${message.flagged ? 'fill-[#f59e0b] text-[#f59e0b]' : ''}`} /> {message.flagged ? 'Unstar' : 'Star'}
            </button>
            <button type="button" onClick={() => void act(perFolder([openItem], (f, u) => webmail.flags(f, u, { seen: false })), 'Marked as unread')} className={btn}>
              <Mail className="h-4 w-4" /> Unread
            </button>
            {(() => {
              const sp = folderByPath.get(openItem.folder)?.special;
              if (sp === 'spam' || sp === 'junk') {
                return (
                  <button type="button" onClick={() => void doMove([openItem], inboxPath)} className={btn}>
                    <ShieldCheck className="h-4 w-4" /> Not spam
                  </button>
                );
              }
              return spamFolder ? (
                <button type="button" onClick={() => void doMove([openItem], spamFolder.path)} className={btn}>
                  <ShieldAlert className="h-4 w-4" /> Report spam
                </button>
              ) : null;
            })()}
            {archiveFolder && archiveFolder.path !== openItem.folder && (
              <button type="button" onClick={() => void doArchive([openItem])} className={btn}>
                <Archive className="h-4 w-4" /> Archive
              </button>
            )}
            <Select
              aria-label="Move to folder"
              value=""
              onChange={(e) => e.target.value && void doMove([openItem], e.target.value)}
              className="h-[30px] rounded-[8px] border border-[var(--wm-line)] bg-[var(--wm-panel)] px-2 text-[12.5px] text-[var(--wm-text2)]"
            >
              <option value="">Move to…</option>
              {moveOptions(openItem.folder)}
            </Select>
            <button type="button" onClick={() => void doDelete([openItem])} className={`${btn} text-[#dc2626]`}>
              <Trash2 className="h-4 w-4" /> Delete
            </button>
          </div>

          <h2 className="mt-4 text-[20px] font-semibold leading-snug">{message.subject || '(no subject)'}</h2>

          {prefs.grouped && thread && thread.items.length > 1 && (
            <div className="mt-3 rounded-[10px] border border-[var(--wm-line)]">
              <div className="border-b border-[var(--wm-line2)] px-3 py-2 text-[12px] font-semibold text-[var(--wm-muted)]">
                {thread.items.length} messages in this conversation
              </div>
              {thread.items.map((t) => {
                const on = t.uid === selected.uid && t.folder === selected.folder;
                return (
                  <button
                    key={keyOf(t)}
                    type="button"
                    onClick={() => !on && void open(t)}
                    className={`flex w-full items-center gap-3 px-3 py-2 text-left text-[12.5px] ${on ? 'bg-[var(--wm-sel)]' : 'hover:bg-[var(--wm-hover)]'}`}
                  >
                    <Avatar label={who(t.from)} size={22} />
                    <span className={`flex-1 truncate ${t.seen ? 'text-[var(--wm-text2)]' : 'font-semibold'}`}>{who(t.from)}</span>
                    <span className="shrink-0 text-[var(--wm-faint)]">{shortDate(t.date)}</span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="mt-4 flex items-start justify-between gap-4">
            <div className="flex min-w-0 items-start gap-3 text-[13px]">
              <Avatar label={who(message.from)} size={36} />
              <div className="min-w-0">
                <div>
                  <span className="font-semibold">{who(message.from)}</span>{' '}
                  <span className="text-[var(--wm-muted)]">&lt;{message.from?.address}&gt;</span>
                </div>
                <div className="truncate text-[var(--wm-muted)]">To: {message.to.map((a) => a.address).join(', ')}</div>
                {message.cc.length > 0 && <div className="truncate text-[var(--wm-muted)]">Cc: {message.cc.map((a) => a.address).join(', ')}</div>}
              </div>
            </div>
            <div className="shrink-0 text-[12px] text-[var(--wm-faint)]">{message.date ? new Date(message.date).toLocaleString() : ''}</div>
          </div>

          {message.blockedImages > 0 && !showImages && (
            <div className="mt-4 flex items-center justify-between rounded-[8px] bg-[var(--wm-hover2)] px-3 py-2 text-[12.5px] text-[var(--wm-text2)]">
              <span>Images in this message are hidden to protect your privacy.</span>
              <button type="button" onClick={() => void open(openItem, true)} className="font-semibold text-[var(--wm-ink)] hover:underline">
                Show images
              </button>
            </div>
          )}

          <div className="mt-5">
            <MessageBody message={message} />
          </div>

          {message.attachments.length > 0 && (
            <div className="mt-6 border-t border-[var(--wm-line)] pt-4">
              <div className="mb-2 text-[12.5px] font-semibold text-[var(--wm-muted)]">
                {message.attachments.length} attachment{message.attachments.length > 1 ? 's' : ''}
              </div>
              <div className="flex flex-wrap gap-2">
                {message.attachments.map((a) => (
                  <a
                    key={a.index}
                    href={webmail.attachmentUrl(openItem.folder, message.uid, a.index)}
                    className="flex items-center gap-2 rounded-[8px] border border-[var(--wm-line)] px-3 py-2 text-[12.5px] hover:bg-[var(--wm-hover)]"
                  >
                    <FileIcon className="h-4 w-4 text-[var(--wm-muted)]" />
                    <span className="max-w-[220px] truncate font-medium">{a.filename}</span>
                    <span className="text-[var(--wm-faint)]">{sizeLabel(a.size)}</span>
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </main>
  );

  return (
    <div className="wm flex h-screen flex-col bg-[var(--wm-bg)] text-[var(--wm-text)]" data-theme={prefs.theme}>
      <style>{WEBMAIL_THEME_CSS}</style>

      {/* Top bar */}
      <header className="flex h-16 shrink-0 items-center gap-4 border-b border-[var(--wm-line)] bg-[var(--wm-panel)] px-4">
        <div className="flex shrink-0 items-center gap-2 md:w-[228px]">
          <button type="button" aria-label="Menu" onClick={() => setNavOpen(true)} className={`${iconBtn} md:hidden`}>
            <Menu className="h-5 w-5" />
          </button>
          <span className="hidden items-center gap-2 md:flex">
            <BrandMark size="sm" tone={prefs.theme === 'dark' ? 'dark' : 'light'} />
            <span className="rounded-full bg-[var(--wm-chip)] px-2 py-0.5 text-[11px] font-semibold text-[var(--wm-ink)]">Mail</span>
          </span>
        </div>
        <SearchBar
          ref={searchRef}
          address={session.address}
          folders={folders}
          active={search}
          currentFolder={view.kind === 'folder' ? view.path : WM_ALL_FOLDERS}
          onSearch={(s) => {
            setSearch(s);
            setPage(1);
            closeReader();
          }}
        />
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label={prefs.readingPane ? 'Hide reading pane' : 'Show reading pane'}
            title={prefs.readingPane ? 'Hide reading pane' : 'Show reading pane'}
            onClick={() => setPrefs({ readingPane: !prefs.readingPane })}
            className={`${iconBtn} hidden lg:block`}
          >
            <PanelRight className="h-[18px] w-[18px]" />
          </button>
          <button type="button" aria-label="Settings" title="Settings" onClick={() => setSettingsOpen(true)} className={iconBtn}>
            <Settings className="h-[18px] w-[18px]" />
          </button>
          <button
            type="button"
            aria-label="Account"
            onClick={() => setSettingsOpen(true)}
            {...avatarTouch}
            className="ml-1 touch-pan-y rounded-full"
          >
            <Avatar label={session.displayName || session.address} size={32} />
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* Sidebar — static on desktop, slide-in drawer on mobile */}
        {navOpen && <div className="fixed inset-0 z-[55] bg-black/40 md:hidden" onClick={() => setNavOpen(false)} />}
        <nav
          className={`${
            navOpen ? 'fixed inset-y-0 left-0 z-[60] flex w-[280px] shadow-2xl' : 'hidden'
          } shrink-0 flex-col border-r border-[var(--wm-line)] bg-[var(--wm-panel)] md:static md:z-auto md:flex md:w-[244px] md:shadow-none`}
        >
          <div className="relative flex items-center gap-1 border-b border-[var(--wm-line2)] px-2 py-2">
            <button
              type="button"
              aria-expanded={accountMenu}
              onClick={() => setAccountMenu((v) => !v)}
              className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[8px] px-2 py-1.5 text-left hover:bg-[var(--wm-hover)]"
            >
              <Avatar label={session.displayName || session.address} size={28} />
              <span className="min-w-0 flex-1 truncate text-[13px] font-semibold" title={session.address}>
                {session.address}
              </span>
              {accounts.length > 1 && (
                <span className="rounded-full bg-[var(--wm-chip)] px-1.5 text-[11px] font-semibold text-[var(--wm-ink)]">{accounts.length}</span>
              )}
              <ChevronDown className={`h-4 w-4 shrink-0 text-[var(--wm-muted)] transition-transform ${accountMenu ? 'rotate-180' : ''}`} />
            </button>
            <button type="button" aria-label="Settings" onClick={() => setSettingsOpen(true)} className={iconBtn}>
              <MoreVertical className="h-4 w-4" />
            </button>
            {accountMenu && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setAccountMenu(false)} />
                <div className="absolute left-2 right-2 top-full z-40 mt-1 rounded-[12px] border border-[var(--wm-line)] bg-[var(--wm-panel)] p-1.5 shadow-xl">
                  <div className="px-3 pb-1 pt-1.5 text-[11.5px] font-semibold uppercase tracking-[0.04em] text-[var(--wm-faint)]">Accounts</div>
                  <AccountList
                    accounts={accounts}
                    onSwitch={(a) => {
                      setAccountMenu(false);
                      onSwitch(a);
                    }}
                    onAdd={() => {
                      setAccountMenu(false);
                      onAddAccount();
                    }}
                    onSignOutAll={() => {
                      setAccountMenu(false);
                      onSignOutAll();
                    }}
                  />
                </div>
              </>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            <button
              type="button"
              onClick={() => {
                setNavOpen(false);
                setCompose(EMPTY_DRAFT);
              }}
              className="mb-3 inline-flex h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-[var(--wm-accent)] text-[14px] font-semibold text-[#171717] hover:bg-[var(--wm-accent-hover)]"
            >
              <PenSquare className="h-4 w-4" /> Compose
            </button>
            {inbox && folderButton(inbox)}
            <button type="button" onClick={() => go({ kind: 'starred' })} className={navItem(!showCalendar && !search && view.kind === 'starred')}>
              <Star className="h-4 w-4" strokeWidth={1.75} />
              <span className="flex-1">Starred</span>
            </button>
            {sent && folderButton(sent)}
            {drafts && folderButton(drafts)}
            <button type="button" onClick={() => { setNavOpen(false); setShowCalendar(true); }} className={navItem(showCalendar)}>
              <CalendarDays className="h-4 w-4" strokeWidth={1.75} />
              <span className="flex-1">Calendar</span>
            </button>
            <button
              type="button"
              onClick={() => setPrefs({ moreFolders: !prefs.moreFolders })}
              className="flex w-full items-center gap-3 rounded-[8px] px-3 py-2 text-left text-[13px] text-[var(--wm-muted)] hover:bg-[var(--wm-hover)]"
            >
              {prefs.moreFolders ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              {prefs.moreFolders ? 'Less' : 'More'}
            </button>
            {prefs.moreFolders && (
              <>
                {moreFolders.map(folderButton)}
                {newFolder === null ? (
                  <button
                    type="button"
                    onClick={() => setNewFolder('')}
                    className="flex w-full items-center gap-3 rounded-[8px] px-3 py-2 text-left text-[13.5px] text-[var(--wm-muted)] hover:bg-[var(--wm-hover)]"
                  >
                    <FolderPlus className="h-4 w-4" strokeWidth={1.75} /> Create folder
                  </button>
                ) : (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void createFolder();
                    }}
                    className="flex items-center gap-1 px-1 py-1"
                  >
                    <input
                      autoFocus
                      value={newFolder}
                      maxLength={100}
                      onChange={(e) => setNewFolder(e.target.value)}
                      onKeyDown={(e) => e.key === 'Escape' && setNewFolder(null)}
                      placeholder="Folder name"
                      className="h-8 min-w-0 flex-1 rounded-[6px] border border-[var(--wm-line)] bg-transparent px-2 text-[13px] outline-none focus:border-[var(--wm-muted)]"
                    />
                    <button type="submit" aria-label="Create" className={iconBtn}>
                      <Check className="h-4 w-4" />
                    </button>
                    <button type="button" aria-label="Cancel" onClick={() => setNewFolder(null)} className={iconBtn}>
                      <X className="h-4 w-4" />
                    </button>
                  </form>
                )}
              </>
            )}
          </div>
        </nav>

        {showCalendar ? (
          <CalendarPane onError={setNotice} />
        ) : (
          <>
            {listPane}
            {readerPane}
          </>
        )}
      </div>

      {/* Mobile compose */}
      <button
        type="button"
        aria-label="Compose"
        onClick={() => setCompose(EMPTY_DRAFT)}
        className="fixed bottom-5 right-5 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--wm-accent)] text-[#171717] shadow-lg md:hidden"
      >
        <PenSquare className="h-5 w-5" />
      </button>

      {compose && (
        <ComposeWindow
          key={compose.draftUid ?? 'new'}
          onDraftSaved={() => {
            setCompose(null);
            setNotice('Saved to Drafts');
            void loadFolders();
            void loadList(true);
          }}
          from={session.displayName ? `${session.displayName} <${session.address}>` : session.address}
          initial={compose}
          signature={signature}
          onEditSignature={() => setSettingsOpen(true)}
          onClose={() => setCompose(null)}
          onSent={() => {
            setCompose(null);
            setNotice('Message sent');
            void loadFolders();
            void loadList(true);
          }}
        />
      )}

      {settingsOpen && (
        <SettingsPanel
          address={session.address}
          displayName={session.displayName}
          prefs={prefs}
          onChange={setPrefs}
          onShortcuts={() => {
            setSettingsOpen(false);
            setShortcutsOpen(true);
          }}
          onSignOut={() => {
            setSettingsOpen(false);
            onSignOut();
          }}
          onClose={() => setSettingsOpen(false)}
          security={
            <>
              <ChangePassword onDone={(m) => setNotice(m)} />
              <TwoFactorSettings onDone={(m) => setNotice(m)} />
            </>
          }
          signature={
            <SignatureEditor
              value={signature}
              onSave={(v) => {
                setSignature(v);
                saveSignature(session.address, v);
                setNotice('Signature saved');
              }}
            />
          }
          accounts={
            <AccountList
              accounts={accounts}
              onSwitch={(a) => {
                setSettingsOpen(false);
                onSwitch(a);
              }}
              onAdd={() => {
                setSettingsOpen(false);
                onAddAccount();
              }}
              onSignOutAll={() => {
                setSettingsOpen(false);
                onSignOutAll();
              }}
            />
          }
        />
      )}
      {shortcutsOpen && <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />}

      {(notice || error) && (
        <div
          role="status"
          className={`fixed bottom-5 left-1/2 z-[70] -translate-x-1/2 rounded-[10px] px-4 py-2.5 text-[13px] shadow-lg ${
            error ? 'bg-[#b91c1c] text-white' : 'bg-[#171717] text-white'
          }`}
        >
          {error ?? notice}
          {error && (
            <button type="button" onClick={() => setError(null)} className="ml-3 underline">
              Dismiss
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export default function WebmailPage() {
  const [session, setSession] = useState<WmSession | null | undefined>(undefined);
  const [switching, setSwitching] = useState<{ address: string; label: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [ssoPrompt, setSsoPrompt] = useState<{ address: string; notice: string } | null>(null);

  useEffect(() => {
    // Webmail is a full-window app with its own light/dark theme (Settings): keep the portal's
    // page zoom and dark-mode colour overrides out of it, and put them back when leaving.
    const root = document.documentElement;
    const hadDark = root.classList.contains('dark');
    const prevScheme = root.style.colorScheme;
    root.classList.remove('dark');
    root.style.colorScheme = '';
    root.setAttribute('data-webmail', '');
    const keepLight = new MutationObserver(() => {
      if (root.classList.contains('dark')) root.classList.remove('dark');
    });
    keepLight.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => {
      keepLight.disconnect();
      root.removeAttribute('data-webmail');
      if (hadDark) root.classList.add('dark');
      root.style.colorScheme = prevScheme;
    };
  }, []);

  useEffect(() => {
    // "Open webmail" from Zoiko Domains: #sso=<single-use ticket>. Remove it from the URL at once.
    const ticket = new URLSearchParams(window.location.hash.slice(1)).get('sso');
    if (ticket) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      webmail
        .sso(ticket)
        .then(setSession)
        .catch(async (err: unknown) => {
          const msg = err instanceof Error ? err.message : 'Sign in to continue.';
          const address = /for (\S+@\S+?) once/.exec(msg)?.[1] ?? '';
          setSsoPrompt({ address, notice: msg });
          const current = await webmail.session().catch(() => null);
          setSession(current);
          if (current && current.address !== address) setAdding(true);
        });
      return;
    }
    webmail
      .session()
      .then(setSession)
      .catch(() => setSession(null));
  }, []);

  /** Show the Zoiko loader while moving to another mailbox (a short minimum, so it reads as a transition). */
  async function transition(address: string, label: string, work: () => Promise<WmSession | null>) {
    setSwitching({ address, label });
    try {
      const [next] = await Promise.all([work(), pause(650)]);
      setSession(next);
    } catch {
      // Account no longer signed in, or network trouble: show whatever is signed in now.
      setSession(await webmail.session().catch(() => null));
    } finally {
      setSwitching(null);
    }
  }

  if (session === undefined) return <Loader fullScreen label="Opening Zoiko Mail" />;

  return (
    <>
      {/* Webmail is a full-screen app with its own layout: always 100%, never scaled up. */}
      <span data-no-ui-zoom hidden />
      {session ? (
        <Mailbox
          key={session.address}
          session={session}
          onSignedOut={() => setSession(null)}
          onSwitch={(address) => void transition(address, 'Switching to', () => webmail.switchAccount(address))}
          onAddAccount={() => setAdding(true)}
          onSignOut={() =>
            void transition(session.address, 'Signing out of', async () => {
              const r = await webmail.logout();
              return r.next;
            })
          }
          onSignOutAll={() =>
            void transition('all accounts', 'Signing out of', async () => {
              await webmail.logoutAll();
              return null;
            })
          }
        />
      ) : (
        <SignIn
          key={ssoPrompt?.address ?? ''}
          initialAddress={ssoPrompt?.address}
          initialNotice={ssoPrompt?.notice ?? null}
          onSignedIn={(s) => void transition(s.address, 'Opening', async () => s)}
        />
      )}
      {adding && (
        <SignIn
          adding
          initialAddress={ssoPrompt?.address}
          initialNotice={ssoPrompt?.notice ?? null}
          onCancel={() => setAdding(false)}
          onSignedIn={(s) => {
            setAdding(false);
            void transition(s.address, 'Switching to', async () => s);
          }}
        />
      )}
      {switching && <SwitchingOverlay address={switching.address} label={switching.label} />}
    </>
  );
}
