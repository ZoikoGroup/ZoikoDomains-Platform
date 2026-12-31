import { buildForwardingApp } from './forwarding-app.js';
import { ForwardingService } from './services/forwarding-service.js';
import { renderStarterPageHtml } from './services/starter-page-renderer.js';
import { SiteContactService } from './services/site-contact-form.js';
import { StarterPageGenerator } from './services/starter-page-generator.js';
import { fillGalleryPhotos, fillStarterPhotos } from './services/starter-media.js';
import { createGeminiImageDrawer } from './services/starter-ai-images.js';
import { StarterImageService } from './services/starter-image-service.js';
import { makePublishedSiteProvider, StarterPageService } from './services/starter-page-service.js';
import { createWebsiteAiProvider } from './services/website-ai-provider.js';
import { buildApp } from './app.js';
import { config, isLocalDevelopment } from './config.js';
import { pool } from './db/pool.js';
import { createRegistrar } from './registrar/index.js';
import { AddonService } from './services/addon-service.js';
import { AuthService } from './services/auth-service.js';
import { DomainDnsService } from './services/domain-dns-service.js';
import { DomainService } from './services/domain-service.js';
import { EmailService } from './services/email-service.js';
import { LifecycleJobs, LifecycleJobScheduler } from './services/lifecycle-jobs.js';
import { RegistrarDiagnostics } from './services/registrar-diagnostics.js';
import { PaymentService, RealStripeGateway } from './services/payment-service.js';
import { StripeTaxGateway, TaxService } from './services/tax-service.js';
import { InvoiceService } from './services/invoice-service.js';
import { MonitoringService } from './services/monitoring-service.js';
import { FakeMailHost } from './mail/fake-host.js';
import { GreenMailDevHost } from './mail/greenmail-dev-host.js';
import { OpenSrsMailHost } from './mail/opensrs-host.js';
import { OpenproviderMailHost } from './mail/openprovider-mail-host.js';
import type { MailHostAdapter } from './mail/host.js';
import { MailDnsLinker } from './mail/mail-dns.js';
import { ExternalMailDomains } from './mail/external-domains.js';
import { MailService } from './mail/mail-service.js';
import { MailBillingService } from './mail/mail-billing.js';
import { PostgresMailStore } from './mail/store-postgres.js';
import { ZalfieCatalogService } from './zalfie/catalog.js';
import { PostgresZalfieCatalogStore } from './zalfie/store-postgres.js';
import { ZalfieEntitlementService } from './zalfie/entitlements.js';
import { PostgresZalfieEntitlementStore } from './zalfie/entitlement-store-postgres.js';
import { PostgresZalfieCreditStore } from './zalfie/credit-store-postgres.js';
import { ZalfieMetering } from './zalfie/metering.js';
import { ZalfieCreditJobs } from './zalfie/credit-jobs.js';
import { ZalfieBillingService } from './zalfie/billing.js';
import { PostgresZalfieChargeStore } from './zalfie/billing-store-postgres.js';
import { ZalfieControls } from './zalfie/controls.js';
import { PostgresZalfieControlsStore } from './zalfie/controls-store-postgres.js';
import { ZalfieDisputes } from './zalfie/disputes.js';
import { ZalfieReports } from './zalfie/reports.js';
import { SavePlanSchema } from './zalfie/routes.js';
import { CreditCostSchema } from './zalfie/controls-routes.js';
import { WebmailLoginChallenges, WebmailTwoFactor } from './webmail/two-factor.js';
import { checkTransferReadiness } from './domain/transfer-check.js';
import { lookupCurrentNameservers } from './domain/current-nameservers.js';
import { CalDavConnector } from './webmail/calendar.js';
import { MailboxVault, WebmailTickets } from './mail/vault.js';
import { ImapSmtpConnector } from './webmail/connector.js';
import { WebmailSessions } from './webmail/sessions.js';
import { WebmailPasswordReset } from './webmail/password-reset.js';
import { randomBytes } from 'node:crypto';
import { PricingService } from './services/pricing-service.js';
import { PostgresStore } from './store/postgres.js';
import { buildInfo } from './build-info.js';

// Record the start time and source fingerprint now, not at the first health check.
buildInfo();

/** Arbitrary constant identifying the lifecycle job lock across all API instances. */
const LIFECYCLE_LOCK_KEY = 74_311_001;

