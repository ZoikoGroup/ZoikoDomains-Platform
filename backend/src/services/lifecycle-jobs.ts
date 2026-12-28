import type { MailBillingService } from '../mail/mail-billing.js';
import type { InvoiceService } from './invoice-service.js';
import type { ForwardingService } from './forwarding-service.js';
import type { RegistrarAdapter } from '../registrar/types.js';
import type { DomainRecord, JobRunRecord, Operation, Store } from '../store/types.js';
import type { DomainService } from './domain-service.js';
import type { EmailService } from './email-service.js';
import type { PaymentService } from './payment-service.js';
import { requiresRegistrantVerification } from '../domain/addons.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface LifecycleJobOptions {
  /** Start auto-renewing this many days before expiry. */
  autoRenewLeadDays: number;
  /** Reminder thresholds in days before expiry (largest first is not required). */
  reminderDays: number[];
  /** Give up automatic renewal for one expiry date after this many failed attempts. */
  maxAutoRenewAttempts: number;
  /** Minimum gap between two auto-renew attempts for the same domain. */
  autoRenewRetryMs: number;
  /** Operations stuck in SUBMITTING/UNKNOWN_OUTCOME longer than this are reconciled. */
  reconcileAfterMs: number;
  /** How often a pending inbound transfer is re-checked at the registrar. */
  transferPollMs: number;
  /** Days after expiry before an unrenewed domain is marked EXPIRED locally. */
  expiredAfterDays: number;
  batchSize: number;
}

export const DEFAULT_LIFECYCLE_OPTIONS: LifecycleJobOptions = {
  autoRenewLeadDays: 14,
  reminderDays: [60, 30, 7, 1, 0, -1, -25],
  maxAutoRenewAttempts: 3,
  autoRenewRetryMs: DAY_MS,
  reconcileAfterMs: 2 * 60 * 1000,
  transferPollMs: 30 * 60 * 1000,
  expiredAfterDays: 30,
  batchSize: 100,
};

/** The steps of one pass, in order. An admin can run any of them on their own. */
export const LIFECYCLE_STEPS = [
  'reconcile',
  'transfers',
  'auto-renew',
  'reminders',
  'expiry-sync',
  'registrant-verification',
  'auto-park',
  'website-cleanup',
  'settle-payments',
  'mail-billing',
  'zalfie-credits',
  'zalfie-billing',
  'zalfie-controls',
  'own-domains',
  'invoices',
  'email-outbox',
] as const;
export type LifecycleStep = (typeof LIFECYCLE_STEPS)[number];

export interface JobRunSummary {
  reconciled: number;
  transfersChecked: number;
  autoRenew: Record<string, number>;
  remindersSent: number;
  expirySynced: number;
  /** ICANN registrant-verification reminders sent. */
  verificationReminders: number;
  /** Unused domains given a parked page. */
  domainsParked: number;
  /** Websites deleted because their domain expired long ago or left the account. */
  websitesRemoved?: number;
  /** Checkout authorizations settled before Stripe would expire them. */
  paymentsSettled: number;
  /** Outbox retry emails successfully delivered. */
  emailsRetried: number;
  invoicesIssued?: number;
  mailRenewed?: number;
  mailRenewalsFailed?: number;
  /** Zalfie sites given their next month of credits, and credits held by crashed requests given back. */
  zalfieCreditsRefreshed?: number;
  zalfieHoldsReleased?: number;
  /** Zalfie plans renewed, renewals that failed, and plans that ended this run. */
  zalfieRenewed?: number;
  zalfieRenewalsFailed?: number;
  zalfieLapsed?: number;
  /** Today's free-preview AI spend (micro-dollars), whether previews were paused for it, and expired drafts deleted. */
  zalfieTrialSpendMicros?: number;
  zalfieTrialsAutoPaused?: boolean;
  zalfieDraftsDeleted?: number;
  errors: string[];
}

type Logger = Pick<Console, 'info' | 'warn' | 'error'>;

/**
 * Background domain lifecycle automation. Each run is safe to repeat:
 *  1. reconcile operations whose registrar outcome is unknown (crash/timeouts)
 *  2. poll pending inbound transfers until they complete or fail
 *  3. auto-renew: charge the saved card off-session, then renew at the registrar
 *  4. expiry reminders (de-duplicated per domain, expiry date and threshold)
 *  5. expiry sync: pick up renewals made elsewhere; mark long-expired domains EXPIRED
 */
