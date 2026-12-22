import type { RegistrarAdapter, RegistrarCallLog } from '../registrar/types.js';
import type { Store } from '../store/types.js';
import type { EmailService } from './email-service.js';
import { ProblemError } from './errors.js';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** Registrar call history is kept for 14 days. */
const LOG_KEEP_MS = 14 * DAY_MS;

export interface BalanceThresholds {
  /** Amounts are in the registrar account's own currency. null = no alert at this level. */
  warnBelow: number | null;
  criticalBelow: number | null;
}

interface AlertState {
  balanceLevel: 'warn' | 'critical' | null;
  balanceAlertAt: string | null;
  failuresAlertAt: string | null;
}

export interface SyncChange {
  field: 'expiresAt' | 'registrarLock' | 'autoRenew' | 'nameservers' | 'lifecycleState';
  ours: unknown;
  registrar: unknown;
}

export interface SyncResult {
  domainName: string;
  tenantId: string;
  domainId: string;
  /** The registrar account does not hold this name: nothing is changed automatically. */
  notHeldByRegistrar: boolean;
  changes: SyncChange[];
  applied: boolean;
}

type Logger = Pick<Console, 'info' | 'warn' | 'error'>;

const sameSet = (a: string[] | undefined, b: string[] | undefined) => {
  const norm = (x: string[] | undefined) => [...(x ?? [])].map((s) => s.trim().toLowerCase().replace(/\.$/, '')).filter(Boolean).sort().join('|');
  return norm(a) === norm(b);
};

/**
 * Registrar diagnostics: keeps the API call log (timing and errors), reads the account balance, raises
 * low-balance and repeated-failure alerts, and force-syncs a domain from the registrar.
 */
export class RegistrarDiagnostics {
  private buffer: Array<Omit<Parameters<Store['recordRegistrarCalls']>[0][number], never>> = [];
  private flushTimer: NodeJS.Timeout | null = null;
  private checkTimer: NodeJS.Timeout | null = null;
  private lastPruneAt = 0;
  private balanceCache: { at: number; value: BalanceView } | null = null;

