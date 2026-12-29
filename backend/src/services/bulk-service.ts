import {
  BULK_SEARCH_MAX,
  CreateDnsRecordSchema,
  MAX_CHECKOUT_ITEMS,
  UpdateNameserversSchema,
  type AuthUser,
  type BulkDnsRequest,
  type BulkJobDto,
  type BulkJobItemDto,
  type OrderDto,
} from '@zoiko/shared';
import type { Store } from '../store/types.js';
import type { DomainDnsService } from './domain-dns-service.js';
import type { DomainService } from './domain-service.js';
import { ProblemError } from './errors.js';

type NewItem = Omit<BulkJobItemDto, 'seq'>;

const AVAILABILITY_CHUNK = 50;

const blank = (subject: string, status: NewItem['status'], detail: string): NewItem => ({
  subject,
  status,
  detail,
  quoteId: null,
  orderId: null,
  amountMinor: null,
  currency: null,
});

function problemMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Unexpected error';
}

/** Split pasted text-ish input into clean lowercase names (keeps order, drops blanks). */
/** Limits apply to names after splitting: one line may hold many comma-separated names. */
function assertWithinLimit(count: number, max: number): void {
  if (count > max) throw new ProblemError(422, 'TOO_MANY_DOMAINS', `Up to ${max} domain names at a time (you entered ${count})`);
}