export class LifecycleJobs {
  private readonly opts: LifecycleJobOptions;
  /** Optional: parks unused domains when URL forwarding is configured. */
  forwarding?: ForwardingService;

  constructor(
    private readonly store: Store,
    private readonly registrar: RegistrarAdapter,
    private readonly domains: DomainService,
    private readonly payments: PaymentService | undefined,
    private readonly email: EmailService | undefined,
    opts: Partial<LifecycleJobOptions> = {},
    private readonly log: Logger = console,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.opts = { ...DEFAULT_LIFECYCLE_OPTIONS, ...opts };
  }

  /** Set after construction: issues invoices / credit notes for paid and refunded orders. */
  invoices?: InvoiceService;
  /** Set after construction: deletes websites of expired or departed domains. */
  starterPages?: { purgeStale(now: Date): Promise<number> };
  /** Set after construction: Zoiko Mail renewals and the failed-payment sequence. */
  mailBilling?: MailBillingService;
  /** Set after construction: Zalfie monthly credits and clean-up of stuck credit holds. */
  zalfieCredits?: { run(): Promise<{ refreshed: number; staleReleased: number; errors: string[] }> };
  /** Set after construction: Zalfie plan renewals, grace and lapsing. */
  zalfieBilling?: { runBilling(): Promise<{ renewed: number; failed: number; lapsed: number; errors: string[] }> };
  /** Set after construction: free-preview spend check and clean-up of old unbought drafts. */
  zalfieControls?: { runMaintenance(): Promise<{ spentTodayMicros: number; autoPaused: boolean; draftsDeleted: number }> };
  /** Set after construction: ownership checks for email on domains registered elsewhere. */
  externalMailDomains?: { runChecks(): Promise<unknown> };

  private lastIdleRecordAt = 0;
  private lastPruneAt = 0;

  /** True when a pass changed or attempted anything (used to keep the history free of empty rows). */
  private static hadActivity(s: JobRunSummary): boolean {
    const renewed = Object.entries(s.autoRenew).some(([k, v]) => !k.startsWith('SKIPPED') && v > 0);
    return Boolean(
      s.reconciled || s.transfersChecked || renewed || s.remindersSent || s.expirySynced || s.verificationReminders ||
        s.domainsParked || s.websitesRemoved || s.paymentsSettled || s.emailsRetried || s.invoicesIssued || s.mailRenewed || s.mailRenewalsFailed || s.errors.length,
    );
  }

  /**
   * One pass with history: saves what happened so admins can see it. Scheduled passes that did nothing are
   * recorded at most once an hour; manual runs are always recorded. History older than 30 days is removed.
   */
  async execute(trigger: 'scheduled' | 'manual', opts: { only?: LifecycleStep[]; startedBy?: string } = {}): Promise<JobRunSummary> {
    const started = this.now();
    let summary: JobRunSummary | null = null;
    let failure: string | null = null;
    try {
      summary = await this.runOnce(opts.only);
    } catch (err) {
      failure = err instanceof Error ? err.message : String(err);
    }
    const durationMs = Math.max(0, this.now().getTime() - started.getTime());
    const active = summary ? LifecycleJobs.hadActivity(summary) : true;
    const idleDue = started.getTime() - this.lastIdleRecordAt >= 60 * 60 * 1000;
    if (trigger === 'manual' || active || idleDue) {
      if (!active) this.lastIdleRecordAt = started.getTime();
      const { errors, ...counts } = summary ?? { errors: [] as string[] };
      await this.store
        .recordJobRun({
          trigger,
          steps: opts.only ?? [],
          startedBy: opts.startedBy ?? null,
          startedAt: started.toISOString(),
          durationMs,
          status: failure ? 'FAILED' : errors.length > 0 ? 'ERRORS' : 'OK',
          summary: counts,
          errors: failure ? [failure] : errors,
        })
        .catch((err: unknown) => this.log.warn(`[lifecycle] could not save run history: ${String(err)}`));
      if (started.getTime() - this.lastPruneAt >= DAY_MS) {
        this.lastPruneAt = started.getTime();
        await this.store.pruneJobRuns(new Date(started.getTime() - 30 * DAY_MS).toISOString()).catch(() => undefined);
      }
    }
    if (failure) throw new Error(failure);
    return summary!;
  }