  constructor(
    private readonly store: Store,
    private readonly registrar: RegistrarAdapter,
    private readonly email?: EmailService,
    private readonly alertEmail?: string,
    private readonly log: Logger = console,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Start recording calls and checking the balance. Safe to call once. */
  start(checkEveryMs = 15 * MINUTE_MS): void {
    this.observe();
    if (this.flushTimer) return;
    this.flushTimer = setInterval(() => void this.flush(), 5_000);
    this.flushTimer.unref();
    this.checkTimer = setInterval(() => void this.checkAlerts().catch((err) => this.log.warn(`[registrar] alert check failed: ${String(err)}`)), checkEveryMs);
    this.checkTimer.unref();
  }

  /** Hook the adapter's call observer to this service (also used directly by tests). */
  observe(): void {
    this.registrar.setCallObserver?.((e: RegistrarCallLog) => {
      this.buffer.push({ ...e });
      if (this.buffer.length >= 50) void this.flush();
    });
  }

  async stop(): Promise<void> {
    if (this.flushTimer) clearInterval(this.flushTimer);
    if (this.checkTimer) clearInterval(this.checkTimer);
    this.flushTimer = null;
    this.checkTimer = null;
    await this.flush();
  }

  async flush(): Promise<void> {
    if (this.buffer.length > 0) {
      const batch = this.buffer;
      this.buffer = [];
      await this.store.recordRegistrarCalls(batch).catch((err: unknown) => this.log.warn(`[registrar] could not save call log: ${String(err)}`));
    }
    if (this.now().getTime() - this.lastPruneAt >= DAY_MS) {
      this.lastPruneAt = this.now().getTime();
      await this.store.pruneRegistrarCalls(new Date(this.now().getTime() - LOG_KEEP_MS).toISOString()).catch(() => undefined);
    }
  }

  get supportsLogs(): boolean {
    return typeof this.registrar.setCallObserver === 'function';
  }

  // ------------------------------------------------------------------ balance

  async balance(fresh = false): Promise<BalanceView> {
    if (!fresh && this.balanceCache && this.now().getTime() - this.balanceCache.at < MINUTE_MS) return this.balanceCache.value;
    let value: BalanceView;
    if (!this.registrar.getAccountBalance) {
      value = { available: false, reason: 'This registrar connection does not report a balance.' };
    } else {
      try {
        const b = await this.registrar.getAccountBalance();
        value = b
          ? { available: true, amount: b.amount, currency: b.currency, ...(b.reserved !== undefined ? { reserved: b.reserved } : {}) }
          : { available: false, reason: 'The registrar did not return a balance.' };
      } catch (err) {
        value = { available: false, reason: `Could not read the balance: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200) };
      }
    }
    this.balanceCache = { at: this.now().getTime(), value };
    return value;
  }

  async thresholds(): Promise<BalanceThresholds> {
    return (await this.store.getRegistrarSetting<BalanceThresholds>('thresholds')) ?? { warnBelow: null, criticalBelow: null };
  }

  async saveThresholds(input: BalanceThresholds, by: string): Promise<BalanceThresholds> {
    const clean = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);
    const t = { warnBelow: clean(input.warnBelow), criticalBelow: clean(input.criticalBelow) };
    if ((t.warnBelow !== null && t.warnBelow < 0) || (t.criticalBelow !== null && t.criticalBelow < 0)) {
      throw new ProblemError(422, 'THRESHOLD_INVALID', 'Amounts cannot be negative');
    }
    if (t.warnBelow !== null && t.criticalBelow !== null && t.criticalBelow > t.warnBelow) {
      throw new ProblemError(422, 'THRESHOLD_INVALID', 'The critical amount must not be higher than the warning amount');
    }
    await this.store.setRegistrarSetting('thresholds', t, by);
    return t;
  }

  // ------------------------------------------------------------------ alerts

  /**
   * Emails the alert address when the balance is below a threshold (at most once a day per level, again
   * when it gets worse) or when most recent calls are failing (at most once every 6 hours).
   * Returns the subjects of the alerts it raised.
   */
  async checkAlerts(): Promise<string[]> {
    await this.flush();
    const raised: string[] = [];
    const state = (await this.store.getRegistrarSetting<AlertState>('alert-state')) ?? { balanceLevel: null, balanceAlertAt: null, failuresAlertAt: null };
    const now = this.now().getTime();
    const send = async (subject: string, detail: string) => {
      raised.push(subject);
      if (this.email && this.alertEmail) {
        await this.email.sendSystemAlert({ to: this.alertEmail, subject, detail }).catch((err: unknown) => this.log.warn(`[registrar] alert email failed: ${String(err)}`));
      }
    };

    const th = await this.thresholds();
    const bal = await this.balance(true);
    if (bal.available && (th.warnBelow !== null || th.criticalBelow !== null)) {
      const level: AlertState['balanceLevel'] =
        th.criticalBelow !== null && bal.amount <= th.criticalBelow ? 'critical' : th.warnBelow !== null && bal.amount <= th.warnBelow ? 'warn' : null;
      if (level === null) {
        state.balanceLevel = null;
        state.balanceAlertAt = null;
      } else if (state.balanceLevel !== level || !state.balanceAlertAt || now - new Date(state.balanceAlertAt).getTime() >= DAY_MS) {
        const limit = level === 'critical' ? th.criticalBelow : th.warnBelow;
        await send(
          `Zoiko Domains: registrar balance ${level === 'critical' ? 'critically low' : 'low'}`,
          `The registrar account balance is ${bal.amount.toFixed(2)} ${bal.currency}, at or below the ${level} limit of ${limit?.toFixed(2)}. Top up the account soon: registrations and renewals fail when it runs out.`,
        );
        state.balanceLevel = level;
        state.balanceAlertAt = new Date(now).toISOString();
      }
    }

    const recent = await this.store.registrarCallStats(new Date(now - 10 * MINUTE_MS).toISOString());
    if (recent.total >= 8 && recent.failed / recent.total >= 0.5 && (!state.failuresAlertAt || now - new Date(state.failuresAlertAt).getTime() >= 6 * 60 * MINUTE_MS)) {
      await send(
        'Zoiko Domains: registrar calls are failing',
        `${recent.failed} of the last ${recent.total} registrar API calls (10 minutes) failed. Open Admin → Registrar to see the errors.`,
      );
      state.failuresAlertAt = new Date(now).toISOString();
    }
    await this.store.setRegistrarSetting('alert-state', state, null);
    return raised;
  }

  // ------------------------------------------------------------------ force sync

  /**
   * Reads the domain live from the registrar and compares it with our records. With `apply`, saves the
   * registrar's values over ours. A name the registrar does not hold is only reported, never changed.
   */
  async forceSync(domainName: string, apply: boolean): Promise<SyncResult> {
    const clean = domainName.trim().toLowerCase().replace(/\.$/, '');
    const ours = await this.store.findDomainByName(clean);
    if (!ours) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'No customer has this domain in our records');
    let live;
    try {
      live = await this.registrar.getDomain(clean);
    } catch (err) {
      throw new ProblemError(502, 'REGISTRAR_UNREACHABLE', `Could not read the domain from the registrar: ${err instanceof Error ? err.message : String(err)}`.slice(0, 240));
    }
    const base = { domainName: ours.nameULabel, tenantId: ours.tenantId, domainId: ours.domainId };
    if (!live) return { ...base, notHeldByRegistrar: true, changes: [], applied: false };

    const changes: SyncChange[] = [];
    const patch: Parameters<Store['updateDomainSettings']>[2] = {};
    if (live.expiresAt && (!ours.expiresAt || new Date(live.expiresAt).getTime() !== new Date(ours.expiresAt).getTime())) {
      changes.push({ field: 'expiresAt', ours: ours.expiresAt, registrar: live.expiresAt });
      patch.expiresAt = live.expiresAt;
    }
    if (live.locked !== undefined && live.locked !== ours.registrarLock) {
      changes.push({ field: 'registrarLock', ours: ours.registrarLock, registrar: live.locked });
      patch.registrarLock = live.locked;
    }
    if (live.autorenew !== undefined && live.autorenew !== ours.autoRenew) {
      changes.push({ field: 'autoRenew', ours: ours.autoRenew, registrar: live.autorenew });
      patch.autoRenew = live.autorenew;
    }
    if (live.nameservers && live.nameservers.length > 0 && !sameSet(live.nameservers, ours.nameservers)) {
      changes.push({ field: 'nameservers', ours: ours.nameservers ?? [], registrar: live.nameservers });
      patch.nameservers = live.nameservers;
    }
    if (live.status === 'DELETED' && ours.lifecycleState !== 'DELETED') {
      changes.push({ field: 'lifecycleState', ours: ours.lifecycleState, registrar: 'DELETED' });
      patch.lifecycleState = 'DELETED';
    }
    if (apply && changes.length > 0) await this.store.updateDomainSettings(ours.tenantId, ours.domainId, patch);
    return { ...base, notHeldByRegistrar: false, changes, applied: apply && changes.length > 0 };
  }
}

export type BalanceView =
  | { available: true; amount: number; currency: string; reserved?: number }
  | { available: false; reason: string };
