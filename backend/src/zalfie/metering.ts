// Decides when an AI action costs credits, and charges it safely: reserve first, charge once on success,
// give everything back on failure. With metering switched off this does nothing at all.
// With free trials switched on, the first AI request on a domain also starts its free preview.
import { createHash, randomUUID } from 'node:crypto';
import { ProblemError } from '../services/errors.js';
import type { CreditBalance, ZalfieCreditStore } from './credit-store.js';
import type { ZalfieAccessState, ZalfieEffectiveEntitlement, ZalfieEntitlementService } from './entitlements.js';
import type { ZalfieCreditCostRecord } from './store.js';
import type { ZalfieControls } from './controls.js';

export type MeterAction = 'standard_edit' | 'full_generation';

export interface MeterQuote {
  /** False when this customer is not charged credits (metering off, or a site that was free before charging). */
  metered: boolean;
  state: ZalfieAccessState | null;
  action: MeterAction;
  /** The most this action can cost. The customer must confirm this number before it runs. */
  maxUnits: number;
  /** For a domain that has not started its free preview: the credits it would get. */
  startsTrial?: boolean;
  balance: CreditBalance | null;
  canGenerate: boolean;
  /** New free previews are paused by an admin, so a domain with no preview cannot start one right now. */
  trialsPaused?: boolean;
}

export interface MeterRequest {
  revising: boolean;
  /** One value per user action. Sending the same value again never charges twice. */
  idempotencyKey?: string;
  /** The maximum the customer was shown and agreed to. */
  confirmedMaxUnits?: number;
}

/** What the caller knows about where the request came from. */
export interface MeterContext {
  ip?: string;
}

export interface MeterTicket {
  jobId: string;
  units: number;
  /** Charge the real amount, once. Returns what was charged and what is left. */
  settle(vendorCostMicros: number): Promise<{ charged: number; remaining: number }>;
  /** Charge nothing and give the credits back. Safe to call more than once, or after settle. */
  release(reason: string, vendorCostMicros?: number): Promise<void>;
}

/** What the website generator needs. It knows nothing about plans, buckets or prices. */
export interface GenerationMeter {
  quote(tenantId: string, domainId: string, revising: boolean): Promise<MeterQuote>;
  /** Null means this request is not metered. Throws a ProblemError when it must not run. */
  begin(tenantId: string, domainId: string, req: MeterRequest, ctx?: MeterContext): Promise<MeterTicket | null>;
}

export interface CostLookup {
  listCreditCosts(): Promise<ZalfieCreditCostRecord[]>;
}

/** The free preview rules from the commercial memo. All are settings, none is fixed in the code. */
export interface ZalfieTrialRules {
  /** Off: a domain with no plan is not charged (credits then apply only to paid plans). */
  enabled: boolean;
  /** AI edits included after the first full build. */
  edits: number;
  /** Most the AI may cost us for one preview, including failed attempts, in millionths of a dollar. */
  costCapMicros: number;
  /** New previews allowed from one network address in 24 hours. */
  startsPerIpPerDay: number;
  /** Mixed into the address hash so the stored value cannot be reversed with a lookup table. */
  ipSalt: string;
}

export const DEFAULT_TRIAL_RULES: ZalfieTrialRules = {
  enabled: false,
  edits: 2,
  costCapMicros: 150_000, // $0.15
  startsPerIpPerDay: 10,
  ipSalt: 'zalfie-trial',
};