  /**
   * Retry one domain's automatic renewal now, ignoring the "gave up" and back-off limits.
   * Charges the saved card exactly like the scheduled attempt.
   */
  async retryRenewal(tenantId: string, domainId: string): Promise<{ outcome: string; error?: string }> {
    const domain = await this.store.getDomain(tenantId, domainId);
    if (!domain || !domain.expiresAt || domain.lifecycleState !== 'ACTIVE') {
      return { outcome: 'SKIPPED_NOT_ACTIVE' };
    }
    try {
      return { outcome: await this.autoRenewOne(domain, true) };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      await this.store
        .recordAutoRenewAttempt({
          domainId: domain.domainId,
          tenantId: domain.tenantId,
          expiresAt: domain.expiresAt,
          outcome: 'ERROR',
          detail: detail.slice(0, 500),
          orderId: null,
        })
        .catch(() => undefined);
      return { outcome: 'ERROR', error: detail };
    }
  }

  async runOnce(only?: LifecycleStep[]): Promise<JobRunSummary> {
    const summary: JobRunSummary = {
      reconciled: 0,
      transfersChecked: 0,
      autoRenew: {},
      remindersSent: 0,
      expirySynced: 0,
      verificationReminders: 0,
      domainsParked: 0,
      paymentsSettled: 0,
      emailsRetried: 0,
      invoicesIssued: 0,
      errors: [],
    };
    const step = async (name: LifecycleStep, fn: () => Promise<void>) => {
      if (only && !only.includes(name)) return;
      try {
        await fn();
      } catch (err) {
        const msg = `${name}: ${err instanceof Error ? err.message : String(err)}`;
        summary.errors.push(msg);
        this.log.error(`[lifecycle] ${msg}`);
      }
    };
    await step('reconcile', () => this.reconcileStuckOperations(summary));
    await step('transfers', () => this.pollTransfers(summary));
    await step('auto-renew', () => this.autoRenew(summary));
    await step('reminders', () => this.sendExpiryReminders(summary));
    await step('expiry-sync', () => this.syncExpiredDomains(summary));
    await step('registrant-verification', () => this.remindRegistrantVerification(summary));
    await step('auto-park', async () => {
      if (this.forwarding) summary.domainsParked = await this.forwarding.autoParkUnusedDomains();
    });
    await step('website-cleanup', async () => {
      if (this.starterPages) summary.websitesRemoved = await this.starterPages.purgeStale(this.now());
    });
    await step('settle-payments', async () => {
      summary.paymentsSettled = await this.domains.settleStaleAuthorizations(this.now().getTime());
    });
    await step('mail-billing', async () => {
      if (!this.mailBilling) return;
      const r = await this.mailBilling.runBilling();
      summary.mailRenewed = r.renewed;
      summary.mailRenewalsFailed = r.failed;
    });
    await step('zalfie-credits', async () => {
      if (!this.zalfieCredits) return;
      const r = await this.zalfieCredits.run();
      summary.zalfieCreditsRefreshed = r.refreshed;
      summary.zalfieHoldsReleased = r.staleReleased;
      summary.errors.push(...r.errors.map((e) => `zalfie-credits: ${e}`));
    });
    await step('zalfie-billing', async () => {
      if (!this.zalfieBilling) return;
      const r = await this.zalfieBilling.runBilling();
      summary.zalfieRenewed = r.renewed;
      summary.zalfieRenewalsFailed = r.failed;
      summary.zalfieLapsed = r.lapsed;
      summary.errors.push(...r.errors.map((e) => `zalfie-billing: ${e}`));
    });
    await step('zalfie-controls', async () => {
      if (!this.zalfieControls) return;
      const r = await this.zalfieControls.runMaintenance();
      summary.zalfieTrialSpendMicros = r.spentTodayMicros;
      summary.zalfieTrialsAutoPaused = r.autoPaused;
      summary.zalfieDraftsDeleted = r.draftsDeleted;
    });
    await step('own-domains', async () => {
      await this.externalMailDomains?.runChecks();
    });
    await step('invoices', async () => {
      if (this.invoices) summary.invoicesIssued = await this.invoices.issueDue();
    });
    await step('email-outbox', async () => {
      const out = await this.email?.processOutbox(this.now());
      if (out) summary.emailsRetried = out.sent;
    });
    return summary;
  }

