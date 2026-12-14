// Webmail talks to the reseller's mailbox servers over standard IMAP (read) and SMTP (send).
// The provider is only configuration (host/port/TLS), so changing reseller needs no code change.
import { randomUUID } from 'node:crypto';
import { ImapFlow, type ListResponse, type MessageStructureObject } from 'imapflow';
import nodemailer from 'nodemailer';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import { simpleParser, type ParsedMail } from 'mailparser';

export interface WebmailServerConfig {
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  /** Allow self-signed certificates (local test server only). */
  allowInsecureTls: boolean;
}

export interface WebmailCredentials {
  address: string;
  password: string;
}

export type SpecialFolder = 'inbox' | 'sent' | 'drafts' | 'trash' | 'junk' | 'spam' | 'archive';

export interface WebmailFolder {
  path: string;
  name: string;
  special: SpecialFolder | null;
  total: number;
  unseen: number;
}

export interface WebmailAddress {
  name: string;
  address: string;
}

export interface WebmailMessageSummary {
  uid: number;
  /** Folder the message lives in (matters for searches across all folders). */
  folder: string;
  from: WebmailAddress | null;
  to: WebmailAddress[];
  subject: string;
  date: string | null;
  seen: boolean;
  flagged: boolean;
  hasAttachments: boolean;
  size: number;
}

export interface WebmailMessage extends WebmailMessageSummary {
  cc: WebmailAddress[];
  replyTo: WebmailAddress[];
  messageId: string | null;
  references: string[];
  /** Raw (unsanitized) HTML body; the route sanitizes it before it leaves the server. */
  html: string | null;
  text: string | null;
  attachments: Array<{ index: number; filename: string; contentType: string; size: number; contentId: string | null }>;
  /** Inline (cid:) images, for embedding into the sanitized HTML. */
  inline: Array<{ contentId: string; contentType: string; content: Buffer }>;
}

/** Advanced search. All given conditions must match (AND). */
export interface MessageFilter {
  from?: string;
  to?: string;
  /** Sender or recipient. */
  contact?: string;
  subject?: string;
  /** Words anywhere in the message. */
  words?: string;
  largerThan?: number;
  smallerThan?: number;
  since?: Date;
  unread?: boolean;
  starred?: boolean;
  hasAttachment?: boolean;
}

/** Pseudo folder meaning "every folder except Trash and Junk". */
export const ALL_FOLDERS = '*';

export interface OutgoingMessage {
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  html?: string;
  inReplyTo?: string;
  references?: string[];
  attachments: Array<{ filename: string; contentType: string; content: Buffer }>;
}

export interface BuiltMessage {
  messageId: string;
  envelopeFrom: string;
  recipients: string[];
  /** Bytes sent over SMTP (no Bcc header). */
  raw: Buffer;
  /** Sender's copy for Sent / Drafts (keeps Bcc). */
  rawCopy: Buffer;
}

export class WebmailAuthError extends Error {
  constructor() {
    super('Incorrect email address or password');
    this.name = 'WebmailAuthError';
  }
}

export class WebmailUnavailableError extends Error {
  constructor(message = 'The mail server is not reachable right now. Try again in a moment.') {
    super(message);
    this.name = 'WebmailUnavailableError';
  }
}

