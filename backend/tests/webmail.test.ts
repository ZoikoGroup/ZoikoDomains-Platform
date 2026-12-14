import net from 'node:net';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { MemoryMailStore } from '../src/mail/store.js';
import { ProblemError } from '../src/services/errors.js';
import { ImapSmtpConnector } from '../src/webmail/connector.js';
import { registerWebmailRoutes } from '../src/webmail/routes.js';
import { sanitizeEmailHtml } from '../src/webmail/sanitize.js';
import { WebmailSessions } from '../src/webmail/sessions.js';

describe('sanitizeEmailHtml', () => {
  const inline = new Map([['logo@x', 'data:image/png;base64,AAAA']]);

  it('removes scripts, event handlers, forms, iframes and javascript links', () => {
    const { html } = sanitizeEmailHtml(
      '<p onclick="x()">Hi</p><script>alert(1)</script><iframe src="https://e.vil"></iframe>' +
        '<form action="https://e.vil"><input name="p"></form><a href="javascript:alert(1)">x</a>' +
        '<div style="background:url(https://track.er/p.gif);color:red">t</div>',
      { allowRemoteImages: false, inline },
    );
    expect(html).not.toMatch(/script|onclick|iframe|form|input|javascript:|url\(/i);
    expect(html).toContain('color:red');
  });

  it('blocks remote images until allowed, keeps inline cid images, opens links in a new tab', () => {
    const src = '<img src="https://track.er/p.gif"><img src="cid:logo@x"><a href="https://zoiko.com">z</a>';
    const blocked = sanitizeEmailHtml(src, { allowRemoteImages: false, inline });
    expect(blocked.blockedImages).toBe(1);
    expect(blocked.html).not.toContain('track.er');
    expect(blocked.html).toContain('data:image/png;base64,AAAA');
    expect(blocked.html).toContain('rel="noopener noreferrer nofollow"');
    const allowed = sanitizeEmailHtml(src, { allowRemoteImages: true, inline });
    expect(allowed.html).toContain('https://track.er/p.gif');
  });
});

describe('WebmailSessions', () => {
  it('returns the password only for a live session and expires idle ones', () => {
    let t = 1_000_000;
    const s = new WebmailSessions('k'.repeat(40), () => t);
    const id = s.create({ address: 'a@x.com', password: 'secret-pass' }, 'A');
    expect(s.get(id)?.password).toBe('secret-pass');
    expect(s.get('not-a-session')).toBeNull();
    t += 31 * 60 * 1000;
    expect(s.get(id)).toBeNull();
  });

  it('signs a mailbox out everywhere', () => {
    const s = new WebmailSessions(undefined);
    const a = s.create({ address: 'a@x.com', password: 'p1' }, '');
    const b = s.create({ address: 'b@x.com', password: 'p2' }, '');
    s.destroyForAddress('A@x.com');
    expect(s.get(a)).toBeNull();
    expect(s.get(b)).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
// End to end against the local GreenMail test server (database/docker-compose.mail-sandbox.yml).
// Skipped when it is not running.
// ---------------------------------------------------------------------------------------------
const reachable = await new Promise<boolean>((resolve) => {
  const sock = net.connect({ host: '127.0.0.1', port: 3143 });
  sock.setTimeout(800);
  sock.once('connect', () => (sock.destroy(), resolve(true)));
  sock.once('error', () => resolve(false));
  sock.once('timeout', () => (sock.destroy(), resolve(false)));
});

describe.skipIf(!reachable)('webmail end to end (GreenMail)', () => {
  const connector = new ImapSmtpConnector({
    imapHost: '127.0.0.1', imapPort: 3143, imapSecure: false,
    smtpHost: '127.0.0.1', smtpPort: 3025, smtpSecure: false, allowInsecureTls: false,
  });

  it('always offers Sent, Drafts, Archive, Spam and Junk', async () => {
    const app = await build(false);
    const me = await login(app, 'vignesh@thezoiko.com');
    const folders = (await app.inject({ method: 'GET', url: '/v1/webmail/folders', headers: { cookie: me.cookie } })).json().folders as Array<{ special: string | null }>;
    for (const sp of ['archive', 'spam', 'junk', 'drafts', 'sent']) expect(folders.some((f) => f.special === sp)).toBe(true);
  }, 30_000);
  async function build(requireKnownMailbox: boolean) {
    const app = Fastify();
    app.setErrorHandler((error, _req, reply) => {
      const err = error as Error;
      if (err instanceof ProblemError) return reply.status(err.status).send({ title: err.code, detail: err.message });
      const status = (err as { statusCode?: number }).statusCode ?? (err.name === 'ZodError' ? 422 : 500);
      return reply.status(status).send({ title: err.name, detail: err.message });
    });
    const mailStore = new MemoryMailStore();
    registerWebmailRoutes(app, {
      connector,
      sessions: new WebmailSessions(undefined),
      mailStore,
      isProd: false,
      requireKnownMailbox,
    });
    return app;
  }
  const login = async (app: Awaited<ReturnType<typeof build>>, address: string, password = 'Test-Mail-2026') => {
    const res = await app.inject({ method: 'POST', url: '/v1/webmail/login', payload: { address, password } });
    const raw = res.headers['set-cookie'];
    return { res, cookie: raw ? String(Array.isArray(raw) ? raw[0] : raw).split(';')[0]! : '' };
  };

  it('refuses mailboxes Zoiko did not sell, and wrong passwords, with the same message', async () => {
    const strict = await build(true);
    const unknown = await login(strict, 'vignesh@thezoiko.com');
    expect(unknown.res.statusCode).toBe(401);
    const open = await build(false);
    const wrong = await login(open, 'vignesh@thezoiko.com', 'wrong-password');
    expect(wrong.res.statusCode).toBe(401);
    expect(wrong.res.json().detail).toBe(unknown.res.json().detail);
    expect((await open.inject({ method: 'GET', url: '/v1/webmail/folders' })).statusCode).toBe(401);
  });

  it('keeps several mailboxes signed in and switches between them', async () => {
    const app = await build(false);
    const jar = new Map<string, string>();
    const send = async (method: 'GET' | 'POST', url: string, payload?: object) => {
      const res = await app.inject({ method, url, payload, headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } });
      const raw = res.headers['set-cookie'];
      for (const c of raw ? (Array.isArray(raw) ? raw : [raw]) : []) {
        const [pair] = String(c).split(';');
        const i = pair!.indexOf('=');
        const v = pair!.slice(i + 1);
        if (v) jar.set(pair!.slice(0, i), v);
        else jar.delete(pair!.slice(0, i));
      }
      return res;
    };
    expect((await send('POST', '/v1/webmail/login', { address: 'vignesh@thezoiko.com', password: 'Test-Mail-2026' })).statusCode).toBe(200);
    expect((await send('POST', '/v1/webmail/login', { address: 'friend@thezoiko.com', password: 'Test-Mail-2026' })).statusCode).toBe(200);
    let list = (await send('GET', '/v1/webmail/accounts')).json().accounts as Array<{ address: string; active: boolean }>;
    expect(list.map((a) => [a.address, a.active])).toEqual([
      ['friend@thezoiko.com', true],
      ['vignesh@thezoiko.com', false],
    ]);
    expect(JSON.stringify(list)).not.toMatch(/id|password/i);

    expect((await send('POST', '/v1/webmail/accounts/switch', { address: 'vignesh@thezoiko.com' })).statusCode).toBe(200);
    expect((await send('GET', '/v1/webmail/session')).json().address).toBe('vignesh@thezoiko.com');
    expect((await send('POST', '/v1/webmail/accounts/switch', { address: 'nobody@thezoiko.com' })).statusCode).toBe(404);

    const out = await send('POST', '/v1/webmail/logout');
    expect(out.json().next.address).toBe('friend@thezoiko.com');
    expect((await send('GET', '/v1/webmail/session')).json().address).toBe('friend@thezoiko.com');
    list = (await send('GET', '/v1/webmail/accounts')).json().accounts;
    expect(list).toHaveLength(1);

    await send('POST', '/v1/webmail/logout-all');
    expect((await send('GET', '/v1/webmail/session')).statusCode).toBe(401);
  }, 30_000);

  it('keeps a draft’s attachments when it is saved again and sent, without re-uploading them', async () => {
    const app = await build(false);
    const me = await login(app, 'vignesh@thezoiko.com');
    const friend = await login(app, 'friend@thezoiko.com');
    const h = { cookie: me.cookie };
    const subject = `Draft files ${Date.now()}`;
    const file = { filename: 'plan.txt', contentType: 'text/plain', contentBase64: Buffer.from('the plan').toString('base64') };
    const d1 = await app.inject({ method: 'POST', url: '/v1/webmail/drafts', headers: h, payload: { subject, text: 'v1', attachments: [file] } });
    // Saved again with the file kept by position only (no bytes sent).
    const d2 = await app.inject({
      method: 'POST', url: '/v1/webmail/drafts', headers: h,
      payload: { subject, to: ['friend@thezoiko.com'], text: 'v2', draftUid: d1.json().uid, keepAttachments: [0] },
    });
    expect(d2.statusCode).toBe(200);
    const draft = await app.inject({ method: 'GET', url: `/v1/webmail/messages/${d2.json().uid}?folder=${encodeURIComponent(d2.json().folder)}`, headers: h });
    expect(draft.json().message.attachments.map((a: { filename: string }) => a.filename)).toEqual(['plan.txt']);
    // Sending the draft also reads the kept file from the mail server.
    const sent = await app.inject({
      method: 'POST', url: '/v1/webmail/send', headers: h,
      payload: { subject, to: ['friend@thezoiko.com'], text: 'v2', draftUid: d2.json().uid, keepAttachments: [0] },
    });
    expect(sent.statusCode).toBe(200);
    const got = await app.inject({ method: 'GET', url: `/v1/webmail/messages?folder=INBOX&subject=${encodeURIComponent(subject)}`, headers: { cookie: friend.cookie } });
    expect(got.json().messages[0].hasAttachments).toBe(true);
    const body = await app.inject({ method: 'GET', url: `/v1/webmail/messages/${got.json().messages[0].uid}/attachments/0?folder=INBOX`, headers: { cookie: friend.cookie } });
    expect(body.body).toBe('the plan');
  }, 30_000);

  it('saves, replaces, sends and discards drafts', async () => {
    const app = await build(false);
    const me = await login(app, 'vignesh@thezoiko.com');
    const h = { cookie: me.cookie };
    const subject = `Draft test ${Date.now()}`;
    const draftsList = async () => {
      const folders = (await app.inject({ method: 'GET', url: '/v1/webmail/folders', headers: h })).json().folders as Array<{ path: string; special: string | null }>;
      const d = folders.find((f) => f.special === 'drafts')!;
      return (await app.inject({ method: 'GET', url: `/v1/webmail/messages?folder=${encodeURIComponent(d.path)}&subject=${encodeURIComponent(subject)}`, headers: h })).json();
    };
    // A draft may have no recipients yet.
    const first = await app.inject({ method: 'POST', url: '/v1/webmail/drafts', headers: h, payload: { subject, text: 'v1', html: '<p>v1<script>x()</script></p>' } });
    expect(first.statusCode).toBe(200);
    const uid1 = first.json().uid as number;
    expect((await draftsList()).total).toBe(1);
    // Saving again replaces it.
    const second = await app.inject({ method: 'POST', url: '/v1/webmail/drafts', headers: h, payload: { subject, to: ['friend@thezoiko.com'], text: 'v2', draftUid: uid1 } });
    expect(second.statusCode).toBe(200);
    const list = await draftsList();
    expect(list.total).toBe(1);
    expect(list.messages[0].uid).toBe(second.json().uid);
    // Sending needs a recipient, and removes the draft it came from.
    expect((await app.inject({ method: 'POST', url: '/v1/webmail/send', headers: h, payload: { subject, text: 'x' } })).statusCode).toBe(422);
    const sent = await app.inject({ method: 'POST', url: '/v1/webmail/send', headers: h, payload: { subject, to: ['friend@thezoiko.com'], text: 'v2', draftUid: second.json().uid } });
    expect(sent.statusCode).toBe(200);
    expect((await draftsList()).total).toBe(0);
    // Discarding deletes permanently.
    const third = await app.inject({ method: 'POST', url: '/v1/webmail/drafts', headers: h, payload: { subject, text: 'v3' } });
    await app.inject({ method: 'POST', url: '/v1/webmail/drafts/delete', headers: h, payload: { uids: [third.json().uid] } });
    expect((await draftsList()).total).toBe(0);
  }, 30_000);

  it('sends, receives, reads (sanitized), flags and deletes a message', async () => {
    const app = await build(false);
    const me = await login(app, 'vignesh@thezoiko.com');
    expect(me.res.statusCode).toBe(200);
    expect(me.cookie).toMatch(/^zoiko_webmail=/);
    const subject = `Webmail test ${Date.now()}`;
    const sent = await app.inject({
      method: 'POST', url: '/v1/webmail/send', headers: { cookie: me.cookie },
      payload: {
        to: ['friend@thezoiko.com'], subject, text: 'Hello from Zoiko webmail',
        attachments: [{ filename: 'note.txt', contentType: 'text/plain', contentBase64: Buffer.from('hi').toString('base64') }],
      },
    });
    expect(sent.statusCode).toBe(200);

    const friend = await login(app, 'friend@thezoiko.com');
    const list = await app.inject({ method: 'GET', url: `/v1/webmail/messages?folder=INBOX&q=${encodeURIComponent(subject)}`, headers: { cookie: friend.cookie } });
    expect(list.statusCode).toBe(200);
    const msg = list.json().messages[0];
    expect(msg).toMatchObject({ subject, seen: false, hasAttachments: true });
    expect(msg.from.address).toBe('vignesh@thezoiko.com');

    const read = await app.inject({ method: 'GET', url: `/v1/webmail/messages/${msg.uid}?folder=INBOX`, headers: { cookie: friend.cookie } });
    expect(read.statusCode).toBe(200);
    expect(read.json().message.text).toContain('Hello from Zoiko webmail');
    expect(read.json().message.attachments[0]).toMatchObject({ filename: 'note.txt' });

    const file = await app.inject({ method: 'GET', url: `/v1/webmail/messages/${msg.uid}/attachments/0?folder=INBOX`, headers: { cookie: friend.cookie } });
    expect(file.headers['content-disposition']).toContain('attachment');
    expect(file.headers['content-type']).toBe('application/octet-stream');
    expect(file.body).toBe('hi');

    const flagged = await app.inject({ method: 'POST', url: '/v1/webmail/messages/flags', headers: { cookie: friend.cookie }, payload: { folder: 'INBOX', uids: [msg.uid], flagged: true } });
    expect(flagged.statusCode).toBe(200);

    const del = await app.inject({ method: 'POST', url: '/v1/webmail/messages/delete', headers: { cookie: friend.cookie }, payload: { folder: 'INBOX', uids: [msg.uid] } });
    expect(del.statusCode).toBe(200);
    const after = await app.inject({ method: 'GET', url: `/v1/webmail/messages?folder=INBOX&q=${encodeURIComponent(subject)}`, headers: { cookie: friend.cookie } });
    expect(after.json().total).toBe(0);

    // The sender has a copy in Sent.
    const folders = (await app.inject({ method: 'GET', url: '/v1/webmail/folders', headers: { cookie: me.cookie } })).json().folders as Array<{ path: string; special: string | null }>;
    const sentFolder = folders.find((f) => f.special === 'sent')!;
    const sentList = await app.inject({ method: 'GET', url: `/v1/webmail/messages?folder=${encodeURIComponent(sentFolder.path)}&q=${encodeURIComponent(subject)}`, headers: { cookie: me.cookie } });
    expect(sentList.json().total).toBe(1);

    // Advanced search, starred across all folders, and user folders.
    const adv = await app.inject({
      method: 'GET',
      url: `/v1/webmail/messages?folder=*&subject=${encodeURIComponent(subject)}&attachment=1&withinDays=1`,
      headers: { cookie: me.cookie },
    });
    expect(adv.statusCode).toBe(200);
    expect(adv.json().total).toBe(1);
    expect(adv.json().messages[0].folder).toBe(sentFolder.path);
    const none = await app.inject({
      method: 'GET',
      url: `/v1/webmail/messages?folder=*&subject=${encodeURIComponent(subject)}&starred=1`,
      headers: { cookie: me.cookie },
    });
    expect(none.json().total).toBe(0);

    const folderName = `Projects ${Date.now()}`;
    const made = await app.inject({ method: 'POST', url: '/v1/webmail/folders', headers: { cookie: me.cookie }, payload: { name: folderName } });
    expect(made.statusCode).toBe(200);
    const sentUid = adv.json().messages[0].uid as number;
    await app.inject({ method: 'POST', url: '/v1/webmail/messages/move', headers: { cookie: me.cookie }, payload: { folder: sentFolder.path, uids: [sentUid], to: made.json().path } });
    const noSpecial = await app.inject({ method: 'POST', url: '/v1/webmail/folders/delete', headers: { cookie: me.cookie }, payload: { path: 'INBOX' } });
    expect(noSpecial.statusCode).toBe(409);
    // (Not opened from another session first: GreenMail crashes deleting a folder another closed session had open.)
    const gone = await app.inject({ method: 'POST', url: '/v1/webmail/folders/delete', headers: { cookie: me.cookie }, payload: { path: made.json().path } });
    expect(gone.statusCode).toBe(200);
    const after2 = (await app.inject({ method: 'GET', url: '/v1/webmail/folders', headers: { cookie: me.cookie } })).json().folders as Array<{ path: string }>;
    expect(after2.some((f) => f.path === made.json().path)).toBe(false);
    const leftover = await app.inject({ method: 'GET', url: `/v1/webmail/messages?folder=*&subject=${encodeURIComponent(subject)}`, headers: { cookie: me.cookie } });
    expect(leftover.json().total).toBe(0);

    const out = await app.inject({ method: 'POST', url: '/v1/webmail/logout', headers: { cookie: me.cookie } });
    expect(out.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/v1/webmail/session', headers: { cookie: me.cookie } })).statusCode).toBe(401);
  }, 30_000);
});