  // ---------------------------------------------------------------- 1. reconcile

  private async reconcileStuckOperations(summary: JobRunSummary): Promise<void> {
    const before = new Date(this.now().getTime() - this.opts.reconcileAfterMs).toISOString();
    const ops = await this.store.listStaleOperations({
      states: ['SUBMITTING', 'UNKNOWN_OUTCOME'],
      updatedBefore: before,
      limit: this.opts.batchSize,
    });
    for (const op of ops) {
      if (await this.tryReconcile(op, summary)) summary.reconciled++;
    }
  }

  // ---------------------------------------------------------------- 2. transfers

  private async pollTransfers(summary: JobRunSummary): Promise<void> {
    const before = new Date(this.now().getTime() - this.opts.transferPollMs).toISOString();
    const ops = await this.store.listStaleOperations({
      states: ['PENDING_EXTERNAL'],
      updatedBefore: before,
      limit: this.opts.batchSize,
    });
    for (const op of ops.filter((o) => o.action === 'transfer')) {
      summary.transfersChecked++;
      const resolved = await this.tryReconcile(op, summary);
      if (resolved && (resolved.state === 'CONFIRMED' || resolved.state === 'REJECTED')) {
        await this.notifyTransferResult(resolved);
      }
    }
  }

  private async tryReconcile(op: Operation, summary: JobRunSummary): Promise<Operation | null> {
    try {
      return await this.domains.reconcileOperation(op);
    } catch (err) {
      const msg = `operation ${op.operationId} (${op.nameALabel}): ${err instanceof Error ? err.message : String(err)}`;
      summary.errors.push(msg);
      this.log.warn(`[lifecycle] reconcile failed ${msg}`);
      return null;
    }
  }

  private async notifyTransferResult(op: Operation): Promise<void> {
    const owner = await this.store.findOwnerEmailByTenant(op.tenantId);
    if (!owner || !this.email) return;
    const completed = op.state === 'CONFIRMED';
    const actionTitle = completed ? 'Domain Transfer Completed' : 'Domain Transfer Failed';
    const summary = completed
      ? `${op.nameALabel} has been transferred into your Zoiko Domains account.`
      : `The transfer of ${op.nameALabel} did not complete: ${op.reason ?? 'refused by the current registrar'}.`;

    await this.email
      .sendSecurityAlertEmail({
        userId: owner.userId,
        to: owner.email,
        name: owner.displayName,
        domainName: op.nameALabel,
        actionTitle,
        summary,
        domainId: op.domainId ?? undefined,
        eventKey: 'domain.transfer_initiated',
      })
      .catch((err: unknown) => this.log.warn(`[lifecycle] transfer email failed: ${String(err)}`));

    if (op.domainId) {
      const domain = await this.store.getDomain(op.tenantId, op.domainId);
      const reg = domain?.contacts?.registrant;
      const regEmail = reg?.email?.trim();
      if (regEmail && regEmail.toLowerCase() !== owner.email.trim().toLowerCase()) {
        const regName = [reg?.firstName, reg?.lastName].filter(Boolean).join(' ').trim() || 'Domain Registrant';
        await this.email
          .sendSecurityAlertEmail({
            to: regEmail,
            name: regName,
            domainName: op.nameALabel,
            actionTitle,
            summary,
            domainId: op.domainId,
            eventKey: 'domain.transfer_initiated',
          })
          .catch((err: unknown) => this.log.warn(`[lifecycle] registrant transfer email failed: ${String(err)}`));
      }
    }
  }

  // ---------------------------------------------------------------- 3. auto-renew

  private async autoRenew(summary: JobRunSummary): Promise<void> {
    const cutoff = new Date(this.now().getTime() + this.opts.autoRenewLeadDays * DAY_MS).toISOString();
    const due = (await this.store.listDomainsExpiringBefore(cutoff, this.opts.batchSize)).filter(
      (d) => d.autoRenew,
    );
    for (const domain of due) {
      let outcome: string;
      try {
        outcome = await this.autoRenewOne(domain);
      } catch (err) {
        outcome = 'ERROR';
        const detail = err instanceof Error ? err.message : String(err);
        summary.errors.push(`auto-renew ${domain.nameALabel}: ${detail}`);
        await this.store
          .recordAutoRenewAttempt({
            domainId: domain.domainId,
            tenantId: domain.tenantId,
            expiresAt: domain.expiresAt!,
            outcome: 'ERROR',
            detail: detail.slice(0, 500),
            orderId: null,
          })
          .catch(() => undefined);
      }
      summary.autoRenew[outcome] = (summary.autoRenew[outcome] ?? 0) + 1;
    }
  }

