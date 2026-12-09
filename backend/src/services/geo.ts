import { currencyForCountry, type DisplayCurrency } from '@zoiko/shared';

/**
 * Visitor country for defaults (signup country, display currency). Never used for anything
 * security- or price-relevant: prices are always computed server-side from the order.
 */
export interface GeoResult {
  country: string | null;
  currency: DisplayCurrency;
  source: 'header' | 'local-dev' | 'none';
}

// Country headers set by the edge in front of the app (Cloudflare, Vercel, CloudFront, own proxy).
const COUNTRY_HEADERS = ['cf-ipcountry', 'x-vercel-ip-country', 'cloudfront-viewer-country', 'x-geo-country'];

export function countryFromHeaders(headers: Record<string, string | string[] | undefined>): string | null {
  for (const name of COUNTRY_HEADERS) {
    const raw = headers[name];
    const v = (Array.isArray(raw) ? raw[0] : raw)?.trim().toUpperCase();
    // XX = unknown, T1 = Tor (Cloudflare); anything else must be a plain 2-letter code.
    if (v && /^[A-Z]{2}$/.test(v) && v !== 'XX' && v !== 'T1') return v;
  }
  return null;
}

let devCache: { country: string | null; expiresAt: number } | null = null;

/** Local development only: the developer's own public connection country (no edge headers exist). */
async function localDevCountry(): Promise<string | null> {
  if (devCache && devCache.expiresAt > Date.now()) return devCache.country;
  let country: string | null = null;
  try {
    const res = await fetch('https://ipwho.is/?fields=country_code', { signal: AbortSignal.timeout(1500) });
    const data = (await res.json()) as { country_code?: string };
    country = /^[A-Z]{2}$/.test(data.country_code ?? '') ? data.country_code! : null;
  } catch {
    country = null;
  }
  devCache = { country, expiresAt: Date.now() + 60 * 60 * 1000 };
  return country;
}

export async function resolveVisitorGeo(
  headers: Record<string, string | string[] | undefined>,
  opts: { localDevLookup: boolean },
): Promise<GeoResult> {
  const fromHeader = countryFromHeaders(headers);
  if (fromHeader) return { country: fromHeader, currency: currencyForCountry(fromHeader), source: 'header' };
  if (opts.localDevLookup && !process.env.VITEST) {
    const dev = await localDevCountry();
    if (dev) return { country: dev, currency: currencyForCountry(dev), source: 'local-dev' };
  }
  return { country: null, currency: 'USD', source: 'none' };
}
