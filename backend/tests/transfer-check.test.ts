import { beforeEach, describe, expect, it } from 'vitest';
import { checkTransferReadiness, resetRdapBootstrapCache } from '../src/domain/transfer-check.js';

const NOW = new Date('2026-12-15T00:00:00Z');
const bootstrap = { services: [[['com'], ['https://rdap.test/com/']], [['uk'], ['https://rdap.test/uk/']]] };

function fakeFetch(domains: Record<string, unknown | 404>) {
  return async (url: string) => {
    if (url.includes('iana.org')) return { status: 200, ok: true, json: async () => bootstrap };
    const name = decodeURIComponent(url.split('/domain/')[1] ?? '');
    const body = domains[name];
    if (body === undefined || body === 404) return { status: 404, ok: false, json: async () => ({}) };
    return { status: 200, ok: true, json: async () => body };
  };
}

const rdap = (status: string[], events: Record<string, string>, registrar = 'GoDaddy.com, LLC') => ({
  status,
  events: Object.entries(events).map(([eventAction, eventDate]) => ({ eventAction, eventDate })),
  entities: [{ roles: ['registrar'], vcardArray: ['vcard', [['fn', {}, 'text', registrar]]] }],
});

describe('checkTransferReadiness', () => {
  beforeEach(() => resetRdapBootstrapCache());
  const run = (name: string, domains: Record<string, unknown>) =>
    checkTransferReadiness(name, { fetch: fakeFetch(domains), now: () => NOW });

  it('passes an unlocked, old domain', async () => {
    const r = await run('ok.com', { 'ok.com': rdap(['active'], { registration: '2020-01-01T00:00:00Z' }) });
    expect(r).toMatchObject({ checked: true, registered: true, registrar: 'GoDaddy.com, LLC', blockers: [] });
  });

  it('blocks a domain that is not registered', async () => {
    const r = await run('nope.com', {});
    expect(r.blockers.map((b) => b.code)).toEqual(['NOT_REGISTERED']);
  });

  it('blocks a locked domain and a registry lock', async () => {
    const r = await run('locked.com', {
      'locked.com': rdap(['client transfer prohibited', 'server transfer prohibited'], { registration: '2010-01-01T00:00:00Z' }),
    });
    expect(r.blockers.map((b) => b.code)).toEqual(['TRANSFER_LOCKED', 'REGISTRY_LOCKED']);
  });

  it('applies the 60-day rule to new and recently transferred domains, with the date it ends', async () => {
    const r = await run('new.com', {
      'new.com': rdap(['active'], { registration: '2026-11-26T00:00:00Z', transfer: '2026-12-01T00:00:00Z' }),
    });
    expect(r.blockers.map((b) => b.code)).toEqual(['TOO_NEW', 'RECENTLY_TRANSFERRED']);
    expect(r.blockers[0]!.message).toContain('25 Jan 2027');
  });

  it('blocks pending delete and a domain already at our registrar', async () => {
    const r = await run('gone.com', {
      'gone.com': rdap(['pending delete'], { registration: '2010-01-01T00:00:00Z' }, 'Hosting Concepts B.V. d/b/a Openprovider'),
    });
    expect(r.blockers.map((b) => b.code)).toEqual(['ALREADY_HERE', 'PENDING_DELETE']);
  });

  it('does not apply locks or the 60-day rule to .uk (IPS tag), but warns when expired', async () => {
    const r = await run('shop.co.uk', {
      'shop.co.uk': rdap(['client transfer prohibited'], { registration: '2026-12-10T00:00:00Z', expiration: '2026-12-01T00:00:00Z' }),
    });
    expect(r.blockers).toEqual([]);
    expect(r.warnings.map((w) => w.code)).toEqual(['EXPIRED']);
  });

  it('blocks nothing when the registry cannot be asked', async () => {
    const r = await checkTransferReadiness('x.com', {
      fetch: async () => {
        throw new Error('network down');
      },
      now: () => NOW,
    });
    expect(r).toMatchObject({ checked: false, blockers: [] });
    expect((await run('x.io', {})).checked).toBe(false);
  });
});
