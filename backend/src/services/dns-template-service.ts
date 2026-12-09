import type { AuthUser, DomainRedirectDto } from '@zoiko/shared';
import {
  DNS_TEMPLATES,
  findTemplate,
  planTemplate,
  TemplateParamError,
  type DnsTemplateDefinition,
  type PlannedChange,
} from '../domain/dns-templates.js';
import type { Store } from '../store/types.js';
import type { DomainDnsService } from './domain-dns-service.js';
import { ProblemError } from './errors.js';
import { isManagedNameservers } from './forwarding-service.js';

const WEBSITE_HOSTS: Record<string, string[]> = { shopify: ['@', 'www'], vercel: ['@', 'www'] };

export interface TemplatePreview {
  template: DnsTemplateDefinition;
  changes: PlannedChange[];
  /** Forwarding rules that stop working because the template takes over their host. */
  redirectsRemoved: Array<Pick<DomainRedirectDto, 'redirectId' | 'sourceHost' | 'targetUrl'>>;
  parkingTurnedOff: boolean;
  /** Existing things will be removed or replaced: the owner must confirm. */
  needsConfirmation: boolean;
  /** Domain uses other nameservers: records are saved here but the internet does not see them. */
  externalNameservers: boolean;
}

/** One-click DNS setups built from the normal record operations (history + activity logs kept). */
export class DnsTemplateService {
  constructor(
    private readonly store: Store,
    private readonly dns: DomainDnsService,
  ) {}

  list(): DnsTemplateDefinition[] {
    return DNS_TEMPLATES;
  }

  async preview(tenantId: string, domainId: string, templateId: string, params: Record<string, string>): Promise<TemplatePreview> {
    const template = findTemplate(templateId);
    if (!template) throw new ProblemError(404, 'TEMPLATE_NOT_FOUND', 'Unknown DNS template');
    const domain = await this.store.getDomain(tenantId, domainId);
    if (!domain) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found in your workspace');
    for (const p of template.params) {
      if (p.required && !(params[p.key] ?? p.defaultValue ?? '').trim()) {
        throw new ProblemError(422, 'TEMPLATE_PARAM_REQUIRED', `${p.label} is required`);
      }
    }
    const withDefaults = Object.fromEntries(template.params.map((p) => [p.key, (params[p.key] ?? '').trim() || p.defaultValue || '']));
    const [records, redirects, parking] = await Promise.all([
      this.store.listDnsRecords(tenantId, domainId),
      this.store.listRedirects(tenantId, domainId),
      this.store.getParking(tenantId, domainId),
    ]);
    let plan;
    try {
      plan = planTemplate(template.id, withDefaults, records);
    } catch (err) {
      if (err instanceof TemplateParamError) throw new ProblemError(422, 'TEMPLATE_PARAM_INVALID', err.message);
      throw err;
    }
    const hosts = WEBSITE_HOSTS[template.id] ?? [];
    const redirectsRemoved = redirects
      .filter((r) => hosts.includes(r.sourceHost))
      .map((r) => ({ redirectId: r.redirectId, sourceHost: r.sourceHost, targetUrl: r.targetUrl }));
    const parkingTurnedOff = Boolean(parking) && hosts.includes('@');
    return {
      template,
      changes: plan.changes,
      redirectsRemoved,
      parkingTurnedOff,
      needsConfirmation: plan.destructive || redirectsRemoved.length > 0,
      externalNameservers: !isManagedNameservers(domain.nameservers ?? []),
    };
  }

  async apply(
    actor: AuthUser,
    domainId: string,
    templateId: string,
    params: Record<string, string>,
    replaceExisting: boolean,
  ): Promise<TemplatePreview> {
    const preview = await this.preview(actor.tenantId, domainId, templateId, params);
    if (preview.needsConfirmation && !replaceExisting) {
      const removing = preview.changes.filter((c) => c.action === 'REMOVE').map((c) => `${c.type} ${c.name} ${c.value}`);
      const redirects = preview.redirectsRemoved.map((r) => `redirect ${r.sourceHost} -> ${r.targetUrl}`);
      throw new ProblemError(409, 'DNS_CONFLICT', `This replaces: ${[...removing, ...redirects].join('; ')}. Confirm to continue.`, {
        changes: preview.changes,
      });
    }

    // Removals first so the new records never coexist with conflicting ones (e.g. CNAME rules).
    for (const r of preview.redirectsRemoved) await this.dns.deleteRedirect(actor, domainId, r.redirectId);
    if (preview.parkingTurnedOff) await this.store.setParking(actor.tenantId, domainId, false);
    for (const c of preview.changes.filter((x) => x.action === 'REMOVE')) {
      await this.dns.deleteDnsRecord(actor, domainId, c.recordId!);
    }
    for (const c of preview.changes.filter((x) => x.action === 'UPDATE')) {
      await this.dns.updateDnsRecord(actor, domainId, c.recordId!, { value: c.value });
    }
    for (const c of preview.changes.filter((x) => x.action === 'ADD')) {
      await this.dns.createDnsRecord(actor, domainId, { type: c.type, name: c.name, value: c.value, ttl: 3600, priority: c.priority });
    }

    const counts = (a: PlannedChange['action']) => preview.changes.filter((c) => c.action === a).length;
    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'DNS_RECORDS',
      action: 'DNS_TEMPLATE_APPLIED',
      summary: `Applied ${preview.template.name} template: ${counts('ADD')} added, ${counts('UPDATE')} updated, ${counts('REMOVE')} removed`,
      detail: { templateId: preview.template.id, changes: preview.changes, redirectsRemoved: preview.redirectsRemoved },
    });
    return preview;
  }
}
