// Admin controls for Zalfie: the free-preview safety switch, abuse flags and blocks, and the
// second-approver rule for changes to live pricing. Customer-facing code only ever sees assertTrialStart and flag.
import { ProblemError } from '../services/errors.js';
import type { ZalfieCreditStore } from './credit-store.js';
import type {
  BlockKind, FlagKind, FlagStatus, RequestKind, RequestStatus, ZalfieBlock, ZalfieChangeRequest, ZalfieControlsStore, ZalfieFlag,
} from './controls-store.js';
import type { ZalfieEntitlementStore } from './entitlement-store.js';

export const DEFAULT_TRIAL_DAILY_LIMIT_MICROS = 20_000_000; // $20 a day
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_LIMIT_MICROS = 100_000_000_000;

interface PauseSetting {
  paused: boolean;
  /** True when the system paused previews because the day's spend passed the limit. */
  auto: boolean;
  reason: string | null;
  by: string;
  at: string;
}

export interface TrialControlState {
  paused: boolean;
  auto: boolean;
  reason: string | null;
  pausedBy: string | null;
  pausedAt: string | null;
  dailyLimitMicros: number;
  spentTodayMicros: number;
}

export interface ControlsMaintenanceSummary {
  spentTodayMicros: number;
  autoPaused: boolean;
  draftsDeleted: number;
}

export interface ChangeAppliers {
  plan(payload: Record<string, unknown>, approver: string): Promise<void>;
  credit_cost(payload: Record<string, unknown>, approver: string): Promise<void>;
}

export interface ZalfieControlsOptions {
  now?: () => Date;
  log?: (message: string) => void;
  /** Tell the admins something needs attention (an email). Failures are logged and never block the work. */
  alert?: (subject: string, text: string) => Promise<void>;
  /** The second-approver rule applies only once sales are live. */
  paidEnabled?: boolean;
  appliers?: ChangeAppliers;
  /** Delete the saved starter page of an expired, never-bought preview. */
  purge?: { retentionDays: number; trials: ZalfieEntitlementStore; deleteDraft(tenantId: string, domainId: string): Promise<void>; batch?: number };
}

const startOfUtcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

export class ZalfieControls {
  private readonly now: () => Date;
  constructor(
    private readonly store: ZalfieControlsStore,
    private readonly credits: ZalfieCreditStore,
    private readonly opts: ZalfieControlsOptions = {},
  ) {
    this.now = opts.now ?? (() => new Date());
  }

  // ---- free-preview safety switch -------------------------------------------------------------

  private async pauseSetting(): Promise<PauseSetting | null> {
    return this.store.getSetting<PauseSetting>('trials_pause');
  }

  async isPaused(): Promise<boolean> {
    return Boolean((await this.pauseSetting())?.paused);
  }

  async dailyLimitMicros(): Promise<number> {
    const v = await this.store.getSetting<number>('trial_daily_limit_micros');
    return typeof v === 'number' && v > 0 ? v : DEFAULT_TRIAL_DAILY_LIMIT_MICROS;
  }

  private async spentToday(): Promise<number> {
    const from = startOfUtcDay(this.now());
    return this.credits.sumVendorCostMicros(from, new Date(from.getTime() + DAY_MS), true);
  }

  async getState(): Promise<TrialControlState> {
    const p = await this.pauseSetting();
    return {
      paused: Boolean(p?.paused),
      auto: Boolean(p?.paused && p.auto),
      reason: p?.paused ? p.reason : null,
      pausedBy: p?.paused ? p.by : null,
      pausedAt: p?.paused ? p.at : null,
      dailyLimitMicros: await this.dailyLimitMicros(),
      spentTodayMicros: await this.spentToday(),
    };
  }

  /** Stop new free previews from starting (or let them start again). Previews already running continue either way. */
  async setPaused(paused: boolean, by: string, reason: string | null): Promise<TrialControlState> {
    await this.store.setSetting('trials_pause', { paused, auto: false, reason: reason?.trim() || null, by, at: this.now().toISOString() } satisfies PauseSetting, by);
    return this.getState();
  }

