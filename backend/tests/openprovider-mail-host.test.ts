import { describe, expect, it } from 'vitest';
import { MailHostError } from '../src/mail/host.js';
import { OpenproviderMailHost, usedMbFrom } from '../src/mail/openprovider-mail-host.js';

interface Order { id: number; status: string; mailbox?: string; domain?: { name: string; extension: string }; name?: string; password?: string; quota?: number; quota_used?: number }
interface Alias { id: number; alias: string; mailbox: string; active: boolean }

/** Simulates Openprovider /v1/mailcow as observed: bought orders appear only after a few polls. */
function fakeOp(opts: { orderDelayPolls?: number; assignFailures?: number; freeSeats?: number } = {}) {
  let assignFailures = opts.assignFailures ?? 0;
  let nextId = 100;
  let aliasId = 1;
  const domains = new Set<string>();
  const orders: Order[] = [];
  // Seats bought after payment, waiting to be used (default 5).
  for (let i = 0; i < (opts.freeSeats ?? 5); i++) orders.push({ id: nextId++, status: 'active' });
  const aliases: Alias[] = [];
  const dkim = new Map<string, string>();
  const pending: { order: Order; pollsLeft: number }[] = [];
  const calls: { method: string; path: string; body?: Record<string, unknown> }[] = [];
  let logins = 0;
  let failNext: { network?: boolean; status?: number } | null = null;

  const ok = (data: unknown = {}) => ({ code: 0, desc: '', data });
  const err = (code: number, desc: string) => ({ code, desc });
  const dn = (d?: { name?: string; extension?: string }) => `${d?.name}.${d?.extension}`;

  const handle = (method: string, url: URL, body: Record<string, unknown> | undefined, auth: string | null) => {
    const path = url.pathname.replace(/^\/v1/, '');
    const q = url.searchParams;
    if (path === '/auth/login') {
      if (body?.username !== 'u' || body?.password !== 'p') return err(196, 'Authentication failed');
      logins++;
      return ok({ token: `tok${logins}` });
    }
    if (!auth?.startsWith('Bearer tok')) return err(196, 'Authentication failed');
    if (path === '/mailcow/orders' && method === 'GET') {
      for (const p of pending) p.pollsLeft--;
      for (const p of [...pending]) if (p.pollsLeft <= 0) { orders.push(p.order); pending.splice(pending.indexOf(p), 1); }
      const mb = q.get('mailbox');
      const list = orders.filter((o) => !mb || o.mailbox === mb || `${o.mailbox}@${dn(o.domain)}` === mb);
      const off = Number(q.get('offset') ?? 0);
      const lim = Number(q.get('limit') ?? 100);
      return ok({ results: list.slice(off, off + lim).map(({ password: _p, ...o }) => o), total: list.length });
    }
    if (path === '/mailcow/orders' && method === 'POST') {
      for (let i = 0; i < Number(body!.quantity ?? 1); i++) {
        pending.push({ order: { id: nextId++, status: 'active' }, pollsLeft: opts.orderDelayPolls ?? 2 });
      }
      return ok({ success: true });
    }
    if (path === '/mailcow/orders/assign') {
      const d = body!.domain as { name: string; extension: string };
      if (!domains.has(dn(d))) return err(199, 'An unknown error has occurred!');
      // Live behaviour (Dec 2026): period must be a string, else "Invalid request" (80).
      if (typeof body!.subscription_period !== 'string' || body!.reset_password === undefined) {
        return err(80, 'Invalid request');
      }
      const free = orders.find((o) => !o.mailbox);
      if (!free) return err(30060, 'No free mailbox');
      // A just-bought subscription is sometimes not assignable for a few seconds.
      if (assignFailures > 0) {
        assignFailures--;
        return err(199, 'An unknown error has occurred!');
      }
      Object.assign(free, { mailbox: body!.mailbox, domain: d, name: body!.name, password: body!.password, quota: 5120, quota_used: 0 });
      return ok({ ...free, password: undefined });
    }
    const del = path.match(/^\/mailcow\/orders\/(\d+)$/);
    if (del && method === 'DELETE') {
      const i = orders.findIndex((o) => o.id === Number(del[1]));
      if (i < 0) return err(30064, 'Mailbox not found in mailcow');
      orders.splice(i, 1);
      return ok({ id: Number(del[1]) });
    }
    if (path === '/mailcow/domains' && method === 'POST') {
      if (!body?.owner_handle) return err(330, 'Empty owner handle!');
      domains.add(dn(body.domain as { name: string; extension: string }));
      dkim.set(dn(body.domain as { name: string; extension: string }), 'v=DKIM1; k=rsa; p=KEY');
      return ok({ message: 'domain_added', status: 'success' });
    }
    if (path === '/mailcow/domains' && method === 'DELETE') {
      const d = `${q.get('domain.name')}.${q.get('domain.extension')}`;
      domains.delete(d);
      return ok({ message: 'domain_removed' });
    }
    if (path === '/domains' && method === 'GET') {
      const fn = q.get('full_name') ?? '';
      return ok({ results: fn === 'owned.co.uk' ? [{ domain: { name: 'owned', extension: 'co.uk' }, owner_handle: 'OWN111-XX' }] : [] });
    }
    if (path === '/mailcow/domains/list') {
      return ok({ results: [...domains].map((d) => ({ domain: { name: d.split('.')[0], extension: d.split('.').slice(1).join('.') } })) });
    }
    if (path === '/mailcow/dkim') {
      const d = `${q.get('domain.name')}.${q.get('domain.extension')}`;
      const v = dkim.get(d);
      if (!v) return err(199, 'An unknown error has occurred!');
      return ok({ dkim_selector: 'dkim', txt_record: { name: `dkim._domainkey.${d}`, value: v } });
    }
    const findBox = () => orders.find((o) => o.mailbox === body!.mailbox && dn(o.domain) === dn(body!.domain as never));
    if (path === '/mailcow/mailbox/edit') {
      const o = findBox();
      if (!o) return err(30064, 'Mailbox not found in mailcow');
      if (body!.password !== body!.password_confirmation) return err(30070, 'Passwords do not match');
      o.password = body!.password as string;
      return ok({ success: true });
    }
    if (path === '/mailcow/mailbox/name/modify') {
      const o = findBox();
      if (!o) return err(30064, 'Mailbox not found in mailcow');
      o.name = body!.name as string;
      return ok({ success: true });
    }
    if (path === '/mailcow/mailbox/quota/increase') {
      const o = findBox();
      if (!o) return err(30064, 'Mailbox not found in mailcow');
      if ((body!.quota as number) <= (o.quota ?? 0)) return err(30076, 'Invalid quota for mailbox');
      o.quota = body!.quota as number;
      return ok({ success: true });
    }
    if (path === '/mailcow/alias' && method === 'POST') {
      const o = findBox();
      if (!o) return err(30064, 'Mailbox not found in mailcow');
      const full = `${body!.alias}@${dn(body!.domain as never)}`;
      aliases.push({ id: aliasId++, alias: full, mailbox: `${o.mailbox}@${dn(o.domain)}`, active: true });
      return ok({ alias: full, status: 'success' });
    }
    if (path === '/mailcow/alias' && method === 'GET') return ok({ results: aliases, total: aliases.length });
    const ad = path.match(/^\/mailcow\/alias\/(\d+)$/);
    if (ad && method === 'DELETE') {
      const i = aliases.findIndex((a) => a.id === Number(ad[1]));
      if (i < 0) return err(30064, 'Mailbox not found in mailcow');
      aliases.splice(i, 1);
      return ok({ success: true });
    }
    if (path === '/mailcow/white-labels/domain/upsert') return ok({ success: true });
    return err(1, `unknown ${method} ${path}`);
  };

  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    calls.push({ method: init?.method ?? 'GET', path: url.pathname + url.search, body });
    if (failNext) {
      const f = failNext;
      failNext = null;
      if (f.network) throw new TypeError('fetch failed');
      return new Response('<html>504</html>', { status: f.status });
    }
    const headers = new Headers(init?.headers);
    return new Response(JSON.stringify(handle(init?.method ?? 'GET', url, body, headers.get('Authorization'))), { status: 200 });
  }) as typeof fetch;

  return { domains, orders, aliases, calls, fetchImpl, get logins() { return logins; }, fail: (f: typeof failNext) => (failNext = f) };
}