export interface WebmailConnector {
  verify(creds: WebmailCredentials): Promise<void>;
  listFolders(creds: WebmailCredentials): Promise<WebmailFolder[]>;
  listMessages(
    creds: WebmailCredentials,
    folder: string,
    opts: { page: number; pageSize: number; query?: string; filter?: MessageFilter },
  ): Promise<{ total: number; messages: WebmailMessageSummary[] }>;
  createFolder(creds: WebmailCredentials, name: string): Promise<{ path: string }>;
  /** Delete a folder the user created (special folders cannot be deleted). */
  deleteFolder(creds: WebmailCredentials, path: string): Promise<void>;
  getMessage(creds: WebmailCredentials, folder: string, uid: number, markSeen: boolean): Promise<WebmailMessage | null>;
  getAttachment(
    creds: WebmailCredentials,
    folder: string,
    uid: number,
    index: number,
  ): Promise<{ filename: string; contentType: string; content: Buffer } | null>;
  setFlags(creds: WebmailCredentials, folder: string, uids: number[], change: { seen?: boolean; flagged?: boolean }): Promise<void>;
  move(creds: WebmailCredentials, folder: string, uids: number[], to: string): Promise<void>;
  /** Move to Trash, or delete permanently when already in Trash. */
  remove(creds: WebmailCredentials, folder: string, uids: number[]): Promise<void>;
  send(creds: WebmailCredentials, from: WebmailAddress, message: OutgoingMessage): Promise<{ messageId: string }>;
  build(from: WebmailAddress, message: OutgoingMessage): Promise<BuiltMessage>;
  deliver(creds: WebmailCredentials, built: BuiltMessage): Promise<{ messageId: string }>;
  draftAttachments(
    creds: WebmailCredentials,
    uid: number,
    indexes: number[],
  ): Promise<Array<{ filename: string; contentType: string; content: Buffer }> | null>;
  saveDraft(creds: WebmailCredentials, from: WebmailAddress, message: OutgoingMessage, replaceUid?: number): Promise<{ folder: string; uid: number | null }>;
  deleteDrafts(creds: WebmailCredentials, uids: number[]): Promise<void>;
}

const SPECIAL_USE: Record<string, SpecialFolder> = {
  '\\Sent': 'sent',
  '\\Drafts': 'drafts',
  '\\Trash': 'trash',
  '\\Junk': 'junk',
  '\\Archive': 'archive',
};

const SPECIAL_BY_NAME: Record<string, SpecialFolder> = {
  sent: 'sent',
  'sent items': 'sent',
  'sent messages': 'sent',
  drafts: 'drafts',
  trash: 'trash',
  'deleted items': 'trash',
  'deleted messages': 'trash',
  junk: 'junk',
  'junk e-mail': 'junk',
  spam: 'spam',
  'spam mail': 'spam',
  archive: 'archive',
};

function specialOf(f: ListResponse): SpecialFolder | null {
  if (f.path.toUpperCase() === 'INBOX') return 'inbox';
  const byName = SPECIAL_BY_NAME[f.name.toLowerCase()];
  // A folder literally named Spam stays "spam" even if the server marks it as the junk folder.
  if (byName === 'spam') return 'spam';
  if (f.specialUse && SPECIAL_USE[f.specialUse]) return SPECIAL_USE[f.specialUse]!;
  return byName ?? null;
}

function addr(list: Array<{ name?: string; address?: string }> | undefined): WebmailAddress[] {
  return (list ?? [])
    .filter((a) => a.address)
    .map((a) => ({ name: a.name ?? '', address: (a.address ?? '').toLowerCase() }));
}

function parsedAddr(v: ParsedMail['to'] | ParsedMail['from']): WebmailAddress[] {
  const groups = Array.isArray(v) ? v : v ? [v] : [];
  return groups.flatMap((g) => g.value.map((x) => ({ name: x.name ?? '', address: (x.address ?? '').toLowerCase() })));
}

function hasAttachment(node: MessageStructureObject | undefined): boolean {
  if (!node) return false;
  if (node.disposition === 'attachment') return true;
  return (node.childNodes ?? []).some(hasAttachment);
}

/** Real IMAP/SMTP connector. Opens a connection per request (simple, stateless servers). */
export class ImapSmtpConnector implements WebmailConnector {
  constructor(private readonly cfg: WebmailServerConfig) {}

  private async withClient<T>(creds: WebmailCredentials, fn: (c: ImapFlow) => Promise<T>): Promise<T> {
    const client = new ImapFlow({
      host: this.cfg.imapHost,
      port: this.cfg.imapPort,
      secure: this.cfg.imapSecure,
      auth: { user: creds.address, pass: creds.password },
      logger: false,
      tls: { rejectUnauthorized: !this.cfg.allowInsecureTls },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 60_000,
    });
    try {
      await client.connect();
    } catch (err) {
      const e = err as { authenticationFailed?: boolean; responseStatus?: string };
      if (e.authenticationFailed || e.responseStatus === 'NO') throw new WebmailAuthError();
      throw new WebmailUnavailableError();
    }
    try {
      return await fn(client);
    } finally {
      await client.logout().catch(() => client.close());
    }
  }

