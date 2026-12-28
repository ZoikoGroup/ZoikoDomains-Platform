import { beforeEach, describe, expect, it } from 'vitest';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { ProblemError } from '../src/services/errors.js';
import { LifecycleJobs } from '../src/services/lifecycle-jobs.js';
import {
  OffSessionPaymentError,
  PaymentService,
  type StripeGateway,
  type StripeIntentSnapshot,
} from '../src/services/payment-service.js';
import { MemoryStore } from '../src/store/memory.js';

const DAY = 24 * 60 * 60 * 1000;
const silent = { info: () => undefined, warn: () => undefined, error: () => undefined };

class OffSessionStripe implements StripeGateway {
  intents = new Map<string, StripeIntentSnapshot>();
  captured: string[] = [];
  canceled: string[] = [];
  offSessionCalls: Array<{ paymentMethodId: string; amountMinor: number; idempotencyKey: string }> = [];
  declineWith: string | null = null;
  private seq = 1;

  async createCustomer(): Promise<string> {
    return `cus_${this.seq++}`;
  }
  async createPaymentIntent(): Promise<{ id: string; clientSecret: string }> {
    throw new Error('not used');
  }
  async createOffSessionAuthorization(input: {
    amountMinor: number;
    currency: string;
    customerId: string;
    paymentMethodId: string;
    metadata: Record<string, string>;
    idempotencyKey: string;
  }): Promise<StripeIntentSnapshot> {
    this.offSessionCalls.push(input);
    if (this.declineWith) throw new OffSessionPaymentError(this.declineWith, 'card_declined');
    const pi: StripeIntentSnapshot = {
      id: `pi_${this.seq++}`,
      status: 'requires_capture',
      amount: input.amountMinor,
      currency: input.currency.toLowerCase(),
      paymentMethodId: input.paymentMethodId,
      metadata: input.metadata,
    };
    this.intents.set(pi.id, pi);
    return { ...pi };
  }
  async retrievePaymentIntent(id: string): Promise<StripeIntentSnapshot> {
    return { ...this.intents.get(id)! };
  }
  /** When >0, the next N capture calls throw (simulates a capture failure after a confirmed renew). */
  failCaptureTimes = 0;
  async capturePaymentIntent(id: string): Promise<StripeIntentSnapshot> {
    if (this.failCaptureTimes > 0) {
      this.failCaptureTimes -= 1;
      throw new Error('Simulated capture failure');
    }
    const pi = this.intents.get(id)!;
    pi.status = 'succeeded';
    this.captured.push(id);
    return { ...pi };
  }
  async cancelPaymentIntent(id: string): Promise<StripeIntentSnapshot> {
    const pi = this.intents.get(id)!;
    pi.status = 'canceled';
    this.canceled.push(id);
    return { ...pi };
  }
  refunds: Array<{ id: string; amount?: number }> = [];
  async refundPaymentIntent(id: string, amount?: number): Promise<void> {
    this.refunds.push({ id, amount });
  }
  constructWebhookEvent(): never {
    throw new Error('not used');
  }
}

async function setup(registrarOpts?: ConstructorParameters<typeof FakeRegistrarAdapter>[0]) {
  const store = new MemoryStore();
  await store.ensureAccount({
    accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST',
  });
  const registrar = new FakeRegistrarAdapter(registrarOpts);
  const stripe = new OffSessionStripe();
  const payments = new PaymentService(store, stripe);
  const domains = new DomainService(store, registrar, payments);
  const dns = new DomainDnsService(store, registrar);
  const user = await store.createUser({
    email: 'owner@zoiko.test',
    passwordHash: 'x',
    displayName: 'Owner',
    firstName: 'Own',
    lastName: 'Er',
  } as Parameters<MemoryStore['createUser']>[0]);
  let clock = new Date();
  const jobs = (opts: ConstructorParameters<typeof LifecycleJobs>[5] = {}) =>
    new LifecycleJobs(store, registrar, domains, payments, undefined, opts, silent, () => clock);
  return {
    store, registrar, stripe, payments, domains, dns, user, jobs,
    setClock: (d: Date) => { clock = d; },
  };
}

