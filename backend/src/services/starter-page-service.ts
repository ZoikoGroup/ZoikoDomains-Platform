import {
  StarterPageContentSchema,
  STARTER_PAGE_EXPIRED_KEEP_DAYS,
  STARTER_PAGE_LAUNCH_CATEGORIES,
  STARTER_RULES_VERSION,
  starterSampleBlocks,
  starterBrokenLinks,
  starterSubPageContent,
  type AuthUser,
  type SiteConnectionDto,
  type StarterPageContent,
  type StarterPageDto,
} from '@zoiko/shared';
import type { DomainRecord, StarterPageRecord, StarterProjectRow, Store } from '../store/types.js';
import { ProblemError } from './errors.js';
import { checkStarterContent, checkText, policyMessage, type PolicyViolation } from './starter-page-policy.js';
import type { ForwardingService, PublishedSiteProvider } from './forwarding-service.js';

/** Turns saved page content into the HTML visitors receive. */
export type RenderStarterPage = (content: StarterPageContent, domainName: string) => string;

/**
 * What the public server serves: only the PUBLISHED copy, never the draft. Pass the result as
 * `publishedSite` when building the ForwardingService.
 */
export function makePublishedSiteProvider(
  store: Store,
  render: RenderStarterPage,
  /** Optional plan check: return false when the site's plan is not active, and visitors see the neutral page. */
  isSiteLive?: (domain: DomainRecord) => Promise<boolean>,
): PublishedSiteProvider {
  return async (domain: DomainRecord) => {
    const page = await store.getStarterPageByDomain(domain.domainId);
    if (!page?.published) return null;
    if (page.suspendedAt) return { blocked: true }; // suspended: shown as the neutral page, not as nothing
    if (isSiteLive && !(await isSiteLive(domain))) return { blocked: true }; // plan ended: offline, not deleted
    const extra = page.published.pages ?? [];
    if (extra.length === 0) return { html: render(page.published, domain.nameULabel) };
    const pages: Record<string, string> = {};
    for (const p of extra) pages[p.path] = render(starterSubPageContent(page.published, p), domain.nameULabel);
    return { html: render(page.published, domain.nameULabel), pages };
  };
}

/** JSON with sorted keys, so two copies of the same content compare equal whatever the key order. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Most projects one account can keep. A generous safety net; the real limit is set later. */
const MAX_PROJECTS = 200;

export function toStarterPageDto(page: StarterPageRecord): StarterPageDto {
  return {
    projectId: page.projectId,
    domainId: page.domainId,
    status: page.published ? 'PUBLISHED' : 'DRAFT',
    draft: page.draft,
    published: page.published,
    hasUnpublishedChanges: page.published ? stableJson(page.draft) !== stableJson(page.published) : true,
    publishedAt: page.publishedAt,
    draftUpdatedAt: page.draftUpdatedAt,
    suspended: Boolean(page.suspendedAt),
    draftVersion: page.draftVersion,
    hasPreviousVersion: page.previousPublished !== null,
    previousPublishedAt: page.previousPublishedAt,
    rulesAccepted: page.rulesVersion === STARTER_RULES_VERSION,
  };
}

/**
 * The starter website of a domain. Every edit (form or chat) is saved to the draft only; the
 * live page changes only in `publish`, `unpublish` and `remove`.
 */
export class StarterPageService {
  constructor(
    private readonly store: Store,
    private readonly forwarding: ForwardingService,
  ) {}

  async get(tenantId: string, projectId: string): Promise<StarterPageDto | null> {
    const { page } = await this.resolve(tenantId, projectId);
    return page ? toStarterPageDto(page) : null;
  }

  /** Every project of the account, drafts without a domain included. */
  async list(tenantId: string): Promise<StarterProjectRow[]> {
    return this.store.listStarterProjects(tenantId);
  }

  /**
   * Screen what the customer typed (description, chat instruction) before anything is generated
   * from it. Throws CONTENT_NOT_ALLOWED; call it first, so nothing is spent on a refused request.
   */
  async screenRequest(tenantId: string, projectId: string, texts: Array<string | null | undefined>): Promise<void> {
    const { domain } = await this.resolve(tenantId, projectId);
    const result = checkText(texts, domain?.nameULabel);
    if (!result.ok) throw refused(result.violation!);
  }

