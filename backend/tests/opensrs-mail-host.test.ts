import { describe, expect, it } from 'vitest';
import { MailHostError } from '../src/mail/host.js';
import { OpenSrsMailHost } from '../src/mail/opensrs-host.js';

interface User { attributes: Record<string, unknown>; bytesUsed: number }

/** Minimal OMA simulator following the documented request/response shapes. */
function fakeOma() {
  const domains = new Set<string>();
  const users = new Map<string, User>();
  const calls: { method: string; body: Record<string, unknown> }[] = [];
  let failWith: { status?: number; network?: boolean } | null = null;

  const ok = (extra: Record<string, unknown> = {}) => ({ success: true, ...extra });
  const err = (n: number, e: string) => ({ success: false, error_number: n, error: e });

  const handle = (method: string, b: Record<string, unknown>) => {
    const cred = b.credentials as { user?: string; password?: string };
    if (cred?.user !== 'admin' || cred?.password !== 'secret') return err(3, 'Authentication failed');
    const attrs = (b.attributes ?? {}) as Record<string, unknown>;
    switch (method) {
      case 'change_domain': {
        const d = b.domain as string;
        if (domains.has(d) && b.create_only) return err(23, 'Object already exists');
        domains.add(d);
        return ok();
      }
      case 'delete_domain': {
        const d = b.domain as string;
        if (!domains.has(d)) return err(2, 'The requested object does not exist');
        if ([...users.keys()].some((u) => u.endsWith(`@${d}`))) return err(18, 'Domain has users');
        domains.delete(d);
        return ok();
      }
      case 'change_user': {
        const u = b.user as string;
        const existing = users.get(u);
        if (existing && b.create_only) return err(23, 'Object already exists');
        if (!existing && !domains.has(u.split('@')[1]!)) return err(2, 'The requested object does not exist');
        if (existing) Object.assign(existing.attributes, attrs);
        else users.set(u, { attributes: { ...attrs }, bytesUsed: 0 });
        return ok();
      }
      case 'get_user': {
        const u = users.get(b.user as string);
        if (!u) return err(2, 'The requested object does not exist');
        const { password: _pw, ...visible } = u.attributes;
        return ok({ attributes: visible, metadata: { quota: { bytes_used: u.bytesUsed, bytes_max: 0 } } });
      }
      case 'delete_user': {
        if (!users.delete(b.user as string)) return err(2, 'The requested object does not exist');
        return ok();
      }
      default:
        return err(1, 'Unknown method');
    }
  };

  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    const method = String(url).split('/').pop()!;
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    calls.push({ method, body });
    if (failWith) {
      const f = failWith;
      failWith = null;
      if (f.network) throw new TypeError('fetch failed');
      return new Response('oops', { status: f.status });
    }
    return new Response(JSON.stringify(handle(method, body)), { status: 200 });
  }) as typeof fetch;

  return { domains, users, calls, fetchImpl, fail: (f: typeof failWith) => (failWith = f) };
}

function makeHost(oma = fakeOma(), password = 'secret') {
  const host = new OpenSrsMailHost({
    apiUrl: 'https://oma.test/api/',
    user: 'admin',
    password,
    mailHost: 'mail.zoikodomains.com',
    mxHost: 'mx.example.net',
    spfInclude: '_spf.example.net',
    fetchImpl: oma.fetchImpl,
  });
  return { host, oma };
}