export function cleanBulkNames(raw: string[]): string[] {
  return raw
    .flatMap((line) => line.split(/[\s,;]+/))
    .map((n) =>
      n
        .trim()
        .toLowerCase()
        .replace(/^[a-z]+:\/\//, '')
        .replace(/^www\./, '')
        .replace(/\/.*$/, '')
        .replace(/\.$/, ''),
    )
    .filter(Boolean);
}

/**
 * Bulk tools. Every bulk action is recorded as a job with one line per domain, and each
 * domain still goes through the same single-domain code paths (quotes, orders, payments,
 * DNS history and activity logs), so records stay identical to doing it one at a time.
 */
export class BulkService {
  constructor(
    private readonly store: Store,
    private readonly domains: DomainService,
    private readonly dns?: DomainDnsService,
  ) {}

  // ------------------------------------------------------------------ search

  async search(actor: AuthUser, rawNames: string[]): Promise<BulkJobDto> {
    const lines = cleanBulkNames(rawNames);
    if (lines.length === 0) throw new ProblemError(422, 'NO_DOMAINS', 'Enter at least one domain name');
    assertWithinLimit(lines.length, BULK_SEARCH_MAX);
    const items: NewItem[] = [];
    const valid: Array<{ index: number; aLabel: string }> = [];
    const seen = new Set<string>();
    for (const line of lines) {
      if (!line.includes('.')) {
        items.push(blank(line, 'FAILED', 'Add the extension, e.g. ' + line + '.com'));
        continue;
      }
      let aLabel: string;
      try {
        aLabel = this.domains.normalizeDomainName(line).aLabel;
      } catch (err) {
        items.push(blank(line, 'FAILED', problemMessage(err)));
        continue;
      }
      if (seen.has(aLabel)) {
        items.push(blank(line, 'SKIPPED', 'Duplicate of an earlier line'));
        continue;
      }
      seen.add(aLabel);
      valid.push({ index: items.length, aLabel });
      items.push(blank(line, 'PENDING', 'Checking'));
    }

    for (let i = 0; i < valid.length; i += AVAILABILITY_CHUNK) {
      const chunk = valid.slice(i, i + AVAILABILITY_CHUNK);
      try {
        const results = await this.domains.checkAvailability(chunk.map((c) => c.aLabel));
        for (const c of chunk) {
          const r = results.find((x) => x.domainName === c.aLabel);
          const item = items[c.index]!;
          item.subject = r?.displayName ?? c.aLabel;
          if (!r || r.checkFailed) {
            Object.assign(item, { status: 'FAILED', detail: 'Registry did not answer. Try again later.' });
          } else if (r.available && r.purchasePrice) {
            Object.assign(item, {
              status: 'SUCCEEDED',
              detail: r.premium ? 'Available (premium price)' : 'Available',
              amountMinor: r.purchasePrice.amountMinor,
              currency: r.purchasePrice.currency,
            });
          } else if (r.available) {
            Object.assign(item, { status: 'FAILED', detail: 'Available but no price for this extension' });
          } else {
            Object.assign(item, { status: 'SUCCEEDED', detail: 'Taken' });
          }
        }
      } catch (err) {
        for (const c of chunk) Object.assign(items[c.index]!, { status: 'FAILED', detail: problemMessage(err) });
      }
    }

    const available = items.filter((i) => i.detail.startsWith('Available') && i.status === 'SUCCEEDED').length;
    return this.store.createBulkJob({
      tenantId: actor.tenantId,
      userId: actor.userId,
      actorEmail: actor.email,
      kind: 'SEARCH',
      summary: `Checked ${seen.size} domain${seen.size === 1 ? '' : 's'}: ${available} available`,
      items,
    });
  }

  // ------------------------------------------------------------------ quotes (register / transfer)

  /** Price many domains at once. Lines that cannot be bought are recorded with the reason. */
  async quote(
    actor: AuthUser,
    input: { operation: 'REGISTER' | 'TRANSFER'; years: number; domainNames: string[] },
  ): Promise<BulkJobDto> {
    const lines = cleanBulkNames(input.domainNames);
    if (lines.length === 0) throw new ProblemError(422, 'NO_DOMAINS', 'Enter at least one domain name');
    assertWithinLimit(lines.length, MAX_CHECKOUT_ITEMS);
    const items: NewItem[] = [];
    const seen = new Set<string>();
    for (const line of lines) {
      let key = line;
      try {
        key = this.domains.normalizeDomainName(line).aLabel;
      } catch {
        /* createQuote reports the problem below */
      }
      if (seen.has(key)) {
        items.push(blank(line, 'SKIPPED', 'Duplicate of an earlier line'));
        continue;
      }
      seen.add(key);
      try {
        const q = await this.domains.createQuote({
          tenantId: actor.tenantId,
          userId: actor.userId,
          domainName: line,
          operation: input.operation,
          years: input.operation === 'TRANSFER' ? 1 : input.years,
        });
        items.push({
          subject: q.displayName,
          status: 'PENDING',
          detail: 'Priced - awaiting checkout',
          quoteId: q.quoteId,
          orderId: null,
          amountMinor: q.totalMinor,
          currency: q.currency,
        });
      } catch (err) {
        items.push(blank(line, 'FAILED', problemMessage(err)));
      }
    }
    const priced = items.filter((i) => i.quoteId).length;
    const verb = input.operation === 'TRANSFER' ? 'Transfer' : 'Register';
    return this.store.createBulkJob({
      tenantId: actor.tenantId,
      userId: actor.userId,
      actorEmail: actor.email,
      kind: input.operation,
      summary: `${verb} ${priced} of ${items.length} domain${items.length === 1 ? '' : 's'}${input.operation === 'REGISTER' ? ` for ${input.years} year${input.years === 1 ? '' : 's'}` : ''}`,
      items,
    });
  }

  /** After a checkout, write each order's outcome onto the bulk job's lines. */
  async recordCheckout(tenantId: string, jobId: string, orders: OrderDto[], quoteIds: string[]): Promise<void> {
    const job = await this.store.getBulkJob(tenantId, jobId);
    if (!job?.items) return;
    const updates = job.items
      .filter((i) => i.quoteId && quoteIds.includes(i.quoteId))
      .map((i) => {
        const order = orders.find((o) => o.quoteId === i.quoteId);
        if (!order) return { seq: i.seq, status: 'FAILED' as const, detail: 'Not processed at checkout' };
        return { seq: i.seq, orderId: order.orderId, ...describeOrder(order, job.kind) };
      });
    await this.store.updateBulkJobItems(tenantId, jobId, updates);
  }

  /**
   * A job with its lines. Lines tied to an order are refreshed from the order's current
   * state (e.g. a transfer that completed days later), and the change is saved.
   */
  async getJob(tenantId: string, jobId: string): Promise<BulkJobDto> {
    const job = await this.store.getBulkJob(tenantId, jobId);
    if (!job) throw new ProblemError(404, 'BULK_JOB_NOT_FOUND', 'Bulk job not found');
    const updates: Array<{ seq: number; status: NewItem['status']; detail: string }> = [];
    // Lines still awaiting checkout (priced, no order) whose domain is now in the account — e.g. it
    // was transferred/registered by another path — would otherwise sit "in progress" forever. Resolve
    // them so the job completes. Only fetch the account's domains if there is such a line.
    const hasAwaitingCheckout = (job.items ?? []).some((i) => i.status === 'PENDING' && !i.orderId);
    const ownedAlabels = hasAwaitingCheckout
      ? new Set((await this.store.listDomains(tenantId)).map((d) => d.nameALabel))
      : new Set<string>();
    for (const item of job.items ?? []) {
      if (item.status === 'FAILED') continue;
      if (!item.orderId) {
        // Awaiting checkout: mark as skipped if the domain is already in the account.
        if (item.status !== 'PENDING') continue;
        let aLabel = item.subject;
        try {
          aLabel = this.domains.normalizeDomainName(item.subject).aLabel;
        } catch {
          /* leave as-is; a malformed subject simply won't match */
        }
        if (ownedAlabels.has(aLabel)) {
          updates.push({ seq: item.seq, status: 'SKIPPED', detail: 'Already in your account' });
        }
        continue;
      }
      const order = await this.store.getOrder(tenantId, item.orderId);
      if (!order) continue;
      const now = describeOrder(order, job.kind);
      if (now.status !== item.status || now.detail !== item.detail) updates.push({ seq: item.seq, ...now });
    }
    if (updates.length === 0) return job;
    await this.store.updateBulkJobItems(tenantId, jobId, updates);
    return (await this.store.getBulkJob(tenantId, jobId))!;
  }

  listJobs(tenantId: string): Promise<BulkJobDto[]> {
    return this.store.listBulkJobs(tenantId, 50);
  }

  // ------------------------------------------------------------------ DNS

  async dnsChange(actor: AuthUser, req: BulkDnsRequest): Promise<BulkJobDto> {
    if (!this.dns) throw new ProblemError(503, 'DNS_UNAVAILABLE', 'DNS management is not configured');
    const dns = this.dns;

    // Validate everything up front so a typo never half-applies across domains.
    let summary: string;
    let records: ReturnType<typeof CreateDnsRecordSchema.parse>[] = [];
    let nameservers: ReturnType<typeof UpdateNameserversSchema.parse> | null = null;
    if (req.action === 'ADD_RECORDS') {
      records = req.records.map((r, idx) => {
        const parsed = CreateDnsRecordSchema.safeParse(r);
        if (!parsed.success) {
          throw new ProblemError(422, 'INVALID_DNS_RECORD', `Record ${idx + 1}: ${parsed.error.issues[0]?.message ?? 'invalid'}`);
        }
        return parsed.data;
      });
      summary = `Add ${records.length} DNS record${records.length === 1 ? '' : 's'} (${records.map((r) => `${r.type} ${r.name}`).join(', ')})`;
    } else if (req.action === 'REMOVE_RECORDS') {
      summary = `Remove DNS records (${req.matches.map((m) => `${m.type} ${m.name}${m.value ? ` = ${m.value}` : ''}`).join(', ')})`;
    } else {
      const parsed = UpdateNameserversSchema.safeParse({ mode: req.mode, nameservers: req.mode === 'CUSTOM' ? req.nameservers : undefined });
      if (!parsed.success) throw new ProblemError(422, 'INVALID_NAMESERVERS', parsed.error.issues[0]?.message ?? 'Invalid nameservers');
      nameservers = parsed.data;
      summary = req.mode === 'ZOIKO_DEFAULT' ? 'Switch to Zoiko nameservers' : `Set nameservers to ${(parsed.data.nameservers ?? []).join(', ')}`;
    }

    const owned = new Map((await this.store.listDomains(actor.tenantId)).map((d) => [d.domainId, d]));
    const ids = [...new Set(req.domainIds)];
    const items: NewItem[] = [];
    for (const id of ids) {
      const domain = owned.get(id);
      if (!domain) {
        items.push(blank(id, 'FAILED', 'Domain not found in your account'));
        continue;
      }
      const subject = domain.nameULabel;
      if (domain.lifecycleState !== 'ACTIVE') {
        items.push(blank(subject, 'FAILED', `Domain is ${domain.lifecycleState.toLowerCase()}`));
        continue;
      }
      try {
        if (req.action === 'ADD_RECORDS') {
          const existing = await this.store.listDnsRecords(actor.tenantId, id);
          let added = 0;
          let present = 0;
          const errors: string[] = [];
          for (const r of records) {
            const name = r.name.toLowerCase();
            const dup = existing.some(
              (e) => e.type === r.type && e.name === name && e.value === r.value && (e.priority ?? null) === (r.priority ?? null),
            );
            if (dup) {
              present++;
              continue;
            }
            try {
              await dns.createDnsRecord(actor, id, r);
              added++;
            } catch (err) {
              errors.push(`${r.type} ${r.name}: ${problemMessage(err)}`);
            }
          }
          const parts = [added ? `Added ${added}` : '', present ? `${present} already present` : '', ...errors].filter(Boolean);
          items.push(blank(subject, errors.length ? 'FAILED' : added ? 'SUCCEEDED' : 'SKIPPED', parts.join('; ')));
        } else if (req.action === 'REMOVE_RECORDS') {
          const existing = await this.store.listDnsRecords(actor.tenantId, id);
          const targets = existing.filter((e) =>
            req.matches.some(
              (m) => e.type === m.type && e.name === m.name.toLowerCase() && (!m.value || e.value === m.value),
            ),
          );
          let removed = 0;
          const errors: string[] = [];
          for (const t of targets) {
            try {
              await dns.deleteDnsRecord(actor, id, t.recordId);
              removed++;
            } catch (err) {
              errors.push(`${t.type} ${t.name}: ${problemMessage(err)}`);
            }
          }
          items.push(
            blank(
              subject,
              errors.length ? 'FAILED' : removed ? 'SUCCEEDED' : 'SKIPPED',
              [removed ? `Removed ${removed}` : targets.length ? '' : 'No matching records', ...errors].filter(Boolean).join('; '),
            ),
          );
        } else {
          const want = nameservers!.mode === 'ZOIKO_DEFAULT' ? null : (nameservers!.nameservers ?? []).join(',');
          const have = (domain.nameservers ?? []).join(',');
          if (want !== null && want === have) {
            items.push(blank(subject, 'SKIPPED', 'Already using these nameservers'));
          } else {
            const updated = await dns.updateNameservers(actor, id, nameservers!);
            items.push(blank(subject, 'SUCCEEDED', `Nameservers: ${(updated.nameservers ?? []).join(', ')}`));
          }
        }
      } catch (err) {
        items.push(blank(subject, 'FAILED', problemMessage(err)));
      }
    }

    return this.store.createBulkJob({
      tenantId: actor.tenantId,
      userId: actor.userId,
      actorEmail: actor.email,
      kind: 'DNS',
      summary: `${summary} on ${ids.length} domain${ids.length === 1 ? '' : 's'}`,
      items,
    });
  }
}

function describeOrder(order: OrderDto, kind: BulkJobDto['kind']): { status: NewItem['status']; detail: string } {
  const transfer = kind === 'TRANSFER' || order.orderType === 'TRANSFER';
  if (order.paymentState === 'REFUNDED') {
    return { status: 'FAILED', detail: transfer ? 'Transfer failed - refunded' : 'Refunded' };
  }
  if (order.fulfillmentState === 'CONFIRMED') {
    return { status: 'SUCCEEDED', detail: transfer ? 'Transferred in' : 'Registered' };
  }
  if (order.fulfillmentState === 'FAILED') {
    return { status: 'FAILED', detail: transfer ? 'Transfer refused - not charged' : 'Registration failed - not charged' };
  }
  return {
    status: 'PENDING',
    detail: transfer
      ? 'Transfer requested - waiting for the current registrar'
      : 'Being confirmed by the registry',
  };
}
