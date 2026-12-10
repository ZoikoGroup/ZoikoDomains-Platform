import crypto from 'node:crypto';
import type { EmailService } from './email-service.js';

export type MonitorComponentStatus = 'operational' | 'degraded' | 'outage';

export interface UptimeCheckResult {
  id: string;
  name: string;
  status: MonitorComponentStatus;
  latencyMs: number | null;
  detail: string;
  checkedAt: string;
}

export interface TrackedErrorDto {
  errorId: string;
  fingerprint: string;
  source: 'backend' | 'frontend';
  route: string;
  message: string;
  statusCode: number | null;
  stackPreview: string | null;
  count: number;
  resolved: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface AlertDispatchDto {
  alertId: string;
  kind: 'uptime' | 'recovery' | 'error';
  title: string;
  detail: string;
  channel: 'webhook' | 'email' | 'log';
  delivered: boolean;
  createdAt: string;
}

export interface MonitoringSnapshotDto {
  overall: MonitorComponentStatus;
  lastCheckedAt: string | null;
  components: UptimeCheckResult[];
  errors: TrackedErrorDto[];
  alerts: AlertDispatchDto[];
  config: {
    webhookConfigured: boolean;
    alertEmailConfigured: boolean;
    intervalSeconds: number;
  };
}

export interface MonitoringProbes {
  checkDb: () => Promise<void>;
  checkWeb?: () => Promise<{ ok: boolean; status?: number; detail?: string }>;
  checkRegistrar?: () => Promise<{ connected: boolean; detail?: string }>;
  emailService?: EmailService;
}

export interface MonitoringOptions {
  alertWebhookUrl?: string;
  alertEmail?: string;
  appPublicUrl?: string;
  intervalSeconds?: number;
  cooldownMs?: number;
  fetchFn?: typeof fetch;
}

const MAX_ERRORS = 200;
const MAX_ALERTS = 100;
const DEFAULT_COOLDOWN_MS = 15 * 60_000;

/**
 * Tracks uptime across API, database, web frontend, and registrar,
 * captures backend/frontend errors, and sends deduplicated alerts.
 */
export class MonitoringService {
  private readonly errors = new Map<string, TrackedErrorDto>();
  private readonly alerts: AlertDispatchDto[] = [];
  private readonly lastStatus = new Map<string, MonitorComponentStatus>();
  private readonly alertCooldowns = new Map<string, number>();
  private latestComponents: UptimeCheckResult[] = [];
  private lastCheckedAt: string | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  private readonly cooldownMs: number;
  private readonly intervalSeconds: number;
  private readonly fetchFn: typeof fetch;

  constructor(
    private readonly probes: MonitoringProbes,
    private readonly opts: MonitoringOptions = {},
  ) {
    this.cooldownMs = opts.cooldownMs ?? DEFAULT_COOLDOWN_MS;
    this.intervalSeconds = opts.intervalSeconds ?? 60;
    this.fetchFn = opts.fetchFn ?? fetch;
  }