  private async folderFor(client: ImapFlow, special: SpecialFolder, fallbackName: string): Promise<string> {
    const folders = await client.list();
    const found = folders.find((f) => specialOf(f) === special);
    if (found) return found.path;
    await client.mailboxCreate(fallbackName).catch(() => undefined);
    return fallbackName;
  }

  async verify(creds: WebmailCredentials): Promise<void> {
    await this.withClient(creds, async () => undefined);
  }

  async listFolders(creds: WebmailCredentials): Promise<WebmailFolder[]> {
    return this.withClient(creds, async (client) => {
      let all = await client.list();
      // Webmail always offers Sent and Drafts; create them on servers that start without them.
      let created = false;
      for (const [special, name] of [['sent', 'Sent'], ['drafts', 'Drafts'], ['archive', 'Archive'], ['spam', 'Spam'], ['junk', 'Junk']] as const) {
        if (!all.some((f) => specialOf(f) === special)) {
          await client.mailboxCreate(name).catch(() => undefined);
          created = true;
        }
      }
      if (created) all = await client.list();
      const folders = all.filter((f) => !f.flags.has('\\Noselect'));
      const out: WebmailFolder[] = [];
      for (const f of folders) {
        const st = (await client.status(f.path, { messages: true, unseen: true }).catch(() => null)) || null;
        out.push({ path: f.path, name: f.path.toUpperCase() === 'INBOX' ? 'Inbox' : f.name, special: specialOf(f), total: st?.messages ?? 0, unseen: st?.unseen ?? 0 });
      }
      const order: Array<SpecialFolder | null> = ['inbox', 'sent', 'drafts', 'archive', 'spam', 'junk', 'trash'];
      return out.sort((a, b) => {
        const ra = a.special ? order.indexOf(a.special) : 99;
        const rb = b.special ? order.indexOf(b.special) : 99;
        return ra - rb || a.name.localeCompare(b.name);
      });
    });
  }

  /** UIDs in the open folder matching the free-text query and filter, newest first. */
  private async searchOpen(client: ImapFlow, query: string | undefined, f: MessageFilter = {}): Promise<number[]> {
    const base: Record<string, unknown> = {};
    if (f.from) base.from = f.from;
    if (f.to) base.to = f.to;
    if (f.subject) base.subject = f.subject;
    if (f.words) base.body = f.words;
    if (f.largerThan) base.larger = f.largerThan;
    if (f.smallerThan) base.smaller = f.smallerThan;
    if (f.since) base.since = f.since;
    if (f.unread) base.seen = false;
    if (f.starred) base.flagged = true;
    // OR conditions are run as separate simple searches and merged (some servers mishandle nested OR).
    const q = query?.trim();
    const qParts: Array<Record<string, unknown>> = q ? [{ subject: q }, { from: q }, { to: q }, { body: q }] : [{}];
    const cParts: Array<Record<string, unknown>> = f.contact ? [{ from: f.contact }, { to: f.contact }] : [{}];
    const found = new Set<number>();
    for (const a of qParts) {
      for (const b of cParts) {
        const criteria = { ...base, ...a, ...b };
        const r = await client.search(Object.keys(criteria).length ? criteria : { all: true }, { uid: true });
        for (const uid of Array.isArray(r) ? r : []) found.add(uid);
      }
    }
    let uids = [...found].sort((x, y) => y - x);
    if (f.hasAttachment && uids.length > 0) {
      // IMAP has no "has attachment" search; check the structure of (at most 2000) candidates.
      uids = uids.slice(0, 2000);
      const keep = new Set<number>();
      for await (const m of client.fetch(uids.join(','), { uid: true, bodyStructure: true }, { uid: true })) {
        if (hasAttachment(m.bodyStructure)) keep.add(m.uid);
      }
      uids = uids.filter((u) => keep.has(u));
    }
    return uids;
  }