type Ctx = Awaited<ReturnType<typeof setup>>;

let transferSeq = 0;
/** Submit an inbound transfer the way a paid TRANSFER order does. */
async function transfer(ctx: Ctx, domainName: string, authCode: string, autoRenew: boolean) {
  const op = await ctx.domains.transferIn({
    tenantId: ctx.user.tenantId,
    idempotencyKey: `transfer-test-${++transferSeq}`,
    domainName,
    authCode,
    years: 1,
    autoRenew,
    priceMinor: 1099,
    currency: 'USD',
  });
  return { operationId: op.operationId, status: op.state === 'PENDING_EXTERNAL' ? 'PENDING' : 'VERIFYING' };
}

/** Registers a domain (no payment), then moves its expiry and auto-renew flag. */
async function ownDomain(ctx: Ctx, name: string, daysToExpiry: number, autoRenew: boolean) {
  const { operation } = await ctx.domains.register({
    tenantId: ctx.user.tenantId, idempotencyKey: `seed:${name}`, domainName: name,
    years: 1, expectedPriceMinor: 1299, currency: 'USD',
  });
  const expiresAt = new Date(Date.now() + daysToExpiry * DAY).toISOString();
  const domain = await ctx.store.updateDomainSettings(ctx.user.tenantId, operation.domainId!, { expiresAt, autoRenew });
  // Keep the fake registrar's expiry consistent with ours.
  ctx.registrar.setStatus(name, 'ACTIVE', expiresAt);
  return domain!;
}

/** A previous paid order whose card was saved for off-session use. */
async function saveCard(ctx: Ctx) {
  await ctx.store.updateUser(ctx.user.userId, { stripeCustomerId: 'cus_saved' });
  await ctx.store.createOrder({
    tenantId: ctx.user.tenantId, userId: ctx.user.userId, quoteId: 'q-prev', idempotencyKey: 'prev-order',
    domainName: 'prev.com', years: 1, totalMinor: 1299, currency: 'USD', autoRenew: true,
    paymentState: 'CAPTURED', fulfillmentState: 'CONFIRMED', consentVersion: 'v1',
    stripePaymentIntentId: 'pi_prev', stripePaymentMethodId: 'pm_saved',
  });
}