  /** Returns the outcome label (also used for SKIPPED_* cases that are not recorded). */
  private async autoRenewOne(domain: DomainRecord, force = false): Promise<string> {
    const expiresAt = domain.expiresAt!;
    const attempts = await this.store.listAutoRenewAttempts(domain.domainId, expiresAt);
    if (attempts.some((a) => a.outcome === 'RENEWED' || a.outcome === 'PENDING')) return 'SKIPPED_DONE';
    const failures = attempts.filter((a) => a.outcome !== 'RENEWED' && a.outcome !== 'PENDING');
    if (!force && failures.length >= this.opts.maxAutoRenewAttempts) return 'SKIPPED_GAVE_UP';
    const last = attempts[0];
    if (!force && last && this.now().getTime() - new Date(last.attemptedAt).getTime() < this.opts.autoRenewRetryMs) {
      return 'SKIPPED_BACKOFF';
    }
    // A renewal already in flight for this domain (manual or previous run) wins.
    const open = (await this.store.listOperations(domain.tenantId)).some(
      (o) =>
        o.action === 'renew' &&
        o.domainId === domain.domainId &&
        ['SUBMITTING', 'UNKNOWN_OUTCOME', 'PENDING_EXTERNAL', 'REVIEW_REQUIRED'].includes(o.state),
    );
    if (open) return 'SKIPPED_IN_FLIGHT';

    const owner = await this.store.findOwnerEmailByTenant(domain.tenantId);
    if (!owner) return 'SKIPPED_NO_OWNER';

    const record = (outcome: Parameters<Store['recordAutoRenewAttempt']>[0]['outcome'], detail: string | null, orderId: string | null = null) =>
      this.store.recordAutoRenewAttempt({
        domainId: domain.domainId,
        tenantId: domain.tenantId,
        expiresAt,
        outcome,
        detail,
        orderId,
      });

    // The card the customer chose under Billing > Payment methods (or the last one used).
    const paymentMethodId = this.payments?.isConfigured()
      ? await this.payments.autoRenewCard(domain.tenantId, owner.userId)
      : null;
    if (!this.payments?.isConfigured() || !paymentMethodId) {
      await record('NO_PAYMENT_METHOD', paymentMethodId ? 'Payments not configured' : 'No saved card');
      await this.notifyAutoRenewProblem(domain, owner, 'No saved payment card is available for automatic renewal.');
      return 'NO_PAYMENT_METHOD';
    }

    const quote = await this.domains.createQuote({
      tenantId: domain.tenantId,
      userId: owner.userId,
      domainName: domain.nameALabel,
      operation: 'RENEW',
      years: 1,
    });

    const attemptNo = attempts.length + 1;
    const auth = await this.payments.authorizeOffSession({
      tenantId: domain.tenantId,
      userId: owner.userId,
      quoteIds: [quote.quoteId],
      amountMinor: quote.totalMinor,
      currency: quote.currency,
      paymentMethodId,
      idempotencyKey: `autorenew:${domain.domainId}:${expiresAt}:${attemptNo}`,
    });
    if (!auth.ok) {
      await record('PAYMENT_FAILED', auth.reason.slice(0, 500));
      await this.notifyAutoRenewProblem(domain, owner, `Your card could not be charged: ${auth.reason}`);
      return 'PAYMENT_FAILED';
    }

    // Same path as a customer checkout: verify authorization, renew at the registrar,
    // capture on success, release the hold on rejection, reconcile when ambiguous.
    const orderKey = `autorenew:${domain.domainId}:${expiresAt}:${attemptNo}`;
    let order: Awaited<ReturnType<typeof this.domains.createOrderFromQuote>>['order'];
    let operation: Awaited<ReturnType<typeof this.domains.createOrderFromQuote>>['operation'];
    try {
      ({ order, operation } = await this.domains.createOrderFromQuote({
        tenantId: domain.tenantId,
        userId: owner.userId,
        idempotencyKey: orderKey,
        quoteId: quote.quoteId,
        acceptedTerms: true,
        autoRenew: true,
        paymentIntentId: auth.paymentIntentId,
      }));
    } catch (err) {
      // The renewal may have CONFIRMED at the registrar (expiry already advanced, reseller balance
      // debited) and then a later step — most likely the card capture — threw. If so, the domain IS
      // renewed: record RENEWED so no later pass renews it a SECOND time, and settle the already
      // authorized payment (best effort; the stale-authorization job retries the capture otherwise).
      const placed = await this.store.findOrderByKey(domain.tenantId, orderKey);
      const confirmedOp = placed?.operationId
        ? await this.store.getOperation(domain.tenantId, placed.operationId)
        : null;
      if (confirmedOp?.state === 'CONFIRMED') {
        if (this.payments?.isConfigured()) {
          await this.domains.settlePayment(domain.tenantId, auth.paymentIntentId, true).catch(() => undefined);
        }
        await record('RENEWED', 'Renewal confirmed at registrar; payment capture settled separately', placed?.orderId ?? null);
        return 'RENEWED';
      }
      throw err;
    }

    if (!operation) {
      await record('ERROR', 'Renewal order has no registrar operation', order.orderId);
      return 'ERROR';
    }
    if (operation.state === 'CONFIRMED') {
      await record('RENEWED', null, order.orderId);
      return 'RENEWED';
    }
    if (operation.state === 'REJECTED') {
      await record('REGISTRAR_FAILED', operation.reason, order.orderId);
      await this.notifyAutoRenewProblem(domain, owner, 'The registry did not accept the renewal. No charge was made.');
      return 'REGISTRAR_FAILED';
    }
    // UNKNOWN_OUTCOME: the reconcile step captures or releases the payment once known.
    await record('PENDING', operation.reason, order.orderId);
    return 'PENDING';
  }

