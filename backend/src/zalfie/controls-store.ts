// Storage for Zalfie admin controls: settings, abuse flags, blocks, second-approver requests and chargebacks.
// Memory and Postgres implementations behave the same; the contract is tested on both.
import { randomUUID } from 'node:crypto';

export type FlagKind = 'trial_ip_rate' | 'trial_budget' | 'job_cost' | 'trial_spend' | 'blocked_attempt' | 'dispute';
export type FlagStatus = 'open' | 'reviewed' | 'dismissed';
export interface ZalfieFlag {
  flagId: string;
  kind: FlagKind;
  subject: string;
  dedupeKey: string;
  detail: Record<string, unknown>;
  status: FlagStatus;
  createdAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
}

export type BlockKind = 'ip_hash' | 'domain';
export interface ZalfieBlock {
  blockId: string;
  kind: BlockKind;
  value: string;
  reason: string;
  createdBy: string;
  createdAt: string;
}

export type RequestKind = 'plan' | 'credit_cost';
export type RequestStatus = 'pending' | 'approved' | 'rejected';
export interface ZalfieChangeRequest {
  requestId: string;
  kind: RequestKind;
  summary: string;
  payload: Record<string, unknown>;
  requestedBy: string;
  requestedAt: string;
  status: RequestStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
}

export interface ZalfieDispute {
  disputeId: string;
  chargeId: string;
  tenantId: string;
  amountMinor: number;
  currency: string;
  reason: string | null;
  status: string;
  evidenceDueBy: string | null;
  outcome: 'won' | 'lost' | null;
  openedAt: string;
  updatedAt: string;
  closedAt: string | null;
}

export interface ZalfieControlsStore {
  getSetting<T>(key: string): Promise<T | null>;
  setSetting(key: string, value: unknown, by: string): Promise<void>;

  /** Record something to look at. If the same kind and key was already recorded, nothing changes and `created` is false. */
  addFlag(input: { kind: FlagKind; subject: string; dedupeKey: string; detail: Record<string, unknown> }): Promise<{ flag: ZalfieFlag; created: boolean }>;
  listFlags(status: FlagStatus | undefined, limit: number): Promise<ZalfieFlag[]>;
  reviewFlag(flagId: string, status: 'reviewed' | 'dismissed', by: string): Promise<ZalfieFlag | null>;

  /** Add a block. Adding one that exists returns it (created false). */
  addBlock(input: { kind: BlockKind; value: string; reason: string; createdBy: string }): Promise<{ block: ZalfieBlock; created: boolean }>;
  removeBlock(blockId: string): Promise<boolean>;
  listBlocks(): Promise<ZalfieBlock[]>;
  findBlock(kind: BlockKind, value: string): Promise<ZalfieBlock | null>;

  createRequest(input: { kind: RequestKind; summary: string; payload: Record<string, unknown>; requestedBy: string }): Promise<ZalfieChangeRequest>;
  getRequest(requestId: string): Promise<ZalfieChangeRequest | null>;
  listRequests(status: RequestStatus | undefined, limit: number): Promise<ZalfieChangeRequest[]>;
  /** Decide a request only if it is still pending. Returns null if someone else decided first. Refuses the requester deciding it. */
  decideRequest(requestId: string, status: Exclude<RequestStatus, 'pending'>, by: string, note: string | null): Promise<ZalfieChangeRequest | null>;

  upsertDispute(input: Omit<ZalfieDispute, 'openedAt' | 'updatedAt' | 'closedAt'> & { closedAt?: string | null }): Promise<ZalfieDispute>;
  getDispute(disputeId: string): Promise<ZalfieDispute | null>;
  listDisputes(limit: number): Promise<ZalfieDispute[]>;
}

const clone = <T>(v: T): T => structuredClone(v);

export class MemoryZalfieControlsStore implements ZalfieControlsStore {
  private settings = new Map<string, unknown>();
  private flags = new Map<string, ZalfieFlag>();
  private blocks = new Map<string, ZalfieBlock>();
  private requests = new Map<string, ZalfieChangeRequest>();
  private disputes = new Map<string, ZalfieDispute>();
  constructor(private readonly now: () => Date = () => new Date()) {}