describe('auto-renew', () => {
  let ctx: Ctx;
  beforeEach(async () => { ctx = await setup(); });

  it('charges the saved card off-session, renews at the registrar and captures', async () => {
    await saveCard(ctx);
    const domain = await ownDomain(ctx, 'renew-me.com', 5, true);

    const summary = await ctx.jobs().runOnce();

    expect(summary.errors).toEqual([]);
    expect(summary.autoRenew.RENEWED).toBe(1);
    expect(ctx.stripe.offSessionCalls).toHaveLength(1);
    expect(ctx.stripe.offSessionCalls[0]!.paymentMethodId).toBe('pm_saved');
    expect(ctx.stripe.captured).toHaveLength(1);
    const after = await ctx.store.getDomain(ctx.user.tenantId, domain.domainId);
    expect(new Date(after!.expiresAt!).getTime()).toBeGreaterThan(new Date(domain.expiresAt!).getTime() + 360 * DAY);

    // Next run: expiry is a year out, nothing is charged again.
    await ctx.jobs().runOnce();
    expect(ctx.stripe.offSessionCalls).toHaveLength(1);
  });

  it('does not double-renew when the card capture fails after the registrar already renewed', async () => {
    await saveCard(ctx);
    const domain = await ownDomain(ctx, 'capture-fail.com', 5, true);
    // The registrar renew CONFIRMS (expiry advances), then the first capture throws.
    ctx.stripe.failCaptureTimes = 1;

    const summary = await ctx.jobs().runOnce();

    // The renewal must be recorded as done (not ERROR), so no second run renews it again.
    expect(summary.autoRenew.RENEWED).toBe(1);
    expect(summary.autoRenew.ERROR).toBeUndefined();
    // Registrar was called exactly once; expiry advanced by ~1 year.
    const after = await ctx.store.getDomain(ctx.user.tenantId, domain.domainId);
    expect(new Date(after!.expiresAt!).getTime()).toBeGreaterThan(new Date(domain.expiresAt!).getTime() + 360 * DAY);
    // The settlement retry captured the already-authorized payment (no uncovered registrar cost).
    expect(ctx.stripe.captured).toHaveLength(1);

    // A second pass must not charge or renew again.
    const second = await ctx.jobs().runOnce();
    expect(second.autoRenew.RENEWED ?? 0).toBe(0);
    expect(ctx.stripe.offSessionCalls).toHaveLength(1);
  });

  it('records a declined card, notifies, does not renew, and backs off', async () => {
    await saveCard(ctx);
    ctx.stripe.declineWith = 'Your card was declined.';
    const domain = await ownDomain(ctx, 'declined.com', 5, true);

    const summary = await ctx.jobs().runOnce();

    expect(summary.autoRenew.PAYMENT_FAILED).toBe(1);
    const after = await ctx.store.getDomain(ctx.user.tenantId, domain.domainId);
    expect(after!.expiresAt).toBe(domain.expiresAt);
    const notes = await ctx.store.listNotifications(ctx.user.tenantId);
    expect(notes.some((n) => n.title.startsWith('Automatic renewal failed'))).toBe(true);

    await ctx.jobs().runOnce();
    expect(ctx.stripe.offSessionCalls).toHaveLength(1); // within the 24h back-off
  });

  it('gives up after the maximum number of attempts', async () => {
    await saveCard(ctx);
    ctx.stripe.declineWith = 'declined';
    await ownDomain(ctx, 'giveup.com', 5, true);
    // Each run happens two days later, past the 24h back-off.
    let day = 0;
    const run = () => {
      ctx.setClock(new Date(Date.now() + 2 * DAY * day++));
      return ctx.jobs({ maxAutoRenewAttempts: 2 }).runOnce();
    };
    await run();
    await run();
    const third = await run();
    expect(third.autoRenew).toMatchObject({ SKIPPED_GAVE_UP: 1 });
    expect(ctx.stripe.offSessionCalls).toHaveLength(2);
  });

  it('does not renew without a saved card', async () => {
    await ownDomain(ctx, 'nocard.com', 5, true);
    const summary = await ctx.jobs().runOnce();
    expect(summary.autoRenew.NO_PAYMENT_METHOD).toBe(1);
    expect(ctx.stripe.offSessionCalls).toHaveLength(0);
  });

  it('ignores domains with auto-renew off or not yet due', async () => {
    await saveCard(ctx);
    await ownDomain(ctx, 'manual.com', 5, false);
    await ownDomain(ctx, 'later.com', 60, true);
    await ctx.jobs().runOnce();
    expect(ctx.stripe.offSessionCalls).toHaveLength(0);
  });
});

describe('expiry reminders', () => {
  it('sends one reminder per threshold, not repeated on the next run', async () => {
    const ctx = await setup();
    await ownDomain(ctx, 'remind.com', 5, false);

    const first = await ctx.jobs().runOnce();
    const second = await ctx.jobs().runOnce();

    expect(first.remindersSent).toBe(1);
    expect(second.remindersSent).toBe(0);
    expect([...ctx.store.expiryReminders][0]).toContain('|7'); // 7-day threshold, not 30
    const notes = await ctx.store.listNotifications(ctx.user.tenantId);
    expect(notes.filter((n) => n.title.includes('remind.com expires in'))).toHaveLength(1);
  });

  it('sends the next threshold when the domain gets closer', async () => {
    const ctx = await setup();
    await ownDomain(ctx, 'closer.com', 5, false);
    await ctx.jobs().runOnce();
    ctx.setClock(new Date(Date.now() + 4.5 * DAY));
    const later = await ctx.jobs().runOnce();
    expect(later.remindersSent).toBe(1);
  });
});