  private async notifyAutoRenewProblem(
    domain: DomainRecord,
    owner: { userId: string; email: string; displayName: string },
    detail: string,
  ): Promise<void> {
    await this.store.createNotification({
      tenantId: domain.tenantId,
      category: 'renewal',
      title: `Automatic renewal failed: ${domain.nameULabel}`,
      detail: `${detail} Renew manually before ${new Date(domain.expiresAt!).toDateString()} to keep the domain.`,
      targetRoute: '/renewals',
      actionRequired: true,
    });
    if (!this.email) return;
    await this.email
      .sendAutoRenewPaymentFailedEmail({
        to: owner.email,
        name: owner.displayName,
        userId: owner.userId,
        domainName: domain.nameULabel,
        domainId: domain.domainId,
        expiresAt: domain.expiresAt!,
        detail,
      })
      .catch((err: unknown) => this.log.warn(`[lifecycle] auto-renew email failed: ${String(err)}`));
  }

  // ---------------------------------------------------------------- 4. reminders

  private async sendExpiryReminders(summary: JobRunSummary): Promise<void> {
    const maxDays = Math.max(...this.opts.reminderDays);
    const cutoff = new Date(this.now().getTime() + (maxDays + 1) * DAY_MS).toISOString();
    const thresholds = [...this.opts.reminderDays].sort((a, b) => a - b);
    const domains = await this.store.listDomainsExpiringBefore(cutoff, this.opts.batchSize * 5);

    for (const domain of domains) {
      const expiresAt = domain.expiresAt!;
      const daysLeft = this.daysLeft(expiresAt);
      // Long-expired domains past the grace window are handled by the expiry sync, not re-reminded forever.
      if (daysLeft < -this.opts.expiredAfterDays) continue;
      // Auto-renew customers only hear from us if automatic renewal has failed.
      if (domain.autoRenew) {
        const attempts = await this.store.listAutoRenewAttempts(domain.domainId, expiresAt);
        const failed = attempts.length > 0 && !attempts.some((a) => a.outcome === 'RENEWED' || a.outcome === 'PENDING');
        if (!failed) continue;
      }
      // Only the tightest threshold that applies, so a late first run does not send 30/7/1 at once.
      const threshold = thresholds.find((t) => daysLeft <= t);
      if (threshold === undefined) continue;
      if (!(await this.store.claimExpiryReminder(domain.domainId, expiresAt, threshold))) continue;

      const owner = await this.store.findOwnerEmailByTenant(domain.tenantId);
      if (!owner) continue;
      try {
        let renewalQuoteFormatted: string | undefined;
        try {
          const quote = await this.domains.createQuote({
            tenantId: domain.tenantId,
            userId: owner.userId,
            domainName: domain.nameALabel,
            operation: 'RENEW',
            years: 1,
          });
          renewalQuoteFormatted =
            new Intl.NumberFormat('en-US', { style: 'currency', currency: quote.currency }).format(
              quote.totalMinor / 100,
            ) + ' / yr';
        } catch {
          // Live quote unavailable (e.g. registrar unreachable): still dispatch the reminder without a price.
        }

        const milestoneLabel =
          threshold <= -25
            ? 'Redemption cutoff warning'
            : threshold < 0
              ? 'Domain expired — renewal required'
              : undefined;
        const title =
          daysLeft < 0
            ? `${domain.nameULabel} expired ${Math.abs(daysLeft)} day${Math.abs(daysLeft) === 1 ? '' : 's'} ago`
            : daysLeft === 0
              ? `${domain.nameULabel} expires today`
              : `${domain.nameULabel} expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`;

        await this.store.createNotification({
          tenantId: domain.tenantId,
          category: 'renewal',
          title,
          detail:
            daysLeft < 0
              ? 'Renew immediately before the redemption cutoff to avoid losing this domain.'
              : `Renew before ${new Date(expiresAt).toDateString()} to keep the domain and its services running.`,
          targetRoute: '/renewals',
          actionRequired: true,
        });
        await this.email?.sendExpiryReminderEmail({
          to: owner.email,
          name: owner.displayName,
          userId: owner.userId,
          domainName: domain.nameULabel,
          domainId: domain.domainId,
          expiresAt,
          daysLeft,
          renewalQuoteFormatted,
          autoRenewEnabled: domain.autoRenew,
          milestoneLabel,
        });
        summary.remindersSent++;
      } catch (err) {
        // Release the slot so the next run retries instead of silently skipping it.
        await this.store.releaseExpiryReminder(domain.domainId, expiresAt, threshold).catch(() => undefined);
        throw err;
      }
    }
  }