  start(): void {
    if (this.timer) return;
    // Run an initial check shortly after boot, then on interval.
    const kickoff = setTimeout(() => void this.runUptimeChecks(), 5_000);
    kickoff.unref?.();
    this.timer = setInterval(() => void this.runUptimeChecks(), this.intervalSeconds * 1000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async runUptimeChecks(): Promise<UptimeCheckResult[]> {
    const checkedAt = new Date().toISOString();
    const results: UptimeCheckResult[] = [];

    // 1. API process
    results.push({
      id: 'api',
      name: 'Platform API',
      status: 'operational',
      latencyMs: 1,
      detail: 'API process responding',
      checkedAt,
    });

    // 2. Database
    const dbStart = performance.now();
    try {
      await this.probes.checkDb();
      results.push({
        id: 'database',
        name: 'PostgreSQL Database',
        status: 'operational',
        latencyMs: Math.max(1, Math.round(performance.now() - dbStart)),
        detail: 'Database query succeeded',
        checkedAt,
      });
    } catch (err) {
      results.push({
        id: 'database',
        name: 'PostgreSQL Database',
        status: 'outage',
        latencyMs: Math.round(performance.now() - dbStart),
        detail: err instanceof Error ? err.message : 'Database check failed',
        checkedAt,
      });
    }

    // 3. Web Frontend (when APP_PUBLIC_URL or custom probe is provided)
    if (this.probes.checkWeb || this.opts.appPublicUrl) {
      const webStart = performance.now();
      try {
        const res = this.probes.checkWeb
          ? await this.probes.checkWeb()
          : await this.fetchWebHealth(this.opts.appPublicUrl!);
        results.push({
          id: 'web',
          name: 'Web Storefront',
          status: res.ok ? 'operational' : 'outage',
          latencyMs: Math.max(1, Math.round(performance.now() - webStart)),
          detail: res.detail ?? (res.ok ? `HTTP ${res.status ?? 200}` : `HTTP ${res.status ?? 503}`),
          checkedAt,
        });
      } catch (err) {
        results.push({
          id: 'web',
          name: 'Web Storefront',
          status: 'outage',
          latencyMs: Math.round(performance.now() - webStart),
          detail: err instanceof Error ? err.message : 'Web storefront unreachable',
          checkedAt,
        });
      }
    }

    // 4. Registrar
    if (this.probes.checkRegistrar) {
      const regStart = performance.now();
      try {
        const reg = await this.probes.checkRegistrar();
        results.push({
          id: 'registrar',
          name: 'Domain Registrar',
          status: reg.connected ? 'operational' : 'degraded',
          latencyMs: Math.max(1, Math.round(performance.now() - regStart)),
          detail: reg.detail ?? (reg.connected ? 'Connected' : 'Registrar degraded'),
          checkedAt,
        });
      } catch (err) {
        results.push({
          id: 'registrar',
          name: 'Domain Registrar',
          status: 'degraded',
          latencyMs: Math.round(performance.now() - regStart),
          detail: err instanceof Error ? err.message : 'Registrar probe failed',
          checkedAt,
        });
      }
    }

    this.latestComponents = results;
    this.lastCheckedAt = checkedAt;

    for (const item of results) {
      const prev = this.lastStatus.get(item.id);
      this.lastStatus.set(item.id, item.status);
      if (item.status !== 'operational' && prev !== item.status) {
        await this.dispatchAlert({
          cooldownKey: `uptime:${item.id}:${item.status}`,
          kind: 'uptime',
          title: `[${item.status.toUpperCase()}] ${item.name} down or degraded`,
          detail: `${item.name} is ${item.status}: ${item.detail}`,
        });
      } else if (item.status === 'operational' && prev && prev !== 'operational') {
        await this.dispatchAlert({
          cooldownKey: `recovery:${item.id}`,
          kind: 'recovery',
          title: `[RECOVERED] ${item.name} is operational`,
          detail: `${item.name} recovered at ${checkedAt} (${item.latencyMs ?? 0} ms).`,
        });
      }
    }

    return results;
  }

  private async fetchWebHealth(baseUrl: string): Promise<{ ok: boolean; status?: number; detail?: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const target = `${baseUrl.replace(/\/$/, '')}/login`;
      const res = await this.fetchFn(target, { method: 'GET', signal: controller.signal });
      return { ok: res.ok, status: res.status, detail: res.ok ? `HTTP ${res.status}` : `HTTP ${res.status}` };
    } finally {
      clearTimeout(timer);
    }
  }

  captureError(input: {
    source: 'backend' | 'frontend';
    route: string;
    message: string;
    statusCode?: number | null;
    stack?: string | null;
  }): TrackedErrorDto {
    const cleanRoute = input.route.slice(0, 200);
    const cleanMsg = input.message.slice(0, 500);
    const fingerprint = crypto
      .createHash('sha256')
      .update(`${input.source}:${cleanRoute}:${cleanMsg}`)
      .digest('hex')
      .slice(0, 16);
    const now = new Date().toISOString();
    const existing = this.errors.get(fingerprint);

    let entry: TrackedErrorDto;
    if (existing) {
      entry = {
        ...existing,
        count: existing.count + 1,
        resolved: false,
        statusCode: input.statusCode ?? existing.statusCode,
        stackPreview: input.stack ? input.stack.slice(0, 800) : existing.stackPreview,
        lastSeenAt: now,
      };
    } else {
      if (this.errors.size >= MAX_ERRORS) {
        const oldestKey = this.errors.keys().next().value;
        if (oldestKey) this.errors.delete(oldestKey);
      }
      entry = {
        errorId: crypto.randomUUID(),
        fingerprint,
        source: input.source,
        route: cleanRoute,
        message: cleanMsg,
        statusCode: input.statusCode ?? null,
        stackPreview: input.stack ? input.stack.slice(0, 800) : null,
        count: 1,
        resolved: false,
        firstSeenAt: now,
        lastSeenAt: now,
      };
    }
    this.errors.set(fingerprint, entry);

    void this.dispatchAlert({
      cooldownKey: `error:${fingerprint}`,
      kind: 'error',
      title: `[ERROR] ${input.source.toUpperCase()} error on ${cleanRoute}`,
      detail: `${cleanMsg} (occurrences: ${entry.count})`,
    });

    return entry;
  }

  resolveError(errorId: string): TrackedErrorDto | null {
    for (const [fp, err] of this.errors.entries()) {
      if (err.errorId === errorId) {
        const updated = { ...err, resolved: true };
        this.errors.set(fp, updated);
        return updated;
      }
    }
    return null;
  }

  getSnapshot(): MonitoringSnapshotDto {
    const overall: MonitorComponentStatus = this.latestComponents.some((c) => c.status === 'outage')
      ? 'outage'
      : this.latestComponents.some((c) => c.status === 'degraded')
        ? 'degraded'
        : 'operational';

    const sortedErrors = [...this.errors.values()].sort(
      (a, b) => Number(a.resolved) - Number(b.resolved) || b.lastSeenAt.localeCompare(a.lastSeenAt),
    );

    return {
      overall,
      lastCheckedAt: this.lastCheckedAt,
      components: this.latestComponents,
      errors: sortedErrors,
      alerts: [...this.alerts],
      config: {
        webhookConfigured: Boolean(this.opts.alertWebhookUrl),
        alertEmailConfigured: Boolean(this.opts.alertEmail && this.probes.emailService),
        intervalSeconds: this.intervalSeconds,
      },
    };
  }

  private async dispatchAlert(input: {
    cooldownKey: string;
    kind: 'uptime' | 'recovery' | 'error';
    title: string;
    detail: string;
  }): Promise<void> {
    const nowMs = Date.now();
    const lastSent = this.alertCooldowns.get(input.cooldownKey);
    if (lastSent && nowMs - lastSent < this.cooldownMs) {
      return;
    }
    this.alertCooldowns.set(input.cooldownKey, nowMs);

    const createdAt = new Date().toISOString();
    let sentAny = false;

    if (this.opts.alertWebhookUrl) {
      let delivered = false;
      try {
        const res = await this.fetchFn(this.opts.alertWebhookUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            text: `${input.title}\n${input.detail}`,
            kind: input.kind,
            title: input.title,
            detail: input.detail,
            timestamp: createdAt,
          }),
        });
        delivered = res.ok;
      } catch {
        delivered = false;
      }
      this.recordAlert({ kind: input.kind, title: input.title, detail: input.detail, channel: 'webhook', delivered, createdAt });
      sentAny = true;
    }

    if (this.opts.alertEmail && this.probes.emailService) {
      let delivered = false;
      try {
        await this.probes.emailService.sendSystemAlert?.({
          to: this.opts.alertEmail,
          subject: input.title,
          detail: input.detail,
        });
        delivered = true;
      } catch {
        delivered = false;
      }
      if (delivered) {
        this.recordAlert({ kind: input.kind, title: input.title, detail: input.detail, channel: 'email', delivered: true, createdAt });
        sentAny = true;
      }
    }

    if (!sentAny) {
      console.error(`[monitoring:${input.kind}] ${input.title} — ${input.detail}`);
      this.recordAlert({ kind: input.kind, title: input.title, detail: input.detail, channel: 'log', delivered: true, createdAt });
    }
  }

  private recordAlert(entry: Omit<AlertDispatchDto, 'alertId'>): void {
    this.alerts.unshift({ alertId: crypto.randomUUID(), ...entry });
    if (this.alerts.length > MAX_ALERTS) {
      this.alerts.length = MAX_ALERTS;
    }
  }
}
