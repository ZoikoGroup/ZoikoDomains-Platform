import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveLocationAsync } from '../src/services/auth-service.js';
import { clearIpLocationCache, formatPlace, isNonPublicIp, lookupIpLocation } from '../src/services/geo-ip.js';

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

describe('placing a sign-in', () => {
  beforeEach(() => clearIpLocationCache());
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.GEOIP_LOOKUP;
  });

  it('knows which addresses are not on the public internet', () => {
    for (const ip of ['127.0.0.1', '::1', '10.1.2.3', '192.168.0.9', '172.16.5.5', '169.254.1.1', '100.64.0.1', '::ffff:10.0.0.1', 'fe80::1', 'fd00::1', 'not an ip', '']) {
      expect(isNonPublicIp(ip)).toBe(true);
    }
    for (const ip of ['8.8.8.8', '49.205.80.1', '172.32.0.1', '2606:4700:4700::1111']) expect(isNonPublicIp(ip)).toBe(false);
  });

  it('writes the place as city, region, country without repeats', () => {
    expect(formatPlace({ city: 'Hyderabad', region: 'Telangana', countryCode: 'IN' })).toBe('Hyderabad, Telangana, India');
    expect(formatPlace({ city: 'Singapore', region: 'Singapore', country: 'Singapore' })).toBe('Singapore');
    expect(formatPlace({ country: 'India' })).toBe('India');
    expect(formatPlace({})).toBeNull();
    expect(formatPlace({ city: '<b>Paris</b>', country: 'France' })).toBe('bParis/b, France');
  });

  it('looks up a public address, and asks again only after a while', async () => {
    const f = vi.fn(async () => ok({ success: true, city: 'Hyderabad', region: 'Telangana', country: 'India', country_code: 'IN' }));
    expect(await lookupIpLocation('49.205.80.1', f as never)).toBe('Hyderabad, Telangana, India');
    expect(await lookupIpLocation('49.205.80.1', f as never)).toBe('Hyderabad, Telangana, India');
    expect(f.mock.calls.length).toBeLessThanOrEqual(2); // two services are asked together, once
  });

  it('uses the second service when the first fails, and never throws', async () => {
    const f = vi.fn(async (url: string) =>
      String(url).includes('ipwho.is') ? new Response('', { status: 500 }) : ok({ city: 'Leeds', region: 'England', country_name: 'United Kingdom', country_code: 'GB' }),
    );
    expect(await lookupIpLocation('81.2.69.142', f as never)).toBe('Leeds, England, United Kingdom');
    clearIpLocationCache();
    const down = vi.fn(async () => {
      throw new Error('offline');
    });
    expect(await lookupIpLocation('81.2.69.142', down as never)).toBeNull();
  });

  it('sends nothing for private addresses or when lookups are off', async () => {
    const f = vi.fn(async () => ok({}));
    expect(await lookupIpLocation('192.168.1.5', f as never)).toBeNull();
    process.env.GEOIP_LOOKUP = 'off';
    expect(await lookupIpLocation('8.8.8.8', f as never)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it('shows the real place on a sign-in instead of "Unknown location"', async () => {
    vi.stubGlobal('fetch', async () => ok({ success: true, city: 'Hyderabad', region: 'Telangana', country: 'India', country_code: 'IN' }));
    expect(await resolveLocationAsync('49.205.80.1', undefined)).toBe('Hyderabad, Telangana, India');
    // An edge header that already has a city is used as sent.
    expect(await resolveLocationAsync('49.205.80.1', 'Pune, IN')).toBe('Pune, IN');
    // A country-only header is only the fallback when the lookup finds nothing.
    clearIpLocationCache();
    vi.stubGlobal('fetch', async () => {
      throw new Error('offline');
    });
    expect(await resolveLocationAsync('49.205.80.2', 'IN')).toBe('IN');
    expect(await resolveLocationAsync('49.205.80.3', undefined)).toBe('Unknown location');
  });
});
