// Which Openprovider API the backend may use. No side effects: safe to import from tests.
function hosts() {
  return { SANDBOX_HOST: 'api.sandbox.openprovider.nl', LIVE_HOST: 'api.openprovider.eu' };
}

export function isLiveOpenproviderUrl(apiUrl: string): boolean {
  try {
    return new URL(apiUrl).host === hosts().LIVE_HOST;
  } catch {
    return false;
  }
}

/**
 * Why the configured registrar target is not allowed, or null when it is.
 * Sandbox is always allowed. Live needs OPENPROVIDER_ALLOW_LIVE=true and the exact official host,
 * so a typo or a stray URL can never send real orders anywhere.
 */
export function registrarTargetProblem(input: { adapter: string; apiUrl: string; allowLive: boolean }): string | null {
  if (input.adapter !== 'openprovider') return null;
  const { SANDBOX_HOST, LIVE_HOST } = hosts();
  let host = '';
  try {
    host = new URL(input.apiUrl).host;
  } catch {
    return 'OPENPROVIDER_API_URL is not a valid URL.';
  }
  if (host === SANDBOX_HOST) return null;
  if (host !== LIVE_HOST) {
    return `OPENPROVIDER_API_URL must be https://${SANDBOX_HOST}/v1 (sandbox) or https://${LIVE_HOST}/v1 (live).`;
  }
  if (!input.allowLive) {
    return 'OPENPROVIDER_API_URL is the LIVE API but OPENPROVIDER_ALLOW_LIVE is not "true". Set it deliberately to go live.';
  }
  return null;
}