export interface ZalfieMeteringOptions {
  enabled: boolean;
  trials?: Partial<ZalfieTrialRules>;
  now?: () => Date;
  log?: (message: string) => void;
  /** A single AI job costing more than this (millionths of a dollar) raises an alert. It is still recorded. */
  jobCostAlertMicros?: number;
  /** Admin controls: the free-preview pause and blocks, and where abuse flags are recorded. */
  controls?: Pick<ZalfieControls, 'assertTrialStart' | 'flag' | 'isPaused'>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export class ZalfieMetering implements GenerationMeter {
  private readonly now: () => Date;
  private readonly rules: ZalfieTrialRules;

  constructor(
    private readonly entitlements: ZalfieEntitlementService,
    private readonly credits: ZalfieCreditStore,
    private readonly costs: CostLookup,
    private readonly opts: ZalfieMeteringOptions,
  ) {
    this.now = opts.now ?? (() => new Date());
    this.rules = { ...DEFAULT_TRIAL_RULES, ...opts.trials };
  }

  private actionFor(revising: boolean): MeterAction {
    return revising ? 'standard_edit' : 'full_generation';
  }

  /** Credits an action costs. Never guesses: a missing or retired price blocks the action. */
  private async unitsFor(action: MeterAction): Promise<number> {
    const row = (await this.costs.listCreditCosts()).find((c) => c.action === action && c.status !== 'retired');
    if (!row) throw new ProblemError(503, 'ZALFIE_COST_UNAVAILABLE', 'The credit price for this action is not set up yet');
    return row.units;
  }

  /** Credits in a free preview: one full build plus the included edits. */
  private async trialGrantUnits(): Promise<number> {
    return (await this.unitsFor('full_generation')) + this.rules.edits * (await this.unitsFor('standard_edit'));
  }

  private hashIp(ip: string): string {
    return createHash('sha256').update(`${this.rules.ipSalt}:${ip}`).digest('hex');
  }

  async quote(tenantId: string, domainId: string, revising: boolean): Promise<MeterQuote> {
    const action = this.actionFor(revising);
    if (!this.opts.enabled) return { metered: false, state: null, action, maxUnits: 0, balance: null, canGenerate: true };
    const eff = await this.entitlements.getEffective(tenantId, domainId);
    if (eff.state === 'legacy_free' || (eff.state === 'none' && !this.rules.enabled)) {
      return { metered: false, state: eff.state, action, maxUnits: 0, balance: null, canGenerate: eff.access.canGenerate };
    }
    const maxUnits = await this.unitsFor(action);
    if (eff.state === 'none') {
      // Nothing is started or charged by a quote. Show what the free preview would include.
      const grant = await this.trialGrantUnits();
      const balance: CreditBalance = { trial: grant, plan: 0, pack: 0, total: grant, nextExpiryAt: null };
      const paused = (await this.opts.controls?.isPaused()) ?? false;
      return { metered: true, state: 'none', action, maxUnits, startsTrial: true, balance, canGenerate: !paused, ...(paused ? { trialsPaused: true } : {}) };
    }
    return {
      metered: true,
      state: eff.state,
      action,
      maxUnits,
      balance: await this.credits.getBalance(tenantId, domainId, this.now()),
      canGenerate: eff.access.canGenerate,
    };
  }

  async begin(tenantId: string, domainId: string, req: MeterRequest, ctx: MeterContext = {}): Promise<MeterTicket | null> {
    if (!this.opts.enabled) return null;
    let eff = await this.entitlements.getEffective(tenantId, domainId);
    if (eff.state === 'legacy_free') return null;
    if (eff.state === 'none' && !this.rules.enabled) return null;

    if (eff.state !== 'none' && !eff.access.canGenerate) {
      throw new ProblemError(
        403,
        'ZALFIE_ACCESS_DENIED',
        eff.state === 'trial_expired'
          ? 'The free preview for this domain has ended. Choose a plan to keep using Zalfie AI. Your draft is saved.'
          : 'This site\'s plan is not active. Renew or choose a plan to keep using Zalfie AI. Your draft is saved.',
        { state: eff.state },
      );
    }

    const action = this.actionFor(req.revising);
    const units = await this.unitsFor(action);
    // Confirm the price before anything starts, so a request without it cannot burn a free preview.
    if (req.confirmedMaxUnits === undefined) {
      throw new ProblemError(422, 'QUOTE_REQUIRED', 'Confirm the credit cost before this runs', { requiredUnits: units });
    }
    if (req.confirmedMaxUnits < units) {
      throw new ProblemError(409, 'QUOTE_CHANGED', 'The credit cost changed. Please review it and confirm again.', { requiredUnits: units });
    }

    const now = this.now();
    if (eff.state === 'none') eff = await this.startFreePreview(tenantId, domainId, ctx);
    // A preview that exists but was never given its credits (started another way) gets them now. Safe to repeat.
    else if (eff.state === 'trial') eff = await this.withTrialCredits(eff, tenantId, domainId, await this.trialGrantUnits());
    if (eff.state === 'trial') await this.checkTrialBudget(tenantId, domainId);
    const isTrial = eff.state === 'trial';

    const trialLimit =
      eff.state === 'trial'
        ? { action, max: action === 'full_generation' ? 1 : this.rules.edits }
        : undefined;

    const outcome = await this.credits.reserve({
      tenantId, domainId, action, units, now, idempotencyKey: req.idempotencyKey ?? randomUUID(), limit: trialLimit, trial: isTrial,
    });
    if (outcome.kind === 'limit_reached') {
      throw new ProblemError(
        403,
        'ZALFIE_TRIAL_LIMIT',
        action === 'full_generation'
          ? 'The free preview includes one full build, and it has been used. Choose a plan to build again. You can keep editing by hand.'
          : `The free preview includes ${this.rules.edits} AI edits, and they have been used. Choose a plan for more. You can keep editing by hand.`,
        { state: 'trial', action, included: trialLimit!.max },
      );
    }
    if (outcome.kind === 'insufficient') {
      const balance = await this.credits.getBalance(tenantId, domainId, now);
      throw new ProblemError(
        402,
        'INSUFFICIENT_CREDITS',
        `This needs ${units} credits and you have ${outcome.available}. You can keep editing by hand, or upgrade for more credits.`,
        { requiredUnits: units, availableUnits: outcome.available, resetsAt: balance.nextExpiryAt },
      );
    }
    if (outcome.kind === 'replay') {
      throw new ProblemError(
        409,
        outcome.job.status === 'reserved' ? 'REQUEST_IN_PROGRESS' : 'REQUEST_ALREADY_PROCESSED',
        outcome.job.status === 'reserved'
          ? 'This request is already running'
          : 'This request was already processed. Refresh the page to see the result, or send a new request.',
      );
    }
    return this.ticketFor(tenantId, domainId, outcome.job.jobId, outcome.job.unitsReserved);
  }

  /**
   * Start the free preview for a domain that has none, and give it its credits. Safe to repeat or run at the same time:
   * there is one trial per domain name, and the grant carries a key tied to that trial, so credits are given once.
   */
  private async startFreePreview(tenantId: string, domainId: string, ctx: MeterContext): Promise<ZalfieEffectiveEntitlement> {
    const grantUnits = await this.trialGrantUnits(); // fail before starting anything if a price is missing
    const ipHash = ctx.ip ? this.hashIp(ctx.ip) : null;
    const controls = this.opts.controls;
    // Runs only when a new preview would really be created: pause and blocks first, then the per-network limit.
    const guard = async (domainName: string): Promise<void> => {
      await controls?.assertTrialStart({ ipHash, domainName });
      if (!ipHash) return;
      const since = new Date(this.now().getTime() - DAY_MS);
      const recent = await this.entitlements.trialsStartedByIp(ipHash, since);
      if (recent >= this.rules.startsPerIpPerDay) {
        this.opts.log?.(`[zalfie] free previews limited for one network address: ${recent} started in the last 24 hours`);
        await controls?.flag('trial_ip_rate', `network ${ipHash.slice(0, 10)}`, { ipHash, startedInLast24h: recent }, `${ipHash}:${this.now().toISOString().slice(0, 10)}`);
        throw new ProblemError(429, 'ZALFIE_TRIAL_RATE_LIMITED', 'Too many free previews have been started from your network today. Please try again tomorrow, or choose a plan.');
      }
    };
    const started = await this.entitlements.startTrial(tenantId, domainId, { ipHash, guard });
    return this.withTrialCredits(started.effective, tenantId, domainId, grantUnits);
  }

  private async withTrialCredits(eff: ZalfieEffectiveEntitlement, tenantId: string, domainId: string, grantUnits: number): Promise<ZalfieEffectiveEntitlement> {
    if (eff.state === 'trial' && eff.trial) {
      await this.credits.grant({
        tenantId, domainId, kind: 'trial', units: grantUnits, expiresAt: eff.trial.expiresAt, grantKey: `trial:${eff.trial.trialId}`,
      });
    }
    return eff;
  }

  /** Stop AI on a free preview that has already cost us its allowance, including failed attempts. */
  private async checkTrialBudget(tenantId: string, domainId: string): Promise<void> {
    const spent = await this.credits.getVendorCostMicros(tenantId, domainId);
    if (spent >= this.rules.costCapMicros) {
      this.opts.log?.(`[zalfie] free preview for domain ${domainId} reached its AI cost cap (${spent} micro-dollars)`);
      await this.opts.controls?.flag('trial_budget', `domain ${domainId}`, { tenantId, domainId, spentMicros: spent, capMicros: this.rules.costCapMicros }, domainId);
      throw new ProblemError(
        403,
        'ZALFIE_TRIAL_BUDGET_REACHED',
        'We cannot run more AI on this free preview. Choose a plan to keep going. You can keep editing by hand.',
        { state: 'trial' },
      );
    }
  }

  private ticketFor(tenantId: string, domainId: string, jobId: string, units: number): MeterTicket {
    let done = false;
    return {
      jobId,
      units,
      settle: async (vendorCostMicros) => {
        if (done) throw new Error('This job was already finished');
        done = true;
        await this.alertIfExpensive(tenantId, domainId, jobId, vendorCostMicros);
        const job = await this.credits.settle(jobId, units, vendorCostMicros, this.now());
        const balance = await this.credits.getBalance(tenantId, domainId, this.now());
        // If a clean-up job already gave the credits back, the customer was not charged.
        return { charged: job.status === 'settled' ? job.unitsSettled : 0, remaining: balance.total };
      },
      release: async (reason, vendorCostMicros = 0) => {
        if (done) return;
        done = true;
        await this.alertIfExpensive(tenantId, domainId, jobId, vendorCostMicros);
        await this.credits.release(jobId, reason, vendorCostMicros, this.now());
      },
    };
  }

  private async alertIfExpensive(tenantId: string, domainId: string, jobId: string, vendorCostMicros: number): Promise<void> {
    const limit = this.opts.jobCostAlertMicros;
    if (limit && vendorCostMicros > limit) {
      this.opts.log?.(`[zalfie] AI job ${jobId} cost ${vendorCostMicros} micro-dollars, above the alert level of ${limit}`);
      await this.opts.controls?.flag('job_cost', `domain ${domainId}`, { tenantId, domainId, jobId, vendorCostMicros, alertLevelMicros: limit }, jobId);
    }
  }
}