  async setDailyLimitMicros(micros: number, by: string): Promise<TrialControlState> {
    if (!Number.isInteger(micros) || micros <= 0 || micros > MAX_LIMIT_MICROS) {
      throw new ProblemError(422, 'VALIDATION_ERROR', 'The daily limit must be a positive amount');
    }
    await this.store.setSetting('trial_daily_limit_micros', micros, by);
    return this.getState();
  }

  /** Called before a new free preview is created. Throws a customer-safe error when previews are paused or blocked. */
  async assertTrialStart(input: { ipHash: string | null; domainName: string }): Promise<void> {
    if (await this.isPaused()) {
      throw new ProblemError(503, 'ZALFIE_TRIALS_PAUSED', 'Free previews are paused for a short while. Please try again later, or choose a plan to start now.');
    }
    const byDomain = await this.store.findBlock('domain', input.domainName.toLowerCase());
    const byIp = input.ipHash ? await this.store.findBlock('ip_hash', input.ipHash) : null;
    if (byDomain || byIp) {
      const day = this.now().toISOString().slice(0, 10);
      await this.flag('blocked_attempt', byDomain ? input.domainName.toLowerCase() : 'network', { blockedBy: byDomain ? 'domain' : 'ip_hash' }, `${byDomain ? 'd' : 'i'}:${byDomain?.value ?? input.ipHash}:${day}`);
      throw new ProblemError(403, 'ZALFIE_TRIAL_BLOCKED', 'A free preview is not available for this request. Please choose a plan, or contact support.');
    }
  }

  /** Check today's free-preview spend and pause previews if it passed the limit. Returns what it saw. */
  async checkSpend(): Promise<{ spentTodayMicros: number; autoPaused: boolean }> {
    const spent = await this.spentToday();
    const limit = await this.dailyLimitMicros();
    if (spent < limit || (await this.isPaused())) return { spentTodayMicros: spent, autoPaused: false };
    const reason = `Free-preview AI spend today ($${(spent / 1e6).toFixed(2)}) passed the daily limit ($${(limit / 1e6).toFixed(2)}).`;
    await this.store.setSetting('trials_pause', { paused: true, auto: true, reason, by: 'system', at: this.now().toISOString() } satisfies PauseSetting, 'system');
    await this.flag('trial_spend', 'free previews', { spentMicros: spent, limitMicros: limit }, this.now().toISOString().slice(0, 10));
    this.opts.log?.(`[zalfie] ${reason} New free previews are paused.`);
    await this.tell('Zalfie free previews paused automatically', `${reason}\n\nNew free previews will not start until an admin turns them back on in the Zalfie controls. Previews already running continue.`);
    return { spentTodayMicros: spent, autoPaused: true };
  }

  // ---- abuse flags and blocks -----------------------------------------------------------------

  /** Record something for the admins to look at. Never throws: a customer request must not fail because of a flag. */
  async flag(kind: FlagKind, subject: string, detail: Record<string, unknown>, dedupeKey: string): Promise<void> {
    try {
      await this.store.addFlag({ kind, subject, dedupeKey, detail });
    } catch (e) {
      this.opts.log?.(`[zalfie] could not record a ${kind} flag: ${(e as Error).message}`);
    }
  }

  listFlags(status?: FlagStatus, limit = 200): Promise<ZalfieFlag[]> {
    return this.store.listFlags(status, Math.min(Math.max(limit, 1), 500));
  }

  async reviewFlag(flagId: string, status: 'reviewed' | 'dismissed', by: string): Promise<ZalfieFlag> {
    const f = await this.store.reviewFlag(flagId, status, by);
    if (!f) throw new ProblemError(404, 'NOT_FOUND', 'That flag does not exist');
    return f;
  }

  listBlocks(): Promise<ZalfieBlock[]> {
    return this.store.listBlocks();
  }

  async addBlock(kind: BlockKind, value: string, reason: string, by: string): Promise<{ block: ZalfieBlock; created: boolean }> {
    const v = kind === 'domain' ? value.trim().toLowerCase() : value.trim();
    if (!v || v.length > 255) throw new ProblemError(422, 'VALIDATION_ERROR', 'A value to block is required');
    if (!reason.trim()) throw new ProblemError(422, 'VALIDATION_ERROR', 'A reason is required');
    return this.store.addBlock({ kind, value: v, reason: reason.trim(), createdBy: by });
  }

