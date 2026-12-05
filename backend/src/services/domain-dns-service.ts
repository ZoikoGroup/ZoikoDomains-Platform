import type {
  AuthUser,
  ChildNameserverDto,
  CreateChildNameserverInput,
  CreateDnsRecordInput,
  CreateRedirectInput,
  DnsHistoryEntryDto,
  DnsRecordDto,
  DnsRecordType,
  DomainActivityLogDto,
  DomainContactsDto,
  DomainRedirectDto,
  DomainSslCertDto,
  OrderSslInput,
  TransferDomainInput,
  UpdateDnsRecordInput,
  UpdateDnssecInput,
  UpdateDomainContactsInput,
  UpdateNameserversInput,
} from '@zoiko/shared';
import type { RegistrarAdapter } from '../registrar/types.js';
import type { DomainRecord, Store } from '../store/types.js';
import type { EmailService } from './email-service.js';
import { ProblemError } from './errors.js';

export const ZOIKO_DEFAULT_NAMESERVERS = ['ns1.zoikodomains.com', 'ns2.zoikodomains.com'];

export interface DomainManagementBundle {
  domain: DomainRecord;
  contactVerificationStatus?: string;
  records: DnsRecordDto[];
  childNameservers: ChildNameserverDto[];
  redirects: DomainRedirectDto[];
  sslCerts: DomainSslCertDto[];
  dnsHistory: DnsHistoryEntryDto[];
  activityLogs: DomainActivityLogDto[];
}

function buildDefaultRecords(domainName: string): Array<{
  type: DnsRecordType;
  name: string;
  value: string;
  ttl: number;
  priority: number | null;
}> {
  return [
    { type: 'A', name: '@', value: '76.76.21.21', ttl: 3600, priority: null },
    { type: 'CNAME', name: 'www', value: domainName, ttl: 3600, priority: null },
    { type: 'TXT', name: '@', value: 'v=spf1 include:_spf.zoikodomains.com ~all', ttl: 3600, priority: null },
  ];
}

export class DomainDnsService {
  constructor(
    private readonly store: Store,
    private readonly registrar: RegistrarAdapter,
    private readonly emailService?: EmailService,
  ) {}

  private async requireDomain(tenantId: string, domainId: string): Promise<DomainRecord> {
    const domain = await this.store.getDomain(tenantId, domainId);
    if (!domain) {
      throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found in your workspace');
    }
    return domain;
  }

  private isLiveRegistrar(): boolean {
    return this.registrar.accountId !== 'fake-a';
  }

  private toWhiteLabelError(err: unknown, fallback: string): ProblemError {
    const raw = err instanceof Error ? err.message : fallback;
    const clean = raw.replace(/openprovider/gi, 'registry');
    if (clean.toLowerCase().includes('wpp contract is not signed')) {
      return new ProblemError(
        422,
        'PRIVACY_CONTRACT_REQUIRED',
        'WHOIS privacy protection is not yet enabled on the reseller contract. Please accept the WPP addendum in your registrar account.',
      );
    }
    return new ProblemError(422, 'DOMAIN_UPDATE_FAILED', clean || fallback);
  }

  private async syncZoneSafely(domainName: string, records: DnsRecordDto[]): Promise<void> {
    if (!this.registrar.syncDnsZone) return;
    try {
      await this.registrar.syncDnsZone(
        domainName,
        records.map((r) => ({
          type: r.type,
          name: r.name,
          value: r.value,
          ttl: r.ttl,
          priority: r.priority,
        })),
      );
    } catch (err) {
      if (this.isLiveRegistrar()) {
        throw this.toWhiteLabelError(err, 'Unable to sync DNS zone');
      }
    }
  }

  private async syncDomainUpstreamSafely(
    domainName: string,
    patch: Parameters<NonNullable<RegistrarAdapter['updateDomainUpstream']>>[1],
  ): Promise<void> {
    if (!this.registrar.updateDomainUpstream) return;
    try {
      await this.registrar.updateDomainUpstream(domainName, patch);
    } catch (err) {
      if (this.isLiveRegistrar()) {
        throw this.toWhiteLabelError(err, 'Unable to update domain settings');
      }
    }
  }