function makeHost(op = fakeOp(), extra: Partial<ConstructorParameters<typeof OpenproviderMailHost>[0]> = {}) {
  const host = new OpenproviderMailHost({
    apiUrl: 'https://op.test/v1',
    username: 'u',
    password: 'p',
    ownerHandle: 'XX000001-XX',
    mailHost: 'mail.zoikodomains.com',
    mxHost: 'mx.example.net',
    spf: 'v=spf1 include:spf.example.net ~all',
    pollIntervalMs: 0,
    orderWaitMs: 5_000,
    sleep: async () => undefined,
    fetchImpl: op.fetchImpl,
    ...extra,
  });
  return { host, op };
}

const box = (address = 'info@example.com') => ({ domainRef: 'example.com', address, displayName: 'Info', password: 'Pass-word1', storageGb: 5 });

describe('OpenproviderMailHost', () => {
  it('retries the assign when the subscription is not ready yet, without buying', async () => {
    const op = fakeOp({ assignFailures: 2 });
    const { host } = makeHost(op);
    await host.enableDomain('example.com');
    await host.createMailbox(box());
    expect(op.orders.filter((o) => o.mailbox === 'info')).toHaveLength(1);
    expect(op.calls.filter((c) => c.method === 'POST' && c.path === '/v1/mailcow/orders')).toHaveLength(0);
  });

  it('gives up after the set attempts and leaves the paid subscription free for the next try', async () => {
    const op = fakeOp({ assignFailures: 10 });
    const { host } = makeHost(op, { assignAttempts: 2 });
    await host.enableDomain('example.com');
    await expect(host.createMailbox(box())).rejects.toThrow();
    expect(op.orders.some((o) => !o.mailbox)).toBe(true);
  });

  it('requires credentials and owner handle', () => {
    expect(() => makeHost(fakeOp(), { username: '' })).toThrow(/required/);
    expect(() => makeHost(fakeOp(), { ownerHandle: '' })).toThrow(/owner handle/);
  });

  it('does not offer forwarding', async () => {
    const { host } = makeHost();
    expect(host.supportsForwarding).toBe(false);
    await expect(host.addForward()).rejects.toMatchObject({ providerCode: 'FORWARDING_UNSUPPORTED' });
  });

  it('enables a domain once, with the owner handle', async () => {
    const { host, op } = makeHost();
    expect(await host.enableDomain('Example.com')).toEqual({ providerRef: 'example.com' });
    await host.enableDomain('example.com');
    const posts = op.calls.filter((c) => c.method === 'POST' && c.path === '/v1/mailcow/domains');
    expect(posts).toHaveLength(1);
    expect(posts[0]!.body).toMatchObject({ domain: { name: 'example', extension: 'com' }, owner_handle: 'XX000001-XX' });
  });

  it('uses the domain\'s own owner handle when the domain is in this account', async () => {
    const { host, op } = makeHost();
    await host.enableDomain('owned.co.uk');
    const post = op.calls.find((c) => c.method === 'POST' && c.path === '/v1/mailcow/domains')!;
    expect(post.body).toMatchObject({ owner_handle: 'OWN111-XX' });
  });

  it('handles multi-part extensions (co.uk)', async () => {
    const { host, op } = makeHost();
    await host.enableDomain('zoikodomains.co.uk');
    expect(op.domains.has('zoikodomains.co.uk')).toBe(true);
  });

  it('creates the mailbox on a seat bought after payment, and never buys one itself', async () => {
    const op = fakeOp({ freeSeats: 1 });
    const { host } = makeHost(op);
    await host.enableDomain('example.com');
    expect(await host.createMailbox(box('Info@Example.com'))).toEqual({ providerRef: 'info@example.com' });
    expect(op.orders.find((o) => o.mailbox === 'info')).toMatchObject({ name: 'Info', password: 'Pass-word1' });
    // No seat left: refuses instead of buying.
    await expect(host.createMailbox(box('bob@example.com'))).rejects.toMatchObject({ providerCode: 'NO_FREE_SUBSCRIPTION' });
    expect(op.calls.some((c) => c.method === 'POST' && c.path === '/v1/mailcow/orders')).toBe(false);
  });

  it('purchaseSeats buys the paid quantity in one order', async () => {
    const op = fakeOp({ freeSeats: 0, orderDelayPolls: 0 });
    const { host } = makeHost(op);
    await host.purchaseSeats(3);
    const buys = op.calls.filter((c) => c.method === 'POST' && c.path === '/v1/mailcow/orders');
    expect(buys).toEqual([expect.objectContaining({ body: { quantity: '3', period: '1' } })]);
  });

  it('refuses to create an address that already exists', async () => {
    const { host } = makeHost();
    await host.enableDomain('example.com');
    await host.createMailbox(box());
    await expect(host.createMailbox(box())).rejects.toMatchObject({ providerCode: 'EXISTS' });
  });

  it('sets the password; fails loudly for unknown mailboxes', async () => {
    const { host, op } = makeHost();
    await host.enableDomain('example.com');
    await host.createMailbox(box());
    await host.setPassword('info@example.com', 'New-pass2');
    expect(op.orders[0]!.password).toBe('New-pass2');
    await expect(host.setPassword('nobody@example.com', 'New-pass2')).rejects.toBeInstanceOf(MailHostError);
  });

  it('renames and increases storage', async () => {
    const { host, op } = makeHost();
    await host.enableDomain('example.com');
    await host.createMailbox(box());
    await host.updateMailbox('info@example.com', { displayName: 'Sales team', storageGb: 10 });
    expect(op.orders[0]).toMatchObject({ name: 'Sales team', quota: 10240 });
  });

  it('suspends by locking the password; unsuspend changes nothing at the provider', async () => {
    const { host, op } = makeHost();
    await host.enableDomain('example.com');
    await host.createMailbox(box());
    await host.setSuspended('info@example.com', true);
    const locked = op.orders[0]!.password;
    expect(locked).not.toBe('Pass-word1');
    expect(locked!.length).toBeGreaterThan(20);
    const before = op.calls.length;
    await host.setSuspended('info@example.com', false);
    expect(op.calls.length).toBe(before);
  });

  it('reports usage', async () => {
    const { host, op } = makeHost();
    await host.enableDomain('example.com');
    await host.createMailbox(box());
    op.orders[0]!.quota_used = 300 * 1024 * 1024;
    expect(await host.usage('info@example.com')).toEqual({ usedMb: 300 });
    // Live value for a nearly empty mailbox: 18 KB, not 18 GB.
    expect(usedMbFrom(18328)).toBe(0);
    expect(usedMbFrom(undefined)).toBe(0);
  });

  it('adds and removes aliases by id, idempotently', async () => {
    const { host, op } = makeHost();
    await host.enableDomain('example.com');
    await host.createMailbox(box());
    const a = await host.addAlias('info@example.com', 'Sales@example.com');
    expect(a.providerRef).toMatch(/^alias:\d+$/);
    expect(await host.addAlias('info@example.com', 'sales@example.com')).toEqual(a);
    expect(op.aliases).toHaveLength(1);
    await host.removeAlias(a.providerRef);
    await host.removeAlias(a.providerRef);
    expect(op.aliases).toHaveLength(0);
    await expect(host.addAlias('info@example.com', 'x@other.com')).rejects.toMatchObject({ providerCode: 'ALIAS_DOMAIN' });
  });

  it('deletes the mailbox (ends its subscription), idempotently', async () => {
    const { host, op } = makeHost();
    await host.enableDomain('example.com');
    await host.createMailbox(box());
    await host.deleteMailbox('info@example.com');
    await host.deleteMailbox('info@example.com');
    expect(op.orders.some((o) => o.mailbox === 'info')).toBe(false);
  });

  it('removes a domain, idempotently', async () => {
    const { host, op } = makeHost();
    await host.enableDomain('example.com');
    await host.removeDomain('example.com');
    await host.removeDomain('example.com');
    expect(op.domains.size).toBe(0);
  });

  it('returns MX, SPF, DKIM (relative host) and DMARC records', async () => {
    const { host } = makeHost();
    await host.enableDomain('example.com');
    expect(await host.dnsRecords('example.com')).toEqual([
      { type: 'MX', name: '@', value: 'mx.example.net', priority: 10, purpose: 'RECEIVE' },
      { type: 'TXT', name: '@', value: 'v=spf1 include:spf.example.net ~all', purpose: 'SPF' },
      { type: 'TXT', name: 'dkim._domainkey', value: 'v=DKIM1; k=rsa; p=KEY', purpose: 'DKIM' },
      { type: 'TXT', name: '_dmarc', value: 'v=DMARC1; p=none', purpose: 'DMARC' },
    ]);
  });

  it('still returns MX/SPF when DKIM is not ready', async () => {
    const { host } = makeHost();
    const recs = await host.dnsRecords('notyet.com');
    expect(recs.map((r) => r.purpose)).toEqual(['RECEIVE', 'SPF', 'DMARC']);
  });

  it('logs in once and reuses the token', async () => {
    const { host, op } = makeHost();
    await host.enableDomain('example.com');
    await host.enableDomain('example.com');
    expect(op.logins).toBe(1);
  });

  it('marks network errors and gateway errors as retryable, API errors as not', async () => {
    const { host, op } = makeHost();
    op.fail({ network: true });
    await expect(host.enableDomain('example.com')).rejects.toMatchObject({ retryable: true, providerCode: 'NETWORK' });
    op.fail({ status: 504 });
    await expect(host.enableDomain('example.com')).rejects.toMatchObject({ retryable: true, providerCode: 'HTTP_504' });
    const bad = makeHost(fakeOp(), { password: 'wrong' }).host;
    await expect(bad.enableDomain('example.com')).rejects.toMatchObject({ retryable: false });
  });

  it('saves the white-label host', async () => {
    const { host, op } = makeHost();
    await host.configureWhiteLabelDomain('mail.zoikodomains.com');
    expect(op.calls.at(-1)).toMatchObject({ path: '/v1/mailcow/white-labels/domain/upsert', body: { domain: 'mail.zoikodomains.com' } });
  });

  it('lists the mailboxes and aliases that already exist for a domain', async () => {
    const { host, op } = makeHost();
    await host.enableDomain('example.com');
    await host.enableDomain('other.com');
    await host.createMailbox(box('info@example.com'));
    await host.createMailbox(box('sales@other.com'));
    await host.addAlias('info@example.com', 'hello@example.com');
    op.orders.push({ id: 999, status: 'cancelled', mailbox: 'old', domain: { name: 'example', extension: 'com' } });

    const list = await host.listMailboxes('Example.com');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ address: 'info@example.com', displayName: 'Info', providerRef: 'info@example.com' });
    expect(list[0]!.aliases).toEqual([{ address: 'hello@example.com', providerRef: expect.stringMatching(/^alias:\d+$/) }]);
    expect(await host.listMailboxes('nobody.com')).toEqual([]);
  });

  it('publishes the SES DKIM CNAMEs and the verification TXT (live account shape)', async () => {
    const op = fakeOp();
    const base = op.fetchImpl;
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/mailcow/dkim')) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              dkim_text: 'v=DKIM1;k=rsa;t=s;s=email;p=LONGKEY',
              txt_record: { name: '_amazonses.shop.co.uk', value: 'VERIFY=' },
              dkim_record: [
                { name: 'aaa._domainkey.shop.co.uk', record_type: 'CNAME', value: 'aaa.dkim.amazonses.com' },
                { name: 'bbb._domainkey.shop.co.uk', record_type: 'CNAME', value: 'bbb.dkim.amazonses.com' },
              ],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return base(input, init);
    }) as typeof fetch;
    const { host } = makeHost(op, { fetchImpl });
    const dkim = (await host.dnsRecords('shop.co.uk')).filter((r) => r.purpose === 'DKIM');
    expect(dkim).toEqual([
      { type: 'TXT', name: '_amazonses', value: 'VERIFY=', purpose: 'DKIM' },
      { type: 'CNAME', name: 'aaa._domainkey', value: 'aaa.dkim.amazonses.com', purpose: 'DKIM' },
      { type: 'CNAME', name: 'bbb._domainkey', value: 'bbb.dkim.amazonses.com', purpose: 'DKIM' },
    ]);
  });
});