  private async summaries(client: ImapFlow, folder: string, uids: number[]): Promise<WebmailMessageSummary[]> {
    const out: WebmailMessageSummary[] = [];
    if (uids.length === 0) return out;
    for await (const m of client.fetch(
      uids.join(','),
      { uid: true, envelope: true, flags: true, internalDate: true, size: true, bodyStructure: true },
      { uid: true },
    )) {
      const when = m.envelope?.date ?? m.internalDate;
      out.push({
        uid: m.uid,
        folder,
        from: addr(m.envelope?.from)[0] ?? null,
        to: addr(m.envelope?.to),
        subject: m.envelope?.subject ?? '',
        date: when ? new Date(when as Date).toISOString() : null,
        seen: m.flags?.has('\\Seen') ?? false,
        flagged: m.flags?.has('\\Flagged') ?? false,
        hasAttachments: hasAttachment(m.bodyStructure),
        size: m.size ?? 0,
      });
    }
    return out;
  }

  async listMessages(
    creds: WebmailCredentials,
    folder: string,
    opts: { page: number; pageSize: number; query?: string; filter?: MessageFilter },
  ): Promise<{ total: number; messages: WebmailMessageSummary[] }> {
    return this.withClient(creds, async (client) => {
      const from = (opts.page - 1) * opts.pageSize;
      if (folder !== ALL_FOLDERS) {
        const lock = await client.getMailboxLock(folder, { readOnly: true });
        try {
          const uids = await this.searchOpen(client, opts.query, opts.filter);
          const messages = await this.summaries(client, folder, uids.slice(from, from + opts.pageSize));
          messages.sort((a, b) => b.uid - a.uid);
          return { total: uids.length, messages };
        } finally {
          lock.release();
        }
      }
      // Every folder except Trash and Junk: newest first across folders.
      const folders = (await client.list()).filter(
        (f) => !f.flags.has('\\Noselect') && !['trash', 'junk', 'spam'].includes(specialOf(f) ?? ''),
      );
      let total = 0;
      const all: WebmailMessageSummary[] = [];
      for (const f of folders) {
        const lock = await client.getMailboxLock(f.path, { readOnly: true });
        try {
          const uids = await this.searchOpen(client, opts.query, opts.filter);
          total += uids.length;
          all.push(...(await this.summaries(client, f.path, uids.slice(0, from + opts.pageSize))));
        } finally {
          lock.release();
        }
      }
      all.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
      return { total, messages: all.slice(from, from + opts.pageSize) };
    });
  }

  async createFolder(creds: WebmailCredentials, name: string): Promise<{ path: string }> {
    return this.withClient(creds, async (client) => {
      const r = await client.mailboxCreate(name);
      return { path: r.path };
    });
  }

  async deleteFolder(creds: WebmailCredentials, path: string): Promise<void> {
    await this.withClient(creds, async (client) => {
      const f = (await client.list()).find((x) => x.path === path);
      if (!f) return;
      if (specialOf(f)) throw new Error('SPECIAL_FOLDER');
      // Empty it first: some servers refuse (or drop the connection) when deleting a non-empty folder.
      const lock = await client.getMailboxLock(path);
      try {
        const st = client.mailbox;
        if (st && typeof st === 'object' && st.exists > 0) await client.messageDelete('1:*');
      } finally {
        lock.release();
      }
      await client.mailboxClose().catch(() => undefined);
      await client.mailboxDelete(path);
    });
  }

  private async parse(client: ImapFlow, folder: string, uid: number): Promise<{ parsed: ParsedMail; flags: Set<string>; size: number } | null> {
    const lock = await client.getMailboxLock(folder);
    try {
      const m = await client.fetchOne(String(uid), { uid: true, source: true, flags: true, size: true }, { uid: true });
      if (!m || !m.source) return null;
      return { parsed: await simpleParser(m.source), flags: m.flags ?? new Set(), size: m.size ?? m.source.length };
    } finally {
      lock.release();
    }
  }

