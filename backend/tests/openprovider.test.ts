import { describe, expect, it, vi } from 'vitest';
import { OpenproviderAdapter, splitDomain } from '../src/registrar/openprovider.js';
import { RegistrarError } from '../src/registrar/types.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('splitDomain', () => {
  it('handles multi-label TLDs from catalog and standard TLDs', () => {
    expect(splitDomain('Example.CO.UK.')).toEqual({ name: 'example', extension: 'co.uk' });
    expect(splitDomain('sub.example.com')).toEqual({ name: 'sub.example', extension: 'com' });
  });
});

describe('OpenproviderAdapter', () => {
  it('caches auth token, checks availability in USD product pricing, and registers to the customer', async () => {
    const calls: Array<{ url: string; method: string; body?: unknown }> = [];
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, method, body });

      if (url.endsWith('/auth/login')) {
        return jsonResponse({ code: 0, desc: '', data: { token: 'tok-1', reseller_id: 301555 } });
      }
      if (url.endsWith('/domains/check')) {
        return jsonResponse({
          code: 0,
          desc: '',
          data: {
            results: [
              {
                domain: 'zoiko-brand.com',
                status: 'free',
                price: {
                  product: { price: 11.98, currency: 'USD' },
                  reseller: { price: 1034.64, currency: 'INR' },
                },
              },
              {
                domain: 'google.com',
                status: 'active',
                price: { product: { price: 11.98, currency: 'USD' } },
              },
            ],
          },
        });
      }
      if (url.includes('/customers?limit=1')) {
        return jsonResponse({
          code: 0,
          desc: '',
          data: { results: [{ handle: 'VZ000002-IN' }] },
        });
      }
      if (method === 'POST' && url.endsWith('/domains')) {
        return jsonResponse({
          code: 0,
          desc: '',
          data: { id: 987654, name: 'zoiko-brand', extension: 'com', expiration_date: '2027-12-04T00:00:00Z' },
        });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const adapter = new OpenproviderAdapter({
      baseUrl: 'https://api.sandbox.openprovider.nl/v1',
      username: 'vignesh@zoikogroup.com',
      password: 'secret',
      defaultHandle: 'ZT000001-US',
      fetchFn: fetchMock,
    });

    const avail = await adapter.checkAvailability(['zoiko-brand.com', 'google.com']);
    expect(avail).toEqual([
      {
        domainName: 'zoiko-brand.com',
        available: true,
        premium: false,
        purchasePrice: { amountMinor: 1198, currency: 'USD' },
      },
      {
        domainName: 'google.com',
        available: false,
        premium: false,
        purchasePrice: { amountMinor: 1198, currency: 'USD' },
      },
    ]);

    // No customer contact: refused, never registered to a shared or random contact.
    await expect(
      adapter.register({ domainName: 'zoiko-brand.com', years: 1, expectedPrice: { amountMinor: 1198, currency: 'USD' } }),
    ).rejects.toMatchObject({ kind: 'REJECTED' });
    expect(calls.some((c) => c.url.includes('/customers?limit=1'))).toBe(false);

    const reg = await adapter.register({
      domainName: 'zoiko-brand.com',
      years: 1,
      expectedPrice: { amountMinor: 1198, currency: 'USD' },
      ownerHandle: 'CU000123-IN',
    });
    expect(reg).toEqual({
      domainName: 'zoiko-brand.com',
      externalRef: 'op:987654',
      expiresAt: '2027-12-04T00:00:00Z',
      charged: { amountMinor: 1198, currency: 'USD' },
    });

    const loginCalls = calls.filter((c) => c.url.endsWith('/auth/login'));
    expect(loginCalls).toHaveLength(1);
    const registerCall = calls.find((c) => c.method === 'POST' && c.url.endsWith('/domains'));
    expect(registerCall?.body).toMatchObject({
      domain: { name: 'zoiko-brand', extension: 'com' },
      period: 1,
      owner_handle: 'CU000123-IN',
      admin_handle: 'ZT000001-US',
      tech_handle: 'ZT000001-US',
      billing_handle: 'ZT000001-US',
      ns_group: 'dns-openprovider',
    });
  });

  it('creates the DNS zone when Openprovider says "Zone specified is not found" (domain arrived on another host\'s DNS)', async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/login')) return jsonResponse({ code: 0, data: { token: 't' } });
      calls.push(`${init?.method} ${url.replace(/^.*\/v1/, '')}`);
      if (url.includes('/dns/zones/') ) return jsonResponse({ code: 871, desc: 'Zone specified is not found.' }, 200);
      if (url.endsWith('/dns/zones') && init?.method === 'POST') return jsonResponse({ code: 0, data: { success: true } });
      throw new Error(`Unexpected request: ${url}`);
    });
    const adapter = new OpenproviderAdapter({ baseUrl: 'https://api.sandbox.openprovider.nl/v1', username: 'u', password: 'p', fetchFn: fetchMock });
    expect(await adapter.getDnsZoneRecords('moved.co.uk')).toBeNull();
    await adapter.syncDnsZone('moved.co.uk', [{ type: 'A', name: '@', value: '192.0.2.1', ttl: 600 }]);
    expect(calls.at(-1)).toBe('POST /dns/zones');
  });

  it('keeps the registry message Openprovider sends outside desc', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/login')) return jsonResponse({ code: 0, data: { token: 't' } });
      return jsonResponse({ code: 399, desc: 'An error has occurred; for more details, please refer to the registry message below.', data: 'Nameserver ns1.example.net is not reachable' }, 500);
    });
    const adapter = new OpenproviderAdapter({ baseUrl: 'https://api.sandbox.openprovider.nl/v1', username: 'u', password: 'p', fetchFn: fetchMock });
    await expect(adapter.syncDnsZone('x.co.uk', [])).rejects.toThrow(/Registry message: Nameserver ns1.example.net is not reachable/);
  });

  it("creates the customer's contact with their real phone and address", async () => {
    const bodies: unknown[] = [];
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/login')) return jsonResponse({ code: 0, data: { token: 't' } });
      if (url.endsWith('/customers') && init?.method === 'POST') {
        bodies.push(JSON.parse(String(init.body)));
        return jsonResponse({ code: 0, data: { handle: 'CU000124-IN' } });
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    const adapter = new OpenproviderAdapter({ baseUrl: 'https://api.sandbox.openprovider.nl/v1', username: 'u', password: 'p', fetchFn: fetchMock });
    const contact = {
      firstName: 'Vignesh', lastName: 'Zoiko', email: 'v@example.com', phone: '+91 98765 43210', organization: '',
      addressLine1: '123 Banjara Hills Road', city: 'Hyderabad', stateRegion: 'Telangana', postalCode: '500001', country: 'IN',
    };
    expect(await adapter.ensureCustomerHandle(contact)).toBe('CU000124-IN');
    expect(bodies[0]).toMatchObject({
      phone: { country_code: '+91', area_code: '987', subscriber_number: '6543210' },
      address: { street: 'Banjara Hills Road', number: '123', city: 'Hyderabad', zipcode: '500001', country: 'IN' },
    });
    // A phone without a country code is refused instead of being guessed.
    await expect(adapter.ensureCustomerHandle({ ...contact, phone: '9876543210' })).rejects.toMatchObject({ kind: 'REJECTED' });
  });

  it('refreshes expired token on 401 and supports getDomain, renew, and listDomains', async () => {
    let tokenCounter = 0;
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const auth = (init?.headers as Record<string, string>)?.Authorization;

      if (url.endsWith('/auth/login')) {
        tokenCounter++;
        return jsonResponse({ code: 0, desc: '', data: { token: `tok-${tokenCounter}` } });
      }
      if (url.includes('/domains?full_name=owned.com') && auth === 'Bearer tok-1') {
        return jsonResponse({ code: 196, desc: 'Authentication failed' }, 401);
      }
      if (url.includes('/domains?full_name=owned.com')) {
        return jsonResponse({
          code: 0,
          desc: '',
          data: {
            results: [
              {
                id: 555,
                domain: { name: 'owned', extension: 'com' },
                expiration_date: '2027-01-01 00:00:00',
                is_locked: true,
                autorenew: 'on',
                name_servers: [{ name: 'ns1.openprovider.nl' }, { name: 'ns2.openprovider.be' }],
              },
            ],
          },
        });
      }
      if (method === 'POST' && url.endsWith('/domains/555/renew')) {
        return jsonResponse({
          code: 0,
          desc: '',
          data: { id: 555, expiration_date: '2028-01-01T00:00:00Z' },
        });
      }
      if (url.includes('/domains?limit=100&offset=0')) {
        return jsonResponse({
          code: 0,
          desc: '',
          data: {
            total: 1,
            results: [{ id: 555, domain: { name: 'owned', extension: 'com' }, is_locked: false, autorenew: 'off' }],
          },
        });
      }
      throw new Error(`Unexpected call: ${method} ${url}`);
    });

    const adapter = new OpenproviderAdapter({
      baseUrl: 'https://api.sandbox.openprovider.nl/v1',
      username: 'vignesh@zoikogroup.com',
      password: 'secret',
      fetchFn: fetchMock,
    });

    const domain = await adapter.getDomain('owned.com');
    expect(domain).toEqual({
      domainName: 'owned.com',
      expiresAt: '2027-01-01T00:00:00Z',
      locked: true,
      autorenew: true,
      nameservers: ['ns1.openprovider.nl', 'ns2.openprovider.be'],
    });
    expect(tokenCounter).toBe(2);

    const renewed = await adapter.renew({
      domainName: 'owned.com',
      years: 1,
      expectedPrice: { amountMinor: 1198, currency: 'USD' },
    });
    expect(renewed).toMatchObject({
      domainName: 'owned.com',
      externalRef: 'op-renew:555',
      expiresAt: '2028-01-01T00:00:00Z',
    });

    const listed = await adapter.listDomains();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.domainName).toBe('owned.com');
  });

  it('rejects price mismatch and treats network failure as AMBIGUOUS', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/login')) {
        return jsonResponse({ code: 0, desc: '', data: { token: 'tok' } });
      }
      if (url.endsWith('/domains/check')) {
        return jsonResponse({
          code: 0,
          desc: '',
          data: {
            results: [{ domain: 'pricey.com', status: 'free', price: { product: { price: 12.99, currency: 'USD' } } }],
          },
        });
      }
      throw new TypeError('network down');
    });

    const adapter = new OpenproviderAdapter({
      baseUrl: 'https://api.sandbox.openprovider.nl/v1',
      username: 'vignesh@zoikogroup.com',
      password: 'secret',
      fetchFn: fetchMock,
    });

    await expect(
      adapter.register({
        domainName: 'pricey.com',
        years: 1,
        expectedPrice: { amountMinor: 1000, currency: 'USD' },
      }),
    ).rejects.toMatchObject({ kind: 'REJECTED' });

    await expect(adapter.listDomains()).rejects.toMatchObject<Partial<RegistrarError>>({
      kind: 'AMBIGUOUS',
    });
  });

  it('isolates single slow/failing TLD in multi-TLD search without failing healthy TLDs', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/login')) {
        return jsonResponse({ code: 0, desc: '', data: { token: 'tok' } });
      }
      if (url.endsWith('/domains/check')) {
        const body = JSON.parse(String(init?.body)) as { domains: Array<{ name: string; extension: string }> };
        if (body.domains.some((d) => d.extension === 'ai')) {
          throw new DOMException('Timed out', 'TimeoutError');
        }
        return jsonResponse({
          code: 0,
          desc: '',
          data: {
            results: body.domains.map((d) => ({
              domain: `${d.name}.${d.extension}`,
              status: d.extension === 'com' ? 'active' : 'free',
              price: { product: { price: 11.98, currency: 'USD' } },
            })),
          },
        });
      }
      throw new Error(`Unexpected url: ${url}`);
    });

    const adapter = new OpenproviderAdapter({
      baseUrl: 'https://api.sandbox.openprovider.nl/v1',
      username: 'vignesh@zoikogroup.com',
      password: 'secret',
      fetchFn: fetchMock,
    });

    const results = await adapter.checkAvailability(['brand.com', 'brand.net', 'brand.ai']);
    expect(results).toEqual([
      {
        domainName: 'brand.com',
        available: false,
        premium: false,
        purchasePrice: { amountMinor: 1198, currency: 'USD' },
      },
      {
        domainName: 'brand.net',
        available: true,
        premium: false,
        purchasePrice: { amountMinor: 1198, currency: 'USD' },
      },
      {
        domainName: 'brand.ai',
        available: false,
        premium: false,
        checkFailed: true,
      },
    ]);
  });
});
