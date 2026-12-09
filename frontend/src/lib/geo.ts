import { COUNTRIES } from '@/features/auth/countries';

const API_BASE = process.env.NEXT_PUBLIC_API_URL
  ? `${process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, '')}/v1`
  : '/api/v1';

const known = (code: string | null | undefined) =>
  code && COUNTRIES.some((c) => c.code === code.toUpperCase()) ? code.toUpperCase() : null;

/** Region from the browser language, e.g. "en-IN" -> "IN". Fallback when the IP gives nothing. */
function countryFromLocale(): string | null {
  if (typeof navigator === 'undefined') return null;
  for (const tag of [...(navigator.languages ?? []), navigator.language]) {
    try {
      const region = new Intl.Locale(tag).maximize().region;
      const hit = known(region);
      if (hit) return hit;
    } catch {
      /* ignore malformed tags */
    }
  }
  return null;
}

/** Best guess of the visitor's country: IP (via the API) first, then browser language. */
export async function detectVisitorCountry(): Promise<string | null> {
  try {
    const res = await fetch(`${API_BASE}/geo`, { credentials: 'include', signal: AbortSignal.timeout(3000) });
    if (res.ok) {
      const hit = known(((await res.json()) as { country?: string | null }).country);
      if (hit) return hit;
    }
  } catch {
    /* network issue: fall back to the browser */
  }
  return countryFromLocale();
}
