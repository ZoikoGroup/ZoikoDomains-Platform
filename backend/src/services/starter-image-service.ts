import type { AuthUser, StarterPageContent } from '@zoiko/shared';
import type { Store } from '../store/types.js';
import {
  buildImagePrompt,
  cleanImageIdea,
  drawOne,
  fillAiImages,
  planCount,
  type DrawnImage,
  type ImageDrawer,
  type ImageSlot,
} from './starter-ai-images.js';

export interface ImageLimits {
  /** Pictures one customer can have drawn per UTC day. 0 turns AI pictures off. */
  dailyLimit: number;
  /** The same monthly spending cap as AI text; at the cap nobody gets new pictures. */
  monthlyCapUsd: number;
  /** Estimated cost of one picture, in US dollars. */
  costPerImageUsd: number;
  /** Pictures drawn at the same time for one request. */
  parallel?: number;
}

export type ImageStop = 'NOT_CONFIGURED' | 'DAILY_LIMIT' | 'MONTHLY_CAP' | 'BAD_IDEA' | 'FAILED';

export interface DrawResult {
  images: DrawnImage[];
  stop?: ImageStop;
  used: number;
  dailyLimit: number;
}

export interface FillResult {
  content: StarterPageContent;
  made: number;
  failed: number;
  stop?: ImageStop;
  used: number;
  dailyLimit: number;
}

export const STOP_MESSAGES: Record<ImageStop, string> = {
  NOT_CONFIGURED: 'Picture drawing is not switched on yet, so nothing was changed. You can upload your own pictures meanwhile.',
  DAILY_LIMIT: 'You have used today\'s picture allowance. It comes back tomorrow, and you can upload your own pictures any time.',
  MONTHLY_CAP: 'Picture drawing is paused for now, so nothing was changed. You can upload your own pictures meanwhile.',
  BAD_IDEA: 'I could not use that description for a picture. Try describing what you would like to see, for example "a sunny bakery counter with fresh bread".',
  FAILED: 'I could not draw that picture just now, so nothing on your page was changed. Please try again in a moment.',
};

const today = (now: Date) => now.toISOString().slice(0, 10);

/** Draws pictures for a customer's website: checks their daily allowance and the monthly cap, draws, and records the cost. */
export class StarterImageService {
  constructor(
    private readonly store: Store,
    private readonly drawer: ImageDrawer | null,
    readonly limits: ImageLimits,
    private readonly now: () => Date = () => new Date(),
    private readonly log: (m: string) => void = () => undefined,
  ) {}

  get enabled(): boolean {
    return this.drawer !== null && this.limits.dailyLimit > 0;
  }

  async status(actor: AuthUser): Promise<{ used: number; dailyLimit: number; enabled: boolean }> {
    return { used: await this.store.getWebsiteAiImagesUsed(actor.tenantId, today(this.now())), dailyLimit: this.limits.dailyLimit, enabled: this.enabled };
  }

  private async admit(actor: AuthUser, count: number): Promise<{ stop?: ImageStop; used: number }> {
    const day = today(this.now());
    if (!this.enabled) return { stop: 'NOT_CONFIGURED', used: await this.store.getWebsiteAiImagesUsed(actor.tenantId, day) };
    const spend = await this.store.websiteAiMonthSpendMicros(day.slice(0, 7));
    if (spend >= this.limits.monthlyCapUsd * 1_000_000) return { stop: 'MONTHLY_CAP', used: await this.store.getWebsiteAiImagesUsed(actor.tenantId, day) };
    const r = await this.store.reserveWebsiteAiImages(actor.tenantId, day, count, this.limits.dailyLimit);
    return r.ok ? { used: r.used } : { stop: 'DAILY_LIMIT', used: r.used };
  }

  private async settle(actor: AuthUser, reserved: number, made: number): Promise<number> {
    const day = today(this.now());
    if (reserved > made) await this.store.releaseWebsiteAiImages(actor.tenantId, day, reserved - made);
    if (made > 0) await this.store.addWebsiteAiCost(actor.tenantId, day, Math.round(made * this.limits.costPerImageUsd * 1_000_000));
    return this.store.getWebsiteAiImagesUsed(actor.tenantId, day);
  }

