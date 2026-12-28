import { beforeEach, describe, expect, it } from 'vitest';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import type { RegistrarAdapter } from '../src/registrar/types.js';
import { DomainService } from '../src/services/domain-service.js';
import { ProblemError } from '../src/services/errors.js';
import { MemoryStore } from '../src/store/memory.js';

async function setup(registrar: RegistrarAdapter = new FakeRegistrarAdapter()) {
  const store = new MemoryStore();
  await store.ensureAccount({
    accountId: registrar.accountId, providerId: 'fake', sponsorId: registrar.sponsorId,
    mode: 'SYNTHETIC', environment: 'TEST',
  });
  return { store, registrar, service: new DomainService(store, registrar) };
}

const base = { tenantId: 't1', years: 1, expectedPriceMinor: 1299, currency: 'USD' };

async function expectProblem(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof ProblemError && e.code === code);
}

describe('DomainService.register', () => {
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => { ctx = await setup(); });

  it('registers, creates a domain with sponsorship epoch 1', async () => {
    const { operation } = await ctx.service.register({ ...base, idempotencyKey: 'key-0001', domainName: 'Zoiko-Test.com' });
    expect(operation.state).toBe('CONFIRMED');
    const [domain] = await ctx.service.listDomains('t1');
    expect(domain).toMatchObject({ nameALabel: 'zoiko-test.com', epoch: 1, sponsorId: 'fake-sponsor-a', accountId: 'fake-a' });
    expect(operation.domainId).toBe(domain!.domainId);
  });

  it('replays the same Idempotency-Key without a second registrar call', async () => {
    const fake = ctx.registrar as FakeRegistrarAdapter;
    const a = await ctx.service.register({ ...base, idempotencyKey: 'key-0002', domainName: 'one.com' });
    const b = await ctx.service.register({ ...base, idempotencyKey: 'key-0002', domainName: 'one.com' });
    expect(b.replayed).toBe(true);
    expect(b.operation.operationId).toBe(a.operation.operationId);
    expect(fake.registerCalls).toBe(1);
  });

  it('rejects the same key reused with a different body', async () => {
    await ctx.service.register({ ...base, idempotencyKey: 'key-0003', domainName: 'two.com' });
    await expectProblem(
      ctx.service.register({ ...base, idempotencyKey: 'key-0003', domainName: 'three.com' }),
      'IDEMPOTENCY_KEY_REUSED',
    );
  });

  it('requires a new quote when the price changed', async () => {
    await expectProblem(
      ctx.service.register({ ...base, idempotencyKey: 'key-0004', domainName: 'four.com', expectedPriceMinor: 999 }),
      'REQUOTE_REQUIRED',
    );
    expect(ctx.store.operations.size).toBe(0); // nothing persisted, nothing sent
  });

  it('refuses taken names and invalid names', async () => {
    await expectProblem(ctx.service.register({ ...base, idempotencyKey: 'key-0005', domainName: 'google.com' }), 'NOT_AVAILABLE');
    await expectProblem(ctx.service.register({ ...base, idempotencyKey: 'key-0006', domainName: 'bad_name' }), 'INVALID_DOMAIN_NAME');
  });

  it('lost response → UNKNOWN_OUTCOME, reconcile confirms, no duplicate registration', async () => {
    const fake = new FakeRegistrarAdapter({ failAfterCommit: () => true });
    ctx = await setup(fake);
    const { operation } = await ctx.service.register({ ...base, idempotencyKey: 'key-0007', domainName: 'lost.com' });
    expect(operation.state).toBe('UNKNOWN_OUTCOME');
    expect(await ctx.service.listDomains('t1')).toHaveLength(0);

    // A second attempt for the same name is blocked while the first is unresolved.
    await expectProblem(
      ctx.service.register({ ...base, idempotencyKey: 'key-0008', domainName: 'lost.com' }),
      'NOT_AVAILABLE', // fake registry already holds it; real flow would also hit OPERATION_IN_PROGRESS
    );

    const resolved = await ctx.service.reconcile('t1', operation.operationId);
    expect(resolved.state).toBe('CONFIRMED');
    expect(fake.registerCalls).toBe(1);
    expect(await ctx.service.listDomains('t1')).toHaveLength(1);
  });

  it('reconcile marks REJECTED only when the registrar verifiably does not hold the name', async () => {
    const op = await ctx.store.createOperation({
      tenantId: 't1', idempotencyKey: 'key-0009', requestHash: 'h', action: 'register', nameALabel: 'ghost.com',
      accountId: 'fake-a', state: 'UNKNOWN_OUTCOME', years: 1, priceMinor: 1299, currency: 'USD',
    });
    const resolved = await ctx.service.reconcile('t1', op.op.operationId);
    expect(resolved.state).toBe('REJECTED');
    expect(resolved.reason).toMatch(/Verified no effect/);
  });

  it('blocks a concurrent registration for the same name while one is open', async () => {
    await ctx.store.createOperation({
      tenantId: 't2', idempotencyKey: 'key-0010', requestHash: 'h', action: 'register', nameALabel: 'race.com',
      accountId: 'fake-a', state: 'SUBMITTING', years: 1, priceMinor: 1299, currency: 'USD',
    });
    await expectProblem(
      ctx.service.register({ ...base, idempotencyKey: 'key-0011', domainName: 'race.com' }),
      'OPERATION_IN_PROGRESS',
    );
  });

  it('refuses a quote (before payment) while a registration or transfer of the name is still open', async () => {
    for (const [action, name] of [['register', 'pending-reg.com'], ['transfer', 'pending-xfer.com']] as const) {
      await ctx.store.createOperation({
        tenantId: 't1', idempotencyKey: `open-${name}`, requestHash: 'h', action, nameALabel: name,
        accountId: 'fake-a', state: 'PENDING_EXTERNAL', years: 1, priceMinor: 1299, currency: 'USD',
      });
      for (const operation of ['REGISTER', 'TRANSFER'] as const) {
        await expectProblem(
          ctx.service.createQuote({ tenantId: 't1', userId: 'u1', domainName: name, operation, years: 1 } as never),
          'ORDER_IN_PROGRESS',
        );
        // Another workspace is blocked too.
        await expectProblem(
          ctx.service.createQuote({ tenantId: 't9', userId: 'u9', domainName: name, operation, years: 1 } as never),
          'ORDER_IN_PROGRESS',
        );
      }
    }
  });

  it('route pinning: an unknown op from another account is never reconciled through this adapter', async () => {
    await ctx.store.ensureAccount({ accountId: 'fake-b', providerId: 'fake', sponsorId: 'fake-sponsor-b', mode: 'SYNTHETIC', environment: 'TEST' });
    const op = await ctx.store.createOperation({
      tenantId: 't1', idempotencyKey: 'key-0012', requestHash: 'h', action: 'register', nameALabel: 'pinned.com',
      accountId: 'fake-b', state: 'UNKNOWN_OUTCOME', years: 1, priceMinor: 1299, currency: 'USD',
    });
    const resolved = await ctx.service.reconcile('t1', op.op.operationId);
    expect(resolved.state).toBe('REVIEW_REQUIRED');
  });

  it('tenants cannot read each other’s operations', async () => {
    const { operation } = await ctx.service.register({ ...base, idempotencyKey: 'key-0013', domainName: 'mine.com' });
    await expectProblem(ctx.service.getOperation('other-tenant', operation.operationId), 'NOT_FOUND');
  });

  it('works unchanged with a second, different registrar adapter', async () => {
    ctx = await setup(new FakeRegistrarAdapter({ accountId: 'fake-b', sponsorId: 'fake-sponsor-b', priceMinor: 1099 }));
    const { operation } = await ctx.service.register({ ...base, expectedPriceMinor: 1099, idempotencyKey: 'key-0014', domainName: 'swap.com' });
    expect(operation.state).toBe('CONFIRMED');
    const [d] = await ctx.service.listDomains('t1');
    expect(d).toMatchObject({ accountId: 'fake-b', sponsorId: 'fake-sponsor-b' });
  });

  it('supports server-quoted domain renewal and decouples unknown fulfillment from payment capture', async () => {
    const { operation } = await ctx.service.register({ ...base, idempotencyKey: 'key-0015', domainName: 'renewme.com' });
    const domainId = operation.domainId!;
    const before = await ctx.service.getDomain('t1', domainId);

    const quote = await ctx.service.createQuote({
      tenantId: 't1',
      userId: 'usr-1',
      domainName: 'renewme.com',
      operation: 'RENEW',
      years: 1,
    });
    const renewed = await ctx.service.createOrderFromQuote({
      tenantId: 't1',
      userId: 'usr-1',
      idempotencyKey: 'ord-renew-1',
      quoteId: quote.quoteId,
      acceptedTerms: true,
      autoRenew: true,
    });
    expect(renewed.order.paymentState).toBe('CAPTURED');
    expect(renewed.order.fulfillmentState).toBe('CONFIRMED');
    const after = await ctx.service.getDomain('t1', domainId);
    expect(new Date(after.expiresAt!).getUTCFullYear()).toBe(new Date(before.expiresAt!).getUTCFullYear() + 1);
  });

  it('charges the customer for a paid restore and reactivates the domain (no silent reseller debit)', async () => {
    const { operation } = await ctx.service.register({ ...base, idempotencyKey: 'key-restore-1', domainName: 'restoreme.com' });
    const domainId = operation.domainId!;
    // Put the domain into redemption so it is restorable.
    await ctx.store.updateDomainSettings('t1', domainId, { lifecycleState: 'DELETED' });

    const quote = await ctx.service.createQuote({
      tenantId: 't1',
      userId: 'usr-1',
      domainName: 'restoreme.com',
      operation: 'RESTORE',
      years: 1,
    });
    // Price comes from the registrar (fake restore wholesale 8000) — customer is charged, not free.
    expect(quote.operation).toBe('RESTORE');
    expect(quote.totalMinor).toBeGreaterThan(0);

    const restored = await ctx.service.createOrderFromQuote({
      tenantId: 't1',
      userId: 'usr-1',
      idempotencyKey: 'ord-restore-1',
      quoteId: quote.quoteId,
      acceptedTerms: true,
      autoRenew: false,
    });
    expect(restored.order.paymentState).toBe('CAPTURED');
    expect(restored.order.fulfillmentState).toBe('CONFIRMED');
    expect(restored.operation?.action).toBe('restore');
    expect((ctx.registrar as FakeRegistrarAdapter).lastRestore).toBe('restoreme.com');
    const after = await ctx.service.getDomain('t1', domainId);
    expect(after.lifecycleState).toBe('ACTIVE');
  });

  it('refuses to restore (fail closed) when the registrar does not quote a restore price', async () => {
    const fake = new FakeRegistrarAdapter();
    fake.restorePriceMinor = null;
    ctx = await setup(fake);
    const { operation } = await ctx.service.register({ ...base, idempotencyKey: 'key-restore-2', domainName: 'noprice.com' });
    await ctx.store.updateDomainSettings('t1', operation.domainId!, { lifecycleState: 'DELETED' });
    await expectProblem(
      ctx.service.createQuote({ tenantId: 't1', userId: 'usr-1', domainName: 'noprice.com', operation: 'RESTORE', years: 1 }),
      'PRICE_UNAVAILABLE',
    );
  });

  it('refuses a restore quote for a domain that is not in redemption', async () => {
    const { operation } = await ctx.service.register({ ...base, idempotencyKey: 'key-restore-3', domainName: 'active.com' });
    void operation;
    await expectProblem(
      ctx.service.createQuote({ tenantId: 't1', userId: 'usr-1', domainName: 'active.com', operation: 'RESTORE', years: 1 }),
      'NOT_IN_REDEMPTION',
    );
  });

  it('renew reconcile REJECTS (does not confirm/charge) when the registry never advanced the expiry', async () => {
    // Renew times out BEFORE the registry applies it: expiry unchanged, outcome ambiguous.
    const fake = new FakeRegistrarAdapter({ failRenewBeforeCommit: () => true });
    ctx = await setup(fake);
    const { operation } = await ctx.service.register({ ...base, idempotencyKey: 'key-rn-1', domainName: 'renew-timeout.com' });
    const domainId = operation.domainId!;
    const before = await ctx.service.getDomain('t1', domainId);

    const { operation: renewOp } = await ctx.service.renewDomain({
      tenantId: 't1',
      domainId,
      idempotencyKey: 'op-rn-timeout',
      years: 1,
      expectedPriceMinor: 1299,
      currency: 'USD',
    });
    expect(renewOp.state).toBe('UNKNOWN_OUTCOME');

    const resolved = await ctx.service.reconcile('t1', renewOp.operationId);
    // The domain still exists, but the expiry did not advance — must NOT be treated as a success.
    expect(resolved.state).toBe('REJECTED');
    const after = await ctx.service.getDomain('t1', domainId);
    expect(after.expiresAt).toBe(before.expiresAt);
  });

  it('renew reconcile CONFIRMS when the registry did advance the expiry (lost response)', async () => {
    // Renew applied at the registry (expiry advanced) but the response was lost → ambiguous.
    // The flag is off during register so the domain is created, then on for the renew.
    let ambiguousAfterCommit = false;
    const fake = new FakeRegistrarAdapter({ failAfterCommit: () => ambiguousAfterCommit });
    ctx = await setup(fake);
    const { operation } = await ctx.service.register({ ...base, idempotencyKey: 'key-rn-2', domainName: 'renew-applied.com' });
    const domainId = operation.domainId!;
    const before = await ctx.service.getDomain('t1', domainId);
    ambiguousAfterCommit = true;

    const { operation: renewOp } = await ctx.service.renewDomain({
      tenantId: 't1',
      domainId,
      idempotencyKey: 'op-rn-applied',
      years: 1,
      expectedPriceMinor: 1299,
      currency: 'USD',
    });
    expect(renewOp.state).toBe('UNKNOWN_OUTCOME');

    const resolved = await ctx.service.reconcile('t1', renewOp.operationId);
    expect(resolved.state).toBe('CONFIRMED');
    const after = await ctx.service.getDomain('t1', domainId);
    expect(new Date(after.expiresAt!).getTime()).toBeGreaterThan(new Date(before.expiresAt!).getTime());
  });

  it('reconciles linked order from UNKNOWN_OUTCOME to CONFIRMED without duplicating registration', async () => {
    const fake = new FakeRegistrarAdapter({ failAfterCommit: () => true });
    ctx = await setup(fake);
    const quote = await ctx.service.createQuote({
      tenantId: 't1',
      userId: 'usr-1',
      domainName: 'uncertain-order.com',
      operation: 'REGISTER',
      years: 1,
    });
    const { order, operation } = await ctx.service.createOrderFromQuote({
      tenantId: 't1',
      userId: 'usr-1',
      idempotencyKey: 'ord-unk-1',
      quoteId: quote.quoteId,
      acceptedTerms: true,
      autoRenew: false,
    });
    expect(order.paymentState).toBe('AUTHORIZED');
    expect(order.fulfillmentState).toBe('UNKNOWN');

    await ctx.service.reconcile('t1', operation!.operationId);
    const updatedOrder = await ctx.service.getOrder('t1', order.orderId);
    expect(updatedOrder.paymentState).toBe('CAPTURED');
    expect(updatedOrder.fulfillmentState).toBe('CONFIRMED');
    expect(fake.registerCalls).toBe(1);
  });
});
