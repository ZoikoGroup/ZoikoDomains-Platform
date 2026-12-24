import { isIP } from 'node:net';

// Where a sign-in came from, as a readable place ("Hyderabad, Telangana, India"), worked out from the visitor's
// public IP address. An IP address can only show the city or area of the network, never a street, and a VPN shows
// the VPN's place. Results are kept for a few hours per address so a busy account does not trigger repeated lookups.
// Set GEOIP_LOOKUP=off to turn lookups off (no address is then sent anywhere).

const TTL_MS = 6 * 60 * 60 * 1000;
const MAX_ENTRIES = 2000;
const cache = new Map<string, { at: number; value: string | null }>();

/** True for addresses that are not on the public internet, which no lookup service can place. */
export function isNonPublicIp(raw: string): boolean {
  const ip = raw.trim().replace(/^::ffff:/i, '');
  const kind = isIP(ip);
  if (kind === 0) return true;
  if (kind === 4) {
    const [a, b] = ip.split('.').map(Number) as [number, number];
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  }
  const v = ip.toLowerCase();
  return v === '::' || v === '::1' || v.startsWith('fe80:') || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('ff');
}

const countryName = (code: string | undefined): string | undefined => {
  const c = code?.trim().toUpperCase();
  if (!c || !/^[A-Z]{2}$/.test(c)) return undefined;
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(c) ?? c;
  } catch {
    return c;
  }
};

/** "City, Region, Country", leaving out whatever the service did not know and repeats such as "Singapore, Singapore". */
export function formatPlace(p: { city?: string; region?: string; country?: string; countryCode?: string }): string | null {
  const clean = (v?: string) => v?.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 60) || undefined;
  const parts: string[] = [];
  for (const v of [clean(p.city), clean(p.region), clean(p.country) ?? countryName(p.countryCode)]) {
    if (v && !parts.some((x) => x.toLowerCase() === v.toLowerCase())) parts.push(v);
  }
  return parts.length ? parts.join(', ') : null;
}

type Fetcher = typeof fetch;

async function fromIpwho(ip: string, f: Fetcher): Promise<string> {
  const res = await f(`https://ipwho.is/${encodeURIComponent(ip)}?fields=success,city,region,country,country_code`, {
    signal: AbortSignal.timeout(2000),
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error('ipwho HTTP error');
  const d = (await res.json()) as { success?: boolean; city?: string; region?: string; country?: string; country_code?: string };
  if (d.success === false) throw new Error('ipwho failed');
  const place = formatPlace({ city: d.city, region: d.region, country: d.country, countryCode: d.country_code });
  if (!place) throw new Error('ipwho empty');
  return place;
}

async function fromIpapi(ip: string, f: Fetcher): Promise<string> {
  const res = await f(`https://ipapi.co/${encodeURIComponent(ip)}/json/`, {
    signal: AbortSignal.timeout(2000),
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error('ipapi HTTP error');
  const d = (await res.json()) as { error?: boolean; city?: string; region?: string; country_name?: string; country_code?: string };
  if (d.error) throw new Error('ipapi failed');
  const place = formatPlace({ city: d.city, region: d.region, country: d.country_name, countryCode: d.country_code });
  if (!place) throw new Error('ipapi empty');
  return place;
}

/** The place for a public IP address, or null when it cannot be worked out (never throws). */
export async function lookupIpLocation(ip: string, fetchImpl: Fetcher = fetch): Promise<string | null> {
  if ((process.env.GEOIP_LOOKUP ?? '').trim().toLowerCase() === 'off') return null;
  const key = ip.trim().replace(/^::ffff:/i, '');
  if (isNonPublicIp(key)) return null;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  let value: string | null = null;
  try {
    value = await Promise.any([fromIpwho(key, fetchImpl), fromIpapi(key, fetchImpl)]);
  } catch {
    value = null;
  }
  // A failed lookup is remembered briefly only, so a short outage is retried soon.
  cache.delete(key);
  cache.set(key, { at: value ? Date.now() : Date.now() - TTL_MS + 5 * 60 * 1000, value });
  while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!);
  return value;
}

export function clearIpLocationCache(): void {
  cache.clear();
}