describe('OpenSrsMailHost', () => {
  it('requires credentials', () => {
    expect(() => new OpenSrsMailHost({ apiUrl: '', user: '', password: '', mailHost: 'x', mxHost: 'x', spfInclude: 'x' }))
      .toThrow(/required/);
  });

  it('sends credentials and posts to <apiUrl>/<method>', async () => {
    const { host, oma } = makeHost();
    await host.enableDomain('Example.com');
    expect(oma.calls[0]!.method).toBe('change_domain');
    expect(oma.calls[0]!.body).toMatchObject({ credentials: { user: 'admin', password: 'secret' }, domain: 'example.com', create_only: true });
  });

  it('enableDomain is idempotent', async () => {
    const { host, oma } = makeHost();
    expect(await host.enableDomain('example.com')).toEqual({ providerRef: 'example.com' });
    expect(await host.enableDomain('example.com')).toEqual({ providerRef: 'example.com' });
    expect(oma.domains.has('example.com')).toBe(true);
  });

  it('creates a mailbox with name, password and quota in MB', async () => {
    const { host, oma } = makeHost();
    await host.enableDomain('example.com');
    const { providerRef } = await host.createMailbox({
      domainRef: 'example.com', address: 'Info@Example.com', displayName: 'Info', password: 'Pass-word1', storageGb: 5,
    });
    expect(providerRef).toBe('info@example.com');
    expect(oma.users.get('info@example.com')!.attributes).toMatchObject({
      type: 'mailbox', name: 'Info', password: 'Pass-word1', quota: 5120, delivery_local: true,
    });
  });

  it('createMailbox fails on an existing address instead of overwriting it', async () => {
    const { host } = makeHost();
    await host.enableDomain('example.com');
    const input = { domainRef: 'example.com', address: 'a@example.com', displayName: 'A', password: 'Pass-word1', storageGb: 5 };
    await host.createMailbox(input);
    await expect(host.createMailbox(input)).rejects.toMatchObject({ providerCode: '23', retryable: false });
  });

  it('updates name/quota and password; password failure throws', async () => {
    const { host, oma } = makeHost();
    await host.enableDomain('example.com');
    await host.createMailbox({ domainRef: 'example.com', address: 'a@example.com', displayName: 'A', password: 'Pass-word1', storageGb: 5 });
    await host.updateMailbox('a@example.com', { displayName: 'Alice', storageGb: 10 });
    await host.setPassword('a@example.com', 'New-pass2');
    expect(oma.users.get('a@example.com')!.attributes).toMatchObject({ name: 'Alice', quota: 10240, password: 'New-pass2' });
    await expect(host.setPassword('missing@example.com', 'New-pass2')).rejects.toBeInstanceOf(MailHostError);
    await expect(host.setSuspended('missing@example.com', true)).rejects.toBeInstanceOf(MailHostError);
    await expect(host.updateMailbox('missing@example.com', { displayName: 'X' })).rejects.toBeInstanceOf(MailHostError);
    expect(oma.users.has('missing@example.com')).toBe(false); // updates never create a mailbox
  });

  it('updateMailbox with no changes makes no call', async () => {
    const { host, oma } = makeHost();
    await host.updateMailbox('a@example.com', {});
    expect(oma.calls).toHaveLength(0);
  });

  it('suspends sign-in and sending but keeps receiving', async () => {
    const { host, oma } = makeHost();
    await host.enableDomain('example.com');
    await host.createMailbox({ domainRef: 'example.com', address: 'a@example.com', displayName: 'A', password: 'Pass-word1', storageGb: 5 });
    await host.setSuspended('a@example.com', true);
    const a = oma.users.get('a@example.com')!.attributes;
    expect(a).toMatchObject({ service_imap4: 'suspended', service_webmail: 'suspended', service_smtprelay: 'suspended' });
    expect(a.service_smtpin).toBeUndefined();
    await host.setSuspended('a@example.com', false);
    expect(oma.users.get('a@example.com')!.attributes.service_imap4).toBe('enabled');
  });

  it('reports usage in MB from metadata.quota.bytes_used', async () => {
    const { host, oma } = makeHost();
    await host.enableDomain('example.com');
    await host.createMailbox({ domainRef: 'example.com', address: 'a@example.com', displayName: 'A', password: 'Pass-word1', storageGb: 5 });
    oma.users.get('a@example.com')!.bytesUsed = 300 * 1024 * 1024;
    expect(await host.usage('a@example.com')).toEqual({ usedMb: 300 });
  });

  it('adds and removes aliases without touching other aliases', async () => {
    const { host, oma } = makeHost();
    await host.enableDomain('example.com');
    await host.createMailbox({ domainRef: 'example.com', address: 'a@example.com', displayName: 'A', password: 'Pass-word1', storageGb: 5 });
    const r1 = await host.addAlias('a@example.com', 'Sales@example.com');
    const r2 = await host.addAlias('a@example.com', 'hello@example.com');
    await host.addAlias('a@example.com', 'sales@example.com'); // duplicate: no change
    expect(r1.providerRef).toBe('a@example.com|sales@example.com');
    expect(oma.users.get('a@example.com')!.attributes.aliases).toEqual(['sales@example.com', 'hello@example.com']);
    await host.removeAlias(r1.providerRef);
    expect(oma.users.get('a@example.com')!.attributes.aliases).toEqual(['hello@example.com']);
    await host.removeAlias(r1.providerRef); // already gone: no error
    await host.deleteMailbox('a@example.com');
    await host.removeAlias(r2.providerRef); // mailbox gone: no error
  });

  it('creates and removes forward-only addresses', async () => {
    const { host, oma } = makeHost();
    await host.enableDomain('example.com');
    const { providerRef } = await host.addForward('example.com', 'Info@example.com', ['me@gmail.com']);
    expect(providerRef).toBe('info@example.com');
    expect(oma.users.get('info@example.com')!.attributes).toMatchObject({
      type: 'forward', delivery_forward: true, delivery_local: false, forward_recipients: ['me@gmail.com'],
    });
    await host.removeForward(providerRef);
    await host.removeForward(providerRef); // idempotent
    expect(oma.users.has('info@example.com')).toBe(false);
  });

  it('deletes are idempotent; removeDomain refuses while users exist', async () => {
    const { host } = makeHost();
    await host.enableDomain('example.com');
    await host.createMailbox({ domainRef: 'example.com', address: 'a@example.com', displayName: 'A', password: 'Pass-word1', storageGb: 5 });
    await expect(host.removeDomain('example.com')).rejects.toBeInstanceOf(MailHostError);
    await host.deleteMailbox('a@example.com');
    await host.deleteMailbox('a@example.com');
    await host.removeDomain('example.com');
    await host.removeDomain('example.com');
  });

  it('marks network errors and 5xx as retryable, API errors as not', async () => {
    const { host, oma } = makeHost();
    oma.fail({ network: true });
    await expect(host.enableDomain('example.com')).rejects.toMatchObject({ retryable: true, providerCode: 'NETWORK' });
    oma.fail({ status: 503 });
    await expect(host.enableDomain('example.com')).rejects.toMatchObject({ retryable: true, providerCode: 'HTTP_503' });
    const bad = makeHost(fakeOma(), 'wrong').host;
    await expect(bad.enableDomain('example.com')).rejects.toMatchObject({ retryable: false, providerCode: '3' });
  });

  it('returns MX and SPF records', async () => {
    const { host } = makeHost();
    expect(await host.dnsRecords()).toEqual([
      { type: 'MX', name: '@', value: 'mx.example.net', priority: 10, purpose: 'RECEIVE' },
      { type: 'TXT', name: '@', value: 'v=spf1 include:_spf.example.net ~all', purpose: 'SPF' },
    ]);
  });
});