  // ---------------------------------------------------------------- 5. expiry sync

  private async syncExpiredDomains(summary: JobRunSummary): Promise<void> {
    const nowIso = this.now().toISOString();
    const expired = await this.store.listDomainsExpiringBefore(nowIso, this.opts.batchSize);
    for (const domain of expired) {
      const view = await this.registrar.getDomain(domain.nameALabel).catch(() => undefined);
      if (view === undefined) continue; // registrar unreachable: decide next run
      if (view?.expiresAt && new Date(view.expiresAt).getTime() > new Date(domain.expiresAt!).getTime()) {
        await this.store.updateDomainSettings(domain.tenantId, domain.domainId, { expiresAt: view.expiresAt });
        summary.expirySynced++;
        continue;
      }
      if (view?.status === 'DELETED') {
        await this.store.updateDomainSettings(domain.tenantId, domain.domainId, { lifecycleState: 'DELETED' });
        summary.expirySynced++;
        continue;
      }
      const daysPast = -this.daysLeft(domain.expiresAt!);
      if (daysPast >= this.opts.expiredAfterDays || view === null) {
        await this.store.updateDomainSettings(domain.tenantId, domain.domainId, { lifecycleState: 'EXPIRED' });
        await this.store.createNotification({
          tenantId: domain.tenantId,
          category: 'renewal',
          title: `${domain.nameULabel} has expired`,
          detail: 'The domain was not renewed. Contact support to check whether it can still be restored.',
          targetRoute: '/support',
          actionRequired: true,
        });
        summary.expirySynced++;
      }
    }
  }