  async getSetting<T>(key: string): Promise<T | null> {
    return this.settings.has(key) ? (clone(this.settings.get(key)) as T) : null;
  }
  async setSetting(key: string, value: unknown): Promise<void> {
    this.settings.set(key, clone(value));
  }

  async addFlag(i: { kind: FlagKind; subject: string; dedupeKey: string; detail: Record<string, unknown> }) {
    const dup = [...this.flags.values()].find((f) => f.kind === i.kind && f.dedupeKey === i.dedupeKey);
    if (dup) return { flag: clone(dup), created: false };
    const flag: ZalfieFlag = {
      flagId: randomUUID(), ...clone(i), status: 'open', createdAt: this.now().toISOString(), reviewedBy: null, reviewedAt: null,
    };
    this.flags.set(flag.flagId, flag);
    return { flag: clone(flag), created: true };
  }
  async listFlags(status: FlagStatus | undefined, limit: number) {
    return [...this.flags.values()]
      .filter((f) => !status || f.status === status)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map(clone);
  }
  async reviewFlag(flagId: string, status: 'reviewed' | 'dismissed', by: string) {
    const f = this.flags.get(flagId);
    if (!f) return null;
    f.status = status;
    f.reviewedBy = by;
    f.reviewedAt = this.now().toISOString();
    return clone(f);
  }

  async addBlock(i: { kind: BlockKind; value: string; reason: string; createdBy: string }) {
    const dup = [...this.blocks.values()].find((b) => b.kind === i.kind && b.value === i.value);
    if (dup) return { block: clone(dup), created: false };
    const block: ZalfieBlock = { blockId: randomUUID(), ...i, createdAt: this.now().toISOString() };
    this.blocks.set(block.blockId, block);
    return { block: clone(block), created: true };
  }
  async removeBlock(blockId: string) {
    return this.blocks.delete(blockId);
  }
  async listBlocks() {
    return [...this.blocks.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(clone);
  }
  async findBlock(kind: BlockKind, value: string) {
    const b = [...this.blocks.values()].find((x) => x.kind === kind && x.value === value);
    return b ? clone(b) : null;
  }

  async createRequest(i: { kind: RequestKind; summary: string; payload: Record<string, unknown>; requestedBy: string }) {
    const r: ZalfieChangeRequest = {
      requestId: randomUUID(), ...clone(i), requestedAt: this.now().toISOString(), status: 'pending', decidedBy: null, decidedAt: null, decisionNote: null,
    };
    this.requests.set(r.requestId, r);
    return clone(r);
  }
  async getRequest(id: string) {
    const r = this.requests.get(id);
    return r ? clone(r) : null;
  }
  async listRequests(status: RequestStatus | undefined, limit: number) {
    return [...this.requests.values()]
      .filter((r) => !status || r.status === status)
      .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt))
      .slice(0, limit)
      .map(clone);
  }
  async decideRequest(id: string, status: Exclude<RequestStatus, 'pending'>, by: string, note: string | null) {
    const r = this.requests.get(id);
    if (!r || r.status !== 'pending') return null;
    if (status === 'approved' && r.requestedBy === by) throw new Error('A change cannot be approved by the person who asked for it');
    r.status = status;
    r.decidedBy = by;
    r.decidedAt = this.now().toISOString();
    r.decisionNote = note;
    return clone(r);
  }

  async upsertDispute(i: Omit<ZalfieDispute, 'openedAt' | 'updatedAt' | 'closedAt'> & { closedAt?: string | null }) {
    const now = this.now().toISOString();
    const existing = this.disputes.get(i.disputeId);
    const d: ZalfieDispute = {
      ...clone(i), closedAt: i.closedAt ?? existing?.closedAt ?? null, openedAt: existing?.openedAt ?? now, updatedAt: now,
    };
    this.disputes.set(d.disputeId, d);
    return clone(d);
  }
  async getDispute(id: string) {
    const d = this.disputes.get(id);
    return d ? clone(d) : null;
  }
  async listDisputes(limit: number) {
    return [...this.disputes.values()].sort((a, b) => b.openedAt.localeCompare(a.openedAt)).slice(0, limit).map(clone);
  }
}