  async getMessage(creds: WebmailCredentials, folder: string, uid: number, markSeen: boolean): Promise<WebmailMessage | null> {
    return this.withClient(creds, async (client) => {
      const got = await this.parse(client, folder, uid);
      if (!got) return null;
      const { parsed, flags, size } = got;
      if (markSeen && !flags.has('\\Seen')) {
        const lock = await client.getMailboxLock(folder);
        try {
          await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true });
        } finally {
          lock.release();
        }
      }
      const refs = parsed.references;
      return {
        uid,
        folder,
        from: parsedAddr(parsed.from)[0] ?? null,
        to: parsedAddr(parsed.to),
        cc: parsedAddr(parsed.cc),
        replyTo: parsedAddr(parsed.replyTo),
        subject: parsed.subject ?? '',
        date: parsed.date ? parsed.date.toISOString() : null,
        seen: true,
        flagged: flags.has('\\Flagged'),
        hasAttachments: parsed.attachments.some((a) => a.contentDisposition === 'attachment'),
        size,
        messageId: parsed.messageId ?? null,
        references: Array.isArray(refs) ? refs : refs ? [refs] : [],
        html: typeof parsed.html === 'string' ? parsed.html : null,
        text: parsed.text ?? null,
        attachments: parsed.attachments
          .map((a, index) => ({
            index,
            filename: a.filename ?? `attachment-${index + 1}`,
            contentType: a.contentType,
            size: a.size,
            contentId: a.contentId ? a.contentId.replace(/^<|>$/g, '') : null,
            related: a.related === true,
          }))
          .filter((a) => !a.related)
          .map(({ related: _r, ...a }) => a),
        inline: parsed.attachments
          .filter((a) => a.contentId && a.contentType.startsWith('image/'))
          .map((a) => ({ contentId: a.contentId!.replace(/^<|>$/g, ''), contentType: a.contentType, content: a.content })),
      };
    });
  }

  async getAttachment(creds: WebmailCredentials, folder: string, uid: number, index: number) {
    return this.withClient(creds, async (client) => {
      const got = await this.parse(client, folder, uid);
      const a = got?.parsed.attachments[index];
      if (!a) return null;
      return { filename: a.filename ?? `attachment-${index + 1}`, contentType: a.contentType, content: a.content };
    });
  }

  /**
   * Attachments of a saved draft, read straight from the mail server so a reopened draft keeps its
   * files without the browser downloading and uploading them again. Index = position in the draft.
   */
  async draftAttachments(creds: WebmailCredentials, uid: number, indexes: number[]) {
    return this.withClient(creds, async (client) => {
      const drafts = await this.folderFor(client, 'drafts', 'Drafts');
      const got = await this.parse(client, drafts, uid);
      if (!got) return null;
      const out: Array<{ filename: string; contentType: string; content: Buffer }> = [];
      for (const i of indexes) {
        const a = got.parsed.attachments[i];
        if (a) out.push({ filename: a.filename ?? `attachment-${i + 1}`, contentType: a.contentType, content: a.content });
      }
      return out;
    });
  }

  async setFlags(creds: WebmailCredentials, folder: string, uids: number[], change: { seen?: boolean; flagged?: boolean }) {
    await this.withClient(creds, async (client) => {
      const lock = await client.getMailboxLock(folder);
      try {
        const range = uids.join(',');
        if (change.seen === true) await client.messageFlagsAdd(range, ['\\Seen'], { uid: true });
        if (change.seen === false) await client.messageFlagsRemove(range, ['\\Seen'], { uid: true });
        if (change.flagged === true) await client.messageFlagsAdd(range, ['\\Flagged'], { uid: true });
        if (change.flagged === false) await client.messageFlagsRemove(range, ['\\Flagged'], { uid: true });
      } finally {
        lock.release();
      }
    });
  }

  async move(creds: WebmailCredentials, folder: string, uids: number[], to: string) {
    await this.withClient(creds, async (client) => {
      const lock = await client.getMailboxLock(folder);
      try {
        await client.messageMove(uids.join(','), to, { uid: true });
      } finally {
        lock.release();
      }
    });
  }

  async remove(creds: WebmailCredentials, folder: string, uids: number[]) {
    await this.withClient(creds, async (client) => {
      const trash = await this.folderFor(client, 'trash', 'Trash');
      const lock = await client.getMailboxLock(folder);
      try {
        if (folder === trash) await client.messageDelete(uids.join(','), { uid: true });
        else await client.messageMove(uids.join(','), trash, { uid: true });
      } finally {
        lock.release();
      }
    });
  }

  async send(creds: WebmailCredentials, from: WebmailAddress, message: OutgoingMessage): Promise<{ messageId: string }> {
    return this.deliver(creds, await this.build(from, message));
  }

  /**
   * Turn a message into the bytes to send and the sender's copy for Sent (the copy keeps Bcc).
   * Both share one Message-ID so replies thread correctly.
   */
  async build(from: WebmailAddress, message: OutgoingMessage): Promise<BuiltMessage> {
    const domain = from.address.split('@')[1] ?? 'localhost';
    const messageId = `<${randomUUID()}@${domain}>`;
    const mail = {
      from: from.name ? { name: from.name, address: from.address } : from.address,
      to: message.to,
      cc: message.cc,
      bcc: message.bcc,
      subject: message.subject,
      text: message.text,
      ...(message.html ? { html: message.html } : {}),
      messageId,
      date: new Date(),
      inReplyTo: message.inReplyTo,
      references: message.references,
      attachments: message.attachments.map((a) => ({ filename: a.filename, contentType: a.contentType, content: a.content })),
    };
    const composer = (keepBcc: boolean) => {
      const c = new MailComposer(mail).compile();
      (c as unknown as { keepBcc: boolean }).keepBcc = keepBcc;
      return c.build();
    };
    return {
      messageId,
      envelopeFrom: from.address,
      recipients: [...message.to, ...message.cc, ...message.bcc],
      raw: await composer(false),
      rawCopy: await composer(true),
    };
  }

  /** Send built bytes over SMTP, then file the copy in Sent (best effort). */
  async deliver(creds: WebmailCredentials, built: BuiltMessage): Promise<{ messageId: string }> {
    const transport = nodemailer.createTransport({
      host: this.cfg.smtpHost,
      port: this.cfg.smtpPort,
      secure: this.cfg.smtpSecure,
      auth: { user: creds.address, pass: creds.password },
      tls: { rejectUnauthorized: !this.cfg.allowInsecureTls },
      connectionTimeout: 15_000,
    });
    try {
      await transport.sendMail({ envelope: { from: built.envelopeFrom, to: built.recipients }, raw: built.raw });
    } catch (err) {
      const e = err as { code?: string; responseCode?: number };
      if (e.code === 'EAUTH' || e.responseCode === 535) throw new WebmailAuthError();
      throw new WebmailUnavailableError('Your message could not be sent. Check the addresses and try again.');
    } finally {
      transport.close();
    }
    // Saving the Sent copy is best effort: the message has already gone out.
    await this.withClient(creds, async (client) => {
      const sent = await this.folderFor(client, 'sent', 'Sent');
      await client.append(sent, built.rawCopy, ['\\Seen']);
    }).catch(() => undefined);
    return { messageId: built.messageId };
  }


  /** Save (or replace) a draft in the Drafts folder. Returns the new draft's UID when the server reports it. */
  async saveDraft(
    creds: WebmailCredentials,
    from: WebmailAddress,
    message: OutgoingMessage,
    replaceUid?: number,
  ): Promise<{ folder: string; uid: number | null }> {
    const raw = await new MailComposer({
      from: from.name ? { name: from.name, address: from.address } : from.address,
      to: message.to,
      cc: message.cc,
      bcc: message.bcc,
      subject: message.subject,
      text: message.text,
      ...(message.html ? { html: message.html } : {}),
      inReplyTo: message.inReplyTo,
      references: message.references,
      attachments: message.attachments.map((a) => ({ filename: a.filename, contentType: a.contentType, content: a.content })),
    })
      .compile()
      .build();
    return this.withClient(creds, async (client) => {
      const drafts = await this.folderFor(client, 'drafts', 'Drafts');
      const res = await client.append(drafts, raw, ['\\Draft', '\\Seen']);
      if (replaceUid) await this.expunge(client, drafts, [replaceUid]);
      return { folder: drafts, uid: res && typeof res === 'object' && res.uid ? res.uid : null };
    });
  }

  /** Permanently remove drafts (after sending, or when discarded). */
  async deleteDrafts(creds: WebmailCredentials, uids: number[]): Promise<void> {
    await this.withClient(creds, async (client) => {
      const drafts = await this.folderFor(client, 'drafts', 'Drafts');
      await this.expunge(client, drafts, uids);
    });
  }

  private async expunge(client: ImapFlow, folder: string, uids: number[]) {
    const lock = await client.getMailboxLock(folder);
    try {
      await client.messageDelete(uids.join(','), { uid: true });
    } finally {
      lock.release();
    }
  }
}