describe('reconciliation of unknown outcomes', () => {
  it('resolves a registration whose response was lost', async () => {
    const ctx = await setup({ failAfterCommit: (n) => n === 'lost.com' });
    const { operation } = await ctx.domains.register({
      tenantId: ctx.user.tenantId, idempotencyKey: 'lost-1', domainName: 'lost.com',
      years: 1, expectedPriceMinor: 1299, currency: 'USD',
    });
    expect(operation.state).toBe('UNKNOWN_OUTCOME');

    const summary = await ctx.jobs({ reconcileAfterMs: -1000 }).runOnce();

    expect(summary.reconciled).toBe(1);
    const op = await ctx.store.getOperation(ctx.user.tenantId, operation.operationId);
    expect(op!.state).toBe('CONFIRMED');
    expect(await ctx.store.listDomains(ctx.user.tenantId)).toHaveLength(1);
  });
});

describe('inbound transfers', () => {
  let ctx: Ctx;
  beforeEach(async () => {
    ctx = await setup();
  });

  it('stays pending (not owned) until the registrar completes it', async () => {
    const res = await transfer(ctx, 'incoming.com', 'EPP-123', true);
    expect(res.status).toBe('PENDING');
    expect(await ctx.store.listDomains(ctx.user.tenantId)).toHaveLength(0);

    const poll = () => ctx.jobs({ transferPollMs: -1000 }).runOnce();
    await poll();
    let op = await ctx.store.getOperation(ctx.user.tenantId, res.operationId);
    expect(op!.state).toBe('PENDING_EXTERNAL');
    expect(op!.action).toBe('transfer');

    const newExpiry = new Date(Date.now() + 365 * DAY).toISOString();
    ctx.registrar.setStatus('incoming.com', 'ACTIVE', newExpiry);
    await poll();

    op = await ctx.store.getOperation(ctx.user.tenantId, res.operationId);
    expect(op!.state).toBe('CONFIRMED');
    const [domain] = await ctx.store.listDomains(ctx.user.tenantId);
    expect(domain).toMatchObject({ nameALabel: 'incoming.com', autoRenew: true, expiresAt: newExpiry });
  });

  it('fails the transfer when the registrar reports failure', async () => {
    const res = await transfer(ctx, 'nope.com', 'EPP-1', false);
    ctx.registrar.setStatus('nope.com', 'FAILED');
    await ctx.jobs({ transferPollMs: -1000 }).runOnce();
    const op = await ctx.store.getOperation(ctx.user.tenantId, res.operationId);
    expect(op!.state).toBe('REJECTED');
    expect(await ctx.store.listDomains(ctx.user.tenantId)).toHaveLength(0);
  });

  it('rejects immediately when the registrar refuses, and blocks duplicates', async () => {
    ctx.registrar.refuseTransfers.add('bad-code.com');
    await expect(
      transfer(ctx, 'bad-code.com', 'x', false),
    ).rejects.toBeInstanceOf(ProblemError);
    const ops = await ctx.store.listOperations(ctx.user.tenantId);
    expect(ops[0]).toMatchObject({ action: 'transfer', state: 'REJECTED' });

    await transfer(ctx, 'dup.com', 'a', false);
    await expect(
      transfer(ctx, 'dup.com', 'a', false),
    ).rejects.toSatisfy((e: unknown) => e instanceof ProblemError && e.code === 'TRANSFER_IN_PROGRESS');
  });
});

describe('expiry sync', () => {
  it('picks up a later expiry from the registrar and marks long-expired domains', async () => {
    const ctx = await setup();
    const renewedElsewhere = await ownDomain(ctx, 'drift.com', -2, false);
    const later = new Date(Date.now() + 300 * DAY).toISOString();
    ctx.registrar.setStatus('drift.com', 'ACTIVE', later);
    const gone = await ownDomain(ctx, 'gone.com', -40, false);

    await ctx.jobs().runOnce();

    expect((await ctx.store.getDomain(ctx.user.tenantId, renewedElsewhere.domainId))!.expiresAt).toBe(later);
    expect((await ctx.store.getDomain(ctx.user.tenantId, gone.domainId))!.lifecycleState).toBe('EXPIRED');
  });
});
