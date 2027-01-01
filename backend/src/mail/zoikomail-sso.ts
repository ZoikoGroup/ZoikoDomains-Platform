// One-click "Open webmail" into the standalone Zoiko Mail product (the Titan-style mail app).
//
// ZoikoDomains authenticates to Zoiko Mail as a service client (a short-lived bearer token),
// then asks Zoiko Mail to mint a single-use, 60-second SSO ticket for one of its mailboxes.
// The browser is then sent to Zoiko Mail's own /sso page with that ticket in the URL, where it
// is exchanged for a webmail session. No mailbox password and no user token ever pass through
// ZoikoDomains — only the one-time ticket does.
//
// This is enabled only when ZOIKOMAIL_SSO_ENABLED=true and the credentials are configured;
// otherwise "Open webmail" keeps using the built-in IMAP webmail.

export interface ZoikoMailSsoConfig {
  /** Base URL of the Zoiko Mail API, including the version prefix, e.g. http://localhost:5000/api/v1 */
  apiUrl: string;
  clientId: string;
  clientSecret: string;
  /** Optional override for request timeout. */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class ZoikoMailSsoError extends Error {
  constructor(
    message: string,
    /** true when retrying later may succeed (timeouts, 5xx). */
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'ZoikoMailSsoError';
  }
}

export class ZoikoMailSso {
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;
  private token: { value: string; expiresAt: number } | null = null;
  /** In-flight token request, so concurrent opens share one fetch. */
  private tokenInFlight: Promise<string> | null = null;

  constructor(private readonly cfg: ZoikoMailSsoConfig) {
    this.base = cfg.apiUrl.replace(/\/$/, '');
    this.fetchImpl = cfg.fetchImpl ?? fetch;
  }

  /** Mint a Zoiko Mail SSO ticket for a mailbox and return the URL the browser should open. */
  async openWebmailUrl(zoikomailMailboxId: string): Promise<string> {
    // Retry once on an expired/invalid token (e.g. clock skew or a token revoked mid-flight).
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.getToken(attempt === 1);
      const res = await this.post(
        '/service/sso/tickets',
        { mailboxId: zoikomailMailboxId },
        { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomKey() },
      );
      if (res.status === 401 && attempt === 0) {
        this.token = null; // force a fresh token and retry once
        continue;
      }
      const data = await this.readData(res, 'mint the webmail sign-in ticket');
      const url = typeof data.redirectUrl === 'string' ? data.redirectUrl : '';
      if (!url) throw new ZoikoMailSsoError('Zoiko Mail did not return a sign-in URL.', true);
      return url;
    }
    // Unreachable (the loop returns or throws), but satisfies the type checker.
    throw new ZoikoMailSsoError('Could not open webmail.', true);
  }

  private async getToken(forceNew: boolean): Promise<string> {
    const now = Date.now();
    if (!forceNew && this.token && this.token.expiresAt > now + 30_000) return this.token.value;
    if (this.tokenInFlight) return this.tokenInFlight;
    this.tokenInFlight = (async () => {
      const res = await this.post('/service/auth/token', {
        clientId: this.cfg.clientId,
        clientSecret: this.cfg.clientSecret,
      });
      const data = await this.readData(res, 'authenticate with Zoiko Mail');
      const value = typeof data.accessToken === 'string' ? data.accessToken : '';
      if (!value) throw new ZoikoMailSsoError('Zoiko Mail did not return an access token.', true);
      // expiresIn is a duration string like "10m"; fall back to 5 minutes if it cannot be parsed.
      const ttlMs = parseDurationMs(data.expiresIn) ?? 5 * 60_000;
      this.token = { value, expiresAt: Date.now() + ttlMs };
      return value;
    })();
    try {
      return await this.tokenInFlight;
    } finally {
      this.tokenInFlight = null;
    }
  }

  private async post(path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
    try {
      return await this.fetchImpl(`${this.base}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 15_000),
      });
    } catch (err) {
      throw new ZoikoMailSsoError(`Could not reach Zoiko Mail: ${(err as Error).message}`, true);
    }
  }

  /** Read the `{ success, data }` envelope; throw a typed error on failure. */
  private async readData(res: Response, action: string): Promise<Record<string, unknown>> {
    let json: { success?: boolean; data?: Record<string, unknown>; error?: { message?: string } } = {};
    try {
      json = (await res.json()) as typeof json;
    } catch {
      // non-JSON body; fall through to status-based error below
    }
    if (res.ok && json.success && json.data) return json.data;
    const message = json.error?.message ?? `Zoiko Mail could not ${action} (HTTP ${res.status}).`;
    // 5xx and 429 are worth retrying later; 4xx are not.
    throw new ZoikoMailSsoError(message, res.status >= 500 || res.status === 429);
  }
}

/** "10m", "600s", "1h", "7d" -> milliseconds; undefined when it cannot be parsed. */
function parseDurationMs(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined;
  const m = /^(\d+)([smhd])$/.exec(value.trim());
  if (!m) return undefined;
  const n = Number(m[1]);
  const unit = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2]!]!;
  return n * unit;
}

function randomKey(): string {
  return `zd-webmail-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