  /** True when the project is on a domain of the account (an older site), so plans and credits can apply. */
  async attachedDomainId(tenantId: string, projectId: string): Promise<string | null> {
    const { domain } = await this.resolve(tenantId, projectId);
    return domain?.domainId ?? null;
  }

  /**
   * Save the draft. Pass `expectedVersion` (the `draftVersion` the editor loaded) to refuse a save made
   * from an out-of-date screen: 409 DRAFT_CHANGED, and nothing is overwritten.
   * A project id that does not exist yet starts a new draft with no domain.
   */
  async saveDraft(actor: AuthUser, projectId: string, input: unknown, expectedVersion?: number): Promise<StarterPageDto> {
    const { page: existing, domain } = await this.resolve(actor.tenantId, projectId);
    const parsed = StarterPageContentSchema.safeParse(input);
    if (!parsed.success) {
      throw new ProblemError(422, 'INVALID_PAGE', parsed.error.issues[0]?.message ?? 'Check the page details', {
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    if (!STARTER_PAGE_LAUNCH_CATEGORIES.includes(parsed.data.category)) {
      throw new ProblemError(422, 'CATEGORY_NOT_AVAILABLE', 'That website type is not available yet. Please choose another.');
    }
    const verdict = checkStarterContent(parsed.data, domain?.nameULabel);
    if (!verdict.ok) throw refused(verdict.violation!);
    if (!existing && !domain && (await this.store.listStarterProjects(actor.tenantId)).length >= MAX_PROJECTS) {
      throw new ProblemError(409, 'PROJECT_LIMIT', 'You have reached the number of projects allowed. Delete one you no longer need to start another.');
    }
    const saved = await this.store.saveStarterDraft(actor.tenantId, projectId, parsed.data, expectedVersion);
    if (saved === 'CONFLICT') {
      throw new ProblemError(
        409,
        'DRAFT_CHANGED',
        'This website was changed in another tab or on another device. Reload to see the latest version, then make your change again.',
      );
    }
    if (!saved) throw notFound();
    return toStarterPageDto(saved);
  }

  /** Throw away unpublished edits and go back to the live version. */
  async discardChanges(actor: AuthUser, projectId: string): Promise<StarterPageDto> {
    const { page: current, domain } = await this.resolve(actor.tenantId, projectId);
    if (!current && !domain) throw notFound();
    const page = await this.store.revertStarterDraft(actor.tenantId, projectId);
    if (!page) throw new ProblemError(409, 'NOTHING_PUBLISHED', 'There is no published version to go back to');
    if (domain) await this.log(actor, domain.domainId, 'STARTER_PAGE_DISCARDED', 'Website draft reset to the live version');
    return toStarterPageDto(page);
  }

  /**
   * Make the current draft the live page and connect the domain. A draft that has no domain yet needs `domainId`:
   * the domain it will go on. That domain is checked first (yours, active, not on hold, not already used by
   * another website) and, if publishing then fails, the draft is left without a domain as it was.
   * Existing website records on our DNS are only replaced with `replaceExisting`; a conflict is reported before
   * anything changes.
   */
  async publish(
    actor: AuthUser,
    projectId: string,
    opts: { replaceExisting?: boolean; acceptRules?: boolean; domainId?: string } = {},
  ): Promise<{ page: StarterPageDto; connection: SiteConnectionDto }> {
    const { page: found, domain: foundDomain } = await this.resolve(actor.tenantId, projectId);
    if (!found) {
      if (!foundDomain) throw notFound();
      throw new ProblemError(409, 'NO_DRAFT', 'Create your website before publishing it');
    }
    let current = found;
    let domain = foundDomain;
    let attachedNow = false;
    if (!current.domainId) {
      if (!opts.domainId) throw new ProblemError(409, 'DOMAIN_REQUIRED', 'Choose the domain this website will go on');
      const target = await this.store.getDomain(actor.tenantId, opts.domainId);
      if (!target) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'That domain is not in your account');
      assertDomainUsable(target);
      if (await this.store.getStarterPageByDomain(target.domainId)) {
        throw new ProblemError(409, 'DOMAIN_IN_USE', 'That domain already has a website. Choose another domain, or remove that website first.');
      }
      const attached = await this.store.attachStarterProject(actor.tenantId, projectId, target.domainId);
      if (!attached) throw new ProblemError(409, 'DOMAIN_IN_USE', 'That domain already has a website. Choose another domain, or remove that website first.');
      current = attached;
      domain = target;
      attachedNow = true;
    }
    if (!domain) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found in your workspace');
    try {
      return await this.publishAttached(actor, projectId, current, domain, opts);
    } catch (err) {
      if (attachedNow) await this.store.detachStarterProject(actor.tenantId, projectId).catch(() => undefined);
      throw err;
    }
  }

  private async publishAttached(
    actor: AuthUser,
    projectId: string,
    current: StarterPageRecord,
    domain: DomainRecord,
    opts: { replaceExisting?: boolean; acceptRules?: boolean },
  ): Promise<{ page: StarterPageDto; connection: SiteConnectionDto }> {
    assertDomainUsable(domain);
    if (current.suspendedAt) throw suspended();
    // Checked again here: the rules may have changed since the draft was saved.
    const verdict = checkStarterContent(current.draft, domain.nameULabel);
    if (!verdict.ok) throw refused(verdict.violation!);
    // A header or footer link must not lead to a page the site does not have.
    const broken = starterBrokenLinks(current.draft);
    if (broken.length > 0) {
      const first = broken[0]!;
      throw new ProblemError(
        422,
        'BROKEN_LINK',
        `The "${first.label}" link in your ${first.where} goes to ${first.href}, which is not a page of your website${broken.length > 1 ? ` (and ${broken.length - 1} more link${broken.length === 2 ? '' : 's'})` : ''}. Add that page or change the link, then publish again.`,
      );
    }
    // Placeholder blocks (sample stats, prices, reviews) must be replaced or confirmed first.
    const samples = [...starterSampleBlocks(current.draft.sections), ...(current.draft.pages ?? []).flatMap((p) => starterSampleBlocks(p.sections))];
    if (samples.length > 0) {
      const names = samples.slice(0, 3).map((b) => `"${b.title}"`).join(', ');
      throw new ProblemError(
        422,
        'SAMPLE_CONTENT',
        `Replace or confirm the sample content before publishing (${samples.length} block${samples.length === 1 ? '' : 's'}: ${names}${samples.length > 3 ? ', ...' : ''}). Reviews must be your own real ones, or removed.`,
      );
    }
    // The customer must have agreed to the website rules (once per version of the rules). Checked here,
    // not only in the screen, so a direct request cannot skip it.
    const alreadyAccepted = current.rulesVersion === STARTER_RULES_VERSION;
    if (!alreadyAccepted && !opts.acceptRules) {
      throw new ProblemError(422, 'RULES_NOT_ACCEPTED', 'Please accept the website rules before publishing.');
    }
    // DNS first: a conflict (409) stops here with nothing changed and nothing live.
    const connection = await this.forwarding.connectSite(actor, domain.domainId, Boolean(opts.replaceExisting));
    // The version being replaced is kept, unless the new one is identical to it.
    const keepPrevious = Boolean(current.published) && stableJson(current.draft) !== stableJson(current.published);
    const saved = await this.store.publishStarterPage(actor.tenantId, projectId, {
      keepPrevious,
      rulesVersion: alreadyAccepted ? undefined : STARTER_RULES_VERSION,
    });
    if (!saved) throw notFound();
    this.forwarding.invalidateHost(domain.nameALabel);
    if (!alreadyAccepted) await this.log(actor, domain.domainId, 'STARTER_RULES_ACCEPTED', `Website rules accepted for ${domain.nameULabel}`);
    await this.log(actor, domain.domainId, 'STARTER_PAGE_PUBLISHED', `Website published on ${domain.nameULabel}`);
    return { page: toStarterPageDto(saved), connection };
  }

  /**
   * Go back to the version that was live before the current one (or the one taken offline). The two
   * swap places, so pressing it again undoes it. The draft is not touched.
   */
  async restorePrevious(
    actor: AuthUser,
    projectId: string,
    opts: { replaceExisting?: boolean } = {},
  ): Promise<{ page: StarterPageDto; connection: SiteConnectionDto }> {
    const { page: current, domain } = await this.resolve(actor.tenantId, projectId);
    if (!current && !domain) throw notFound();
    if (!current) throw new ProblemError(409, 'NO_DRAFT', 'There is no website on this domain');
    if (!domain) throw new ProblemError(409, 'DOMAIN_REQUIRED', 'Choose the domain this website will go on');
    assertDomainUsable(domain);
    if (current.suspendedAt) throw suspended();
    if (!current.previousPublished) throw new ProblemError(409, 'NO_PREVIOUS_VERSION', 'There is no earlier version to go back to');
    // The rules may have changed since that version was live.
    const verdict = checkStarterContent(current.previousPublished, domain.nameULabel);
    if (!verdict.ok) throw refused(verdict.violation!);
    const connection = await this.forwarding.connectSite(actor, domain.domainId, Boolean(opts.replaceExisting));
    const saved = await this.store.restorePreviousStarterPage(actor.tenantId, projectId);
    if (!saved) throw new ProblemError(409, 'NO_PREVIOUS_VERSION', 'There is no earlier version to go back to');
    this.forwarding.invalidateHost(domain.nameALabel);
    await this.log(actor, domain.domainId, 'STARTER_PAGE_RESTORED_PREVIOUS', `Earlier version of the website restored on ${domain.nameULabel}`);
    return { page: toStarterPageDto(saved), connection };
  }

  /** Take the site offline. The draft is kept so it can be published again. */
  async unpublish(actor: AuthUser, projectId: string): Promise<StarterPageDto | null> {
    const { page: existing, domain } = await this.resolve(actor.tenantId, projectId);
    if (!existing && !domain) throw notFound();
    const page = await this.store.unpublishStarterPage(actor.tenantId, projectId);
    if (!page) return null;
    if (domain) {
      this.forwarding.invalidateHost(domain.nameALabel);
      await this.forwarding.disconnectSite(actor, domain.domainId);
      await this.log(actor, domain.domainId, 'STARTER_PAGE_UNPUBLISHED', `Website taken offline on ${domain.nameULabel}`);
    }
    return toStarterPageDto(page);
  }

  /** Delete the website completely, including the draft. */
  async remove(actor: AuthUser, projectId: string): Promise<boolean> {
    const { page, domain } = await this.resolve(actor.tenantId, projectId);
    if (!page && !domain) throw notFound();
    // A suspended site stays on record so a report cannot be wiped by deleting and starting again.
    if (page?.suspendedAt) throw suspended();
    const deleted = await this.store.deleteStarterPage(actor.tenantId, projectId);
    if (!deleted) return false;
    if (domain) {
      this.forwarding.invalidateHost(domain.nameALabel);
      await this.forwarding.disconnectSite(actor, domain.domainId);
      await this.log(actor, domain.domainId, 'STARTER_PAGE_DELETED', `Website deleted for ${domain.nameULabel}`);
    }
    return true;
  }

  /**
   * Account closure: deletes every website draft and published page the customer has, and their AI
   * usage counts, and takes the sites offline at once. Prompts are never stored, so there is no other
   * AI history. Meant to be called by the account-closing flow.
   */
  async eraseForTenant(tenantId: string): Promise<{ pagesRemoved: number; usageRowsRemoved: number }> {
    const { domainIds, usageRowsRemoved } = await this.store.eraseStarterDataForTenant(tenantId);
    for (const domainId of domainIds) {
      const domain = await this.store.getDomain(tenantId, domainId);
      if (domain) this.forwarding.invalidateHost(domain.nameALabel);
    }
    return { pagesRemoved: domainIds.length, usageRowsRemoved };
  }

  /**
   * Clean-up for websites whose domain is no longer active (run by the background jobs):
   * - expired: kept for 90 days after the expiry date, so renewing brings the site back, then deleted;
   * - transferred away, released or deleted: deleted at once, because the owner no longer holds the domain.
   * While a domain is expired the site is already offline (only active domains are served).
   */
  async purgeStale(now: Date = new Date()): Promise<number> {
    const cutoff = now.getTime() - STARTER_PAGE_EXPIRED_KEEP_DAYS * 86_400_000;
    let removed = 0;
    for (const row of await this.store.listStarterPagesOnInactiveDomains()) {
      const gone = row.lifecycleState !== 'EXPIRED';
      const expiredLongAgo = row.lifecycleState === 'EXPIRED' && row.expiresAt !== null && Date.parse(row.expiresAt) < cutoff;
      if (!gone && !expiredLongAgo) continue;
      const record = await this.store.getStarterPageByDomain(row.domainId);
      if (!record || !(await this.store.deleteStarterPage(row.tenantId, record.projectId))) continue;
      this.forwarding.invalidateHost(row.nameALabel);
      const domain = await this.store.getDomain(row.tenantId, row.domainId);
      if (domain) {
        await this.logAsZoiko(
          domain,
          'STARTER_PAGE_REMOVED',
          gone ? `Website removed because ${domain.nameULabel} is no longer in your account` : `Website removed ${STARTER_PAGE_EXPIRED_KEEP_DAYS} days after ${domain.nameULabel} expired`,
        );
      }
      removed++;
    }
    return removed;
  }

  /** Admin: switch a site off after an abuse report. It stops being served at once. */
  async suspend(adminEmail: string, domainId: string, reason: string): Promise<{ page: StarterPageRecord; domain: DomainRecord }> {
    const { page, domain } = await this.requireAnyPage(domainId);
    if (page.suspendedAt) throw new ProblemError(409, 'ALREADY_SUSPENDED', 'This website is already suspended');
    const saved = await this.store.setStarterPageSuspension(domainId, { by: adminEmail, reason });
    if (!saved) throw notFound();
    this.forwarding.invalidateHost(domain.nameALabel);
    await this.logAsZoiko(domain, 'STARTER_PAGE_SUSPENDED', `Website for ${domain.nameULabel} was disabled by Zoiko`);
    return { page: saved, domain };
  }

  /** Admin: bring a suspended site back. It is served again only if it was published. */
  async restore(adminEmail: string, domainId: string): Promise<{ page: StarterPageRecord; domain: DomainRecord }> {
    const { page, domain } = await this.requireAnyPage(domainId);
    if (!page.suspendedAt) throw new ProblemError(409, 'NOT_SUSPENDED', 'This website is not suspended');
    const saved = await this.store.setStarterPageSuspension(domainId, null);
    if (!saved) throw notFound();
    this.forwarding.invalidateHost(domain.nameALabel);
    await this.logAsZoiko(domain, 'STARTER_PAGE_RESTORED', `Website for ${domain.nameULabel} was re-enabled by Zoiko`);
    return { page: saved, domain };
  }

  private async requireAnyPage(domainId: string): Promise<{ page: StarterPageRecord; domain: DomainRecord }> {
    const page = await this.store.getStarterPageByDomain(domainId);
    const domain = page ? await this.store.getDomain(page.tenantId, domainId) : null;
    if (!page || !domain) throw notFound();
    return { page, domain };
  }

  /** The owner's activity timeline shows Zoiko, never the admin's name or the reason. */
  private async logAsZoiko(domain: DomainRecord, action: string, summary: string): Promise<void> {
    // The log column needs a user id; the owner's id is used and the shown actor is Zoiko.
    const owner = await this.store.findOwnerEmailByTenant(domain.tenantId);
    await this.store.createDomainActivityLog({
      tenantId: domain.tenantId,
      domainId: domain.domainId,
      actorUserId: owner?.userId ?? domain.tenantId,
      actorEmail: 'Zoiko Domains',
      category: 'WEBSITE',
      action,
      summary,
    });
  }

  /**
   * A project is found by its own id. For a site made before projects existed that id is its domain's id, and a
   * domain of the account with no website yet is accepted as the place to start one.
   */
  private async resolve(tenantId: string, projectId: string): Promise<{ page: StarterPageRecord | null; domain: DomainRecord | null }> {
    const page = await this.store.getStarterPage(tenantId, projectId);
    if (page) return { page, domain: page.domainId ? await this.store.getDomain(tenantId, page.domainId) : null };
    return { page: null, domain: await this.store.getDomain(tenantId, projectId) };
  }

  private async log(actor: AuthUser, domainId: string, action: string, summary: string): Promise<void> {
    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'WEBSITE',
      action,
      summary,
    });
  }
}

/** A domain a website can go on: active and not on hold. */
function assertDomainUsable(domain: DomainRecord): void {
  if (domain.lifecycleState !== 'ACTIVE') {
    throw new ProblemError(409, 'DOMAIN_NOT_ACTIVE', 'Only an active domain can have a published website');
  }
  if (domain.holdType === 'CLIENT_HOLD' || domain.holdType === 'SERVER_HOLD') {
    throw new ProblemError(409, 'DOMAIN_ON_HOLD', 'This domain is on hold, so a website cannot be published. Please contact support.');
  }
}

function refused(violation: PolicyViolation): ProblemError {
  return new ProblemError(422, 'CONTENT_NOT_ALLOWED', policyMessage(violation), { violation });
}

function suspended(): ProblemError {
  return new ProblemError(403, 'SITE_SUSPENDED', 'This website has been disabled by Zoiko. Please contact support.');
}

function notFound(): ProblemError {
  return new ProblemError(404, 'PAGE_NOT_FOUND', 'Website not found');
}