  /** Draws `count` pictures for one slot, from the customer's own idea when they gave one. Does not save anything. */
  async draw(
    actor: AuthUser,
    content: StarterPageContent,
    req: { slot: ImageSlot; idea?: unknown; count?: number; subject?: string },
  ): Promise<DrawResult> {
    const count = Math.max(1, Math.min(req.slot === 'gallery' ? 4 : 1, Math.floor(req.count ?? 1)));
    const rawIdea = typeof req.idea === 'string' ? req.idea.trim() : '';
    const idea = cleanImageIdea(rawIdea);
    if (rawIdea && !idea) {
      return { images: [], stop: 'BAD_IDEA', used: (await this.status(actor)).used, dailyLimit: this.limits.dailyLimit };
    }
    const admit = await this.admit(actor, count);
    if (admit.stop) return { images: [], stop: admit.stop, used: admit.used, dailyLimit: this.limits.dailyLimit };
    let made = 0;
    const images: DrawnImage[] = [];
    try {
      const jobs = Array.from({ length: count }, (_, i) =>
        drawOne(this.drawer!, content, { slot: req.slot, idea, ...(req.subject ? { subject: req.subject } : {}), index: i, total: count }),
      );
      const settled = await Promise.all(jobs.map((j) => j.catch(() => null)));
      for (const img of settled) if (img) images.push(img);
      made = images.length;
    } finally {
      const used = await this.settle(actor, count, made);
      void used;
    }
    const used = await this.store.getWebsiteAiImagesUsed(actor.tenantId, today(this.now()));
    return { images, ...(made === 0 ? { stop: 'FAILED' as const } : {}), used, dailyLimit: this.limits.dailyLimit };
  }

  /** Fills the empty picture slots across the whole site (home page and other pages), up to `max` pictures. Does not save. */
  async fill(
    actor: AuthUser,
    content: StarterPageContent,
    req: { scope: Set<ImageSlot>; idea?: unknown; max?: number },
  ): Promise<FillResult> {
    const rawIdea = typeof req.idea === 'string' ? req.idea.trim() : '';
    const idea = cleanImageIdea(rawIdea);
    const max = Math.max(1, Math.min(12, req.max ?? 8));
    const status = await this.status(actor);
    if (rawIdea && !idea) return { content, made: 0, failed: 0, stop: 'BAD_IDEA', used: status.used, dailyLimit: status.dailyLimit };
    const want = planCount(content, req.scope, max);
    if (want === 0) return { content, made: 0, failed: 0, used: status.used, dailyLimit: status.dailyLimit };
    // Take what the allowance still holds, so a nearly-used day still fills the most important slots.
    const room = Math.max(0, this.limits.dailyLimit - status.used);
    const count = Math.min(want, room);
    if (this.enabled && count === 0) return { content, made: 0, failed: 0, stop: 'DAILY_LIMIT', used: status.used, dailyLimit: status.dailyLimit };
    const admit = await this.admit(actor, Math.max(1, count));
    if (admit.stop) return { content, made: 0, failed: 0, stop: admit.stop, used: admit.used, dailyLimit: status.dailyLimit };
    let result = { content, made: 0, failed: 0 };
    try {
      result = await fillAiImages(content, this.drawer!, { scope: req.scope, max: count, idea, ...(this.limits.parallel ? { parallel: this.limits.parallel } : {}) });
    } finally {
      await this.settle(actor, count, result.made);
    }
    const used = await this.store.getWebsiteAiImagesUsed(actor.tenantId, today(this.now()));
    return { ...result, ...(result.made === 0 ? { stop: 'FAILED' as const } : {}), used, dailyLimit: status.dailyLimit };
  }

  /** The prompt that would be sent, for tests and support. */
  previewPrompt(content: StarterPageContent, slot: ImageSlot, idea?: string): string {
    return buildImagePrompt(content, { slot, idea: cleanImageIdea(idea) }).prompt;
  }
}