  async getManagementBundle(tenantId: string, domainId: string): Promise<DomainManagementBundle> {
    let domain = await this.requireDomain(tenantId, domainId);
    let contactVerificationStatus: string | undefined;

    if (this.registrar.getDomainFullState) {
      try {
        const live = await this.registrar.getDomainFullState(domain.nameALabel);
        if (live) {
          contactVerificationStatus = live.contactVerificationStatus;
          const updated = await this.store.updateDomainSettings(tenantId, domainId, {
            registrarLock: live.locked,
            autoRenew: live.autorenew,
            privacyEnabled: live.privacyEnabled,
            dnssecEnabled: live.dnssecEnabled,
            ...(live.nameservers.length >= 2 ? { nameservers: live.nameservers } : {}),
          });
          if (updated) domain = updated;

          const existingRecords = await this.store.listDnsRecords(tenantId, domainId);
          if (existingRecords.length === 0 && live.records.length > 0) {
            const validTypes = new Set(['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'SRV', 'CAA', 'NS']);
            const toImport = live.records
              .filter((r) => validTypes.has(r.type))
              .map((r) => ({
                type: r.type as DnsRecordType,
                name: r.name,
                value: r.value,
                ttl: Math.min(86400, Math.max(60, r.ttl)),
                priority: r.priority,
              }));
            if (toImport.length > 0) {
              await this.store.replaceDnsRecords(tenantId, domainId, toImport);
            }
          }
        }
      } catch {
        // Keep local state if upstream read temporarily fails
      }
    }

    const [records, childNameservers, redirects, sslCerts, dnsHistory, activityLogs] = await Promise.all([
      this.store.listDnsRecords(tenantId, domainId),
      this.store.listChildNameservers(tenantId, domainId),
      this.store.listRedirects(tenantId, domainId),
      this.store.listSslCerts(tenantId, domainId),
      this.store.listDnsHistory(tenantId, domainId, 50),
      this.store.listDomainActivityLogs(tenantId, domainId, 100),
    ]);
    return {
      domain,
      contactVerificationStatus,
      records,
      childNameservers,
      redirects,
      sslCerts,
      dnsHistory,
      activityLogs,
    };
  }

  async updateSettingsWithLog(
    actor: AuthUser,
    domainId: string,
    patch: {
      autoRenew?: boolean;
      registrarLock?: boolean;
      dnssecEnabled?: boolean;
      privacyEnabled?: boolean;
    },
  ): Promise<DomainRecord> {
    const current = await this.requireDomain(actor.tenantId, domainId);
    await this.syncDomainUpstreamSafely(current.nameALabel, {
      autorenew: patch.autoRenew,
      locked: patch.registrarLock,
      dnssecEnabled: patch.dnssecEnabled,
      privacyEnabled: patch.privacyEnabled,
    });
    const updated = await this.store.updateDomainSettings(actor.tenantId, domainId, patch);
    if (!updated) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');

    if (patch.registrarLock !== undefined && patch.registrarLock !== current.registrarLock) {
      await this.store.createDomainActivityLog({
        tenantId: actor.tenantId,
        domainId,
        actorUserId: actor.userId,
        actorEmail: actor.email,
        category: 'LOCK',
        action: patch.registrarLock ? 'DOMAIN_LOCKED' : 'DOMAIN_UNLOCKED',
        summary: patch.registrarLock ? 'Enabled transfer lock' : 'Disabled transfer lock',
        detail: { previous: current.registrarLock, next: patch.registrarLock },
      });
    }
    if (patch.privacyEnabled !== undefined && patch.privacyEnabled !== current.privacyEnabled) {
      await this.store.createDomainActivityLog({
        tenantId: actor.tenantId,
        domainId,
        actorUserId: actor.userId,
        actorEmail: actor.email,
        category: 'PRIVACY',
        action: patch.privacyEnabled ? 'PRIVACY_ENABLED' : 'PRIVACY_DISABLED',
        summary: patch.privacyEnabled ? 'Enabled WHOIS privacy protection' : 'Disabled WHOIS privacy protection',
        detail: { previous: current.privacyEnabled, next: patch.privacyEnabled },
      });
    }
    if (patch.dnssecEnabled !== undefined && patch.dnssecEnabled !== current.dnssecEnabled) {
      await this.store.createDomainActivityLog({
        tenantId: actor.tenantId,
        domainId,
        actorUserId: actor.userId,
        actorEmail: actor.email,
        category: 'DNSSEC',
        action: patch.dnssecEnabled ? 'DNSSEC_ENABLED' : 'DNSSEC_DISABLED',
        summary: patch.dnssecEnabled ? 'Enabled DNSSEC signing' : 'Disabled DNSSEC signing',
        detail: { previous: current.dnssecEnabled, next: patch.dnssecEnabled },
      });
    }
    if (patch.autoRenew !== undefined && patch.autoRenew !== current.autoRenew) {
      await this.store.createDomainActivityLog({
        tenantId: actor.tenantId,
        domainId,
        actorUserId: actor.userId,
        actorEmail: actor.email,
        category: 'AUTO_RENEW',
        action: patch.autoRenew ? 'AUTO_RENEW_ENABLED' : 'AUTO_RENEW_DISABLED',
        summary: patch.autoRenew ? 'Enabled automatic renewal' : 'Disabled automatic renewal',
        detail: { previous: current.autoRenew, next: patch.autoRenew },
      });
    }

    if (patch.registrarLock === false) {
      void this.emailService
        ?.sendSecurityAlertEmail({
          userId: actor.userId,
          to: actor.email,
          name: actor.displayName,
          domainName: updated.nameALabel,
          actionTitle: 'Domain Lock Disabled',
          summary: `Registrar transfer lock was disabled for ${updated.nameALabel}.`,
          domainId,
          eventKey: 'security.domain_unlocked',
        })
        .catch(() => undefined);
    }

    return updated;
  }

  async updateNameservers(
    actor: AuthUser,
    domainId: string,
    input: UpdateNameserversInput,
  ): Promise<DomainRecord> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    const nextNs =
      input.mode === 'ZOIKO_DEFAULT'
        ? [...ZOIKO_DEFAULT_NAMESERVERS]
        : [...new Set((input.nameservers ?? []).map((n) => n.trim().toLowerCase()))];

    if (nextNs.length < 2) {
      throw new ProblemError(422, 'INVALID_NAMESERVERS', 'Provide at least 2 distinct nameservers');
    }

    await this.syncDomainUpstreamSafely(domain.nameALabel, { nameservers: nextNs });
    const updated = await this.store.updateDomainSettings(actor.tenantId, domainId, {
      nameservers: nextNs,
    });
    if (!updated) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');

    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'NAMESERVERS',
      action: 'NAMESERVERS_UPDATED',
      summary: `Updated nameservers to ${nextNs.join(', ')}`,
      detail: { mode: input.mode, previous: domain.nameservers ?? [], next: nextNs },
    });