  async removeBlock(blockId: string): Promise<void> {
    if (!(await this.store.removeBlock(blockId))) throw new ProblemError(404, 'NOT_FOUND', 'That block does not exist');
  }

  // ---- second approver --------------------------------------------------------------------------

  /** Whether changes to live pricing must wait for a second admin. Only once sales are live. */
  requiresApproval(): boolean {
    return Boolean(this.opts.paidEnabled);
  }

  async submitChange(kind: RequestKind, summary: string, payload: Record<string, unknown>, requestedBy: string): Promise<ZalfieChangeRequest> {
    const r = await this.store.createRequest({ kind, summary, payload, requestedBy });
    await this.tell('Zalfie change waiting for approval', `${requestedBy} asked for: ${summary}\n\nA different admin must approve it in the Zalfie controls.`);
    return r;
  }

  listChanges(status?: RequestStatus, limit = 100): Promise<ZalfieChangeRequest[]> {
    return this.store.listRequests(status, Math.min(Math.max(limit, 1), 500));
  }

  /** Apply a waiting change as a second person. The person who asked can never approve their own change. */
  async approveChange(requestId: string, approver: string): Promise<ZalfieChangeRequest> {
    const req = await this.store.getRequest(requestId);
    if (!req) throw new ProblemError(404, 'NOT_FOUND', 'That change does not exist');
    if (req.status !== 'pending') throw new ProblemError(409, 'ZALFIE_REQUEST_DECIDED', 'That change has already been decided');
    if (req.requestedBy === approver) throw new ProblemError(403, 'ZALFIE_SELF_APPROVAL', 'A different admin must approve this change');
    if (!this.opts.appliers) throw new ProblemError(503, 'ZALFIE_APPROVALS_UNAVAILABLE', 'Approvals are not set up');
    // Apply first: if the change is no longer valid (for example the plan is locked) the request stays waiting and the error shows.
    // Applying the same change twice is harmless, so two approvers at once cannot do damage.
    await this.opts.appliers[req.kind](req.payload, approver);
    const done = await this.store.decideRequest(requestId, 'approved', approver, null);
    if (!done) throw new ProblemError(409, 'ZALFIE_REQUEST_DECIDED', 'That change has already been decided');
    return done;
  }

  async rejectChange(requestId: string, by: string, note: string | null): Promise<ZalfieChangeRequest> {
    const req = await this.store.getRequest(requestId);
    if (!req) throw new ProblemError(404, 'NOT_FOUND', 'That change does not exist');
    const done = await this.store.decideRequest(requestId, 'rejected', by, note?.trim() || null);
    if (!done) throw new ProblemError(409, 'ZALFIE_REQUEST_DECIDED', 'That change has already been decided');
    return done;
  }

  // ---- scheduled upkeep ---------------------------------------------------------------------------

  /** Delete the saved drafts of previews that ended, were never bought, and are past the retention period. */
  async purgeExpiredDrafts(): Promise<number> {
    const p = this.opts.purge;
    if (!p || p.retentionDays <= 0) return 0;
    const cutoff = new Date(this.now().getTime() - p.retentionDays * DAY_MS);
    const due = await p.trials.listUnconvertedTrialsExpiredBefore(cutoff, p.batch ?? 100);
    let n = 0;
    for (const t of due) {
      try {
        if (t.domainId) await p.deleteDraft(t.tenantId, t.domainId);
        await p.trials.markTrialPurged(t.trialId, this.now());
        n++;
      } catch (e) {
        this.opts.log?.(`[zalfie] could not delete the draft of preview ${t.trialId}: ${(e as Error).message}`);
      }
    }
    return n;
  }

  async runMaintenance(): Promise<ControlsMaintenanceSummary> {
    const spend = await this.checkSpend();
    const draftsDeleted = await this.purgeExpiredDrafts();
    return { spentTodayMicros: spend.spentTodayMicros, autoPaused: spend.autoPaused, draftsDeleted };
  }

  private async tell(subject: string, text: string): Promise<void> {
    try {
      await this.opts.alert?.(subject, text);
    } catch (e) {
      this.opts.log?.(`[zalfie] could not send an admin alert: ${(e as Error).message}`);
    }
  }
}
