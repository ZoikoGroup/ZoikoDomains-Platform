import { describe, expect, it } from 'vitest';
import type { MailHostAdapter } from '../src/mail/host.js';
import { MemoryMailStore } from '../src/mail/store.js';
import { WebmailPasswordReset } from '../src/webmail/password-reset.js';

const ADDRESS = 'ada@example.com';

async function setup(opts: { recovery?: string | null; status?: 'ACTIVE' | 'SUSPENDED' } = {}) {
  const mail = new MemoryMailStore();
  await mail.createMailbox({
    tenantId: 't1',
    mailDomainId: 'd1',
    localPart: 'ada',
    address: ADDRESS,
    displayName: 'Ada',
    status: opts.status ?? 'ACTIVE',
    extraStorageGb: 0,
    usedMb: 0,
    suspendedByBilling: false,
    providerRef: 'ref-1',
    recoveryEmail: opts.recovery === undefined ? 'ada.personal@gmail.com' : opts.recovery,
  });
  const setPasswords: Array<[string, string]> = [];
  const host = { setPassword: async (ref: string, pw: string) => void setPasswords.push([ref, pw]) } as unknown as MailHostAdapter;
  const sent: Array<{ to: string; address: string; code: string }> = [];
  let clock = Date.now();
  const reset = new WebmailPasswordReset(mail, host, async (m) => void sent.push(m), 'secret', () => clock);
  return { mail, reset, sent, setPasswords, advance: (ms: number) => (clock += ms) };
}

describe('webmail forgot password', () => {
  it('sends a code to the recovery email and resets the password with it', async () => {
    const t = await setup();
    const code = await t.reset.request(ADDRESS);
    expect(code).toMatch(/^\d{6}$/);
    expect(t.sent).toEqual([{ to: 'ada.personal@gmail.com', address: ADDRESS, code }]);
    expect(await t.reset.confirm(ADDRESS, code!, 'N3w!pass')).toBe('OK');
    expect(t.setPasswords).toEqual([['ref-1', 'N3w!pass']]);
    // The code works once only.
    expect(await t.reset.confirm(ADDRESS, code!, 'N3w!pass')).toBe('INVALID');
  });

  it('sends nothing for unknown, suspended or recovery-less mailboxes', async () => {
    const none = await setup({ recovery: null });
    expect(await none.reset.request(ADDRESS)).toBeNull();
    expect(await none.reset.request('nobody@example.com')).toBeNull();
    const suspended = await setup({ status: 'SUSPENDED' });
    expect(await suspended.reset.request(ADDRESS)).toBeNull();
    expect([...none.sent, ...suspended.sent]).toEqual([]);
  });

  it('locks after 5 wrong codes and expires after 10 minutes', async () => {
    const t = await setup();
    const code = await t.reset.request(ADDRESS);
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) expect(await t.reset.confirm(ADDRESS, wrong, 'N3w!pass')).toBe('INVALID');
    expect(await t.reset.confirm(ADDRESS, wrong, 'N3w!pass')).toBe('LOCKED');
    expect(await t.reset.confirm(ADDRESS, code!, 'N3w!pass')).toBe('LOCKED');
    expect(t.setPasswords).toEqual([]);

    t.advance(61_000);
    const fresh = await t.reset.request(ADDRESS);
    t.advance(11 * 60_000);
    expect(await t.reset.confirm(ADDRESS, fresh!, 'N3w!pass')).toBe('EXPIRED');
  });

  it('waits a minute before sending another code', async () => {
    const t = await setup();
    expect(await t.reset.request(ADDRESS)).not.toBeNull();
    expect(await t.reset.request(ADDRESS)).toBeNull();
    t.advance(61_000);
    expect(await t.reset.request(ADDRESS)).not.toBeNull();
    expect(t.sent).toHaveLength(2);
  });
});