/** Run fn only if this process wins the cluster-wide advisory lock; otherwise skip this pass. */
async function withAdvisoryLock(key: number, fn: () => Promise<void>): Promise<boolean> {
  const client = await pool.connect();
  try {
    const r = await client.query<{ locked: boolean }>('SELECT pg_try_advisory_lock($1) AS locked', [key]);
    if (!r.rows[0]?.locked) return false;
    try {
      await fn();
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [key]);
    }
    return true;
  } finally {
    client.release();
  }
}

async function main(): Promise<void> {
  const registrar = createRegistrar();
  const store = new PostgresStore(pool);
  if (process.env.DATA_ENCRYPTION_KEY) {
    const sealed = await store.sealPlaintextTotpSecrets();
    if (sealed) console.log(`[security] encrypted ${sealed} stored authenticator secret(s)`);
  }

  await store.ensureAccount({
    accountId: registrar.accountId,
    providerId: config.REGISTRAR_ADAPTER,
    sponsorId: registrar.sponsorId,
    mode: config.REGISTRAR_ADAPTER === 'fake' ? 'SYNTHETIC' : 'WHOLESALE',
    environment: config.REGISTRAR_ADAPTER === 'fake' ? 'TEST' : 'SANDBOX',
  });

  const emailService = new EmailService(store, {
    apiKey: config.RESEND_API_KEY,
    from: config.EMAIL_FROM,
    replyTo: config.EMAIL_REPLY_TO,
    appUrl: config.APP_PUBLIC_URL,
    strictOtp: !isLocalDevelopment,
    // Unsubscribe links must keep working across restarts; required in production.
    unsubscribeSecret: config.STEP_UP_SECRET,
  });

  const stripeGateway = config.STRIPE_SECRET_KEY
    ? new RealStripeGateway(config.STRIPE_SECRET_KEY)
    : null;
  const taxService =
    config.TAX_MODE === 'stripe' && config.STRIPE_SECRET_KEY
      ? new TaxService(new StripeTaxGateway(config.STRIPE_SECRET_KEY), { taxCode: config.STRIPE_TAX_CODE })
      : undefined;
  if (config.TAX_MODE === 'stripe' && !taxService) {
    console.warn('[tax] TAX_MODE=stripe needs STRIPE_SECRET_KEY; tax is not being charged.');
  }
  const paymentService = new PaymentService(store, stripeGateway, {
    publishableKey: config.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY,
    webhookSecret: config.STRIPE_WEBHOOK_SECRET,
    emailService,
    taxService,
    alertEmail: config.ALERT_EMAIL,
  });

  const authService = new AuthService(
    store,
    { exposeDevPreviewOtp: isLocalDevelopment, adminTwoFactorDisabled: config.ADMIN_2FA_DISABLED },
    emailService,
  );
  if (config.ADMIN_2FA_DISABLED) {
    console.warn('[security] ADMIN_2FA_DISABLED is set: admin sign-in is password-only (no second factor).');
  }
  if (config.ADMIN_BOOTSTRAP_EMAIL && config.ADMIN_BOOTSTRAP_PASSWORD) {
    try {
      await authService.ensureBootstrapAdmin({
        email: config.ADMIN_BOOTSTRAP_EMAIL,
        password: config.ADMIN_BOOTSTRAP_PASSWORD,
        name: config.ADMIN_BOOTSTRAP_NAME,
      });
      console.warn(`[security] Bootstrap admin ensured from env: ${config.ADMIN_BOOTSTRAP_EMAIL}`);
    } catch (err) {
      console.error('[security] Failed to ensure bootstrap admin:', err instanceof Error ? err.message : err);
    }
  }
  const pricingService = new PricingService(store);
  const domainDnsService = new DomainDnsService(store, registrar, emailService, {
    forwardingIpv4: config.FORWARDING_IPV4,
  });
  // Whether a published site's plan is active. Filled in below, once the Zalfie services exist (they need the stores built after this).
  const zalfieSiteGate: { isLive?: (tenantId: string, domainId: string) => Promise<boolean> } = {};
  const forwardingService = new ForwardingService(store, domainDnsService, {
    forwardingIpv4: config.FORWARDING_IPV4,
    appUrl: config.APP_PUBLIC_URL,
    publishedSite: makePublishedSiteProvider(store, (content, domainName) =>
      renderStarterPageHtml(content, domainName, { reportUrl: `${config.APP_PUBLIC_URL.replace(/\/$/, '')}/abuse` }),
      // A site whose plan ended is offline (not deleted). Only checked once free-preview rules are on.
      async (domain) => (zalfieSiteGate.isLive ? zalfieSiteGate.isLive(domain.tenantId, domain.domainId) : true),
    ),
  });
  const starterPageService = new StarterPageService(store, forwardingService);
  // Zalfie: plan catalog, per-domain access rules and the credit ledger. Credits only apply when ZALFIE_METERING_ENABLED=true.
  const zalfieCatalogStore = new PostgresZalfieCatalogStore(pool);
  const zalfieEntitlementStore = new PostgresZalfieEntitlementStore(pool);
  const zalfieCreditStore = new PostgresZalfieCreditStore(pool);
  if (config.ZALFIE_TRIALS_ENABLED) {
    // Once free-preview rules are on, only paid and grandfathered sites may publish. A site that is live today but not yet
    // marked as grandfathered would be switched off, so refuse to start until the marking has been done.
    const unmarked = await zalfieEntitlementStore.countPublishedSitesWithoutEntitlement();
    if (unmarked > 0) {
      throw new Error(
        `Refusing to start with ZALFIE_TRIALS_ENABLED=true: ${unmarked} published website(s) are not yet marked as free legacy sites. ` +
          'Run "npm run backfill:zalfie-legacy -w backend" first, then start again.',
      );
    }
  }
  const zalfieEntitlements = new ZalfieEntitlementService(zalfieEntitlementStore, store, {
    trialDays: config.ZALFIE_TRIAL_DAYS,
    graceDays: config.ZALFIE_GRACE_DAYS,
    exportDays: config.ZALFIE_EXPORT_DAYS,
  });
  if (config.ZALFIE_TRIALS_ENABLED) {
    zalfieSiteGate.isLive = async (tenantId, domainId) => (await zalfieEntitlements.getEffective(tenantId, domainId)).access.siteLive;
  }
  const zalfieChargeStore = new PostgresZalfieChargeStore(pool);
  const zalfieCreditJobs = new ZalfieCreditJobs(zalfieCreditStore, zalfieEntitlementStore, zalfieCatalogStore, { log: (m) => console.warn(m) });
  const zalfieCatalogService = new ZalfieCatalogService(zalfieCatalogStore, {
    openGates: config.ZALFIE_OPEN_GATES,
    paidEnabled: config.ZALFIE_PAID_ENABLED,
    packsEnabled: config.ZALFIE_PACKS_ENABLED,
  });

  const sendAdminAlert = async (subject: string, text: string): Promise<void> => {
    if (config.ALERT_EMAIL) await emailService.sendSystemAlert({ to: config.ALERT_EMAIL, subject: `Zoiko Domains: ${subject}`, detail: text });
    else console.warn(`[zalfie] ${subject}: ${text}`);
  };
  const zalfieControlsStore = new PostgresZalfieControlsStore(pool);
  const zalfieControls = new ZalfieControls(zalfieControlsStore, zalfieCreditStore, {
    log: (m) => console.warn(m),
    alert: sendAdminAlert,
    paidEnabled: config.ZALFIE_PAID_ENABLED,
    appliers: {
      plan: async (payload, approver) => {
        await zalfieCatalogService.savePlan(approver, SavePlanSchema.parse(payload));
      },
      credit_cost: async (payload, approver) => {
        await zalfieCatalogStore.upsertCreditCost({ ...CreditCostSchema.parse(payload), updatedBy: approver });
      },
    },
    purge: {
      retentionDays: config.ZALFIE_DRAFT_RETENTION_DAYS,
      trials: zalfieEntitlementStore,
      deleteDraft: async (tenantId, domainId) => {
        await store.deleteStarterPage(tenantId, domainId);
      },
    },
  });
  const zalfieMetering = new ZalfieMetering(zalfieEntitlements, zalfieCreditStore, zalfieCatalogStore, {
    controls: zalfieControls,
    enabled: config.ZALFIE_METERING_ENABLED,
    trials: {
      enabled: config.ZALFIE_TRIALS_ENABLED,
      edits: config.ZALFIE_TRIAL_EDITS,
      costCapMicros: Math.round(config.ZALFIE_TRIAL_COST_CAP_USD * 1_000_000),
      startsPerIpPerDay: config.ZALFIE_TRIAL_STARTS_PER_IP_PER_DAY,
      ipSalt: config.ZALFIE_IP_SALT,
    },
    log: (m) => console.warn(m),
    jobCostAlertMicros: 250_000, // alert on any single AI job costing more than $0.25
  });
  const geminiImageKey = process.env.GEMINI_API_KEY?.trim();
  const starterImageService = new StarterImageService(
    store,
    geminiImageKey
      ? createGeminiImageDrawer({ apiKey: geminiImageKey, ...(process.env.GEMINI_IMAGE_MODEL?.trim() ? { model: process.env.GEMINI_IMAGE_MODEL.trim() } : {}), log: (m) => console.warn(m) })
      : null,
    {
      dailyLimit: config.WEBSITE_AI_IMAGE_DAILY_LIMIT,
      monthlyCapUsd: config.WEBSITE_AI_MONTHLY_CAP_USD,
      costPerImageUsd: config.WEBSITE_AI_IMAGE_COST_USD,
    },
    () => new Date(),
    (m) => console.warn(m),
  );
  const starterPageGenerator = new StarterPageGenerator(
    store,
    starterPageService,
    createWebsiteAiProvider(),
    {
      dailyLimit: config.WEBSITE_AI_DAILY_LIMIT,
      monthlyCapUsd: config.WEBSITE_AI_MONTHLY_CAP_USD,
      priceInPerMtokUsd: config.WEBSITE_AI_PRICE_IN_PER_MTOK_USD,
      priceOutPerMtokUsd: config.WEBSITE_AI_PRICE_OUT_PER_MTOK_USD,
    },
    {
      meter: zalfieMetering,
      images: starterImageService,
      log: (m) => console.warn(m),
      // Stock photos for new pages, only when a Pexels key is set.
      ...(process.env.PEXELS_API_KEY?.trim()
        ? {
            photos: (c) => fillStarterPhotos(c, { apiKey: process.env.PEXELS_API_KEY!.trim(), log: (m) => console.warn(m) }),
            galleryPhotos: (c, hint) => fillGalleryPhotos(c, { apiKey: process.env.PEXELS_API_KEY!.trim(), log: (m) => console.warn(m) }, hint),
          }
        : {}),
    },
  );
  const addonService = new AddonService(store, domainDnsService);
  const domainService = new DomainService(
    store,
    registrar,
    paymentService,
    pricingService,
    emailService,
    addonService,
  );
  // Inbound transfers keep the domain's current nameservers (website and email keep working).
  domainService.setNameserverLookup((name) => lookupCurrentNameservers(name));
  domainService.setTransferChecker((name) => checkTransferReadiness(name));
  domainService.setAdminAlertEmail(config.ALERT_EMAIL);

  const seller = {
    legalName: config.SELLER_LEGAL_NAME,
    address: config.SELLER_ADDRESS ?? null,
    taxIds: (config.SELLER_TAX_IDS ?? '').split(';').map((s) => s.trim()).filter(Boolean),
  };
  const invoiceService = new InvoiceService(store, seller);
  const zalfieBilling = new ZalfieBillingService(
    {
      catalog: zalfieCatalogService,
      entitlementService: zalfieEntitlements,
      entitlements: zalfieEntitlementStore,
      charges: zalfieChargeStore,
      credits: zalfieCreditStore,
      creditJobs: zalfieCreditJobs,
      costs: zalfieCatalogStore,
      payments: paymentService,
      store,
      invoices: invoiceService,
      notices: {
        send: async (tenantId, heading, summary) => {
          const owner = await store.findOwnerEmailByTenant(tenantId);
          if (owner) await emailService.sendZalfieNoticeEmail({ userId: owner.userId, to: owner.email, name: owner.displayName, heading, summary });
        },
      },
    },
    { graceDays: config.ZALFIE_GRACE_DAYS, exportDays: config.ZALFIE_EXPORT_DAYS, logger: { error: (m) => console.error(m) } },
  );
  paymentService.setZalfieDisputeHandler(
    new ZalfieDisputes(zalfieChargeStore, zalfieControlsStore, zalfieBilling, zalfieControls, sendAdminAlert, (m) => console.warn(m)),
  );
  const zalfieReports = new ZalfieReports(zalfieChargeStore, zalfieEntitlementStore, zalfieCreditStore, { graceDays: config.ZALFIE_GRACE_DAYS });
  const monitoringService = new MonitoringService(
    {
      checkDb: async () => {
        await pool.query('SELECT 1');
      },
      checkRegistrar: async () => {
        if (!registrar.getResellerStats) {
          return { connected: true, detail: 'Registrar adapter active' };
        }
        const stats = await registrar.getResellerStats();
        return {
          connected: stats.connected,
          detail: stats.connected ? `${stats.activeDomains} active domains` : 'Registrar unavailable',
        };
      },
      emailService,
    },
    {
      alertWebhookUrl: config.ALERT_WEBHOOK_URL,
      alertEmail: config.ALERT_EMAIL,
      appPublicUrl: config.APP_PUBLIC_URL,
      intervalSeconds: config.MONITORING_INTERVAL_SECONDS,
    },
  );
  // Zoiko Mail. MAIL_PROVIDER=opensrs uses OpenSRS Hosted Email; otherwise a local stand-in.
  const mailStore = new PostgresMailStore(pool);
  const mailHostOpts = { mailHost: process.env.MAIL_PUBLIC_HOST ?? 'mail.zoikodomains.com' };
  let mailHost: MailHostAdapter;
  if (process.env.MAIL_PROVIDER === 'opensrs') {
    mailHost = new OpenSrsMailHost({
      apiUrl: process.env.OPENSRS_MAIL_API_URL ?? '',
      user: process.env.OPENSRS_MAIL_USER ?? '',
      password: process.env.OPENSRS_MAIL_PASSWORD ?? '',
      mailHost: mailHostOpts.mailHost,
      mxHost: process.env.OPENSRS_MAIL_MX_HOST ?? 'mx.a.hostedemail.com',
      spfInclude: process.env.OPENSRS_MAIL_SPF_INCLUDE ?? '_spf.hostedemail.com',
    });
  } else if (process.env.MAIL_PROVIDER === 'openprovider') {
    // Defaults to the registrar account; OPENPROVIDER_MAIL_* can point at a different one.
    const e = process.env;
    mailHost = new OpenproviderMailHost({
      apiUrl: e.OPENPROVIDER_MAIL_API_URL || e.OPENPROVIDER_API_URL || '',
      username: e.OPENPROVIDER_MAIL_USERNAME || e.OPENPROVIDER_USERNAME || '',
      password: e.OPENPROVIDER_MAIL_PASSWORD || e.OPENPROVIDER_PASSWORD || '',
      ownerHandle: e.OPENPROVIDER_MAIL_OWNER_HANDLE || e.OPENPROVIDER_DEFAULT_HANDLE || '',
      mailHost: mailHostOpts.mailHost,
      mxHost: e.OPENPROVIDER_MAIL_MX_HOST || 'mail.op-email.eu',
      // Openprovider's documented record: "mx" covers their mail servers once MX points to them.
      // (spf.op-email.eu has no SPF record, so including it made SPF fail.)
      spf: e.OPENPROVIDER_MAIL_SPF && !/spf\.op-email\.eu/i.test(e.OPENPROVIDER_MAIL_SPF) ? e.OPENPROVIDER_MAIL_SPF : 'v=spf1 mx a -all',
    });
  } else if (config.NODE_ENV !== 'production' && process.env.GREENMAIL_API_URL) {
    // Local only: mirror mailboxes/passwords to the GreenMail test server so webmail sign-in works.
    mailHost = new GreenMailDevHost(pool, process.env.GREENMAIL_API_URL, mailHostOpts);
  } else {
    if (config.NODE_ENV === 'production') {
      console.warn('[mail] MAIL_PROVIDER is not set: Zoiko Mail is using the in-memory fake host');
    }
    mailHost = new FakeMailHost(mailHostOpts);
  }
  // Email <-> domain DNS link: writes go through DomainDnsService (history, undo, zone sync).
  const mailDns = new MailDnsLinker({
    list: (tenantId, domainId) => store.listDnsRecords(tenantId, domainId),
    create: (actor, domainId, input) => domainDnsService.createDnsRecord(actor, domainId, input),
    update: (actor, domainId, recordId, patch) => domainDnsService.updateDnsRecord(actor, domainId, recordId, patch),
    remove: (actor, domainId, recordId) => domainDnsService.deleteDnsRecord(actor, domainId, recordId),
  });
  const mailService = new MailService(mailStore, store, mailHost, mailDns);
  // Email does not move with a transferred domain: purge it (mailboxes + DNS) during accept, while
  // the sender still owns the domain so the email's DNS records can be removed from the zone.
  domainService.setEmailPurger((tenantId, domainName) =>
    mailService.purgeDomainEmail({ tenantId, userId: null }, domainName),
  );
  const externalMailDomains = new ExternalMailDomains(mailStore, store, mailService, undefined, undefined, emailService);
  // One-click webmail ("Open webmail"): mailbox passwords saved encrypted under MAILBOX_VAULT_KEY.
  const vaultKey = process.env.MAILBOX_VAULT_KEY ?? '';
  const mailboxVault = vaultKey.length >= 32 ? new MailboxVault(mailStore, vaultKey) : undefined;
  const webmailTickets = new WebmailTickets();
  if (mailboxVault) mailService.enableWebmailSso(mailboxVault, webmailTickets);
  else console.warn('[mail] MAILBOX_VAULT_KEY is not set (32+ chars): "Open webmail" one-click sign-in is off.');
  mailService.enableRecoveryVerification(
    (m) => emailService.sendMailboxRecoveryVerifyEmail(m),
    process.env.WEBMAIL_SESSION_KEY || randomBytes(32).toString('hex'),
  );
  const mailBilling = new MailBillingService(mailStore, store, paymentService, mailHost, {
    logger: console,
    invoices: invoiceService,
    email: emailService,
    // Only production owns the live Openprovider mail account; a dev copy must never cancel its seats.
    releaseUnusedSeats: config.NODE_ENV === 'production' && process.env.MAIL_RELEASE_UNUSED_SEATS !== 'false',
  });
  const webmailSessions = new WebmailSessions(process.env.WEBMAIL_SESSION_KEY);
  // Suspending a mailbox signs it out of webmail right away.
  mailService.setSuspendHandler((address) => webmailSessions.destroyForAddress(address));
  const webmailConnector = new ImapSmtpConnector({
    imapHost: process.env.WEBMAIL_IMAP_HOST ?? '127.0.0.1',
    imapPort: Number(process.env.WEBMAIL_IMAP_PORT ?? 3143),
    imapSecure: process.env.WEBMAIL_IMAP_SECURE === 'true',
    smtpHost: process.env.WEBMAIL_SMTP_HOST ?? '127.0.0.1',
    smtpPort: Number(process.env.WEBMAIL_SMTP_PORT ?? 3025),
    smtpSecure: process.env.WEBMAIL_SMTP_SECURE === 'true',
    allowInsecureTls: config.NODE_ENV !== 'production' && process.env.WEBMAIL_ALLOW_INSECURE_TLS === 'true',
  });
  const registrarDiagnostics = new RegistrarDiagnostics(store, registrar, emailService, config.ALERT_EMAIL, {
    info: (m) => console.log(m),
    warn: (m) => console.warn(m),
    error: (m) => console.error(m),
  });
  registrarDiagnostics.start();
  const lifecycleRef: { current: { jobs: LifecycleJobs; scheduler: LifecycleJobScheduler } | null } = { current: null };
  const app = buildApp(domainService, authService, {
    logger: true,
    lifecycle: lifecycleRef,
    registrarDiagnostics,
    riskSweep: config.ALERT_EMAIL ? { alertEmail: config.ALERT_EMAIL, intervalMs: 6 * 60 * 60 * 1000 } : undefined,
    seller,
    invoiceService,
    monitoringService,
    mailService,
    mailBilling,
    externalMailDomains,
    zalfieCatalog: zalfieCatalogService,
    zalfieBilling,
    zalfieControls: { controls: zalfieControls, store: zalfieControlsStore, costs: zalfieCatalogStore, reports: zalfieReports },
    zalfieEntitlements,
    zalfieMeter: zalfieMetering,
    zalfiePublishGate: config.ZALFIE_TRIALS_ENABLED ? zalfieEntitlements : undefined,
    // Webmail reads/sends through the reseller's mail servers (local: GreenMail test server).
    webmail: {
      connector: webmailConnector,
      sessions: webmailSessions,
      twoFactor: new WebmailTwoFactor(mailStore),
      loginChallenges: new WebmailLoginChallenges(),
      // Calendar: CalDAV on the mail server (Openprovider/SOGo: https://mail.op-email.eu/SOGo/dav/).
      calendar: process.env.WEBMAIL_CALDAV_URL ? new CalDavConnector({ baseUrl: process.env.WEBMAIL_CALDAV_URL }) : undefined,
      mailStore,
      vault: mailboxVault,
      tickets: webmailTickets,
      mailHost,
      passwordReset: new WebmailPasswordReset(
        mailStore,
        mailHost,
        (m) => emailService.sendMailboxResetCodeEmail(m),
        process.env.WEBMAIL_SESSION_KEY || randomBytes(32).toString('hex'),
      ),
    },
    abuseEmail: config.ABUSE_EMAIL,
    isProduction: config.NODE_ENV === 'production',
    trustProxy: config.TRUST_PROXY,
    geoLocalDevLookup: isLocalDevelopment,
    paymentService,
    pricingService,
    domainDnsService,
    emailService,
    store,
    registrar,
    forwardingService,
    starterPageService,
    starterPageGenerator,
    starterImageService,
    allowedOrigins: allowedOrigins(),
  });
  await app.listen({ port: config.PORT, host: config.HOST });

  // Public server for forwarded / parked domains (own port; Caddy in front for HTTPS).
  // Contact forms on published websites: messages are emailed to the account owner.
  const siteContact = new SiteContactService(store, forwardingService, emailService, {
    secret: config.STEP_UP_SECRET,
    reportUrl: `${config.APP_PUBLIC_URL.replace(/\/$/, '')}/abuse`,
    log: (msg) => console.warn('[contact-form]', msg),
  });
  const forwardingApp = config.FORWARDING_PORT ? buildForwardingApp(forwardingService, { logger: true, contact: siteContact }) : null;
  if (forwardingApp) {
    // Only Caddy on this machine should reach it; the internet talks to Caddy.
    await forwardingApp.listen({ port: config.FORWARDING_PORT!, host: config.FORWARDING_HOST });
    if (!config.FORWARDING_IPV4) app.log.warn('[forwarding] FORWARDING_IPV4 not set: DNS is not pointed automatically');
  }

  let scheduler: LifecycleJobScheduler | null = null;
  {
    // Built even when the timer is off so an admin can still run a pass by hand.
    const jobs = new LifecycleJobs(
      store,
      registrar,
      domainService,
      paymentService,
      emailService,
      { autoRenewLeadDays: config.AUTO_RENEW_LEAD_DAYS },
      { info: (m) => app.log.info(m), warn: (m) => app.log.warn(m), error: (m) => app.log.error(m) },
    );
    jobs.forwarding = forwardingService;
    jobs.starterPages = starterPageService;
    jobs.invoices = invoiceService;
    jobs.mailBilling = mailBilling;
    jobs.zalfieCredits = zalfieCreditJobs;
    jobs.zalfieBilling = zalfieBilling;
    jobs.zalfieControls = zalfieControls;
    jobs.externalMailDomains = externalMailDomains;
    scheduler = new LifecycleJobScheduler(
      jobs,
      config.JOBS_INTERVAL_SECONDS * 1000,
      (fn) => withAdvisoryLock(LIFECYCLE_LOCK_KEY, fn),
      { info: (m) => app.log.info(m), warn: (m) => app.log.warn(m), error: (m) => app.log.error(m) },
    );
    lifecycleRef.current = { jobs, scheduler };
    if (config.JOBS_ENABLED) {
      scheduler.start();
      app.log.info(`[lifecycle] jobs every ${config.JOBS_INTERVAL_SECONDS}s`);
    }
  }

  if (config.MONITORING_ENABLED) {
    monitoringService.start();
    app.log.info(`[monitoring] uptime checks every ${config.MONITORING_INTERVAL_SECONDS}s`);
  }

  const shutdown = async () => {
    monitoringService.stop();
    await scheduler?.stop();
    await registrarDiagnostics.stop();
    await forwardingApp?.close();
    await app.close();
    await pool.end();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

/** The web app's own origin, any configured extras, and in development the usual local hosts. */
function allowedOrigins(): string[] {
  const list = [new URL(config.APP_PUBLIC_URL).origin];
  for (const o of (config.CORS_ALLOWED_ORIGINS ?? '').split(',').map((x) => x.trim()).filter(Boolean)) {
    list.push(new URL(o).origin);
  }
  if (isLocalDevelopment) {
    for (const p of ['3000', '3001']) list.push(`http://localhost:${p}`, `http://127.0.0.1:${p}`);
  }
  return list;
}