    void this.emailService
      ?.sendDnsOrSslNoticeEmail({
        userId: actor.userId,
        to: actor.email,
        name: actor.displayName,
        domainName: updated.nameALabel,
        summary: `Nameservers updated for ${updated.nameALabel}.`,
        domainId,
        eventKey: 'dns.zone_changed',
      })
      .catch(() => undefined);

    return updated;
  }

  async updateContacts(
    actor: AuthUser,
    domainId: string,
    input: UpdateDomainContactsInput,
  ): Promise<DomainRecord> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    const contacts: DomainContactsDto = input.applyToAllRoles
      ? {
          registrant: input.registrant,
          admin: input.registrant,
          tech: input.registrant,
          billing: input.registrant,
        }
      : {
          registrant: input.registrant,
          admin: input.admin ?? input.registrant,
          tech: input.tech ?? input.registrant,
          billing: input.billing ?? input.registrant,
        };

    if (this.registrar.updateDomainContacts) {
      try {
        await this.registrar.updateDomainContacts(domain.nameALabel, contacts);
      } catch (err) {
        if (this.isLiveRegistrar()) {
          throw this.toWhiteLabelError(err, 'Unable to update domain contacts');
        }
      }
    }

    const updated = await this.store.updateDomainSettings(actor.tenantId, domainId, { contacts });
    if (!updated) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');

    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'OWNERSHIP',
      action: 'OWNERSHIP_UPDATED',
      summary: `Updated domain ownership contact (${input.registrant.firstName} ${input.registrant.lastName})`,
      detail: {
        registrantEmail: input.registrant.email,
        country: input.registrant.country,
        applyToAllRoles: input.applyToAllRoles,
      },
    });

    void this.emailService
      ?.sendSecurityAlertEmail({
        userId: actor.userId,
        to: actor.email,
        name: actor.displayName,
        domainName: updated.nameALabel,
        actionTitle: 'Domain Ownership Contact Updated',
        summary: `Registrant or administrative contact details were updated for ${updated.nameALabel}.`,
        domainId,
        eventKey: 'security.ownership_changed',
      })
      .catch(() => undefined);

    return updated;
  }

  async updateDnssec(
    actor: AuthUser,
    domainId: string,
    input: UpdateDnssecInput,
  ): Promise<DomainRecord> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    const dsRecords = input.dsRecords ?? domain.dnssecDsRecords ?? [];

    await this.syncDomainUpstreamSafely(domain.nameALabel, {
      dnssecEnabled: input.enabled,
      dsRecords,
    });
    const updated = await this.store.updateDomainSettings(actor.tenantId, domainId, {
      dnssecEnabled: input.enabled,
      dnssecDsRecords: dsRecords,
    });
    if (!updated) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');

    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'DNSSEC',
      action: input.enabled ? 'DNSSEC_CONFIGURED' : 'DNSSEC_DISABLED',
      summary: input.enabled
        ? `DNSSEC enabled (${dsRecords.length} DS key${dsRecords.length === 1 ? '' : 's'})`
        : 'DNSSEC disabled',
      detail: { enabled: input.enabled, dsCount: dsRecords.length },
    });

    return updated;
  }

  async createDnsRecord(
    actor: AuthUser,
    domainId: string,
    input: CreateDnsRecordInput,
    isSubdomainFlow = false,
  ): Promise<DnsRecordDto> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    const rec = await this.store.createDnsRecord({
      tenantId: actor.tenantId,
      domainId,
      type: input.type,
      name: input.name.toLowerCase(),
      value: input.value,
      ttl: input.ttl,
      priority: input.priority ?? null,
    });
    const allRecords = await this.store.listDnsRecords(actor.tenantId, domainId);
    await this.syncZoneSafely(domain.nameALabel, allRecords);

    const summary = `${isSubdomainFlow ? 'Added subdomain' : 'Added'} ${rec.type} record ${rec.name} -> ${rec.value}`;
    await this.store.createDnsHistory({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      changeType: 'RECORD_ADDED',
      summary,
      snapshot: allRecords,
    });
    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: isSubdomainFlow ? 'SUBDOMAINS' : 'DNS_RECORDS',
      action: isSubdomainFlow ? 'SUBDOMAIN_CREATED' : 'DNS_RECORD_CREATED',
      summary,
      detail: { recordId: rec.recordId, type: rec.type, name: rec.name, value: rec.value, ttl: rec.ttl },
    });

    return rec;
  }

  async updateDnsRecord(
    actor: AuthUser,
    domainId: string,
    recordId: string,
    patch: UpdateDnsRecordInput,
  ): Promise<DnsRecordDto> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    const updated = await this.store.updateDnsRecord(actor.tenantId, domainId, recordId, {
      ...patch,
      name: patch.name?.toLowerCase(),
    });
    if (!updated) throw new ProblemError(404, 'RECORD_NOT_FOUND', 'DNS record not found');

    const allRecords = await this.store.listDnsRecords(actor.tenantId, domainId);
    await this.syncZoneSafely(domain.nameALabel, allRecords);

    const summary = `Updated ${updated.type} record ${updated.name} -> ${updated.value}`;
    await this.store.createDnsHistory({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      changeType: 'RECORD_UPDATED',
      summary,
      snapshot: allRecords,
    });
    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'DNS_RECORDS',
      action: 'DNS_RECORD_UPDATED',
      summary,
      detail: { recordId: updated.recordId, type: updated.type, name: updated.name, value: updated.value },
    });

    return updated;
  }

  async deleteDnsRecord(actor: AuthUser, domainId: string, recordId: string): Promise<void> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    const existing = (await this.store.listDnsRecords(actor.tenantId, domainId)).find(
      (r) => r.recordId === recordId,
    );
    if (!existing) throw new ProblemError(404, 'RECORD_NOT_FOUND', 'DNS record not found');

    await this.store.deleteDnsRecord(actor.tenantId, domainId, recordId);
    const allRecords = await this.store.listDnsRecords(actor.tenantId, domainId);
    await this.syncZoneSafely(domain.nameALabel, allRecords);

    const summary = `Deleted ${existing.type} record ${existing.name} (${existing.value})`;
    await this.store.createDnsHistory({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      changeType: 'RECORD_DELETED',
      summary,
      snapshot: allRecords,
    });
    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'DNS_RECORDS',
      action: 'DNS_RECORD_DELETED',
      summary,
      detail: { recordId, type: existing.type, name: existing.name, value: existing.value },
    });
  }

  async resetDnsRecords(actor: AuthUser, domainId: string): Promise<DnsRecordDto[]> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    const defaults = buildDefaultRecords(domain.nameALabel);
    const replaced = await this.store.replaceDnsRecords(actor.tenantId, domainId, defaults);
    await this.syncZoneSafely(domain.nameALabel, replaced);

    const summary = `Reset DNS zone for ${domain.nameALabel} to Zoiko default records`;
    await this.store.createDnsHistory({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      changeType: 'ZONE_RESET',
      summary,
      snapshot: replaced,
    });
    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'DNS_RESET',
      action: 'DNS_ZONE_RESET',
      summary,
      detail: { recordCount: replaced.length },
    });

    void this.emailService
      ?.sendDnsOrSslNoticeEmail({
        userId: actor.userId,
        to: actor.email,
        name: actor.displayName,
        domainName: domain.nameALabel,
        summary,
        domainId,
        eventKey: 'dns.zone_changed',
      })
      .catch(() => undefined);

    return replaced;
  }

  async restoreDnsSnapshot(actor: AuthUser, domainId: string, historyId: string): Promise<DnsRecordDto[]> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    const entry = await this.store.getDnsHistoryEntry(actor.tenantId, domainId, historyId);
    if (!entry) throw new ProblemError(404, 'HISTORY_NOT_FOUND', 'DNS history snapshot not found');

    const restored = await this.store.replaceDnsRecords(
      actor.tenantId,
      domainId,
      entry.snapshot.map((r) => ({
        type: r.type,
        name: r.name,
        value: r.value,
        ttl: r.ttl,
        priority: r.priority,
      })),
    );
    await this.syncZoneSafely(domain.nameALabel, restored);

    const summary = `Restored DNS zone from snapshot (${new Date(entry.createdAt).toLocaleString()})`;
    await this.store.createDnsHistory({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      changeType: 'ZONE_RESTORED',
      summary,
      snapshot: restored,
    });
    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'DNS_RECORDS',
      action: 'DNS_SNAPSHOT_RESTORED',
      summary,
      detail: { sourceHistoryId: historyId, recordCount: restored.length },
    });

    void this.emailService
      ?.sendDnsOrSslNoticeEmail({
        userId: actor.userId,
        to: actor.email,
        name: actor.displayName,
        domainName: domain.nameALabel,
        summary,
        domainId,
        eventKey: 'dns.zone_changed',
      })
      .catch(() => undefined);

    return restored;
  }

  async upsertChildNameserver(
    actor: AuthUser,
    domainId: string,
    input: CreateChildNameserverInput,
  ): Promise<ChildNameserverDto> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    const hostname = `${input.prefix}.${domain.nameALabel}`;

    if (this.registrar.upsertChildNameserver) {
      try {
        await this.registrar.upsertChildNameserver(hostname, input.ipAddresses);
      } catch (err) {
        if (this.isLiveRegistrar()) {
          throw this.toWhiteLabelError(err, 'Unable to save child nameserver');
        }
      }
    }

    const child = await this.store.upsertChildNameserver({
      tenantId: actor.tenantId,
      domainId,
      hostname,
      ipAddresses: input.ipAddresses,
    });

    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'CHILD_NS',
      action: 'CHILD_NS_SAVED',
      summary: `Configured child nameserver ${hostname} (${input.ipAddresses.join(', ')})`,
      detail: { hostname, ipAddresses: input.ipAddresses },
    });

    return child;
  }

  async deleteChildNameserver(actor: AuthUser, domainId: string, childNsId: string): Promise<void> {
    await this.requireDomain(actor.tenantId, domainId);
    const deleted = await this.store.deleteChildNameserver(actor.tenantId, domainId, childNsId);
    if (!deleted) throw new ProblemError(404, 'CHILD_NS_NOT_FOUND', 'Child nameserver not found');

    if (this.registrar.deleteChildNameserver) {
      try {
        await this.registrar.deleteChildNameserver(deleted.hostname);
      } catch {
        // Ignore sandbox upstream 404
      }
    }

    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'CHILD_NS',
      action: 'CHILD_NS_DELETED',
      summary: `Removed child nameserver ${deleted.hostname}`,
      detail: { hostname: deleted.hostname },
    });
  }

  async upsertRedirect(
    actor: AuthUser,
    domainId: string,
    input: CreateRedirectInput,
  ): Promise<DomainRedirectDto> {
    await this.requireDomain(actor.tenantId, domainId);
    const redirect = await this.store.upsertRedirect({
      tenantId: actor.tenantId,
      domainId,
      sourceHost: input.sourceHost,
      targetUrl: input.targetUrl,
      redirectType: input.redirectType as 301 | 302,
      forwardPath: input.forwardPath,
    });

    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'REDIRECTS',
      action: 'REDIRECT_SAVED',
      summary: `Configured ${redirect.redirectType} redirect from ${redirect.sourceHost} to ${redirect.targetUrl}`,
      detail: {
        sourceHost: redirect.sourceHost,
        targetUrl: redirect.targetUrl,
        redirectType: redirect.redirectType,
        forwardPath: redirect.forwardPath,
      },
    });

    return redirect;
  }

  async deleteRedirect(actor: AuthUser, domainId: string, redirectId: string): Promise<void> {
    await this.requireDomain(actor.tenantId, domainId);
    const existing = (await this.store.listRedirects(actor.tenantId, domainId)).find(
      (r) => r.redirectId === redirectId,
    );
    if (!existing) throw new ProblemError(404, 'REDIRECT_NOT_FOUND', 'Redirect rule not found');
    await this.store.deleteRedirect(actor.tenantId, domainId, redirectId);

    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'REDIRECTS',
      action: 'REDIRECT_DELETED',
      summary: `Deleted redirect rule for ${existing.sourceHost}`,
      detail: { sourceHost: existing.sourceHost, targetUrl: existing.targetUrl },
    });
  }

  async orderSsl(actor: AuthUser, domainId: string, input: OrderSslInput): Promise<DomainSslCertDto> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    const commonName =
      input.productCode === 'ZOIKO_DV_WILDCARD' ? `*.${domain.nameALabel}` : domain.nameALabel;
    const productName =
      input.productCode === 'ZOIKO_DV_WILDCARD'
        ? 'Zoiko Wildcard DV SSL'
        : 'Zoiko Essential DV SSL';

    let externalRef: string | null = null;
    let status: DomainSslCertDto['status'] = 'ACTIVE';
    if (this.registrar.orderSslCertificate) {
      try {
        const res = await this.registrar.orderSslCertificate({
          commonName,
          productCode: input.productCode,
        });
        externalRef = res.externalRef;
        status = res.status;
      } catch (err) {
        if (this.isLiveRegistrar()) {
          throw this.toWhiteLabelError(err, 'Unable to provision SSL certificate');
        }
        externalRef = `zoiko-ssl:${domain.domainId}`;
      }
    }

    const now = new Date();
    const expires = new Date(now);
    expires.setFullYear(expires.getFullYear() + 1);

    const cert = await this.store.createSslCert({
      tenantId: actor.tenantId,
      domainId,
      commonName,
      productName,
      status,
      validationMethod: input.validationMethod,
      externalRef,
      issuedAt: status === 'ACTIVE' ? now.toISOString() : null,
      expiresAt: expires.toISOString(),
    });

    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'SSL',
      action: 'SSL_ORDERED',
      summary: `Provisioned ${productName} for ${commonName} (${input.validationMethod} validation)`,
      detail: { sslId: cert.sslId, commonName, productCode: input.productCode, status },
    });

    void this.emailService
      ?.sendDnsOrSslNoticeEmail({
        userId: actor.userId,
        to: actor.email,
        name: actor.displayName,
        domainName: domain.nameALabel,
        summary: `Provisioned ${productName} for ${commonName}.`,
        domainId,
        eventKey: 'ssl.provisioned',
      })
      .catch(() => undefined);

    return cert;
  }

  async listActivityLogs(tenantId: string, domainId: string): Promise<DomainActivityLogDto[]> {
    await this.requireDomain(tenantId, domainId);
    return this.store.listDomainActivityLogs(tenantId, domainId, 100);
  }

  async getAuthCode(actor: AuthUser, domainId: string): Promise<string> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    let code: string | null = null;
    if (this.registrar.getAuthCode) {
      try {
        code = await this.registrar.getAuthCode(domain.nameALabel);
      } catch (err) {
        if (this.isLiveRegistrar()) {
          throw this.toWhiteLabelError(err, 'Unable to retrieve authorization code');
        }
      }
    }
    const authCode = code ?? `ZK-${domain.domainId.slice(0, 8).toUpperCase()}-EPP`;
    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'AUTH_CODE',
      action: 'AUTH_CODE_VIEWED',
      summary: `Viewed EPP authorization code for ${domain.nameALabel}`,
      detail: {},
    });
    void this.emailService
      ?.sendSecurityAlertEmail({
        userId: actor.userId,
        to: actor.email,
        name: actor.displayName,
        domainName: domain.nameALabel,
        actionTitle: 'EPP Authorization Code Viewed',
        summary: `The EPP authorization (transfer) code for ${domain.nameALabel} was accessed.`,
        domainId,
        eventKey: 'security.auth_code_viewed',
      })
      .catch(() => undefined);
    return authCode;
  }

  async transferDomainIn(actor: AuthUser, input: TransferDomainInput): Promise<{ domainName: string; status: string; externalRef: string }> {
    const clean = input.domainName.trim().toLowerCase().replace(/\.$/, '');
    let externalRef = `transfer:${clean}`;
    let expiresAt: string | undefined;

    if (this.registrar.transferDomain) {
      try {
        const res = await this.registrar.transferDomain({
          domainName: clean,
          authCode: input.authCode,
          years: input.years,
          autoRenew: input.autoRenew,
        });
        externalRef = res.externalRef;
        expiresAt = res.expiresAt;
      } catch (err) {
        if (this.isLiveRegistrar()) {
          throw this.toWhiteLabelError(err, 'Unable to initiate domain transfer');
        }
      }
    }

    const { op } = await this.store.createOperation({
      tenantId: actor.tenantId,
      idempotencyKey: `transfer:${clean}:${Date.now()}`,
      requestHash: `transfer:${clean}`,
      action: 'register',
      nameALabel: clean,
      accountId: this.registrar.accountId,
      state: 'SUBMITTING',
      years: input.years,
      priceMinor: 0,
      currency: 'USD',
    });

    const confirmed = await this.store.confirmRegistration(
      {
        operationId: op.operationId,
        tenantId: actor.tenantId,
        nameALabel: clean,
        nameULabel: clean,
        accountId: this.registrar.accountId,
        sponsorId: this.registrar.sponsorId,
        externalRef,
        expiresAt,
        source: 'inbound_transfer',
        autoRenew: input.autoRenew,
      },
      op.version,
    );

    if (confirmed.domainId) {
      await this.store.createDomainActivityLog({
        tenantId: actor.tenantId,
        domainId: confirmed.domainId,
        actorUserId: actor.userId,
        actorEmail: actor.email,
        category: 'TRANSFER',
        action: 'DOMAIN_TRANSFER_INITIATED',
        summary: `Initiated inbound transfer for ${clean} (${input.years}y)`,
        detail: { externalRef, years: input.years },
      });
    }

    void this.emailService
      ?.sendSecurityAlertEmail({
        userId: actor.userId,
        to: actor.email,
        name: actor.displayName,
        domainName: clean,
        actionTitle: 'Inbound Domain Transfer Initiated',
        summary: `An inbound transfer for ${clean} has been initiated (reference: ${externalRef}).`,
        eventKey: 'domain.transfer_initiated',
      })
      .catch(() => undefined);

    return { domainName: clean, status: 'INITIATED', externalRef };
  }

  async deleteDomain(actor: AuthUser, domainId: string): Promise<DomainRecord> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    if (domain.registrarLock) {
      throw new ProblemError(409, 'DOMAIN_LOCKED', 'Disable Domain Lock before deleting this domain');
    }
    if (this.registrar.deleteDomain) {
      try {
        await this.registrar.deleteDomain(domain.nameALabel);
      } catch (err) {
        if (this.isLiveRegistrar()) {
          throw this.toWhiteLabelError(err, 'Unable to delete domain');
        }
      }
    }
    const updated = await this.store.updateDomainSettings(actor.tenantId, domainId, {
      lifecycleState: 'DELETED',
    });
    if (!updated) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');

    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'LIFECYCLE',
      action: 'DOMAIN_DELETED',
      summary: `Deleted domain ${domain.nameALabel} (moved to redemption/deleted state)`,
      detail: {},
    });
    void this.emailService
      ?.sendSecurityAlertEmail({
        userId: actor.userId,
        to: actor.email,
        name: actor.displayName,
        domainName: updated.nameALabel,
        actionTitle: 'Domain Deletion Requested',
        summary: `${updated.nameALabel} was marked for deletion / cancellation.`,
        domainId,
        eventKey: 'domain.deleted_restored',
      })
      .catch(() => undefined);
    return updated;
  }

  async restoreDomain(actor: AuthUser, domainId: string): Promise<DomainRecord> {
    const domain = await this.requireDomain(actor.tenantId, domainId);
    let expiresAt = domain.expiresAt;
    if (this.registrar.restoreDomain) {
      try {
        const res = await this.registrar.restoreDomain(domain.nameALabel);
        if (res.expiresAt) expiresAt = res.expiresAt;
      } catch (err) {
        if (this.isLiveRegistrar()) {
          throw this.toWhiteLabelError(err, 'Unable to restore domain');
        }
      }
    }
    const updated = await this.store.updateDomainSettings(actor.tenantId, domainId, {
      lifecycleState: 'ACTIVE',
      expiresAt,
    });
    if (!updated) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');

    await this.store.createDomainActivityLog({
      tenantId: actor.tenantId,
      domainId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      category: 'LIFECYCLE',
      action: 'DOMAIN_RESTORED',
      summary: `Restored domain ${domain.nameALabel} to ACTIVE`,
      detail: { expiresAt },
    });
    void this.emailService
      ?.sendSecurityAlertEmail({
        userId: actor.userId,
        to: actor.email,
        name: actor.displayName,
        domainName: updated.nameALabel,
        actionTitle: 'Domain Restored',
        summary: `${updated.nameALabel} was restored to active status.`,
        domainId,
        eventKey: 'domain.deleted_restored',
      })
      .catch(() => undefined);
    return updated;
  }
}