  /**
   * ICANN: an unverified registrant email gets the domain suspended (usually 15 days after
   * registration or contact change). Remind the owner when first seen, then 7/3/1 days before
   * the deadline, and once more if it has failed.
   */
  private async remindRegistrantVerification(summary: JobRunSummary): Promise<void> {
    if (!this.registrar.listRegistrantVerifications) return;
    const pending = (await this.registrar.listRegistrantVerifications()).filter(
      (v) => v.status !== 'VERIFIED' && requiresRegistrantVerification(v.domainName),
    );
    if (pending.length === 0) return;
    const byName = new Map(
      (await this.store.listAllDomains(5000))
        .filter((d) => d.lifecycleState === 'ACTIVE')
        .map((d) => [d.nameALabel.toLowerCase(), d] as const),
    );
    for (const v of pending) {
      const domain = byName.get(v.domainName.toLowerCase());
      if (!domain) continue;
      const daysToDeadline = v.deadline ? this.daysLeft(v.deadline) : null;
      let bucket = 'first';
      if (v.status === 'FAILED') bucket = 'failed';
      else if (daysToDeadline !== null) bucket = [1, 3, 7].find((t) => daysToDeadline <= t)?.toString() ?? 'first';
      const key = `${v.deadline ?? 'none'}|${bucket}`;
      if (!(await this.store.claimVerificationReminder(domain.domainId, key))) continue;

      const failed = v.status === 'FAILED';
      await this.store.createNotification({
        tenantId: domain.tenantId,
        category: 'security',
        title: failed
          ? `${domain.nameULabel}: contact email not verified - domain may be suspended`
          : `Verify the contact email for ${domain.nameULabel}`,
        detail: v.deadline
          ? `ICANN requires the registrant email to be confirmed by ${new Date(v.deadline).toDateString()}. Click the link in the verification email from Zoiko Domains (no-reply@zoikodomains.com).`
          : 'ICANN requires the registrant email to be confirmed. Click the link in the verification email from Zoiko Domains (no-reply@zoikodomains.com).',
        targetRoute: `/domains/${domain.domainId}`,
        actionRequired: true,
      });
      const owner = await this.store.findOwnerEmailByTenant(domain.tenantId);
      if (owner) {
        await this.email
          ?.sendRegistrantVerificationEmail({
            to: owner.email,
            name: owner.displayName,
            userId: owner.userId,
            domainName: domain.nameULabel,
            deadline: v.deadline,
            failed,
          })
          .catch((err) => this.log.warn(`[lifecycle] verification email failed: ${String(err)}`));
      }
      summary.verificationReminders++;
    }
  }

  private daysLeft(expiresAt: string): number {
    return Math.floor((new Date(expiresAt).getTime() - this.now().getTime()) / DAY_MS);
  }
}

/**
 * Runs LifecycleJobs on an interval. `withLock` must make sure only one process in the
 * cluster runs a pass at a time (Postgres advisory lock in production).
 */
export class LifecycleJobScheduler {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;

  constructor(
    private readonly jobs: LifecycleJobs,
    private readonly intervalMs: number,
    private readonly withLock: (fn: () => Promise<void>) => Promise<boolean>,
    private readonly log: Logger = console,
  ) {}

  start(): void {
    if (this.timer) return;
    const tick = () => {
      if (this.running) return;
      this.running = this.withLock(async () => {
        const s = await this.jobs.execute('scheduled');
        const renewed = Object.entries(s.autoRenew)
          .filter(([k]) => !k.startsWith('SKIPPED'))
          .map(([k, v]) => `${k}=${v}`)
          .join(' ');
        if (s.reconciled || s.transfersChecked || renewed || s.remindersSent || s.expirySynced || s.paymentsSettled || s.errors.length) {
          this.log.info(
            `[lifecycle] reconciled=${s.reconciled} transfers=${s.transfersChecked} ${renewed} reminders=${s.remindersSent} expirySynced=${s.expirySynced} errors=${s.errors.length}`,
          );
        }
      })
        .then(() => undefined)
        .catch((err: unknown) => this.log.error(`[lifecycle] run failed: ${String(err)}`))
        .finally(() => {
          this.running = null;
        });
    };
    // First pass shortly after boot, then on the interval.
    this.timer = setInterval(tick, this.intervalMs);
    this.timer.unref();
    setTimeout(tick, 5_000).unref();
  }

  /**
   * Run something under the same lock and in-process guard as the scheduled pass, so a manual run, a retry
   * and the timer can never overlap. Returns busy when a pass is already running (here or on another server).
   */
  async runExclusive<T>(fn: () => Promise<T>): Promise<{ busy: true } | { busy: false; value: T }> {
    if (this.running) return { busy: true };
    let value: T | undefined;
    const run = this.withLock(async () => {
      value = await fn();
    });
    this.running = run.then(() => undefined, () => undefined).finally(() => {
      this.running = null;
    });
    const got = await run;
    if (!got) return { busy: true };
    return { busy: false, value: value as T };
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running;
  }
}
