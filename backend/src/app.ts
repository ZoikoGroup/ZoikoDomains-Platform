import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { whiteLabel } from './domain/white-label.js';
import { buildInfo } from './build-info.js';
import QRCode from 'qrcode';
import { SHARE_LINK_DAYS, newShareCode, shareExpiry } from './services/preview-share.js';

/** What has been refunded so far on an order (price + tax); legacy fully refunded orders count in full. */
function refundedSoFar(o: { paymentState: string; totalMinor: number; taxMinor?: number; refundedMinor?: number }): number {
  return o.paymentState === 'REFUNDED' ? o.totalMinor + (o.taxMinor ?? 0) : (o.refundedMinor ?? 0);
}

function resolveFrontendOrigin(req: FastifyRequest): string {
  const configured = process.env.FRONTEND_URL ?? process.env.APP_URL;
  if (configured) return configured.replace(/\/$/, '');
  const referer = req.headers.referer;
  if (referer) {
    try {
      return new URL(referer).origin;
    } catch {
      // Ignore malformed referer
    }
  }
  const host = req.headers['x-forwarded-host'] ?? req.headers.host;
  const proto = req.headers['x-forwarded-proto'] ?? 'http';
  if (typeof host === 'string' && host.length > 0) {
    return `${proto}://${host.replace(/:3000$/, ':3001')}`;
  }
  return 'http://localhost:3001';
}
import { introRequiredYears, maxDiscountMinor, minimumChargeMinor } from './domain/margin-guard.js';
import { resolveVisitorGeo } from './services/geo.js';
import { DnsTemplateService } from './services/dns-template-service.js';
import type { ForwardingService } from './services/forwarding-service.js';
import type { StarterPageService } from './services/starter-page-service.js';
import { GenerateInputSchema, StarterPageGenerator } from './services/starter-page-generator.js';
import { STOP_MESSAGES, StarterImageService } from './services/starter-image-service.js';
import type { ImageSlot } from './services/starter-ai-images.js';
import { renderStarterPageHtml } from './services/starter-page-renderer.js';
import { starterFontDataUrl } from './services/starter-fonts.js';
import { createWebsiteAiProvider } from './services/website-ai-provider.js';
import type { MonitoringService } from './services/monitoring-service.js';
import { buildChatbotReply } from './services/chatbot-service.js';
import { enhanceChatbotReplyWithLlm } from './services/chatbot-llm.js';
import { BulkService } from './services/bulk-service.js';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import {
  BulkDnsRequestSchema,
  BulkQuoteRequestSchema,
  BulkSearchRequestSchema,
  BatchCheckoutRequestSchema,
  ChangePasswordSchema,
  CreateChildNameserverSchema,
  CreateCouponSchema,
  CreateDnsRecordSchema,
  CreateOrderRequestSchema,
  CreatePaymentIntentRequestSchema,
  CreateQuoteRequestSchema,
  SaveRedirectRequestSchema,
  SetParkingSchema,
  CreateSupportTicketSchema,
  DisableTotpSchema,
  EnableTotpSchema,
  ForgotPasswordEmailSchema,
  LinkSocialAccountSchema,
  LoginRequestSchema,
  UpdateAddonPricingRuleSchema,
  UpdateCouponSchema,
  UpdateQuoteAddonsSchema,
  RegistryDataSchema,
  CreateAbuseReportSchema,
  ABUSE_CATEGORIES,
  ValidateCouponRequestSchema,
  AddonKeySchema,
  OtpVerificationSchema,
  ResetPasswordSchema,
  SignupAccountSchema,
  SignupProfileSchema,
  UpdateDnsRecordSchema,
  UpdateDnssecSchema,
  UpdateDomainContactsSchema,
  UpdateEmailPreferencesSchema,
  UpdateNameserversSchema,
  MoveDnsToZoikoSchema,
  UpdateProfileSchema,
  UpdateSiteTickerSchema,
  UpdateTldPricingRuleSchema,
  UpdateUsernameSchema,
  VerifyStepUpSchema,
  VerifyTwoFactorLoginSchema,
  type AuthUser,
  UpsertIntroOfferSchema,
  EXTENSIONS_CATALOG,
  extractChatbotDomainsFromText,
  isChatbotRedirectRequest,
  findTldPolicy,
  generateDomainIdeaCandidates,
  transferRuleFor,
  formatMoneyMinor,
  normalizeTaxId,
  validateTaxId,
  StarterPageContentSchema,
  starterSubPageContent,
  STARTER_PAGE_CATEGORY_INFO,
  STARTER_PAGE_EXPIRY_NOTICE,
  STARTER_PAGE_LAUNCH_CATEGORIES,
} from '@zoiko/shared';
import { matchBlocklist, normalizeBlocklistValue } from './domain/fraud.js';
import type { BlocklistKind } from './store/types.js';
import { brandedDefaultNameservers } from './domain/nameservers.js';
import { z } from 'zod';
import type { RegistrarAdapter } from './registrar/types.js';
import { RegistrarError } from './registrar/types.js';
import { addonAvailability } from './domain/addons.js';
import type { MailService } from './mail/mail-service.js';
import type { RegistrarDiagnostics } from './services/registrar-diagnostics.js';
import { LIFECYCLE_STEPS, type LifecycleJobs, type LifecycleJobScheduler } from './services/lifecycle-jobs.js';
import type { MailBillingService } from './mail/mail-billing.js';
import { registerMailRoutes } from './mail/routes.js';
import type { ZalfieCatalogService } from './zalfie/catalog.js';
import type { ZalfieEntitlementService } from './zalfie/entitlements.js';
import type { GenerationMeter } from './zalfie/metering.js';
import type { ZalfieBillingService } from './zalfie/billing.js';
import { registerZalfieRoutes } from './zalfie/routes.js';
import { registerZalfieControlRoutes } from './zalfie/controls-routes.js';
import type { ZalfieControls } from './zalfie/controls.js';
import type { ZalfieControlsStore } from './zalfie/controls-store.js';
import type { ZalfieReports } from './zalfie/reports.js';
import type { ZalfieCatalogStore } from './zalfie/store.js';
import type { ExternalMailDomains } from './mail/external-domains.js';
import { registerWebmailRoutes, type WebmailRouteDeps } from './webmail/routes.js';
import { ProblemError } from './services/errors.js';
import type { AuthService } from './services/auth-service.js';
import type { DomainDnsService } from './services/domain-dns-service.js';
import type { DomainService } from './services/domain-service.js';
import type { EmailService } from './services/email-service.js';
import type { PaymentService } from './services/payment-service.js';
import { calculateRetailMinor, type PricingService } from './services/pricing-service.js';
import {
  ADMIN_ROLES,
  adminCan,
  adminPermissionList,
  effectiveAdminRole,
  type AdminPermission,
  type AdminRole,
} from './services/admin-permissions.js';
import { buildCustomerReportPdf, type CustomerReportData } from './services/customer-report-pdf.js';
import type { InvoiceService } from './services/invoice-service.js';
import type { Store } from './store/types.js';
import { refundWouldBeForDeliveredDomain, verifyTransfer } from './services/transfer-verify.js';
import { buildEvidencePdf, buildZipArchive } from './services/evidence-pack.js';

const SESSION_COOKIE = 'zoiko_session';
const STEP_UP_COOKIE = 'zoiko_stepup';

const indexHtmlUrl = new URL('../public/index.html', import.meta.url);
const loadIndexHtml = () => readFileSync(indexHtmlUrl, 'utf8');
const cachedIndexHtml = loadIndexHtml();

const registerBody = z.object({
  domainName: z.string().min(1).max(300),
  years: z.number().int().min(1).max(10).default(1),
  expectedPriceMinor: z.number().int().nonnegative(),
  currency: z.string().length(3).default('USD'),
});

const availabilityQuery = z.object({
  names: z.string().min(1).transform((s) => s.split(',').map((n) => n.trim()).filter(Boolean)),
});

const signupBody = z.object({
  account: SignupAccountSchema,
  profile: SignupProfileSchema,
});

const verifyOtpBody = z.object({
  email: z.string().trim().email(),
  code: OtpVerificationSchema.shape.code,
});

const completeTwoFactorBody = z.object({
  twoFactorEnabled: z.boolean(),
  twoFactorMethod: z.enum(['authenticator', 'email']).optional(),
});

const confirmResetBody = z.object({
  email: ForgotPasswordEmailSchema.shape.email,
  code: OtpVerificationSchema.shape.code,
  password: ResetPasswordSchema.shape.password,
  confirmPassword: ResetPasswordSchema.shape.confirmPassword,
});

const domainSettingsBody = z.object({
  autoRenew: z.boolean().optional(),
  registrarLock: z.boolean().optional(),
  dnssecEnabled: z.boolean().optional(),
  privacyEnabled: z.boolean().optional(),
});

/** Apply one settings change to up to 100 of the caller's domains at once. */
const bulkDomainSettingsBody = z.object({
  domainIds: z.array(z.string().uuid('Invalid identifier')).min(1).max(100),
  patch: domainSettingsBody.refine(
    (p) => Object.values(p).some((v) => v !== undefined),
    'Choose at least one setting to change',
  ),
});

const tldParamSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine((v) => v === '*' || /^\.?[a-z0-9-]+(\.[a-z0-9-]+)*$/i.test(v), 'Invalid TLD format');

const uuidParamSchema = z.string().uuid('Invalid identifier');

/** Version of the customer terms shown at checkout; bump when the wording of the terms changes. */
const TERMS_VERSION = '2026-12-16';

function extractRequestLocation(req: FastifyRequest): string | undefined {
  const rawCity = (req.headers['x-vercel-ip-city'] ?? req.headers['x-geo-city']) as string | undefined;
  // Vercel sends the city percent-encoded ("S%C3%A3o%20Paulo").
  const city = (() => {
    try {
      return rawCity ? decodeURIComponent(rawCity) : undefined;
    } catch {
      return rawCity;
    }
  })();
  const country = (
    req.headers['cf-ipcountry'] ??
    req.headers['x-vercel-ip-country'] ??
    req.headers['x-geo-country']
  ) as string | undefined;
  const parts = [city, country].map((v) => v?.trim()).filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : undefined;
}

function readCookie(req: FastifyRequest, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return undefined;
}

function setSessionCookie(reply: FastifyReply, rawToken: string, maxAgeSec: number, isProd: boolean) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isProd) parts.push('Secure');
  reply.header('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(reply: FastifyReply, isProd: boolean) {
  const parts = [
    `${SESSION_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isProd) parts.push('Secure');
  reply.header('Set-Cookie', parts.join('; '));
}

function requireIdempotencyKey(req: FastifyRequest): string {
  const key = req.headers['idempotency-key'];
  if (typeof key !== 'string' || key.length < 8 || key.length > 128) {
    throw new ProblemError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Send an Idempotency-Key header (8–128 chars)');
  }
  return key;
}

export function buildApp(
  service: DomainService,
  authService: AuthService,
  opts: {
    logger?: boolean;
    isProduction?: boolean;
    paymentService?: PaymentService;
    pricingService?: PricingService;
    domainDnsService?: DomainDnsService;
    emailService?: EmailService;
    /** Background reconciliation that emails new high-severity issues to this address. */
    riskSweep?: { alertEmail: string; intervalMs: number };
    store?: Store;
    registrar?: RegistrarAdapter;
    forwardingService?: ForwardingService;
    /** Starter websites: customer builder + admin list and suspend. */
    starterPageService?: StarterPageService;
    starterPageGenerator?: StarterPageGenerator;
    /** AI pictures for websites (hero, gallery, cards, background). Without it the picture routes answer "not switched on". */
    starterImageService?: StarterImageService;
    /** Browser origins allowed to call the API with cookies (the web app). Others get no CORS and cannot change data. */
    allowedOrigins?: string[];
    /** Local development: resolve the visitor country from this machine's own connection. */
    geoLocalDevLookup?: boolean;
    /** Trusted proxy IPs/CIDRs for X-Forwarded-For (see TRUST_PROXY). */
    trustProxy?: string[];
    /** Seller details printed on invoices. */
    seller?: { legalName: string; address: string | null; taxIds: string[] };
    /** Numbered PDF invoices and credit notes. */
    invoiceService?: InvoiceService;
    /** Zoiko Mail (email for domains). */
    mailService?: MailService;
    mailBilling?: MailBillingService;
    /** Zalfie plan catalog (prices, credits, limits). */
    zalfieCatalog?: ZalfieCatalogService;
    /** Zalfie per-domain access rules (trial, paid, grandfathered). */
    zalfieEntitlements?: ZalfieEntitlementService;
    /** Zalfie credit quotes ("this will use up to N credits"). */
    zalfieMeter?: GenerationMeter;
    /** Zalfie paid plans: checkout, renewals, plan changes, refunds. */
    zalfieBilling?: ZalfieBillingService;
    /** Zalfie admin controls: free-preview pause, abuse flags and blocks, second approver, credit costs, chargebacks, reports. */
    zalfieControls?: { controls: ZalfieControls; store: ZalfieControlsStore; costs: Pick<ZalfieCatalogStore, 'listCreditCosts' | 'upsertCreditCost'>; reports?: ZalfieReports };
    /** When set, only paid, grace-period and grandfathered sites may publish. A free preview stays private. */
    zalfiePublishGate?: Pick<ZalfieEntitlementService, 'assertCanPublish'>;
    externalMailDomains?: ExternalMailDomains;
    /** Zoiko webmail (mail.zoikodomains.com) backed by the reseller's IMAP/SMTP servers. */
    webmail?: Omit<WebmailRouteDeps, 'isProd'>;
    /** Inbox alerted about public abuse reports. */
    abuseEmail?: string;
    /** Uptime monitoring & error tracking service. */
    monitoringService?: MonitoringService;
    /** Background lifecycle jobs; filled in by the server once they are built (admin Jobs tab). */
    lifecycle?: { current: { jobs: LifecycleJobs; scheduler: LifecycleJobScheduler } | null };
    /** Registrar API log, balance alerts and force-sync (admin Registrar tab). */
    registrarDiagnostics?: RegistrarDiagnostics;
  } = {},
): FastifyInstance {
  const isProd = opts.isProduction ?? process.env.NODE_ENV === 'production';
  const paymentService = opts.paymentService;
  const pricingService = opts.pricingService;
  const domainDnsService = opts.domainDnsService;
  const emailService = opts.emailService;
  const adminStore = opts.store;
  const registrar = opts.registrar;
  const forwarding = opts.forwardingService;
  const monitoringService = opts.monitoringService;
  const allowedOrigins = new Set((opts.allowedOrigins ?? []).map((o) => o.replace(/\/$/, '').toLowerCase()));
  const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
  /** Per-domain cooldown (ms since epoch) for customer-triggered registrant-verification resends. */
  const verificationResendAt = new Map<string, number>();
  const VERIFICATION_RESEND_COOLDOWN_MS = 60_000;
  // Rate-limit internal-transfer sends per sender to curb spam/abuse (#15): recent send timestamps.
  const internalTransferSends = new Map<string, number[]>();
  const INTERNAL_TRANSFER_WINDOW_MS = 60_000;
  const INTERNAL_TRANSFER_MAX_PER_WINDOW = 5;
  const bulkService = opts.store ? new BulkService(opts.store, service, domainDnsService) : undefined;
  const templates = opts.store && domainDnsService ? new DnsTemplateService(opts.store, domainDnsService) : undefined;
  const requireTemplates = () => {
    if (!templates) throw new ProblemError(503, 'DNS_UNAVAILABLE', 'DNS management not configured');
    return templates;
  };
  const requireBulk = () => {
    if (!bulkService) throw new ProblemError(503, 'BULK_UNAVAILABLE', 'Bulk tools are not configured');
    return bulkService;
  };

  const app = Fastify({
    trustProxy: opts.trustProxy && opts.trustProxy.length ? opts.trustProxy : false,
    logger: opts.logger
      ? {
          redact: [
            'req.headers.authorization',
            'req.headers.cookie',
            'req.headers["idempotency-key"]',
            // Never write credentials or one-time codes to logs, even inside error objects.
            '*.password', '*.currentPassword', '*.newPassword', '*.authCode',
            '*.totpSecret', '*.secret', '*.token', '*.stepUpToken', '*.challengeToken',
          ],
        }
      : false,
  });

  const rateBuckets = new Map<string, { count: number; resetAt: number }>();

  function getRateRule(url: string): { bucket: string; limit: number; windowMs: number } | null {
    const path = url.split('?')[0] ?? url;
    if (!path.startsWith('/v1/')) return null;
    if (
      path === '/v1/auth/login' ||
      path === '/v1/auth/login/verify-2fa' ||
      path === '/v1/admin/auth/login' ||
      path === '/v1/admin/auth/login/verify-2fa' ||
      path === '/v1/auth/signup' ||
      path.startsWith('/v1/auth/signup/') ||
      path.startsWith('/v1/auth/step-up/') ||
      path.startsWith('/v1/auth/password') ||
      path === '/v1/webmail/login' ||
      path === '/v1/webmail/sso' ||
      path === '/v1/webmail/login/2fa' ||
      path.startsWith('/v1/webmail/2fa/') ||
      path === '/v1/webmail/password/change'
    ) {
      return { bucket: `auth:${path}`, limit: 20, windowMs: 60_000 };
    }
    if (path === '/v1/abuse-reports') {
      return { bucket: 'abuse-reports', limit: 5, windowMs: 10 * 60_000 };
    }
    if (path === '/v1/monitoring/client-errors') {
      return { bucket: 'client-errors', limit: 30, windowMs: 60_000 };
    }
    if (path === '/v1/support/chat/transcribe') {
      return { bucket: 'support-transcribe', limit: 20, windowMs: 60_000 };
    }
    if (path === '/v1/support/chat') {
      return { bucket: 'support-chat', limit: 30, windowMs: 60_000 };
    }
    if (path === '/v1/domains/transfer-check') {
      return { bucket: 'transfer-check', limit: 30, windowMs: 60_000 };
    }
    if (path === '/v1/domains/availability') {
      return { bucket: 'availability', limit: 120, windowMs: 60_000 };
    }
    return { bucket: 'api', limit: 300, windowMs: 60_000 };
  }

  app.addHook('onRequest', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    reply.header('X-XSS-Protection', '0');
    // JSON API: nothing may be loaded or framed from its responses.
    reply.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    reply.header('Cross-Origin-Resource-Policy', 'same-site');
    if (isProd) {
      reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    // CORS: only the web app's own origin may read responses with the user's cookies.
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/$/, '').toLowerCase() : '';
    const trusted = origin !== '' && allowedOrigins.has(origin);
    reply.header('Vary', 'Origin');
    if (trusted) {
      reply.header('Access-Control-Allow-Origin', req.headers.origin as string);
      reply.header('Access-Control-Allow-Credentials', 'true');
      reply.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      reply.header('Access-Control-Allow-Headers', 'Content-Type, Idempotency-Key');
    }
    if (req.method === 'OPTIONS') {
      return reply.code(204).send();
    }
    // CSRF: a browser always sends Origin on cross-site writes. Refuse writes from any other
    // site. Stripe webhooks are server-to-server (no Origin) and are signature-checked.
    if (origin && !trusted && !SAFE_METHODS.has(req.method) && !req.url.startsWith('/v1/webhooks/') && !req.url.startsWith('/v1/email/unsubscribe')) {
      throw new ProblemError(403, 'ORIGIN_NOT_ALLOWED', 'This request came from a site that is not allowed to make changes');
    }

    const rule = getRateRule(req.url);
    if (rule) {
      const now = Date.now();
      if (rateBuckets.size > 5000) {
        for (const [k, v] of rateBuckets.entries()) {
          if (v.resetAt <= now) rateBuckets.delete(k);
        }
      }
      const key = `${req.ip}:${rule.bucket}`;
      const existing = rateBuckets.get(key);
      if (!existing || existing.resetAt <= now) {
        rateBuckets.set(key, { count: 1, resetAt: now + rule.windowMs });
      } else {
        existing.count += 1;
        if (existing.count > rule.limit) {
          const retryAfter = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
          reply.header('Retry-After', String(retryAfter));
          throw new ProblemError(
            429,
            'RATE_LIMIT_EXCEEDED',
            'Too many requests. Please wait a moment and try again.',
          );
        }
      }
    }
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ProblemError) {
      return reply.status(err.status).type('application/problem+json').send({
        type: `https://zoikodomains.com/problems/${err.code.toLowerCase()}`,
        title: err.code,
        status: err.status,
        // Customers never see upstream provider names; admin screens get the raw text for support.
        detail: req.url.startsWith('/v1/admin') ? err.message : whiteLabel(err.message),
        instance: req.url,
        ...err.extra,
      });
    }
    if (err instanceof z.ZodError) {
      return reply.status(422).type('application/problem+json').send({
        type: 'https://zoikodomains.com/problems/validation_error',
        title: 'VALIDATION_ERROR',
        status: 422,
        detail: err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
        instance: req.url,
      });
    }
    // A registrar/registry failure is an upstream (502) condition, not an unexpected crash. Surface
    // its reason (white-labelled for customers, raw on admin screens) instead of a bare 500 so the
    // user — and our logs — see what the registry actually refused.
    if (err instanceof RegistrarError) {
      req.log.error(err);
      monitoringService?.captureError({
        source: 'backend',
        route: req.url,
        message: err.message,
        statusCode: 502,
        stack: err.stack ?? null,
      });
      return reply.status(502).type('application/problem+json').send({
        type: 'https://zoikodomains.com/problems/registrar_error',
        title: 'REGISTRAR_ERROR',
        status: 502,
        detail: req.url.startsWith('/v1/admin')
          ? err.message
          : whiteLabel(err.message) || 'The domain registry could not complete this request. Please try again shortly.',
        instance: req.url,
      });
    }
    const fastifyStatus = (err as { statusCode?: number }).statusCode;
    if (typeof fastifyStatus === 'number' && fastifyStatus >= 400 && fastifyStatus < 500) {
      return reply.status(fastifyStatus).type('application/problem+json').send({
        type: 'https://zoikodomains.com/problems/bad_request',
        title: 'BAD_REQUEST',
        status: fastifyStatus,
        detail: err instanceof Error ? err.message : 'Bad request',
        instance: req.url,
      });
    }
    req.log.error(err);
    monitoringService?.captureError({
      source: 'backend',
      route: req.url,
      message: err instanceof Error ? err.message : String(err),
      statusCode: 500,
      stack: err instanceof Error ? err.stack : null,
    });
    return reply.status(500).type('application/problem+json').send({
      type: 'about:blank',
      title: 'INTERNAL_ERROR',
      status: 500,
      detail: 'Unexpected error',
      instance: req.url,
    });
  });

  app.addHook('onSend', async (req, reply, payload) => {
    const renewed = (req as FastifyRequest & { renewedSession?: { token: string; maxAgeSec: number } }).renewedSession;
    if (renewed && !reply.hasHeader('set-cookie') && reply.statusCode < 400) setSessionCookie(reply, renewed.token, renewed.maxAgeSec, isProd);
    return payload;
  });

  async function requireSession(req: FastifyRequest, requireCompletedOnboarding = true): Promise<AuthUser> {
    const token = readCookie(req, SESSION_COOKIE);
    const user = await authService.getSessionUser(token);
    if (!user || !user.emailVerified) {
      throw new ProblemError(401, 'AUTHENTICATION_REQUIRED', 'Sign in with a verified account to continue');
    }
    // Using the site keeps the session going; the cookie is refreshed with the reply (see the onSend hook).
    try {
      const renewed = await authService.renewSession(token);
      if (renewed && token) (req as FastifyRequest & { renewedSession?: { token: string; maxAgeSec: number } }).renewedSession = { token, maxAgeSec: renewed.maxAgeSec };
    } catch { /* renewing is best effort */ }
    if (requireCompletedOnboarding && !user.onboardingCompleted) {
      throw new ProblemError(403, 'ONBOARDING_INCOMPLETE', 'Complete account onboarding before continuing');
    }
    return user;
  }

  async function requireAdmin(req: FastifyRequest, permission: AdminPermission): Promise<AuthUser> {
    const user = await requireSession(req);
    if (user.role !== 'admin') {
      throw new ProblemError(403, 'ADMIN_REQUIRED', 'Administrator access is required');
    }
    if (!adminCan(user, permission)) {
      throw new ProblemError(
        403,
        'ADMIN_ROLE_FORBIDDEN',
        'Your administrator role does not allow this action. Ask a super admin if you need access.',
      );
    }
    return user;
  }

  app.get('/', async (_req, reply) =>
    reply
      .type('text/html; charset=utf-8')
      .send(isProd ? cachedIndexHtml : loadIndexHtml()),
  );

  app.get('/health', async () => ({ status: 'ok' }));
  // `service` lets deploy checks confirm which build is live.
  app.get('/v1/health', async () => ({ status: 'ok', service: 'zoiko-domains-api', ...buildInfo() }));

  app.get('/v1/health/ready', async (_req, reply) => {
    try {
      if (adminStore) {
        await adminStore.listPricingRules();
      } else {
        await service.listOrders('__ready_probe__');
      }
      return { status: 'ready', db: 'ok' };
    } catch {
      return reply.status(503).send({ status: 'not_ready', db: 'error' });
    }
  });

  app.post('/v1/monitoring/client-errors', async (req, reply) => {
    const body = z
      .object({
        route: z.string().trim().min(1).max(200),
        message: z.string().trim().min(1).max(500),
        stack: z.string().max(2000).optional(),
      })
      .parse(req.body);
    monitoringService?.captureError({
      source: 'frontend',
      route: body.route,
      message: body.message,
      statusCode: null,
      stack: body.stack ?? null,
    });
    return reply.status(202).send({ accepted: true });
  });

  const statusHistory: Array<{
    checkedAt: string;
    overall: 'operational' | 'degraded' | 'outage';
    avgLatencyMs: number;
  }> = [];
  const statusIncidents: Array<{
    id: string;
    component: string;
    status: 'degraded' | 'outage';
    message: string;
    detectedAt: string;
  }> = [];

  app.get('/v1/status', async () => {
    const checkedAt = new Date().toISOString();
    type ComponentStatus = 'operational' | 'degraded' | 'outage';
    interface StatusComponent {
      id: string;
      name: string;
      description: string;
      group: 'Core Platform' | 'Domain & DNS Services' | 'Billing & Communications';
      status: ComponentStatus;
      latencyMs: number | null;
      detail: string;
    }

    const components: StatusComponent[] = [];

    // 1. Platform API & Auth
    const apiStart = performance.now();
    components.push({
      id: 'platform-api',
      name: 'Platform API & Authentication',
      description: 'REST API, session management, 2FA, and account services',
      group: 'Core Platform',
      status: 'operational',
      latencyMs: Math.max(1, Math.round(performance.now() - apiStart)),
      detail: 'Responding normally',
    });

    // 2. Database Store (real query latency)
    const dbStart = performance.now();
    try {
      if (adminStore) {
        await adminStore.listPricingRules();
      } else {
        await service.listOrders('__status_probe__');
      }
      components.push({
        id: 'database',
        name: 'Database & Persistence',
        description: 'PostgreSQL primary store, migrations, and session ledger',
        group: 'Core Platform',
        status: 'operational',
        latencyMs: Math.max(1, Math.round(performance.now() - dbStart)),
        detail: adminStore ? 'Database query succeeded' : 'Store responding',
      });
    } catch (err) {
      components.push({
        id: 'database',
        name: 'Database & Persistence',
        description: 'PostgreSQL primary store, migrations, and session ledger',
        group: 'Core Platform',
        status: 'outage',
        latencyMs: Math.round(performance.now() - dbStart),
        detail: err instanceof Error ? err.message : 'Database probe failed',
      });
    }

    // 3. Domain Registrar & Availability Engine
    const regStart = performance.now();
    if (registrar?.getResellerStats) {
      try {
        const stats = await registrar.getResellerStats();
        const regLatency = Math.max(1, Math.round(performance.now() - regStart));
        components.push({
          id: 'registrar',
          name: 'Domain Registrar & Availability',
          description: 'Live domain search, registration, renewals, and transfers',
          group: 'Domain & DNS Services',
          status: stats.connected ? 'operational' : 'degraded',
          latencyMs: regLatency,
          detail: stats.connected
            ? `Registrar API connected (${stats.activeDomains} active domains)`
            : 'Registrar connection degraded',
        });
      } catch (err) {
        components.push({
          id: 'registrar',
          name: 'Domain Registrar & Availability',
          description: 'Live domain search, registration, renewals, and transfers',
          group: 'Domain & DNS Services',
          status: 'degraded',
          latencyMs: Math.round(performance.now() - regStart),
          detail: err instanceof Error ? err.message : 'Registrar probe failed',
        });
      }
    } else {
      try {
        await service.checkAvailability(['zoiko-health-probe.com']);
        components.push({
          id: 'registrar',
          name: 'Domain Registrar & Availability',
          description: 'Live domain search, registration, renewals, and transfers',
          group: 'Domain & DNS Services',
          status: 'operational',
          latencyMs: Math.max(1, Math.round(performance.now() - regStart)),
          detail: 'Availability adapter responding',
        });
      } catch (err) {
        components.push({
          id: 'registrar',
          name: 'Domain Registrar & Availability',
          description: 'Live domain search, registration, renewals, and transfers',
          group: 'Domain & DNS Services',
          status: 'degraded',
          latencyMs: Math.round(performance.now() - regStart),
          detail: err instanceof Error ? err.message : 'Availability probe failed',
        });
      }
    }

    // 4. DNS Management
    components.push({
      id: 'dns',
      name: 'DNS Management',
      description: 'Authoritative DNS records, DNSSEC and redirects',
      group: 'Domain & DNS Services',
      status: domainDnsService ? 'operational' : 'degraded',
      latencyMs: null,
      detail: domainDnsService ? 'DNS service active' : 'DNS service not configured',
    });

    // 5. Stripe Payment Gateway
    const stripeConfigured = Boolean(paymentService?.isConfigured());
    const webhookConfigured = Boolean(paymentService?.isWebhookConfigured());
    components.push({
      id: 'payments',
      name: 'Payment Processing (Stripe)',
      description: 'Card authorization, capture, receipts, and webhook verification',
      group: 'Billing & Communications',
      status: stripeConfigured ? 'operational' : 'degraded',
      latencyMs: null,
      detail: stripeConfigured ? 'Stripe gateway configured' : 'Stripe gateway not configured',
    });
    components.push({
      id: 'payments-webhook',
      name: 'Payment Notifications (Stripe webhook)',
      description: 'Refunds, disputes and late payment outcomes reported by Stripe',
      group: 'Billing & Communications',
      status: webhookConfigured ? 'operational' : 'degraded',
      latencyMs: null,
      detail: webhookConfigured ? 'Webhook signing secret configured' : 'Webhook signing secret not configured',
    });

    // 6. Transactional Email (Resend)
    const emailConfigured = Boolean(process.env.RESEND_API_KEY?.trim());
    components.push({
      id: 'email',
      name: 'Transactional Email (Resend)',
      description: 'Verification OTPs, security alerts, order receipts, and domain notices',
      group: 'Billing & Communications',
      status: emailConfigured ? 'operational' : 'degraded',
      latencyMs: null,
      detail: emailConfigured ? 'Resend delivery active' : 'Email API key not configured',
    });

    const hasOutage = components.some((c) => c.status === 'outage');
    const hasDegraded = components.some((c) => c.status === 'degraded');
    const overall: 'operational' | 'degraded' | 'outage' = hasOutage
      ? 'outage'
      : hasDegraded
        ? 'degraded'
        : 'operational';

    const latencies = components
      .map((c) => c.latencyMs)
      .filter((v): v is number => typeof v === 'number');
    const avgLatencyMs = latencies.length
      ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
      : 0;

    statusHistory.push({ checkedAt, overall, avgLatencyMs });
    if (statusHistory.length > 30) statusHistory.shift();

    for (const comp of components) {
      if (comp.status !== 'operational') {
        const last = statusIncidents[0];
        if (!last || last.component !== comp.name || last.message !== comp.detail) {
          statusIncidents.unshift({
            id: `${comp.id}-${Date.now()}`,
            component: comp.name,
            status: comp.status,
            message: comp.detail,
            detectedAt: checkedAt,
          });
          if (statusIncidents.length > 10) statusIncidents.pop();
        }
      }
    }

    return {
      overall,
      checkedAt,
      uptimeSeconds: Math.floor(process.uptime()),
      components,
      recentChecks: [...statusHistory],
      incidents: [...statusIncidents],
    };
  });

  app.get('/api', async () => ({
    service: 'Zoiko Domains API',
    registrar: 'Wholesale registrar',
    endpoints: {
      health: 'GET /health',
      catalog: 'GET /v1/catalog/tlds',
      availability: 'GET /v1/domains/availability?names=example.com,example.net',
      auth: 'POST /v1/auth/signup, /v1/auth/login, /v1/auth/logout, GET /v1/auth/me',
      quotes: 'POST /v1/quotes, GET /v1/quotes/:id',
      orders: 'POST /v1/orders, GET /v1/orders, GET /v1/orders/:id',
      domains: 'GET /v1/domains, GET /v1/domains/:id, PATCH /v1/domains/:id/settings',
      operations: 'GET /v1/operations, GET /v1/operations/:id, POST /v1/operations/:id/reconcile',
      notifications: 'GET /v1/notifications, POST /v1/notifications/:id/read, POST /v1/notifications/read-all',
    },
  }));

  // --- Auth endpoints ---
  app.post('/v1/auth/signup', async (req, reply) => {
    const parsed = signupBody.parse(req.body);
    if (adminStore) {
      const hit = matchBlocklist(await adminStore.listBlocklist(), { email: parsed.account.email, ip: req.ip });
      if (hit) {
        throw new ProblemError(403, 'SIGNUP_BLOCKED', 'We could not create this account. Contact support if you think this is a mistake.');
      }
    }
    const result = await authService.startSignup(parsed);
    return reply.status(201).send(result);
  });

  app.post('/v1/auth/signup/resend-otp', async (req) => {
    const { email } = ForgotPasswordEmailSchema.parse(req.body);
    return authService.resendSignupOtp(email);
  });

  app.post('/v1/auth/signup/verify-otp', async (req, reply) => {
    const parsed = verifyOtpBody.parse(req.body);
    const { user, rawToken, maxAgeSec } = await authService.verifySignupOtp(
      parsed.email,
      parsed.code,
      {
        userAgent: req.headers['user-agent'],
        ipAddress: req.ip,
        location: extractRequestLocation(req),
      },
    );
    setSessionCookie(reply, rawToken, maxAgeSec, isProd);
    return { user };
  });

  app.post('/v1/auth/signup/complete', async (req) => {
    const sessionUser = await requireSession(req, false);
    // After onboarding this changes an existing security setting: prove it's the owner.
    if (sessionUser.onboardingCompleted) requireStepUp(req, sessionUser);
    const parsed = completeTwoFactorBody.parse(req.body);
    const user = await authService.completeTwoFactorSetup(sessionUser.userId, parsed);
    return { user };
  });

  app.post('/v1/auth/login', async (req, reply) => {
    const parsed = LoginRequestSchema.parse(req.body);
    const result = await authService.login(parsed, {
      userAgent: req.headers['user-agent'],
      ipAddress: req.ip,
      location: extractRequestLocation(req),
    });
    if ('requiresTwoFactor' in result && result.requiresTwoFactor) {
      return { requiresTwoFactor: true, challengeToken: result.challengeToken };
    }
    setSessionCookie(reply, result.rawToken, result.maxAgeSec, isProd);
    return { user: result.user };
  });

  app.post('/v1/auth/login/verify-2fa', async (req, reply) => {
    const parsed = VerifyTwoFactorLoginSchema.parse(req.body);
    const { user, rawToken, maxAgeSec } = await authService.verifyTwoFactorLogin(
      {
        ...parsed,
        scope: 'customer',
      },
      {
        userAgent: req.headers['user-agent'],
        ipAddress: req.ip,
        location: extractRequestLocation(req),
      },
    );
    setSessionCookie(reply, rawToken, maxAgeSec, isProd);
    return { user };
  });

  app.post('/v1/auth/logout', async (req, reply) => {
    const token = readCookie(req, SESSION_COOKIE);
    await authService.revokeSession(token);
    clearSessionCookie(reply, isProd);
    return { ok: true };
  });

  /** Visitor country and its display currency, used to pre-fill signup. Public, no personal data. */
  app.get('/v1/geo', async (req, reply) => {
    reply.header('Cache-Control', 'private, max-age=3600');
    return resolveVisitorGeo(req.headers, { localDevLookup: Boolean(opts.geoLocalDevLookup) });
  });

  app.get('/v1/auth/me', async (req, reply) => {
    const token = readCookie(req, SESSION_COOKIE);
    const user = await authService.getSessionUser(token);
    if (!user || !user.emailVerified) {
      return { authenticated: false, user: null };
    }
    try {
      const renewed = await authService.renewSession(token);
      if (renewed && token) setSessionCookie(reply, token, renewed.maxAgeSec, isProd);
    } catch { /* renewing is best effort */ }
    return { authenticated: true, user };
  });

  app.get<{ Params: { provider: string } }>('/v1/auth/oauth/:provider', async (req, reply) => {
    const provider = req.params.provider.toLowerCase();
    if (provider !== 'google' && provider !== 'microsoft') {
      throw new ProblemError(400, 'UNSUPPORTED_OAUTH_PROVIDER', 'Unsupported OAuth provider');
    }
    const frontendOrigin = resolveFrontendOrigin(req);
    const clientId =
      provider === 'google' ? process.env.GOOGLE_CLIENT_ID : process.env.MICROSOFT_CLIENT_ID;
    const clientSecret =
      provider === 'google' ? process.env.GOOGLE_CLIENT_SECRET : process.env.MICROSOFT_CLIENT_SECRET;

    if (!clientId || !clientSecret) {
      return reply.redirect(
        `${frontendOrigin}/login?oauth_error=not_configured&provider=${encodeURIComponent(provider)}`,
      );
    }

    const state = randomBytes(16).toString('hex');
    const redirectUri = `${frontendOrigin}/api/v1/auth/oauth/${provider}/callback`;
    reply.header(
      'Set-Cookie',
      `zoiko_oauth_state=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${isProd ? '; Secure' : ''}`,
    );

    if (provider === 'google') {
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.searchParams.set('client_id', clientId);
      url.searchParams.set('redirect_uri', redirectUri);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('scope', 'openid email profile');
      url.searchParams.set('state', state);
      url.searchParams.set('prompt', 'select_account');
      return reply.redirect(url.toString());
    }

    const msUrl = new URL('https://login.microsoftonline.com/common/oauth2/v2.0/authorize');
    msUrl.searchParams.set('client_id', clientId);
    msUrl.searchParams.set('redirect_uri', redirectUri);
    msUrl.searchParams.set('response_type', 'code');
    msUrl.searchParams.set('scope', 'openid email profile User.Read');
    msUrl.searchParams.set('state', state);
    msUrl.searchParams.set('prompt', 'select_account');
    return reply.redirect(msUrl.toString());
  });

  app.get<{
    Params: { provider: string };
    Querystring: { code?: string; state?: string; error?: string };
  }>('/v1/auth/oauth/:provider/callback', async (req, reply) => {
    const provider = req.params.provider.toLowerCase();
    const frontendOrigin = resolveFrontendOrigin(req);
    if (provider !== 'google' && provider !== 'microsoft') {
      return reply.redirect(`${frontendOrigin}/login?oauth_error=unsupported_provider`);
    }

    const expectedState = readCookie(req, 'zoiko_oauth_state');
    reply.header(
      'Set-Cookie',
      `zoiko_oauth_state=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${isProd ? '; Secure' : ''}`,
    );

    if (req.query.error || !req.query.code || !expectedState || req.query.state !== expectedState) {
      return reply.redirect(
        `${frontendOrigin}/login?oauth_error=access_denied&provider=${encodeURIComponent(provider)}`,
      );
    }

    const clientId =
      provider === 'google' ? process.env.GOOGLE_CLIENT_ID : process.env.MICROSOFT_CLIENT_ID;
    const clientSecret =
      provider === 'google' ? process.env.GOOGLE_CLIENT_SECRET : process.env.MICROSOFT_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      return reply.redirect(
        `${frontendOrigin}/login?oauth_error=not_configured&provider=${encodeURIComponent(provider)}`,
      );
    }

    const redirectUri = `${frontendOrigin}/api/v1/auth/oauth/${provider}/callback`;
    try {
      const tokenEndpoint =
        provider === 'google'
          ? 'https://oauth2.googleapis.com/token'
          : 'https://login.microsoftonline.com/common/oauth2/v2.0/token';
      const tokenRes = await fetch(tokenEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          code: req.query.code,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        }),
      });
      if (!tokenRes.ok) {
        return reply.redirect(
          `${frontendOrigin}/login?oauth_error=token_exchange_failed&provider=${encodeURIComponent(provider)}`,
        );
      }
      const tokenData = (await tokenRes.json()) as { access_token?: string };
      if (!tokenData.access_token) {
        return reply.redirect(
          `${frontendOrigin}/login?oauth_error=token_exchange_failed&provider=${encodeURIComponent(provider)}`,
        );
      }

      const userInfoEndpoint =
        provider === 'google'
          ? 'https://openidconnect.googleapis.com/v1/userinfo'
          : 'https://graph.microsoft.com/oidc/userinfo';
      const profileRes = await fetch(userInfoEndpoint, {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      if (!profileRes.ok) {
        return reply.redirect(
          `${frontendOrigin}/login?oauth_error=profile_fetch_failed&provider=${encodeURIComponent(provider)}`,
        );
      }
      const profile = (await profileRes.json()) as {
        email?: string;
        name?: string;
        given_name?: string;
        family_name?: string;
      };
      if (!profile.email) {
        return reply.redirect(
          `${frontendOrigin}/login?oauth_error=no_email&provider=${encodeURIComponent(provider)}`,
        );
      }

      const { user, rawToken, maxAgeSec } = await authService.loginOrRegisterOAuth(
        {
          provider,
          email: profile.email,
          displayName: profile.name,
          firstName: profile.given_name,
          lastName: profile.family_name,
        },
        {
          userAgent: req.headers['user-agent'],
          ipAddress: req.ip,
          location: extractRequestLocation(req),
        },
      );
      setSessionCookie(reply, rawToken, maxAgeSec, isProd);
      return reply.redirect(`${frontendOrigin}${user.onboardingCompleted ? '/overview' : '/onboarding'}`);
    } catch {
      return reply.redirect(
        `${frontendOrigin}/login?oauth_error=oauth_failed&provider=${encodeURIComponent(provider)}`,
      );
    }
  });

  function requireStepUp(req: FastifyRequest, user: AuthUser): void {
    const status = authService.getStepUpStatus(user, readCookie(req, STEP_UP_COOKIE));
    if (!status.verified) {
      throw new ProblemError(
        403,
        'STEP_UP_REQUIRED',
        "Verify it's you with a 6-digit code before making this change.",
      );
    }
  }

  // Transferring a domain (pushing it to another account, or taking out the auth code to move it to
  // another registrar) is irreversible, so it requires a *fresh* identity check — email OTP or an
  // authenticator code verified within the last 5 minutes, not just an unexpired step-up.
  const TRANSFER_STEPUP_MAX_AGE_MS = 5 * 60 * 1000;
  function requireTransferStepUp(req: FastifyRequest, user: AuthUser): void {
    const status = authService.getStepUpStatus(user, readCookie(req, STEP_UP_COOKIE), {
      maxAgeMs: TRANSFER_STEPUP_MAX_AGE_MS,
    });
    if (!status.verified) {
      throw new ProblemError(
        403,
        'STEP_UP_REQUIRED',
        "For your security, verify it's you with a 6-digit code (email or authenticator app) before transferring a domain. The check is valid for 5 minutes.",
      );
    }
  }

  app.get<{ Querystring: { maxAgeSec?: string } }>('/v1/auth/step-up/status', async (req) => {
    const user = await requireSession(req);
    // Optional ?maxAgeSec=<n> lets a caller (e.g. the transfer screen) ask whether the step-up is
    // fresh enough for a high-risk action, not merely unexpired.
    const maxAgeSecRaw = Number(req.query.maxAgeSec);
    const opts =
      Number.isFinite(maxAgeSecRaw) && maxAgeSecRaw > 0 ? { maxAgeMs: maxAgeSecRaw * 1000 } : undefined;
    return authService.getStepUpStatus(user, readCookie(req, STEP_UP_COOKIE), opts);
  });

  app.post('/v1/auth/step-up/request-otp', async (req) => {
    const user = await requireSession(req);
    return authService.requestStepUpOtp(user.userId);
  });

  app.post('/v1/auth/step-up/verify', async (req, reply) => {
    const user = await requireSession(req);
    const body = VerifyStepUpSchema.parse(req.body);
    const { stepUpToken, expiresAt, maxAgeSec } = await authService.verifyStepUp(user.userId, body);
    const cookieParts = [
      `${STEP_UP_COOKIE}=${encodeURIComponent(stepUpToken)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${maxAgeSec}`,
    ];
    if (isProd) cookieParts.push('Secure');
    reply.header('Set-Cookie', cookieParts.join('; '));
    return { verified: true, expiresAt };
  });

  app.patch('/v1/auth/profile', async (req) => {
    const user = await requireSession(req);
    requireStepUp(req, user);
    const parsed = UpdateProfileSchema.parse(req.body);
    const updated = await authService.updateProfile(user.userId, parsed);
    return { user: updated };
  });

  app.post('/v1/auth/password/change', async (req) => {
    const user = await requireSession(req);
    requireStepUp(req, user);
    const parsed = ChangePasswordSchema.parse(req.body);
    await authService.changePassword(user.userId, parsed, readCookie(req, SESSION_COOKIE));
    return { ok: true };
  });

  app.get('/v1/auth/sessions', async (req) => {
    const user = await requireSession(req);
    const sessions = await authService.listUserSessions(
      user.userId,
      readCookie(req, SESSION_COOKIE),
    );
    return { sessions };
  });

  app.delete('/v1/auth/sessions/:sessionId', async (req) => {
    const user = await requireSession(req);
    const { sessionId } = req.params as { sessionId: string };
    const parsedId = uuidParamSchema.parse(sessionId);
    await authService.revokeUserSession(user.userId, parsedId);
    return { ok: true };
  });

  app.get('/v1/account/email-preferences', async (req) => {
    const user = await requireSession(req);
    if (!adminStore) {
      throw new ProblemError(503, 'STORE_UNAVAILABLE', 'Email preferences store is unavailable');
    }
    const preferences = await adminStore.getEmailPreferences(user.userId);
    return { preferences };
  });

  app.put('/v1/account/email-preferences', async (req) => {
    const user = await requireSession(req);
    if (!adminStore) {
      throw new ProblemError(503, 'STORE_UNAVAILABLE', 'Email preferences store is unavailable');
    }
    const body = UpdateEmailPreferencesSchema.parse(req.body);
    const preferences = await adminStore.upsertEmailPreferences(user.userId, body);
    return { preferences };
  });

  app.get('/v1/account/email-history', async (req) => {
    const user = await requireSession(req);
    if (!adminStore) {
      throw new ProblemError(503, 'STORE_UNAVAILABLE', 'Email history store is unavailable');
    }
    const deliveries = await adminStore.listEmailDeliveries(user.userId, 50);
    return { deliveries };
  });

  app.delete<{ Params: { deliveryId: string } }>('/v1/account/email-history/:deliveryId', async (req) => {
    const user = await requireSession(req);
    if (!adminStore) {
      throw new ProblemError(503, 'STORE_UNAVAILABLE', 'Email history store is unavailable');
    }
    const deliveryId = uuidParamSchema.parse(req.params.deliveryId);
    const deleted = await adminStore.deleteEmailDelivery(user.userId, deliveryId);
    if (!deleted) {
      throw new ProblemError(404, 'DELIVERY_NOT_FOUND', 'Email history item not found');
    }
    return { deleted: true };
  });

  app.delete('/v1/account/email-history', async (req) => {
    const user = await requireSession(req);
    if (!adminStore) {
      throw new ProblemError(503, 'STORE_UNAVAILABLE', 'Email history store is unavailable');
    }
    const cleared = await adminStore.clearEmailDeliveries(user.userId);
    return { cleared };
  });

  // Speech-to-text fallback for browsers without built-in speech recognition (e.g. Brave).
  app.post('/v1/support/chat/transcribe', { bodyLimit: 8 * 1024 * 1024 }, async (req) => {
    const body = z
      .object({
        audio: z.string().min(100).max(7 * 1024 * 1024),
        mimeType: z.string().max(80).optional(),
        language: z.string().max(8).optional(),
      })
      .parse(req.body);
    const apiKey = process.env.GROQ_API_KEY?.trim();
    if (!apiKey) {
      throw new ProblemError(503, 'VOICE_UNAVAILABLE', 'Voice input is not available right now. Please type your question.');
    }
    const mime = (body.mimeType ?? 'audio/webm').split(';')[0]!.trim();
    const ext = mime.includes('mp4') ? 'mp4' : mime.includes('ogg') ? 'ogg' : mime.includes('wav') ? 'wav' : 'webm';
    const form = new FormData();
    form.append('file', new Blob([Buffer.from(body.audio, 'base64')], { type: mime }), `voice.${ext}`);
    form.append('model', process.env.GROQ_STT_MODEL?.trim() || 'whisper-large-v3-turbo');
    form.append('response_format', 'json');
    form.append('temperature', '0');
    // Default to English so accented speech is not auto-detected as another language and written in its script.
    form.append('language', body.language && body.language !== 'auto' ? body.language : 'en');
    form.append('prompt', 'Zoiko Domains support: domains, DNS, renewals, transfers, billing, contact support.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new ProblemError(502, 'VOICE_FAILED', 'Could not understand the recording. Please try again or type your question.');
      }
      const data = (await res.json()) as { text?: string };
      return { text: (data.text ?? '').trim().slice(0, 1000) };
    } catch (err) {
      if (err instanceof ProblemError) throw err;
      throw new ProblemError(502, 'VOICE_FAILED', 'Could not understand the recording. Please try again or type your question.');
    } finally {
      clearTimeout(timer);
    }
  });

  /**
   * Is the platform under maintenance or having an outage right now? Used by the chatbot so it
   * tells people instead of trying to help with things that will not work.
   * Sources: an active admin announcement (site ticker) that mentions maintenance or an issue,
   * or a live monitoring check reporting an outage.
   */
  async function currentServiceNotice(): Promise<string | null> {
    try {
      if (adminStore) {
        const ticker = await adminStore.getSiteTicker();
        const live = ticker.enabled && !(ticker.expiresAt && new Date(ticker.expiresAt).getTime() <= Date.now());
        if (live) {
          const lines = ticker.messages?.length ? ticker.messages : [ticker.message];
          const hit = lines.map((m) => m.trim()).find((m) => /maintenan|downtime|outage|incident|degrad|unavailable|upgrade|issue/i.test(m));
          if (hit) return hit;
        }
      }
      const snap = monitoringService?.getSnapshot();
      if (snap && snap.overall === 'outage') {
        const down = snap.components.filter((c) => c.status === 'outage').map((c) => c.name);
        return down.length ? `We are having a temporary problem with: ${down.join(', ')}.` : null;
      }
    } catch {
      // Never let a status lookup break the chatbot.
    }
    return null;
  }

  app.post('/v1/support/chat', async (req) => {
    const body = z
      .object({
        message: z.string().trim().min(1, 'Enter a message').max(1000),
        currentPath: z.string().max(200).optional(),
        language: z.enum(['auto', 'en', 'hi', 'es', 'fr', 'ar', 'de', 'pt']).optional(),
        history: z
          .array(
            z.object({
              role: z.enum(['user', 'assistant']),
              text: z.string().max(500),
            }),
          )
          .max(8)
          .optional(),
      })
      .parse(req.body);

    let domains:
      | Array<{
          domainId?: string;
          nameULabel: string;
          lifecycleState?: string;
          expiresAt?: string | null;
          autoRenew?: boolean;
          registrarLock?: boolean;
          dnssecEnabled?: boolean;
          privacyEnabled?: boolean;
        }>
      | undefined;
    let orders: Awaited<ReturnType<DomainService['listOrders']>> | undefined;
    let introOffers: Parameters<typeof buildChatbotReply>[0]['introOffers'];
    let authenticated = false;
    let customerIdForChat: string | undefined;
    let userEmailForChat: string | undefined;
    let tenantIdForChat: string | undefined;
    let userIdForChat: string | undefined;
    const token = readCookie(req, SESSION_COOKIE);
    const introOffersPromise = adminStore
      ? adminStore.listIntroOffers().catch(() => undefined)
      : Promise.resolve(undefined);

    if (token) {
      try {
        const user = await authService.getSessionUser(token);
        if (user) {
          authenticated = true;
          customerIdForChat = user.customerId;
          userEmailForChat = user.email;
          tenantIdForChat = user.tenantId;
          userIdForChat = user.userId;
          [domains, orders, introOffers] = await Promise.all([
            service.listDomains(user.userId),
            service.listOrders(user.userId),
            introOffersPromise,
          ]);
        }
      } catch {
        // Public visitors or expired cookies still receive full guidance.
      }
    }
    if (!introOffers) {
      introOffers = await introOffersPromise;
    }

    // Live domain availability check when user asks about a specific domain or follows up with ".tld"
    let availabilityCheck: Parameters<typeof buildChatbotReply>[0]['availabilityCheck'] = null;
    const msgLower = body.message.trim().toLowerCase();
    // Redirect / forwarding requests are not purchases: skip the availability lookup for them.
    const directDomain = isChatbotRedirectRequest(msgLower) ? undefined : extractChatbotDomainsFromText(msgLower)[0];
    let candidateDomain = directDomain;
    if (!candidateDomain && /\b(what about|how about|try|instead|check)\b/.test(msgLower) && body.history?.length) {
      const sortedExts = [...EXTENSIONS_CATALOG].sort((a, b) => b.tld.length - a.tld.length);
      const tldMatch = sortedExts.find((ext) =>
        new RegExp(`(^|[\\s(,"'])${ext.tld.replace('.', '\\.')}(\\b|\\s|$|[?!.,)"'])`, 'i').test(msgLower),
      );
      if (tldMatch) {
        for (let i = body.history.length - 1; i >= 0; i--) {
          const prev = body.history[i]!.text.toLowerCase().match(/\b([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.[a-z]{2,24})\b/i)?.[1];
          if (prev) {
            const sld = prev.split('.')[0];
            if (sld) {
              candidateDomain = `${sld}${tldMatch.tld}`;
              break;
            }
          }
        }
      }
    }

    const isOwned = candidateDomain
      ? (domains ?? []).some((d) => d.nameULabel.toLowerCase() === candidateDomain)
      : false;
    if (candidateDomain && !isOwned) {
      try {
        const results = await Promise.race([
          service.checkAvailability([candidateDomain]),
          // An "add to cart" request is worth waiting longer for than a casual question.
          new Promise<null>((resolve) => setTimeout(() => resolve(null), /\b(add|put|place)\b.*\bcart\b/.test(msgLower) ? 10_000 : 4_500)),
        ]);
        const first = results?.[0];
        if (first && !first.checkFailed) {
          const policy = findTldPolicy(first.domainName);
          const minYears = policy?.minYears ?? 1;
          const fallbackUnit = policy?.registrationMinor ?? 1499;
          availabilityCheck = {
            domainName: first.domainName,
            displayName: first.displayName,
            available: first.available,
            premium: first.premium,
            unitPriceMinor: first.purchasePrice?.amountMinor ?? fallbackUnit,
            currency: first.purchasePrice?.currency ?? 'USD',
            years: minYears,
          };
        }
      } catch {
        // Fall back to standard guidance if availability check fails
      }
    }

    // Domain name idea generator when user asks for domain suggestions/ideas
    let suggestedDomains: Parameters<typeof buildChatbotReply>[0]['suggestedDomains'];
    const wantsIdeas =
      /\b(suggest|ideas?|recommend|generate)\b/.test(msgLower) &&
      /\b(domain|domains|name|names)\b/.test(msgLower) &&
      !directDomain;
    if (wantsIdeas) {
      try {
        const ideaCandidates = generateDomainIdeaCandidates(body.message);
        const ideaResults = await Promise.race([
          service.checkAvailability(ideaCandidates),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 2_000)),
        ]);
        if (ideaResults) {
          suggestedDomains = ideaResults
            .filter((r) => !r.checkFailed && r.available)
            .map((r) => {
              const policy = findTldPolicy(r.domainName);
              return {
                domainName: r.domainName,
                displayName: r.displayName,
                available: true,
                unitPriceMinor: r.purchasePrice?.amountMinor ?? policy?.registrationMinor ?? 1499,
                currency: r.purchasePrice?.currency ?? 'USD',
                years: policy?.minYears ?? 1,
                premium: r.premium,
              };
            });
        }
      } catch {
        // Ignore and fall back to standard Domain Search guidance
      }
    }

    let dnsPreview: Parameters<typeof buildChatbotReply>[0]['dnsPreview'];
    if (
      directDomain &&
      isOwned &&
      tenantIdForChat &&
      /\b(dns|records?|a record|cname|mx|txt)\b/.test(msgLower)
    ) {
      const ownedMatch = (domains ?? []).find((d) => d.nameULabel.toLowerCase() === directDomain);
      if (ownedMatch?.domainId) {
        try {
          const recs = await opts.store?.listDnsRecords(tenantIdForChat, ownedMatch.domainId);
          if (recs) {
            dnsPreview = recs.map((r) => ({
              type: r.type,
              name: r.name,
              value: r.value,
              ttl: r.ttl,
            }));
          }
        } catch {
          // Ignore DNS preview errors
        }
      }
    }

    const baseResponse = buildChatbotReply({
      message: body.message,
      currentPath: body.currentPath,
      authenticated,
      customerId: customerIdForChat,
      userEmail: userEmailForChat,
      language: body.language,
      domains,
      orders,
      introOffers,
      availabilityCheck,
      suggestedDomains,
      dnsPreview,
      history: body.history,
    });

    const serviceNotice = await currentServiceNotice();
    const finalResponse = serviceNotice
      ? {
          reply: `Zoiko Domains is currently under maintenance or having a temporary issue, so some features may not work right now. ${serviceNotice.replace(/\s+$/, '').replace(/[.!]?$/, '.')} Please try again in a little while. You can follow live updates on the Service Status page.`,
          action: { type: 'navigate' as const, label: 'View service status', href: '/status', autoRedirect: false },
          suggestions: ['Contact support', 'Report an issue'],
        }
      : await enhanceChatbotReplyWithLlm({
      message: body.message,
      baseResponse,
      authenticated,
      currentPath: body.currentPath,
      language: body.language,
      domains,
      orders,
      history: body.history,
    });

    const userMsgId = `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const assistantMsgId = `b-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    if (userIdForChat && opts.store) {
      void opts.store
        .appendChatbotMessages(userIdForChat, [
          { id: userMsgId, role: 'user', text: body.message },
          {
            id: assistantMsgId,
            role: 'assistant',
            text: finalResponse.reply,
            ...(finalResponse.action ? { action: finalResponse.action } : {}),
          },
        ])
        .catch(() => undefined);
    }

    return {
      ...finalResponse,
      messageId: assistantMsgId,
    };
  });

  app.get('/v1/support/chat/history', async (req) => {
    const token = readCookie(req, SESSION_COOKIE);
    if (!token || !opts.store) {
      return { authenticated: false, messages: [], alerts: [] };
    }
    try {
      const user = await authService.getSessionUser(token);
      if (!user) return { authenticated: false, messages: [], alerts: [] };
      const [messages, domains] = await Promise.all([
        opts.store.listChatbotMessages(user.userId, 30),
        service.listDomains(user.userId),
      ]);
      const now = Date.now();
      const soonCutoff = now + 30 * 24 * 60 * 60 * 1000;
      const alerts = domains
        .filter((d) => d.expiresAt && new Date(d.expiresAt).getTime() > now && new Date(d.expiresAt).getTime() <= soonCutoff)
        .slice(0, 3)
        .map((d) => {
          const days = Math.max(1, Math.ceil((new Date(d.expiresAt!).getTime() - now) / (24 * 60 * 60 * 1000)));
          return `${d.nameULabel} expires in ${days} day${days === 1 ? '' : 's'}`;
        });
      return { authenticated: true, messages, alerts };
    } catch {
      return { authenticated: false, messages: [], alerts: [] };
    }
  });

  app.delete('/v1/support/chat/history', async (req) => {
    const token = readCookie(req, SESSION_COOKIE);
    if (!token || !opts.store) return { ok: true };
    try {
      const user = await authService.getSessionUser(token);
      if (user) {
        await opts.store.clearChatbotMessages(user.userId);
      }
    } catch {
      // Ignore
    }
    return { ok: true };
  });

  app.post('/v1/support/chat/feedback', async (req) => {
    const body = z
      .object({
        messageId: z.string().min(1).max(80),
        // null = the customer took their like/dislike back.
        helpful: z.boolean().nullable(),
      })
      .parse(req.body);
    const token = readCookie(req, SESSION_COOKIE);
    if (token && opts.store) {
      try {
        const user = await authService.getSessionUser(token);
        if (user) {
          await opts.store.updateChatbotFeedback(
            user.userId,
            body.messageId,
            body.helpful === null ? null : body.helpful ? 'up' : 'down',
          );
        }
      } catch {
        // Ignore
      }
    }
    req.log.info({ chatFeedback: body }, 'chatbot feedback recorded');
    return { ok: true };
  });

  /**
   * Public abuse report (ICANN RAA 3.18). No login: anyone can report a domain.
   * Rate-limited per IP, with a honeypot field against bots.
   */
  app.post('/v1/abuse-reports', async (req, reply) => {
    if (!adminStore) throw new ProblemError(503, 'STORE_UNAVAILABLE', 'Abuse reporting is unavailable');
    const { website, ...input } = CreateAbuseReportSchema.parse(req.body);
    if (website) {
      // Bot filled the hidden field: pretend success, store nothing.
      return reply.status(201).send({ reference: 'ZD-ABU-RECEIVED' });
    }
    let domainManaged = false;
    try {
      domainManaged = Boolean(await adminStore.findDomainByName(input.domainName));
    } catch {
      domainManaged = false;
    }
    // Signed-in customers get their own numbering (#<customer id>-N); anonymous reports are #ABU-N.
    let reporterCustomerId: string | null = null;
    try {
      reporterCustomerId = (await authService.getSessionUser(readCookie(req, SESSION_COOKIE)))?.customerId ?? null;
    } catch {
      reporterCustomerId = null;
    }
    const report = await adminStore.createAbuseReport({
      ...input,
      domainManaged,
      reporterIp: req.ip ?? null,
      customerId: reporterCustomerId,
    });
    void emailService
      ?.sendAbuseReportAcknowledgement({
        to: report.reporterEmail,
        name: report.reporterName,
        reference: report.reference,
        domainName: report.domainName,
        category: ABUSE_CATEGORIES[report.category],
      })
      .catch(() => undefined);
    if (opts.abuseEmail) {
      void emailService
        ?.sendAbuseReportAlert({
          to: opts.abuseEmail,
          reference: report.reference,
          domainName: report.domainName,
          category: ABUSE_CATEGORIES[report.category],
          reporterEmail: report.reporterEmail,
          reporterType: report.reporterType,
          domainManaged,
          description: report.description,
          evidenceUrls: report.evidenceUrls,
        })
        .catch(() => undefined);
    }
    return reply.status(201).send({ reference: report.reference });
  });

  app.get('/v1/support/tickets', async (req) => {
    const user = await requireSession(req);
    if (!adminStore) {
      throw new ProblemError(503, 'STORE_UNAVAILABLE', 'Support store is unavailable');
    }
    const tickets = await adminStore.listSupportTickets(user.userId);
    return { tickets };
  });

  app.get('/v1/support/abuse-reports', async (req) => {
    const user = await requireSession(req);
    if (!adminStore) {
      return { reports: [] };
    }
    const reports = await adminStore.listAbuseReportsByReporterEmail(user.email, 100);
    return { reports };
  });

  app.post('/v1/support/tickets', async (req, reply) => {
    const user = await requireSession(req);
    if (!adminStore) {
      throw new ProblemError(503, 'STORE_UNAVAILABLE', 'Support store is unavailable');
    }
    const parsed = CreateSupportTicketSchema.parse(req.body);
    const ticket = await adminStore.createSupportTicket(user.tenantId, user.userId, parsed);
    await adminStore.createNotification({
      tenantId: user.tenantId,
      category: 'account',
      title: `Support request received (${ticket.reference})`,
      detail: ticket.subject,
      targetRoute: '/support?tab=requests',
      actionRequired: false,
    });
    void emailService
      ?.sendSupportTicketReceivedEmail({
        userId: user.userId,
        to: user.email,
        name: user.displayName,
        reference: ticket.reference,
        category: ticket.category,
        domainName: ticket.domainName,
        subject: ticket.subject,
      })
      .catch(() => undefined);
    return reply.status(201).send({ ticket });
  });

  app.post('/v1/account/2fa/totp/setup', async (req) => {
    const user = await requireSession(req);
    return authService.setupTotp(user.userId);
  });

  app.post('/v1/account/2fa/totp/enable', async (req) => {
    const user = await requireSession(req);
    // Pairing (or replacing) an authenticator decides who can sign in later: prove it's the owner.
    requireStepUp(req, user);
    const body = EnableTotpSchema.parse(req.body);
    const updated = await authService.enableTotp(user.userId, body);
    return { user: updated };
  });

  app.post('/v1/account/2fa/totp/disable', async (req) => {
    const user = await requireSession(req);
    const body = DisableTotpSchema.parse(req.body);
    const updated = await authService.disableTotp(user.userId, body);
    return { user: updated };
  });

  app.put('/v1/account/username', async (req) => {
    const user = await requireSession(req);
    requireStepUp(req, user);
    const body = UpdateUsernameSchema.parse(req.body);
    const updated = await authService.updateUsername(user.userId, body.username);
    return { user: updated };
  });

  app.get('/v1/account/social-logins', async (req) => {
    const user = await requireSession(req);
    const connections = await authService.listSocialConnections(user.userId);
    return { connections };
  });

  app.post('/v1/account/social-logins/link', async (req) => {
    const user = await requireSession(req);
    const body = LinkSocialAccountSchema.parse(req.body);
    const connection = await authService.linkSocialConnection(user.userId, body);
    return { connection };
  });

  app.delete('/v1/account/social-logins/:connectionId', async (req) => {
    const user = await requireSession(req);
    const { connectionId } = req.params as { connectionId: string };
    await authService.revokeSocialConnection(user.userId, connectionId);
    return { ok: true };
  });

  app.post('/v1/auth/password-reset/request', async (req) => {
    const { email } = ForgotPasswordEmailSchema.parse(req.body);
    return authService.requestPasswordReset(email);
  });

  app.post('/v1/auth/password-reset/verify', async (req) => {
    const parsed = verifyOtpBody.parse(req.body);
    const valid = await authService.verifyPasswordResetOtp(parsed.email, parsed.code);
    return { valid };
  });

  app.post('/v1/auth/password-reset/confirm', async (req, reply) => {
    const parsed = confirmResetBody.parse(req.body);
    await authService.confirmPasswordReset(parsed);
    clearSessionCookie(reply, isProd);
    return { ok: true };
  });

  // --- Public catalog & availability ---
  app.get('/v1/email-templates/preview', async () => ({
    templates: emailService ? emailService.getTemplatePreviews() : [],
  }));

  app.get('/v1/catalog/tlds', async (_req, reply) => {
    reply.header('Cache-Control', 'public, max-age=120, stale-while-revalidate=300');
    return {
      extensions: service.listCatalog(),
    };
  });

  app.get('/v1/admin/pricing/live', async (req) => {
    await requireAdmin(req, 'billing.manage');
    const rules = adminStore ? await adminStore.listPricingRules() : [];
    return {
      extensions: service.listCatalog(),
      rules,
    };
  });

  app.get('/v1/domains/availability', async (req) => {
    const { names } = availabilityQuery.parse(req.query);
    if (names.length > 50) throw new ProblemError(422, 'TOO_MANY_NAMES', 'Check at most 50 names at once');
    return { results: await service.checkAvailability(names), checkedAt: new Date().toISOString() };
  });

  // --- Authenticated Quotes & Checkout Orders ---
  app.post('/v1/quotes', async (req, reply) => {
    const user = await requireSession(req);
    const body = CreateQuoteRequestSchema.parse(req.body);
    const quote = await service.createQuote({
      tenantId: user.tenantId,
      userId: user.userId,
      domainName: body.domainName,
      operation: body.operation,
      years: body.years,
      selectedAddons: body.selectedAddons,
    });
    return reply.status(201).send({ quote });
  });

  app.put<{ Params: { id: string } }>('/v1/quotes/:id/addons', async (req) => {
    const user = await requireSession(req);
    const quoteId = uuidParamSchema.parse(req.params.id);
    const body = UpdateQuoteAddonsSchema.parse(req.body);
    const quote = await service.setQuoteAddons(user.tenantId, quoteId, body.selectedAddons);
    return { quote };
  });

  /** Registry eligibility answers (.us nexus, .ca legal type, .eu citizenship) for one quote. */
  app.put<{ Params: { id: string } }>('/v1/quotes/:id/registry-data', async (req) => {
    const user = await requireSession(req);
    const quoteId = uuidParamSchema.parse(req.params.id);
    const body = RegistryDataSchema.parse(req.body);
    const quote = await service.setQuoteRegistryData(user.tenantId, user.userId, quoteId, body);
    return { quote };
  });

  /** Which add-ons cannot be used with the given domains (comma-separated, max 50). */
  app.get<{ Querystring: { domains?: string } }>('/v1/catalog/addon-availability', async (req) => {
    const names = [...new Set(String(req.query.domains ?? '').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean))];
    if (names.length === 0 || names.length > 50 || names.some((n) => n.length > 253 || !/^[a-z0-9.-]+\.[a-z0-9-]+$/.test(n))) {
      throw new ProblemError(422, 'INVALID_DOMAINS', 'Provide 1-50 comma-separated domain names');
    }
    return { availability: await Promise.all(names.map((n) => addonAvailability(registrar ?? {}, n))) };
  });

  app.get('/v1/catalog/addons', async (_req, reply) => {
    if (!pricingService) return { addons: [] };
    reply.header('Cache-Control', 'public, max-age=60');
    return { addons: await pricingService.listAddonCatalog() };
  });

  app.get<{ Params: { id: string } }>('/v1/quotes/:id', async (req) => {
    const user = await requireSession(req);
    const quote = await service.getQuote(user.tenantId, uuidParamSchema.parse(req.params.id));
    return { quote };
  });

  // --- Stripe Payments & Webhook ---
  app.get('/v1/payments/config', async () =>
    paymentService?.getPublicConfig() ?? { configured: false, publishableKey: null },
  );

  app.get('/v1/ticker', async (_req, reply) => {
    reply.header('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
    if (!adminStore) return { ticker: null };
    const ticker = await adminStore.getSiteTicker();
    const hasMessages = (ticker.messages?.length ?? 0) > 0 || Boolean(ticker.message.trim());
    if (!ticker.enabled || !hasMessages) {
      return { ticker: null };
    }
    if (ticker.expiresAt && new Date(ticker.expiresAt).getTime() <= Date.now()) {
      return { ticker: null };
    }
    return { ticker };
  });

  app.post('/v1/coupons/validate', async (req) => {
    const user = await requireSession(req);
    if (!adminStore) {
      throw new ProblemError(503, 'STORE_UNAVAILABLE', 'Coupon store is unavailable');
    }
    const body = ValidateCouponRequestSchema.parse(req.body);
    let currency = (body.currency ?? 'USD').toUpperCase();
    let originalTotalMinor = body.totalMinor ?? 0;
    let discountCeiling: number | undefined;
    if (body.quoteIds && body.quoteIds.length > 0) {
      const quotes = await Promise.all(body.quoteIds.map((id) => service.getQuote(user.tenantId, id)));
      const currencies = new Set(quotes.map((q) => q.currency.toUpperCase()));
      if (currencies.size > 1) {
        throw new ProblemError(422, 'MIXED_CURRENCY_CHECKOUT', 'Items in one checkout must share the same currency');
      }
      currency = quotes[0]!.currency.toUpperCase();
      originalTotalMinor = quotes.reduce((s, q) => s + q.totalMinor, 0);
      discountCeiling = maxDiscountMinor(quotes);
    }
    const { calculateStackedCouponsDiscount, normalizeCouponList } = await import('./domain/coupons.js');
    const codes = normalizeCouponList(body.code, body.codes);
    const coupons = await Promise.all(codes.map((c) => adminStore.getCouponByCode(c)));
    const result = calculateStackedCouponsDiscount(coupons, originalTotalMinor, currency, undefined, discountCeiling);
    return { coupon: result };
  });

  app.post('/v1/payments/intent', async (req, reply) => {
    const user = await requireSession(req);
    if (!paymentService) {
      throw new ProblemError(503, 'PAYMENTS_NOT_CONFIGURED', 'Stripe payments are not configured');
    }
    const body = CreatePaymentIntentRequestSchema.parse(req.body);
    const intent = await paymentService.createAuthorizedIntent({
      user,
      quoteIds: body.quoteIds,
      savePaymentMethod: body.savePaymentMethod,
      couponCode: body.couponCode,
      couponCodes: body.couponCodes,
    });
    return reply.status(201).send(intent);
  });

  // --- Saved cards (Billing > Payment methods). Card data stays in Stripe. ---
  const cardIdSchema = z.string().regex(/^pm_[A-Za-z0-9]{6,64}$/, 'Invalid card');
  const requirePayments = () => {
    if (!paymentService?.isConfigured()) {
      throw new ProblemError(503, 'PAYMENTS_NOT_CONFIGURED', 'Card payments are not configured');
    }
    return paymentService;
  };

  app.get('/v1/billing/payment-methods', async (req) => {
    const user = await requireSession(req);
    return { cards: await requirePayments().listSavedCards(user) };
  });

  // Starts a Stripe SetupIntent; the browser confirms it with Stripe Elements (no charge).
  app.post('/v1/billing/payment-methods/setup', async (req, reply) => {
    const user = await requireSession(req);
    return reply.status(201).send(await requirePayments().startAddCard(user));
  });

  app.post<{ Params: { id: string } }>('/v1/billing/payment-methods/:id/default', async (req) => {
    const user = await requireSession(req);
    await requirePayments().setDefaultCard(user, cardIdSchema.parse(req.params.id));
    return { cards: await requirePayments().listSavedCards(user) };
  });

  // Removing a card can stop auto-renewals, so it needs a fresh verification (step-up).
  app.delete<{ Params: { id: string } }>('/v1/billing/payment-methods/:id', async (req) => {
    const user = await requireSession(req);
    requireStepUp(req, user);
    await requirePayments().removeCard(user, cardIdSchema.parse(req.params.id));
    return { cards: await requirePayments().listSavedCards(user) };
  });

  // --- Email unsubscribe (public: works from the email without signing in) ---
  // GET only reads the token (mail scanners pre-fetch links, so it must not change anything).
  app.get<{ Querystring: { token?: string } }>('/v1/email/unsubscribe', async (req) => {
    const emailService = opts.emailService;
    const parsed = emailService && req.query.token ? emailService.verifyUnsubscribeToken(req.query.token) : null;
    if (!parsed) throw new ProblemError(400, 'INVALID_UNSUBSCRIBE_LINK', 'This unsubscribe link is invalid. Manage emails from Account settings.');
    return { category: parsed.category };
  });

  app.register(async (unsubScope) => {
    // RFC 8058 one-click: mail providers POST "List-Unsubscribe=One-Click" as a form, without Origin.
    unsubScope.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => {
      done(null, Object.fromEntries(new URLSearchParams(String(body))));
    });
    unsubScope.post<{ Querystring: { token?: string; scope?: string }; Body: { token?: string } | undefined }>(
      '/v1/email/unsubscribe',
      async (req) => {
        const emailService = opts.emailService;
        const token = req.query.token ?? (req.body && typeof req.body === 'object' ? req.body.token : undefined);
        const result =
          emailService && token
            ? await emailService.unsubscribe(String(token), req.query.scope === 'all' ? 'all' : undefined)
            : null;
        if (!result) throw new ProblemError(400, 'INVALID_UNSUBSCRIBE_LINK', 'This unsubscribe link is invalid. Manage emails from Account settings.');
        return { unsubscribed: true, category: result.category };
      },
    );
  });

  // Tax shown at checkout before the card is authorized (same calculation the payment uses).
  app.post('/v1/payments/tax-preview', async (req) => {
    const user = await requireSession(req);
    if (!paymentService) {
      throw new ProblemError(503, 'PAYMENTS_NOT_CONFIGURED', 'Stripe payments are not configured');
    }
    const body = CreatePaymentIntentRequestSchema.parse(req.body);
    const codes = [...(body.couponCodes ?? []), ...(body.couponCode ? [body.couponCode] : [])];
    return { tax: await paymentService.previewTax({ user, quoteIds: body.quoteIds, couponCodes: codes }) };
  });

  app.register(async (webhookScope) => {
    webhookScope.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => {
      done(null, body);
    });

    webhookScope.post('/v1/webhooks/stripe', async (req) => {
      if (!paymentService) {
        throw new ProblemError(503, 'PAYMENTS_NOT_CONFIGURED', 'Stripe payments are not configured');
      }
      const sig = req.headers['stripe-signature'];
      if (typeof sig !== 'string' || !sig) {
        throw new ProblemError(400, 'MISSING_SIGNATURE', 'Missing Stripe-Signature header');
      }
      const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body ?? ''), 'utf8');
      return paymentService.handleWebhook(rawBody, sig);
    });
  });

  /**
   * Keep proof of consent (who, which terms version, when, IP, browser) for every order.
   * Idempotent per order, so retries and replays never duplicate it. A storage failure is logged,
   * never allowed to fail an order the customer has already paid for.
   */
  async function recordConsent(req: FastifyRequest, user: AuthUser, orderIds: string[]): Promise<void> {
    if (!adminStore) return;
    const ua = req.headers['user-agent'];
    for (const orderId of orderIds) {
      try {
        await adminStore.recordTermsAcceptance({
          orderId,
          tenantId: user.tenantId,
          userId: user.userId,
          userEmail: user.email,
          termsVersion: TERMS_VERSION,
          ipAddress: req.ip ?? null,
          userAgent: typeof ua === 'string' ? ua.slice(0, 500) : null,
        });
      } catch (err) {
        req.log.error({ err, orderId }, 'terms acceptance not recorded');
      }
    }
  }

  app.post('/v1/orders', async (req, reply) => {
    const user = await requireSession(req);
    const key = requireIdempotencyKey(req);
    const body = CreateOrderRequestSchema.parse(req.body);
    const { order, operation, replayed, held } = await service.createOrderFromQuote({
      tenantId: user.tenantId,
      userId: user.userId,
      idempotencyKey: key,
      quoteId: body.quoteId,
      acceptedTerms: body.acceptedTerms,
      autoRenew: body.autoRenew,
      paymentIntentId: body.paymentIntentId,
      selectedAddons: body.selectedAddons,
      couponCode: body.couponCode,
      couponCodes: body.couponCodes,
      authCode: body.authCode,
      clientIp: req.ip,
    });
    await recordConsent(req, user, [order.orderId]);
    const addons = await service.listOrderAddons(user.tenantId, order.orderId);
    const status = !replayed && order.fulfillmentState === 'CONFIRMED' ? 201 : 200;
    return reply
      .status(status)
      .header('Location', `/v1/orders/${order.orderId}`)
      .send({ order, operation: operation ? publicOp(operation) : null, addons, replayed, ...(held ? { held: true } : {}) });
  });

  app.post('/v1/orders/checkout', async (req, reply) => {
    const user = await requireSession(req);
    const key = requireIdempotencyKey(req);
    const body = BatchCheckoutRequestSchema.parse(req.body);
    const { orders, operations } = await service.checkoutBatch({
      tenantId: user.tenantId,
      userId: user.userId,
      idempotencyKey: key,
      items: body.items,
      acceptedTerms: body.acceptedTerms,
      paymentIntentId: body.paymentIntentId,
      couponCode: body.couponCode,
      couponCodes: body.couponCodes,
      clientIp: req.ip,
    });
    if (body.bulkJobId && bulkService) {
      await bulkService
        .recordCheckout(user.tenantId, body.bulkJobId, orders, body.items.map((i) => i.quoteId))
        .catch((err) => req.log.error({ err }, 'bulk job checkout record failed'));
    }
    await recordConsent(req, user, orders.map((o) => o.orderId));
    const anyConfirmed = orders.some((o) => o.fulfillmentState === 'CONFIRMED');
    return reply.status(anyConfirmed ? 201 : 200).send({
      orders,
      operations: operations.map(publicOp),
    });
  });

  // --- Bulk tools ---
  app.post('/v1/bulk/search', async (req, reply) => {
    const user = await requireSession(req);
    const body = BulkSearchRequestSchema.parse(req.body);
    return reply.status(201).send({ job: await requireBulk().search(user, body.names) });
  });

  app.post('/v1/bulk/quotes', async (req, reply) => {
    const user = await requireSession(req);
    const body = BulkQuoteRequestSchema.parse(req.body);
    return reply.status(201).send({ job: await requireBulk().quote(user, body) });
  });

  app.post('/v1/bulk/dns', async (req, reply) => {
    const user = await requireSession(req);
    const body = BulkDnsRequestSchema.parse(req.body);
    return reply.status(201).send({ job: await requireBulk().dnsChange(user, body) });
  });

  app.get('/v1/bulk/jobs', async (req) => {
    const user = await requireSession(req);
    return { jobs: await requireBulk().listJobs(user.tenantId) };
  });

  app.get<{ Params: { id: string } }>('/v1/bulk/jobs/:id', async (req) => {
    const user = await requireSession(req);
    const jobId = uuidParamSchema.parse(req.params.id);
    return { job: await requireBulk().getJob(user.tenantId, jobId) };
  });

  /** Download a job's per-domain record as CSV. */
  app.get<{ Params: { id: string } }>('/v1/bulk/jobs/:id/export', async (req, reply) => {
    const user = await requireSession(req);
    const jobId = uuidParamSchema.parse(req.params.id);
    const job = await requireBulk().getJob(user.tenantId, jobId);
    const cell = (v: unknown) => {
      let s = v === null || v === undefined ? '' : String(v);
      // Spreadsheet formula injection guard (also when hidden behind leading whitespace/newlines).
      if (/^[=+\-@\t\r\n]/.test(s) || /^[=+\-@]/.test(s.trimStart())) s = `'${s}`;
      return `"${s.replace(/"/g, '""')}"`;
    };
    const rows = [
      ['#', 'Domain', 'Status', 'Detail', 'Price', 'Currency', 'Order ID'],
      ...(job.items ?? []).map((i) => [
        i.seq, i.subject, i.status, i.detail,
        i.amountMinor === null ? '' : (i.amountMinor / 100).toFixed(2), i.currency, i.orderId,
      ]),
    ];
    const csv = rows.map((r) => r.map(cell).join(',')).join('\r\n');
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="bulk-${job.kind.toLowerCase()}-${job.createdAt.slice(0, 10)}-${job.jobId.slice(0, 8)}.csv"`);
    return reply.send(csv);
  });

  app.get('/v1/orders', async (req) => {
    const user = await requireSession(req);
    return { orders: await service.listOrders(user.tenantId) };
  });

  /** The signed-in customer's account credit: balance per currency and recent changes (no internal reasons or admin names). */
  app.get('/v1/billing/credits', async (req) => {
    const user = await requireSession(req);
    if (!adminStore) return { balances: [], entries: [] };
    const [balances, entries] = await Promise.all([
      adminStore.getAccountCreditBalances(user.userId),
      adminStore.listAccountCredits(user.userId, 25),
    ]);
    return {
      balances,
      entries: entries.map((e) => ({ creditId: e.creditId, amountMinor: e.amountMinor, currency: e.currency, createdAt: e.createdAt })),
    };
  });

  app.get<{ Params: { id: string } }>('/v1/orders/:id', async (req) => {
    const user = await requireSession(req);
    const order = await service.getOrder(user.tenantId, uuidParamSchema.parse(req.params.id));
    const [operation, stripeReceipt, addons] = await Promise.all([
      order.operationId ? service.getOperation(user.tenantId, order.operationId).then(publicOp) : null,
      paymentService ? paymentService.getOrderReceipt(order.stripePaymentIntentId) : null,
      service.listOrderAddons(user.tenantId, order.orderId),
    ]);
    const invoices = opts.invoiceService ? await opts.invoiceService.ensureForOrder(order) : { invoice: null, creditNote: null };
    return {
      order,
      operation,
      stripeReceipt,
      addons,
      seller: opts.seller ?? null,
      invoice: invoices.invoice ? { number: invoices.invoice.number, issuedAt: invoices.invoice.issuedAt } : null,
      creditNote: invoices.creditNote ? { number: invoices.creditNote.number, issuedAt: invoices.creditNote.issuedAt } : null,
    };
  });

  // Numbered PDF invoice / credit note. Tenant-scoped: getOrder only finds this workspace's orders.
  for (const [path, kind] of [
    ['invoice.pdf', 'INVOICE'],
    ['credit-note.pdf', 'CREDIT_NOTE'],
  ] as const) {
    app.get<{ Params: { id: string } }>(`/v1/orders/:id/${path}`, async (req, reply) => {
      const user = await requireSession(req);
      if (!opts.invoiceService) throw new ProblemError(503, 'INVOICES_UNAVAILABLE', 'Invoices are not configured');
      const order = await service.getOrder(user.tenantId, uuidParamSchema.parse(req.params.id));
      const { filename, bytes } = await opts.invoiceService.pdfFor(order, kind);
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="${filename}"`)
        .header('Cache-Control', 'private, no-store')
        .send(Buffer.from(bytes));
    });
  }

  // --- Authenticated Domains, Settings & Operations ---
  app.post<{ Params: { id: string } }>('/v1/domains/:id/internal-transfer', async (req) => {
    const user = await requireSession(req);
    requireTransferStepUp(req, user);
    const domainId = uuidParamSchema.parse(req.params.id);
    const body = z
      .object({
        targetIdentifier: z.string().trim().min(2).max(200),
        updateRegistrantDetails: z.boolean().optional(),
        acceptedTerms: z.boolean(),
        /** Sender's acknowledgement that email on this domain will be permanently deleted. */
        deleteEmailAcknowledged: z.boolean().optional(),
      })
      .parse(req.body);
    // Email does not move with the domain and would be left orphaned (and still billed) on the
    // sender's account. Require the sender to acknowledge it will be permanently deleted on transfer.
    if (opts.mailService) {
      const domain = await service.getDomain(user.tenantId, domainId);
      const { hasEmail, mailboxCount } = await opts.mailService.countDomainMailboxes(
        user.tenantId,
        domain.nameALabel,
      );
      if (hasEmail && mailboxCount > 0 && body.deleteEmailAcknowledged !== true) {
        throw new ProblemError(
          422,
          'EMAIL_DELETE_NOT_ACKNOWLEDGED',
          `This domain has ${mailboxCount} mailbox(es). Email does not transfer; acknowledge that it will be permanently deleted to continue.`,
        );
      }
    }
    // Per-sender rate limit (#15).
    const now = Date.now();
    const recent = (internalTransferSends.get(user.tenantId) ?? []).filter((t) => now - t < INTERNAL_TRANSFER_WINDOW_MS);
    if (recent.length >= INTERNAL_TRANSFER_MAX_PER_WINDOW) {
      throw new ProblemError(429, 'TOO_MANY_TRANSFER_REQUESTS', 'Too many internal transfer requests. Wait a minute and try again.');
    }
    const result = await service.requestInternalTransfer(user.userId, user.tenantId, domainId, body);
    recent.push(now);
    internalTransferSends.set(user.tenantId, recent);
    return result;
  });

  app.get('/v1/internal-transfers', async (req) => {
    const user = await requireSession(req);
    return service.listInternalTransfers(user.tenantId);
  });

  // Email summary for a domain the sender owns, so the transfer form can warn that email will be
  // permanently deleted (it does not move with the domain).
  app.get<{ Params: { id: string } }>('/v1/domains/:id/mail-summary', async (req) => {
    const user = await requireSession(req);
    const domainId = uuidParamSchema.parse(req.params.id);
    const domain = await service.getDomain(user.tenantId, domainId);
    if (!opts.mailService) return { hasEmail: false, mailboxCount: 0 };
    return opts.mailService.countDomainMailboxes(user.tenantId, domain.nameALabel);
  });

  // Verify an internal-transfer recipient by Customer ID before sending (shows a masked name).
  app.get('/v1/internal-transfers/lookup', async (req) => {
    const user = await requireSession(req);
    const { customerId } = z
      .object({ customerId: z.string().trim().min(1).max(32) })
      .parse(req.query);
    return service.lookupInternalTransferRecipient(user.tenantId, customerId);
  });

  app.post<{ Params: { id: string } }>('/v1/internal-transfers/:id/accept', async (req) => {
    const user = await requireSession(req);
    const transferId = uuidParamSchema.parse(req.params.id);
    // Receiver confirms they understand no email/mailboxes come with the domain, the registrant
    // details become theirs, and (for gTLDs) they must verify within the ICANN window.
    z.object({ acceptedTerms: z.literal(true) }).parse(req.body ?? {});
    // Email purge runs inside acceptInternalTransfer (before the domain is reassigned) so the email's
    // DNS records can be removed while the sender still owns the zone.
    return service.acceptInternalTransfer(user.userId, user.tenantId, transferId);
  });

  app.post<{ Params: { id: string } }>('/v1/internal-transfers/:id/decline', async (req) => {
    const user = await requireSession(req);
    const transferId = uuidParamSchema.parse(req.params.id);
    return service.declineInternalTransfer(user.tenantId, transferId);
  });

  // Sender cancels a still-pending internal transfer they initiated (#9).
  app.post<{ Params: { id: string } }>('/v1/internal-transfers/:id/cancel', async (req) => {
    const user = await requireSession(req);
    const transferId = uuidParamSchema.parse(req.params.id);
    return service.cancelInternalTransfer(user.tenantId, transferId);
  });

  app.post<{ Params: { id: string } }>('/v1/domains/:id/push', async (req) => {
    const user = await requireSession(req);
    const domainId = uuidParamSchema.parse(req.params.id);
    const body = z
      .object({
        targetIdentifier: z.string().trim().min(2).max(200),
        updateRegistrantDetails: z.boolean().optional(),
      })
      .parse(req.body);
    return service.pushDomainToCustomer(user.userId, user.tenantId, domainId, body);
  });

  // Direct registration is permanently closed: it called the registrar (a paid Openprovider op that
  // debits the reseller balance) with only a session — no payment, no capture — so any logged-in user
  // could register domains for free. Registration must go through checkout (POST /v1/quotes then
  // POST /v1/orders), which authorizes and captures the customer's card before the registrar is touched.
  // (requireSession / idempotency-key / body validation run first so the generic middleware contract is unchanged.)
  app.post('/v1/domains/registrations', async (req) => {
    await requireSession(req);
    requireIdempotencyKey(req);
    registerBody.parse(req.body);
    throw new ProblemError(
      410,
      'REGISTRATION_VIA_ORDER_REQUIRED',
      'Direct registration is closed. Register through checkout: create a quote, then place an order so the domain is paid for.',
    );
  });

  app.get('/v1/domains', async (req) => {
    const user = await requireSession(req);
    return { domains: await service.listDomains(user.tenantId) };
  });

  app.get<{ Params: { id: string } }>('/v1/domains/:id', async (req) => {
    const user = await requireSession(req);
    const domain = await service.getDomain(user.tenantId, req.params.id);
    return { domain };
  });

  app.patch<{ Params: { id: string } }>('/v1/domains/:id/settings', async (req) => {
    const user = await requireSession(req);
    const domainId = uuidParamSchema.parse(req.params.id);
    const patch = domainSettingsBody.parse(req.body);
    const domain = domainDnsService
      ? await domainDnsService.updateSettingsWithLog(user, domainId, patch)
      : await service.updateDomainSettings(user.tenantId, domainId, patch);
    return { domain };
  });

  app.post('/v1/domains/bulk-settings', async (req) => {
    const user = await requireSession(req);
    if (!domainDnsService) throw new ProblemError(503, 'DNS_UNAVAILABLE', 'DNS management not configured');
    const body = bulkDomainSettingsBody.parse(req.body);
    return domainDnsService.bulkUpdateSettings(user, body.domainIds, body.patch);
  });

  app.get<{ Params: { id: string } }>('/v1/domains/:id/management', async (req) => {
    const user = await requireSession(req);
    if (!domainDnsService) throw new ProblemError(503, 'DNS_UNAVAILABLE', 'DNS management not configured');
    const domainId = uuidParamSchema.parse(req.params.id);
    return domainDnsService.getManagementBundle(user.tenantId, domainId);
  });

  /** Domains owned by the signed-in tenant whose ICANN registrant email is still unverified. */
  app.get('/v1/domains/registrant-verifications', async (req) => {
    const user = await requireSession(req);
    if (!domainDnsService) return { pending: [] };
    const pending = await domainDnsService.listPendingVerifications(user.tenantId).catch(() => []);
    return { pending };
  });

  /** Current registrant email-verification status for one domain (?refresh=1 forces a fresh registry read). */
  app.get<{ Params: { id: string }; Querystring: { refresh?: string } }>(
    '/v1/domains/:id/registrant-verification',
    async (req) => {
      const user = await requireSession(req);
      if (!domainDnsService) throw new ProblemError(503, 'DNS_UNAVAILABLE', 'DNS management not configured');
      const domainId = uuidParamSchema.parse(req.params.id);
      const forceFresh = req.query.refresh === '1' || req.query.refresh === 'true';
      try {
        return await domainDnsService.getDomainVerification(user.tenantId, domainId, forceFresh);
      } catch (err) {
        if (err instanceof Error && err.message === 'DOMAIN_NOT_FOUND') {
          throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');
        }
        throw err;
      }
    },
  );

  /** Customer-triggered: ask the registry to re-send the registrant email-verification link for a domain. */
  app.post<{ Params: { id: string } }>('/v1/domains/:id/resend-registrant-verification', async (req) => {
    const user = await requireSession(req);
    if (!domainDnsService) throw new ProblemError(503, 'DNS_UNAVAILABLE', 'DNS management not configured');
    const domainId = uuidParamSchema.parse(req.params.id);
    const last = verificationResendAt.get(domainId) ?? 0;
    if (Date.now() - last < VERIFICATION_RESEND_COOLDOWN_MS) {
      throw new ProblemError(
        429,
        'RESEND_TOO_SOON',
        'A verification email was just sent. Please wait a minute before requesting another.',
      );
    }
    let result: { sentTo: string; domainName: string };
    try {
      result = await domainDnsService.resendRegistrantVerification(user.tenantId, domainId);
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (message === 'DOMAIN_NOT_FOUND') throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');
      if (message === 'VERIFICATION_NOT_REQUIRED') {
        throw new ProblemError(
          400,
          'VERIFICATION_NOT_REQUIRED',
          'This domain does not require contact-email verification.',
        );
      }
      if (message === 'RESEND_UNSUPPORTED') {
        throw new ProblemError(503, 'RESEND_UNSUPPORTED', 'Resending verification is not available for this registrar.');
      }
      throw err;
    }
    verificationResendAt.set(domainId, Date.now());
    if (opts.store) {
      await opts.store
        .createNotification({
          tenantId: user.tenantId,
          category: 'security',
          title: `Verification email resent for ${result.domainName}`,
          detail: `We asked the registry to resend the contact verification email to ${result.sentTo}. Click the link inside it (check spam) to confirm your contact details.`,
          targetRoute: `/domains/${domainId}`,
          actionRequired: true,
        })
        .catch(() => undefined);
    }
    return { ok: true, sentTo: result.sentTo };
  });

  app.put<{ Params: { id: string } }>('/v1/domains/:id/nameservers', async (req) => {
    const user = await requireSession(req);
    if (!domainDnsService) throw new ProblemError(503, 'DNS_UNAVAILABLE', 'DNS management not configured');
    const domainId = uuidParamSchema.parse(req.params.id);
    const body = UpdateNameserversSchema.parse(req.body);
    const domain = await domainDnsService.updateNameservers(user, domainId, body);
    return { domain };
  });

  /** "Move DNS to Zoiko", step 1: the records found at the domain's current DNS host. */
  app.get<{ Params: { id: string } }>('/v1/domains/:id/dns/move-preview', async (req) => {
    const user = await requireSession(req);
    if (!domainDnsService) throw new ProblemError(503, 'DNS_UNAVAILABLE', 'DNS management not configured');
    return domainDnsService.previewDnsMove(user.tenantId, uuidParamSchema.parse(req.params.id));
  });

  /** Step 2: copy the confirmed records into Zoiko DNS, verify, then switch nameservers. */
  app.post<{ Params: { id: string } }>('/v1/domains/:id/dns/move', async (req) => {
    const user = await requireSession(req);
    if (!domainDnsService) throw new ProblemError(503, 'DNS_UNAVAILABLE', 'DNS management not configured');
    const body = MoveDnsToZoikoSchema.parse(req.body);
    return domainDnsService.moveDnsToZoiko(user, uuidParamSchema.parse(req.params.id), body);
  });

  app.put<{ Params: { id: string } }>('/v1/domains/:id/contacts', async (req) => {
    const user = await requireSession(req);
    if (!domainDnsService) throw new ProblemError(503, 'DNS_UNAVAILABLE', 'DNS management not configured');
    const domainId = uuidParamSchema.parse(req.params.id);
    const body = UpdateDomainContactsSchema.parse(req.body);
    const domain = await domainDnsService.updateContacts(user, domainId, body);
    return { domain };
  });

  app.put<{ Params: { id: string } }>('/v1/domains/:id/dnssec', async (req) => {
    const user = await requireSession(req);
    if (!domainDnsService) throw new ProblemError(503, 'DNS_UNAVAILABLE', 'DNS management not configured');
    const domainId = uuidParamSchema.parse(req.params.id);
    const body = UpdateDnssecSchema.parse(req.body);
    const domain = await domainDnsService.updateDnssec(user, domainId, body);
    return { domain };
  });

  /** Verify: are the saved records live and correct on the internet? Optional ?recordId= for one record. */
  app.get<{ Params: { id: string }; Querystring: { recordId?: string } }>('/v1/domains/:id/dns/verify', async (req) => {
    const user = await requireSession(req);
    if (!domainDnsService) throw new ProblemError(503, 'DNS_UNAVAILABLE', 'DNS management not configured');
    const domainId = uuidParamSchema.parse(req.params.id);
    const recordId = req.query.recordId ? uuidParamSchema.parse(req.query.recordId) : undefined;
    return domainDnsService.verifyDnsRecords(user, domainId, recordId);
  });

  app.post<{ Params: { id: string }; Querystring: { subdomain?: string } }>(
    '/v1/domains/:id/dns/records',
    async (req, reply) => {
      const user = await requireSession(req);
      if (!domainDnsService) throw new ProblemError(503, 'DNS_UNAVAILABLE', 'DNS management not configured');
      const domainId = uuidParamSchema.parse(req.params.id);
      const body = CreateDnsRecordSchema.parse(req.body);
      const isSubdomain = req.query.subdomain === '1' || req.query.subdomain === 'true';
      const record = await domainDnsService.createDnsRecord(user, domainId, body, isSubdomain);
      return reply.status(201).send({ record });
    },
  );

  app.patch<{ Params: { id: string; recordId: string } }>(
    '/v1/domains/:id/dns/records/:recordId',
    async (req) => {
      const user = await requireSession(req);
      if (!domainDnsService) throw new ProblemError(503, 'DNS_UNAVAILABLE', 'DNS management not configured');
      const domainId = uuidParamSchema.parse(req.params.id);
      const recordId = uuidParamSchema.parse(req.params.recordId);
      const body = UpdateDnsRecordSchema.parse(req.body);
      const record = await domainDnsService.updateDnsRecord(user, domainId, recordId, body);
      return { record };
    },
  );

  app.delete<{ Params: { id: string; recordId: string } }>(
    '/v1/domains/:id/dns/records/:recordId',
    async (req) => {
      const user = await requireSession(req);
      if (!domainDnsService) throw new ProblemError(503, 'DNS_UNAVAILABLE', 'DNS management not configured');
      const domainId = uuidParamSchema.parse(req.params.id);
      const recordId = uuidParamSchema.parse(req.params.recordId);
      await domainDnsService.deleteDnsRecord(user, domainId, recordId);
      return { ok: true };
    },
  );

  app.post<{ Params: { id: string } }>('/v1/domains/:id/dns/reset', async (req) => {
    const user = await requireSession(req);
    if (!domainDnsService) throw new ProblemError(503, 'DNS_UNAVAILABLE', 'DNS management not configured');
    const domainId = uuidParamSchema.parse(req.params.id);
    const records = await domainDnsService.resetDnsRecords(user, domainId);
    return { records };
  });

  app.post<{ Params: { id: string; historyId: string } }>(
    '/v1/domains/:id/dns/history/:historyId/restore',
    async (req) => {
      const user = await requireSession(req);
      if (!domainDnsService) throw new ProblemError(503, 'DNS_UNAVAILABLE', 'DNS management not configured');
      const domainId = uuidParamSchema.parse(req.params.id);
      const historyId = uuidParamSchema.parse(req.params.historyId);
      const records = await domainDnsService.restoreDnsSnapshot(user, domainId, historyId);
      return { records };
    },
  );

  app.post<{ Params: { id: string } }>('/v1/domains/:id/child-nameservers', async (req, reply) => {
    const user = await requireSession(req);
    if (!domainDnsService) throw new ProblemError(503, 'DNS_UNAVAILABLE', 'DNS management not configured');
    const domainId = uuidParamSchema.parse(req.params.id);
    const body = CreateChildNameserverSchema.parse(req.body);
    const childNameserver = await domainDnsService.upsertChildNameserver(user, domainId, body);
    return reply.status(201).send({ childNameserver });
  });

  app.delete<{ Params: { id: string; childNsId: string } }>(
    '/v1/domains/:id/child-nameservers/:childNsId',
    async (req) => {
      const user = await requireSession(req);
      if (!domainDnsService) throw new ProblemError(503, 'DNS_UNAVAILABLE', 'DNS management not configured');
      const domainId = uuidParamSchema.parse(req.params.id);
      const childNsId = uuidParamSchema.parse(req.params.childNsId);
      await domainDnsService.deleteChildNameserver(user, domainId, childNsId);
      return { ok: true };
    },
  );

  app.post<{ Params: { id: string } }>('/v1/domains/:id/redirects', async (req, reply) => {
    const user = await requireSession(req);
    if (!domainDnsService) throw new ProblemError(503, 'DNS_UNAVAILABLE', 'DNS management not configured');
    const domainId = uuidParamSchema.parse(req.params.id);
    const body = SaveRedirectRequestSchema.parse(req.body);
    const redirect = forwarding
      ? await forwarding.saveRedirect(user, domainId, body)
      : await domainDnsService.upsertRedirect(user, domainId, body);
    return reply.status(201).send({ redirect });
  });

  app.delete<{ Params: { id: string; redirectId: string } }>(
    '/v1/domains/:id/redirects/:redirectId',
    async (req) => {
      const user = await requireSession(req);
      if (!domainDnsService) throw new ProblemError(503, 'DNS_UNAVAILABLE', 'DNS management not configured');
      const domainId = uuidParamSchema.parse(req.params.id);
      const redirectId = uuidParamSchema.parse(req.params.redirectId);
      if (forwarding) await forwarding.deleteRedirect(user, domainId, redirectId);
      else await domainDnsService.deleteRedirect(user, domainId, redirectId);
      return { ok: true };
    },
  );

  // --- DNS templates (one-click setups) ---
  app.get('/v1/dns/templates', async () => ({ templates: requireTemplates().list() }));

  const templateBody = z.object({
    params: z.record(z.string(), z.string().max(2000)).default({}),
    replaceExisting: z.boolean().default(false),
  });
  const templateParams = z.object({ id: uuidParamSchema, templateId: z.string().regex(/^[a-z0-9-]{1,40}$/) });

  app.post<{ Params: { id: string; templateId: string } }>('/v1/domains/:id/dns/templates/:templateId/preview', async (req) => {
    const user = await requireSession(req);
    const { id, templateId } = templateParams.parse(req.params);
    const body = templateBody.parse(req.body ?? {});
    return { preview: await requireTemplates().preview(user.tenantId, id, templateId, body.params) };
  });

  app.post<{ Params: { id: string; templateId: string } }>('/v1/domains/:id/dns/templates/:templateId/apply', async (req) => {
    const user = await requireSession(req);
    const { id, templateId } = templateParams.parse(req.params);
    const body = templateBody.parse(req.body ?? {});
    return { result: await requireTemplates().apply(user, id, templateId, body.params, body.replaceExisting) };
  });

  app.get<{ Params: { id: string } }>('/v1/domains/:id/forwarding', async (req) => {
    const user = await requireSession(req);
    if (!forwarding) throw new ProblemError(503, 'FORWARDING_UNAVAILABLE', 'URL forwarding is not configured');
    const domainId = uuidParamSchema.parse(req.params.id);
    return { forwarding: await forwarding.status(user.tenantId, domainId) };
  });

  app.put<{ Params: { id: string } }>('/v1/domains/:id/parking', async (req) => {
    const user = await requireSession(req);
    if (!forwarding) throw new ProblemError(503, 'FORWARDING_UNAVAILABLE', 'URL forwarding is not configured');
    const domainId = uuidParamSchema.parse(req.params.id);
    const body = SetParkingSchema.parse(req.body);
    return { forwarding: await forwarding.setParking(user, domainId, body.enabled, body.replaceExisting) };
  });

  const requireStarterPages = (): StarterPageService => {
    if (!opts.starterPageService) throw new ProblemError(503, 'STARTER_PAGES_UNAVAILABLE', 'Website builder is not configured');
    return opts.starterPageService;
  };
  let fallbackGenerator: StarterPageGenerator | null = null;
  const requireStarterGenerator = (): StarterPageGenerator => {
    if (opts.starterPageGenerator) return opts.starterPageGenerator;
    const pages = requireStarterPages();
    if (!opts.store) throw new ProblemError(503, 'STARTER_PAGES_UNAVAILABLE', 'Website builder store is not configured');
    if (!fallbackGenerator) {
      fallbackGenerator = new StarterPageGenerator(opts.store, pages, createWebsiteAiProvider(), {
        dailyLimit: 10,
        monthlyCapUsd: 25,
        priceInPerMtokUsd: 0.15,
        priceOutPerMtokUsd: 0.6,
      });
    }
    return fallbackGenerator;
  };
  const renderStarterPreview = async (
    req: FastifyRequest,
    tenantId: string,
    domainId: string,
    page: Awaited<ReturnType<StarterPageService['get']>>,
  ): Promise<{ previewHtml: string | null; publishedHtml: string | null }> => {
    if (!page || !opts.store) return { previewHtml: null, publishedHtml: null };
    // A draft with no domain yet is shown with a stand-in name; the real one is chosen when it is published.
    const domain = page.domainId ? await opts.store.getDomain(tenantId, page.domainId) : null;
    const shownName = domain?.nameULabel ?? 'your-domain.com';
    const renderOpts = {
      reportUrl: `${resolveFrontendOrigin(req)}/abuse`,
      fontUrl: (f: string) => `${resolveFrontendOrigin(req)}/zf-fonts/${f}`,
    };
    return {
      previewHtml: renderStarterPageHtml(page.draft, shownName, renderOpts),
      publishedHtml: page.published ? renderStarterPageHtml(page.published, shownName, renderOpts) : null,
    };
  };

  // The account's website projects, drafts without a domain included.
  app.get('/v1/starter-projects', async (req) => {
    const user = await requireSession(req);
    const pages = requireStarterPages();
    return { projects: await pages.list(user.tenantId) };
  });

  app.get<{ Params: { id: string } }>('/v1/domains/:id/starter-page', async (req) => {
    const user = await requireSession(req);
    const pages = requireStarterPages();
    const domainId = uuidParamSchema.parse(req.params.id);
    const page = await pages.get(user.tenantId, domainId);
    const { previewHtml, publishedHtml } = await renderStarterPreview(req, user.tenantId, domainId, page);
    const attachedId = page?.domainId ?? (page ? null : await pages.attachedDomainId(user.tenantId, domainId));
    const connection = forwarding && attachedId ? await forwarding.siteConnection(user.tenantId, attachedId) : null;
    return {
      page,
      previewHtml,
      publishedHtml,
      connection,
      expiryNotice: STARTER_PAGE_EXPIRY_NOTICE,
      categories: STARTER_PAGE_LAUNCH_CATEGORIES.map((id) => STARTER_PAGE_CATEGORY_INFO[id]),
    };
  });

  // Download the website as one HTML file (the published version, or the draft if nothing is published). Once plans are
  // enforced: for paid, grace and grandfathered sites, and for a plan that ended, until its export period runs out.
  app.get<{ Params: { id: string } }>('/v1/domains/:id/starter-page/export', async (req, reply) => {
    const user = await requireSession(req);
    const pages = requireStarterPages();
    const domainId = uuidParamSchema.parse(req.params.id);
    const exportPage = await pages.get(user.tenantId, domainId);
    if (opts.zalfiePublishGate && opts.zalfieEntitlements && exportPage?.domainId) {
      const e = await opts.zalfieEntitlements.getEffective(user.tenantId, exportPage.domainId);
      if (!e.canExport) {
        throw new ProblemError(403, 'ZALFIE_EXPORT_NOT_ALLOWED', 'Exporting your website needs an active plan, or a plan that ended recently. Your draft is saved.', { state: e.state });
      }
    }
    const page = exportPage;
    const domain = page?.domainId && opts.store ? await opts.store.getDomain(user.tenantId, page.domainId) : null;
    if (!page) throw new ProblemError(404, 'STARTER_PAGE_NOT_FOUND', 'There is no website to export yet');
    const html = renderStarterPageHtml(page.published ?? page.draft, domain?.nameULabel ?? 'your-domain.com', { reportUrl: `${resolveFrontendOrigin(req)}/abuse`, fontUrl: starterFontDataUrl });
    return reply
      .header('Content-Type', 'text/html; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="${(domain?.nameALabel ?? 'my').replace(/[^a-z0-9.-]/gi, '_')}-website.html"`)
      .header('Cache-Control', 'private, no-store')
      .send(html);
  });

  app.post<{ Params: { id: string } }>('/v1/domains/:id/starter-page/generate', { bodyLimit: 16 * 1024 * 1024 }, async (req) => {
    const user = await requireSession(req);
    const generator = requireStarterGenerator();
    const domainId = uuidParamSchema.parse(req.params.id);
    const body = GenerateInputSchema.parse(req.body ?? {});
    const result = await generator.generate(user, domainId, body, { ip: req.ip });
    const { previewHtml, publishedHtml } = await renderStarterPreview(req, user.tenantId, domainId, result.page);
    return { ...result, previewHtml, publishedHtml };
  });

  // How many AI pictures the customer has used today, and whether drawing is switched on.
  app.get<{ Params: { id: string } }>('/v1/domains/:id/starter-page/image/status', async (req) => {
    const user = await requireSession(req);
    uuidParamSchema.parse(req.params.id);
    const svc = opts.starterImageService;
    return svc ? svc.status(user) : { used: 0, dailyLimit: 0, enabled: false };
  });

  // Draws pictures for one slot (hero, gallery, card or background) from the customer's own idea. Nothing is saved:
  // the editor shows the pictures and the customer keeps the ones they like.
  app.post<{ Params: { id: string } }>('/v1/domains/:id/starter-page/image', async (req) => {
    const user = await requireSession(req);
    const domainId = uuidParamSchema.parse(req.params.id);
    const body = z
      .object({
        slot: z.enum(['hero', 'gallery', 'card', 'background']),
        idea: z.string().max(600).optional(),
        count: z.number().int().min(1).max(4).optional(),
        subject: z.string().max(160).optional(),
      })
      .parse(req.body ?? {});
    const svc = opts.starterImageService;
    if (!svc) throw new ProblemError(503, 'IMAGES_UNAVAILABLE', STOP_MESSAGES.NOT_CONFIGURED);
    const page = await requireStarterPages().get(user.tenantId, domainId);
    if (!page) throw new ProblemError(404, 'NO_PAGE', 'Open the builder and save your page first');
    const r = await svc.draw(user, page.draft, { slot: body.slot as ImageSlot, idea: body.idea, count: body.count, ...(body.subject ? { subject: body.subject } : {}) });
    return { images: r.images, used: r.used, dailyLimit: r.dailyLimit, ...(r.stop ? { stop: r.stop, message: STOP_MESSAGES[r.stop] } : {}) };
  });

  // Fills every empty picture slot across the site (home page and other pages), saves the draft and returns it.
  app.post<{ Params: { id: string } }>('/v1/domains/:id/starter-page/images/fill', { bodyLimit: 64 * 1024 }, async (req) => {
    const user = await requireSession(req);
    const domainId = uuidParamSchema.parse(req.params.id);
    const body = z
      .object({
        scope: z.array(z.enum(['hero', 'gallery', 'card', 'background'])).min(1).max(4).default(['hero', 'gallery', 'card']),
        idea: z.string().max(600).optional(),
        max: z.number().int().min(1).max(12).optional(),
      })
      .parse(req.body ?? {});
    const svc = opts.starterImageService;
    if (!svc) throw new ProblemError(503, 'IMAGES_UNAVAILABLE', STOP_MESSAGES.NOT_CONFIGURED);
    const pages = requireStarterPages();
    const page = await pages.get(user.tenantId, domainId);
    if (!page) throw new ProblemError(404, 'NO_PAGE', 'Open the builder and save your page first');
    const r = await svc.fill(user, page.draft, { scope: new Set(body.scope as ImageSlot[]), idea: body.idea, ...(body.max ? { max: body.max } : {}) });
    const saved = r.made > 0 ? await pages.saveDraft(user, domainId, r.content) : page;
    const { previewHtml, publishedHtml } = await renderStarterPreview(req, user.tenantId, domainId, saved);
    const message = r.stop
      ? STOP_MESSAGES[r.stop]
      : r.made === 0
        ? 'Every picture slot on your site already has a picture.'
        : `Added ${r.made} picture${r.made === 1 ? '' : 's'}${r.failed ? `; ${r.failed} could not be drawn, you can try again` : ''}.`;
    return { page: saved, previewHtml, publishedHtml, made: r.made, failed: r.failed, used: r.used, dailyLimit: r.dailyLimit, message, ...(r.stop ? { stop: r.stop } : {}) };
  });

  // A page with drawn or uploaded pictures is several megabytes, so these routes take more than the 1 MB default.
  app.put<{ Params: { id: string } }>('/v1/domains/:id/starter-page', { bodyLimit: 16 * 1024 * 1024 }, async (req) => {
    const user = await requireSession(req);
    const pages = requireStarterPages();
    const domainId = uuidParamSchema.parse(req.params.id);
    const body = StarterPageContentSchema.parse(req.body ?? {});
    // The editor sends the draft version it loaded; a save from an out-of-date screen is refused (409).
    const ifMatch = req.headers['if-match'];
    const expected = typeof ifMatch === 'string' && /^\d{1,9}$/.test(ifMatch.trim()) ? Number(ifMatch.trim()) : undefined;
    const page = await pages.saveDraft(user, domainId, body, expected);
    const { previewHtml, publishedHtml } = await renderStarterPreview(req, user.tenantId, domainId, page);
    return { page, previewHtml, publishedHtml };
  });

  // Every page of the draft as it is in the editor (saved or not), so the full preview can follow links between pages.
  app.post<{ Params: { id: string } }>('/v1/domains/:id/starter-page/preview-pages', { bodyLimit: 16 * 1024 * 1024 }, async (req) => {
    const user = await requireSession(req);
    const domainId = uuidParamSchema.parse(req.params.id);
    const body = StarterPageContentSchema.parse(req.body ?? {});
    if (!opts.store) throw new ProblemError(503, 'PREVIEW_UNAVAILABLE', 'Preview is not available');
    const owned = await requireStarterPages().get(user.tenantId, domainId);
    const domain = owned?.domainId ? await opts.store.getDomain(user.tenantId, owned.domainId) : await opts.store.getDomain(user.tenantId, domainId);
    const shownName = domain?.nameULabel ?? 'your-domain.com';
    const renderOpts = {
      reportUrl: `${resolveFrontendOrigin(req)}/abuse`,
      fontUrl: (f: string) => `${resolveFrontendOrigin(req)}/zf-fonts/${f}`,
    };
    const pages: Record<string, string> = { '/': renderStarterPageHtml(body, shownName, renderOpts) };
    for (const p of body.pages ?? []) pages[p.path] = renderStarterPageHtml(starterSubPageContent(body, p), shownName, renderOpts);
    return { pages };
  });

  // A link anyone can open to see the saved draft, for a limited time, with a QR code for a phone.
  app.post<{ Params: { id: string } }>('/v1/domains/:id/starter-page/share', async (req) => {
    const user = await requireSession(req);
    const projectId = uuidParamSchema.parse(req.params.id);
    const page = await requireStarterPages().get(user.tenantId, projectId);
    if (!page) throw new ProblemError(404, 'STARTER_PAGE_NOT_FOUND', 'Save your website first, then share it');
    if (page.suspended) throw new ProblemError(403, 'STARTER_PAGE_SUSPENDED', 'This website is disabled and cannot be shared');
    if (!opts.store) throw new ProblemError(503, 'PREVIEW_UNAVAILABLE', 'Sharing is not available');
    const code = newShareCode();
    const expiresAt = shareExpiry();
    await opts.store.createStarterShareLink(user.tenantId, projectId, code, expiresAt);
    const url = `${resolveFrontendOrigin(req)}/p/${code}`;
    const qr = await QRCode.toDataURL(url, { width: 240, margin: 1 });
    return { url, qr, expiresAt: expiresAt.toISOString(), days: SHARE_LINK_DAYS };
  });

  // Public: opens a shared preview from its link. Shows the draft as saved now, never anything else.
  app.get<{ Params: { code: string } }>('/v1/shared-preview/:code', async (req, reply) => {
    const code = String(req.params.code ?? '');
    const link = /^[A-Za-z0-9]{6,32}$/.test(code) && opts.store ? await opts.store.getStarterShareLink(code) : null;
    if (!link || !opts.store) throw new ProblemError(404, 'SHARE_LINK_INVALID', 'This preview link has expired or is not valid');
    const page = await requireStarterPages().get(link.tenantId, link.projectId);
    if (!page || page.suspended) throw new ProblemError(404, 'SHARE_LINK_INVALID', 'This preview link has expired or is not valid');
    const domain = page.domainId ? await opts.store.getDomain(link.tenantId, page.domainId) : null;
    const shownName = domain?.nameULabel ?? 'your-domain.com';
    const renderOpts = {
      reportUrl: `${resolveFrontendOrigin(req)}/abuse`,
      fontUrl: (f: string) => `${resolveFrontendOrigin(req)}/zf-fonts/${f}`,
    };
    const pages: Record<string, string> = { '/': renderStarterPageHtml(page.draft, shownName, renderOpts) };
    for (const p of page.draft.pages ?? []) pages[p.path] = renderStarterPageHtml(starterSubPageContent(page.draft, p), shownName, renderOpts);
    reply.header('Cache-Control', 'private, no-store').header('X-Robots-Tag', 'noindex, nofollow');
    return { title: page.draft.siteTitle, pages, expiresAt: link.expiresAt.toISOString() };
  });

  app.post<{ Params: { id: string } }>('/v1/domains/:id/starter-page/publish', async (req) => {
    const user = await requireSession(req);
    const pages = requireStarterPages();
    const domainId = uuidParamSchema.parse(req.params.id);
    const body = z.object({ replaceExisting: z.boolean().optional(), acceptRules: z.boolean().optional(), domainId: z.string().uuid().optional() }).parse(req.body ?? {});
    // The plan check is made on the domain the website will go on: the one chosen now, or the one it is already on.
    const existingPage = await pages.get(user.tenantId, domainId);
    const targetDomainId = existingPage?.domainId ?? body.domainId ?? domainId;
    await opts.zalfiePublishGate?.assertCanPublish(user.tenantId, targetDomainId); // free previews and lapsed plans cannot publish
    const result = await pages.publish(user, domainId, body);
    const { previewHtml, publishedHtml } = await renderStarterPreview(req, user.tenantId, domainId, result.page);
    return { ...result, previewHtml, publishedHtml };
  });

  app.post<{ Params: { id: string } }>('/v1/domains/:id/starter-page/restore-previous', async (req) => {
    const user = await requireSession(req);
    const pages = requireStarterPages();
    const domainId = uuidParamSchema.parse(req.params.id);
    const body = z.object({ replaceExisting: z.boolean().optional() }).parse(req.body ?? {});
    await opts.zalfiePublishGate?.assertCanPublish(user.tenantId, (await pages.get(user.tenantId, domainId))?.domainId ?? domainId); // bringing an old version back is publishing
    const result = await pages.restorePrevious(user, domainId, body);
    const { previewHtml, publishedHtml } = await renderStarterPreview(req, user.tenantId, domainId, result.page);
    return { ...result, previewHtml, publishedHtml };
  });

  app.post<{ Params: { id: string } }>('/v1/domains/:id/starter-page/unpublish', async (req) => {
    const user = await requireSession(req);
    const pages = requireStarterPages();
    const domainId = uuidParamSchema.parse(req.params.id);
    const page = await pages.unpublish(user, domainId);
    const { previewHtml, publishedHtml } = await renderStarterPreview(req, user.tenantId, domainId, page);
    return { page, previewHtml, publishedHtml };
  });

  app.post<{ Params: { id: string } }>('/v1/domains/:id/starter-page/discard', async (req) => {
    const user = await requireSession(req);
    const pages = requireStarterPages();
    const domainId = uuidParamSchema.parse(req.params.id);
    const page = await pages.discardChanges(user, domainId);
    const { previewHtml, publishedHtml } = await renderStarterPreview(req, user.tenantId, domainId, page);
    return { page, previewHtml, publishedHtml };
  });

  app.delete<{ Params: { id: string } }>('/v1/domains/:id/starter-page', async (req) => {
    const user = await requireSession(req);
    const pages = requireStarterPages();
    const domainId = uuidParamSchema.parse(req.params.id);
    const deleted = await pages.remove(user, domainId);
    return { deleted };
  });

  app.get<{ Params: { id: string } }>('/v1/domains/:id/addons', async (req) => {
    const user = await requireSession(req);
    const domainId = uuidParamSchema.parse(req.params.id);
    return { addons: await service.listDomainAddons(user.tenantId, domainId) };
  });

  app.get<{ Params: { id: string } }>('/v1/domains/:id/logs', async (req) => {
    const user = await requireSession(req);
    if (!domainDnsService) throw new ProblemError(503, 'DNS_UNAVAILABLE', 'DNS management not configured');
    const domainId = uuidParamSchema.parse(req.params.id);
    const logs = await domainDnsService.listActivityLogs(user.tenantId, domainId);
    return { logs };
  });

  /** The real default nameserver names (Zoiko-branded only), shown for domains on the default. */
  app.get('/v1/dns/default-nameservers', async (req) => {
    await requireSession(req);
    return { nameservers: brandedDefaultNameservers() };
  });

  app.get<{ Params: { id: string } }>('/v1/domains/:id/auth-code', async (req) => {
    const user = await requireSession(req);
    requireTransferStepUp(req, user);
    if (!domainDnsService) throw new ProblemError(503, 'DNS_UNAVAILABLE', 'DNS management not configured');
    const domainId = uuidParamSchema.parse(req.params.id);
    const authCode = await domainDnsService.getAuthCode(user, domainId);
    return { authCode };
  });

  /** Pre-payment transfer check: registered, unlocked, outside the 60-day rule (public registry data). */
  app.get<{ Querystring: { domain?: string } }>('/v1/domains/transfer-check', async (req) => {
    await requireSession(req);
    const domain = z.string().trim().min(3).max(253).parse(req.query.domain ?? '');
    return { check: await service.checkTransfer(domain) };
  });

  // Inbound transfers are paid: create a TRANSFER quote, authorize, then POST /v1/orders with authCode.
  app.post('/v1/domains/transfers', async (req) => {
    await requireSession(req);
    throw new ProblemError(
      402,
      'TRANSFER_PAYMENT_REQUIRED',
      'Transfers are paid. Create a quote with operation TRANSFER and complete checkout with the authorization code.',
    );
  });

  app.post<{ Params: { id: string } }>('/v1/domains/:id/delete', async (req) => {
    const user = await requireSession(req);
    if (!domainDnsService) throw new ProblemError(503, 'DNS_UNAVAILABLE', 'DNS management not configured');
    const domainId = uuidParamSchema.parse(req.params.id);
    const domain = await domainDnsService.deleteDomain(user, domainId);
    return { domain };
  });

  // Restore is a paid operation: customers must go through a RESTORE quote + checkout so the
  // registry restore fee is charged. The old free endpoint silently debited the reseller balance,
  // so it is permanently closed. (Admins can still restore via the ICANN admin route.)
  app.post<{ Params: { id: string } }>('/v1/domains/:id/restore', async (req) => {
    await requireSession(req);
    throw new ProblemError(
      410,
      'RESTORE_REQUIRES_PAYMENT',
      'Restoring a domain now requires payment of the registry restore fee. Start a restore from the domain page to see the price and pay at checkout.',
    );
  });

  // Public HTTP redirect execution endpoint for Zoiko URL forwarding
  app.get<{ Params: { domain: string }; Querystring: { host?: string } }>('/r/:domain', async (req, reply) => {
    if (!adminStore) {
      return reply.status(404).send({ error: 'Redirect not found' });
    }
    const cleanDomain = req.params.domain.trim().toLowerCase();
    const host = (req.query.host ?? '@').trim().toLowerCase();
    const rule = await adminStore.findRedirectForHost(cleanDomain, host);
    if (!rule) {
      return reply.status(404).send({ error: 'No redirect configured for this host' });
    }
    return reply.redirect(rule.targetUrl, rule.redirectType);
  });

  app.get('/v1/operations', async (req) => {
    const user = await requireSession(req);
    const operations = await service.listOperations(user.tenantId);
    return { operations: operations.map(publicOp) };
  });

  app.get<{ Params: { id: string } }>('/v1/operations/:id', async (req) => {
    const user = await requireSession(req);
    return publicOp(await service.getOperation(user.tenantId, uuidParamSchema.parse(req.params.id)));
  });

  app.post<{ Params: { id: string } }>('/v1/operations/:id/reconcile', async (req) => {
    const user = await requireSession(req);
    return publicOp(await service.reconcile(user.tenantId, uuidParamSchema.parse(req.params.id)));
  });

  // --- Authenticated Notifications ---
  app.get('/v1/notifications', async (req) => {
    const user = await requireSession(req);
    return { notifications: await service.listNotifications(user.tenantId) };
  });

  app.post<{ Params: { id: string } }>('/v1/notifications/:id/read', async (req) => {
    const user = await requireSession(req);
    const notification = await service.markNotificationRead(user.tenantId, uuidParamSchema.parse(req.params.id));
    return { notification };
  });

  app.post('/v1/notifications/read-all', async (req) => {
    const user = await requireSession(req);
    await service.markAllNotificationsRead(user.tenantId);
    return { ok: true };
  });

  // --- Admin Endpoints (strict role === 'admin' + 2FA required) ---
  app.post('/v1/admin/auth/login', async (req, reply) => {
    const parsed = LoginRequestSchema.parse(req.body);
    const result = await authService.loginAdmin(parsed, {
      userAgent: req.headers['user-agent'],
      ipAddress: req.ip,
      location: extractRequestLocation(req),
    });
    if ('requiresTwoFactor' in result && result.requiresTwoFactor) {
      return {
        requiresTwoFactor: true,
        challengeToken: result.challengeToken,
        method: result.method,
        ...(result.devPreviewCode ? { devPreviewCode: result.devPreviewCode } : {}),
      };
    }
    setSessionCookie(reply, result.rawToken, result.maxAgeSec, isProd);
    return { user: result.user };
  });

  app.post('/v1/admin/auth/login/verify-2fa', async (req, reply) => {
    const parsed = VerifyTwoFactorLoginSchema.parse(req.body);
    const { user, rawToken, maxAgeSec } = await authService.verifyTwoFactorLogin(
      {
        ...parsed,
        scope: 'admin',
      },
      {
        userAgent: req.headers['user-agent'],
        ipAddress: req.ip,
        location: extractRequestLocation(req),
      },
    );
    setSessionCookie(reply, rawToken, maxAgeSec, isProd);
    return { user };
  });

  app.get('/v1/admin/reports', async (req) => {
    await requireAdmin(req, 'billing.manage');
    if (!adminStore) {
      throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    }
    const query = z
      .object({
        days: z.coerce.number().int().min(1).max(365).default(30),
      })
      .parse(req.query);
    return adminStore.getAdminReports(query.days);
  });

  app.get('/v1/admin/overview', async (req) => {
    await requireAdmin(req, 'overview.view');
    if (!adminStore) {
      throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    }
    const [orders, domains, customers, resellerStats] = await Promise.all([
      adminStore.listAllOrders(500),
      adminStore.listAllDomains(500),
      adminStore.listAllCustomers(500),
      registrar?.getResellerStats
        ? registrar.getResellerStats().catch(() => ({
            connected: false,
            totalDomains: 0,
            activeDomains: 0,
            totalCustomers: 0,
          }))
        : Promise.resolve({
            connected: false,
            totalDomains: 0,
            activeDomains: 0,
            totalCustomers: 0,
          }),
    ]);

    const capturedOrders = orders.filter((o) => o.paymentState === 'CAPTURED');
    const capturedRevenueMinor = capturedOrders.reduce((sum, o) => sum + o.totalMinor, 0);
    const totalWholesaleMinor = capturedOrders.reduce(
      (sum, o) => sum + (o.wholesaleTotalMinor ?? o.totalMinor),
      0,
    );

    const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
    const payments = {
      stripeConfigured: Boolean(paymentService?.isConfigured()),
      webhookConfigured: Boolean(paymentService?.isWebhookConfigured()),
      webhookUrl: '/v1/webhooks/stripe',
      webhookEvents: [
        'payment_intent.succeeded',
        'payment_intent.canceled',
        'payment_intent.payment_failed',
        'charge.refunded',
        'charge.dispute.created',
        'charge.dispute.updated',
        'charge.dispute.closed',
      ],
      /** Authorized more than a day ago and not yet captured/released (waiting on a registrar). */
      awaitingSettlement: orders.filter((o) => o.paymentState === 'AUTHORIZED' && new Date(o.createdAt).getTime() < dayAgo).length,
      refundedOrders: orders.filter((o) => o.paymentState === 'REFUNDED').length,
      pendingTransfers: orders.filter((o) => o.orderType === 'TRANSFER' && o.fulfillmentState === 'PENDING').length,
    };

    return {
      resellerStats,
      payments,
      summary: {
        totalCustomers: customers.length,
        totalDomains: domains.length,
        totalOrders: orders.length,
        capturedRevenueMinor,
        totalWholesaleMinor,
        totalMarginMinor: capturedRevenueMinor - totalWholesaleMinor,
      },
    };
  });

  app.get('/v1/admin/pricing', async (req) => {
    await requireAdmin(req, 'pricing');
    if (!pricingService) {
      throw new ProblemError(503, 'PRICING_UNAVAILABLE', 'Pricing service is not configured');
    }
    return { rules: await pricingService.listRules() };
  });

  app.patch<{ Params: { tld: string } }>('/v1/admin/pricing/:tld', async (req) => {
    const admin = await requireAdmin(req, 'pricing');
    if (!pricingService || !adminStore) {
      throw new ProblemError(503, 'PRICING_UNAVAILABLE', 'Pricing service is not configured');
    }
    const tld = tldParamSchema.parse(decodeURIComponent(req.params.tld));
    const body = UpdateTldPricingRuleSchema.parse(req.body);
    const rule = await pricingService.upsertRule({
      tld,
      commissionBps: body.commissionBps,
      minMarginMinor: body.minMarginMinor,
      transferPriceMinor: body.transferPriceMinor,
      roundingMode: body.roundingMode,
      active: body.active,
      updatedBy: admin.userId,
    });
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'PRICING_RULE_UPDATED',
      target: rule.tld,
      detail: {
        commissionBps: rule.commissionBps,
        minMarginMinor: rule.minMarginMinor,
        transferPriceMinor: rule.transferPriceMinor,
        roundingMode: rule.roundingMode,
        active: rule.active,
      },
    });
    return { rule };
  });

  // Smart intro offers: low first-year price, applied only when the term keeps the order
  // above cost (see introRequiredYears in domain/margin-guard.ts).
  const introTld = (raw: string) => {
    const tld = tldParamSchema.parse(decodeURIComponent(raw)).toLowerCase().replace(/^\.+/, '');
    if (tld === '*') throw new ProblemError(422, 'INVALID_TLD', 'Intro offers are set per TLD, not as a default');
    return `.${tld}`;
  };

  app.get('/v1/admin/intro-offers', async (req) => {
    await requireAdmin(req, 'pricing');
    if (!adminStore) throw new ProblemError(503, 'PRICING_UNAVAILABLE', 'Pricing service is not configured');
    return { offers: await adminStore.listIntroOffers() };
  });

  // Profitability preview: what each term would earn with this intro price, and the shortest
  // term the system will accept (introRequiredYears). Prices come from the registrar now.
  app.get<{ Params: { tld: string }; Querystring: { firstYearMinor?: string; minYears?: string } }>(
    '/v1/admin/intro-offers/:tld/preview',
    async (req) => {
      await requireAdmin(req, 'pricing');
      if (!registrar || !pricingService) {
        throw new ProblemError(503, 'PRICING_UNAVAILABLE', 'Pricing service is not configured');
      }
      const tld = introTld(req.params.tld);
      const q = z
        .object({
          firstYearMinor: z.coerce.number().int().min(0).max(1_000_000),
          minYears: z.coerce.number().int().min(1).max(10).default(1),
        })
        .parse(req.query);
      const probe = `zoiko-intro-check${tld}`;
      // Price list first (fast); a full availability check waits on the registry, which for
      // some ccTLDs (.ai, .in, ...) is slow or unreachable from the sandbox.
      let price: { amountMinor: number; currency: string } | null | undefined;
      try {
        price = registrar.getCreatePrice
          ? await registrar.getCreatePrice(probe)
          : (await registrar.checkAvailability([probe]))[0]?.purchasePrice;
      } catch {
        throw new ProblemError(
          503,
          'REGISTRAR_UNAVAILABLE',
          `Could not get the current ${tld} price from the registrar (it did not respond). Try again in a moment.`,
        );
      }
      const wholesaleUnitMinor = price?.amountMinor;
      if (wholesaleUnitMinor === undefined) {
        throw new ProblemError(422, 'PRICE_UNAVAILABLE', `The registrar returned no price for ${tld}`);
      }
      const rule = await pricingService.resolveRuleForDomain(probe);
      const retailUnitMinor = calculateRetailMinor(wholesaleUnitMinor, rule);
      const requiredYears = introRequiredYears({
        introFirstYearMinor: q.firstYearMinor,
        retailUnitMinor,
        wholesaleUnitMinor,
        minYears: q.minYears,
      });
      const terms = Array.from({ length: 10 }, (_, i) => {
        const years = i + 1;
        const chargeMinor = q.firstYearMinor + retailUnitMinor * (years - 1);
        const floorMinor = minimumChargeMinor(wholesaleUnitMinor * years, years);
        return { years, chargeMinor, floorMinor, marginMinor: chargeMinor - floorMinor };
      });
      return {
        tld,
        currency: price?.currency ?? 'USD',
        wholesaleUnitMinor,
        retailUnitMinor,
        requiredYears,
        terms,
      };
    },
  );

  app.put<{ Params: { tld: string } }>('/v1/admin/intro-offers/:tld', async (req) => {
    const admin = await requireAdmin(req, 'pricing');
    if (!adminStore) throw new ProblemError(503, 'PRICING_UNAVAILABLE', 'Pricing service is not configured');
    const tld = introTld(req.params.tld);
    const body = UpsertIntroOfferSchema.parse(req.body);
    if (body.startsAt && body.endsAt && Date.parse(body.endsAt) <= Date.parse(body.startsAt)) {
      throw new ProblemError(422, 'INVALID_OFFER_WINDOW', 'The offer must end after it starts');
    }
    const offer = await adminStore.upsertIntroOffer(tld, body, admin.userId);
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'INTRO_OFFER_UPDATED',
      target: tld,
      detail: { ...body },
    });
    return { offer };
  });

  app.delete<{ Params: { tld: string } }>('/v1/admin/intro-offers/:tld', async (req) => {
    const admin = await requireAdmin(req, 'pricing');
    if (!adminStore) throw new ProblemError(503, 'PRICING_UNAVAILABLE', 'Pricing service is not configured');
    const tld = introTld(req.params.tld);
    if (!(await adminStore.deleteIntroOffer(tld))) {
      throw new ProblemError(404, 'INTRO_OFFER_NOT_FOUND', `No intro offer for ${tld}`);
    }
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'INTRO_OFFER_DELETED',
      target: tld,
      detail: {},
    });
    return { deleted: true };
  });

  app.get('/v1/admin/addon-pricing', async (req) => {
    await requireAdmin(req, 'pricing');
    if (!pricingService) {
      throw new ProblemError(503, 'PRICING_UNAVAILABLE', 'Pricing service is not configured');
    }
    return { rules: await pricingService.listAddonRules() };
  });

  app.put<{ Params: { addonKey: string } }>('/v1/admin/addon-pricing/:addonKey', async (req) => {
    const admin = await requireAdmin(req, 'pricing');
    if (!pricingService || !adminStore) {
      throw new ProblemError(503, 'PRICING_UNAVAILABLE', 'Pricing service is not configured');
    }
    const addonKey = AddonKeySchema.parse(req.params.addonKey);
    const body = UpdateAddonPricingRuleSchema.parse(req.body);
    const before = (await pricingService.listAddonRules()).find((r) => r.addonKey === addonKey);
    const rule = await pricingService.updateAddonRule(addonKey, body, admin.userId);
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'ADDON_PRICING_UPDATED',
      target: addonKey,
      detail: {
        before: before
          ? {
              wholesaleMinor: before.wholesaleMinor,
              commissionBps: before.commissionBps,
              minMarginMinor: before.minMarginMinor,
              roundingMode: before.roundingMode,
              active: before.active,
            }
          : null,
        after: {
          wholesaleMinor: rule.wholesaleMinor,
          commissionBps: rule.commissionBps,
          minMarginMinor: rule.minMarginMinor,
          roundingMode: rule.roundingMode,
          active: rule.active,
          retailMinor: rule.retailMinor,
        },
      },
    });
    return { rule };
  });

  app.get('/v1/admin/orders', async (req) => {
    await requireAdmin(req, 'orders.view');
    if (!adminStore) {
      throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    }
    return { orders: await adminStore.listAllOrders(100) };
  });

  /** Inbound transfers across all customers, with the method (EPP code / IPS tag) and registrar state. */
  app.get('/v1/admin/transfers', async (req) => {
    await requireAdmin(req, 'orders.view');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const orders = (await adminStore.listAllOrders(2000)).filter((o) => o.orderType === 'TRANSFER').slice(0, 300);
    const emails = new Map<string, string | null>();
    const transfers = await Promise.all(
      orders.map(async (o) => {
        const op = o.operationId ? await adminStore.getOperation(o.tenantId, o.operationId) : null;
        if (!emails.has(o.tenantId)) {
          emails.set(o.tenantId, (await adminStore.findOwnerEmailByTenant(o.tenantId))?.email ?? null);
        }
        const rule = transferRuleFor(o.domainName);
        return {
          orderId: o.orderId,
          tenantId: o.tenantId,
          domainName: o.domainName,
          customerEmail: emails.get(o.tenantId) ?? null,
          method: rule.method,
          ipsTag: rule.ipsTag ?? null,
          timeoutDays: rule.timeoutDays,
          paymentState: o.paymentState,
          fulfillmentState: o.fulfillmentState,
          totalMinor: o.totalMinor,
          currency: o.currency,
          operationId: o.operationId,
          operationState: op?.state ?? null,
          reason: op?.reason ?? null,
          domainId: op?.domainId ?? o.domainId,
          createdAt: o.createdAt,
          updatedAt: op?.updatedAt ?? o.updatedAt,
        };
      }),
    );
    return { transfers };
  });

  /** Ask the registrar now (instead of waiting for the lifecycle job) whether a transfer finished. */
  app.post<{ Params: { id: string } }>('/v1/admin/transfers/:id/recheck', async (req) => {
    const admin = await requireAdmin(req, 'domains.operate');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const orderId = uuidParamSchema.parse(req.params.id);
    const order = await adminStore.findOrderByIdAdmin(orderId);
    if (!order || order.orderType !== 'TRANSFER') throw new ProblemError(404, 'TRANSFER_NOT_FOUND', 'Transfer not found');
    if (!order.operationId) throw new ProblemError(409, 'TRANSFER_NOT_SUBMITTED', 'This transfer was never sent to the registrar');
    const op = await service.reconcile(order.tenantId, order.operationId);
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'TRANSFER_RECHECKED',
      target: order.orderId,
      detail: { domainName: order.domainName, state: op.state },
    });
    return { operationState: op.state, reason: op.reason ?? null, domainId: op.domainId ?? null };
  });

  /** Live sources for one order: registrar view (undefined = unreachable) and Stripe amounts. */
  async function liveTransferSources(order: { domainName: string; stripePaymentIntentId?: string | null }) {
    let reg: Awaited<ReturnType<NonNullable<typeof registrar>['getDomain']>> | undefined;
    if (registrar) {
      try {
        reg = await registrar.getDomain(order.domainName);
      } catch {
        reg = undefined;
      }
    }
    let stripe: Awaited<ReturnType<PaymentService['paymentSummary']>> | undefined = null;
    if (order.stripePaymentIntentId && paymentService?.isConfigured()) {
      try {
        stripe = (await paymentService.paymentSummary(order.stripePaymentIntentId)) ?? undefined;
      } catch {
        stripe = undefined;
      }
    }
    return { reg, stripe };
  }

  /**
   * Cross-verify one transfer: our records vs the registrar vs Stripe, read live. Lets an admin
   * prove what really happened before acting on a customer's claim (refund requests, disputes).
   */
  /**
   * Dispute evidence pack for any order: what was bought, consent proof, what the registrar and Stripe
   * report live, and every logged action. Download it and attach it to the Stripe dispute.
   */
  /** Attach a domain already in our registrar account (e.g. .uk tag changed before ordering) to a customer. */
  app.post('/v1/admin/domains/attach', async (req) => {
    const admin = await requireAdmin(req, 'domains.operate');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const body = z.object({ domainName: z.string().trim().min(3).max(253), customerEmail: z.string().trim().email() }).parse(req.body);
    const customer = await adminStore.findUserByEmail(body.customerEmail.toLowerCase());
    if (!customer) throw new ProblemError(404, 'CUSTOMER_NOT_FOUND', 'No customer account uses that email');
    const op = await service.attachExistingDomain(customer.tenantId, body.domainName);
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'DOMAIN_ATTACHED',
      target: op.nameALabel,
      detail: { tenantId: customer.tenantId, customerEmail: customer.email, operationId: op.operationId },
    });
    return { domainName: op.nameALabel, domainId: op.domainId ?? null, state: op.state };
  });

  app.get<{ Params: { id: string }; Querystring: { format?: string } }>('/v1/admin/orders/:id/evidence', async (req, reply) => {
    const admin = await requireAdmin(req, 'billing.manage');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const orderId = uuidParamSchema.parse(req.params.id);
    const order = await adminStore.findOrderByIdAdmin(orderId);
    if (!order) throw new ProblemError(404, 'ORDER_NOT_FOUND', 'Order not found');
    const [op, owner, consent, domains, live] = await Promise.all([
      order.operationId ? adminStore.getOperation(order.tenantId, order.operationId) : Promise.resolve(null),
      adminStore.findOwnerEmailByTenant(order.tenantId),
      adminStore.listTermsAcceptances(order.orderId),
      adminStore.listDomains(order.tenantId),
      liveTransferSources(order),
    ]);
    const domain = domains.find((d) => d.nameALabel.toLowerCase() === order.domainName.toLowerCase()) ?? null;
    const activity = domain ? await adminStore.listDomainActivityLogs(order.tenantId, domain.domainId, 200) : [];
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'EVIDENCE_EXPORTED',
      target: order.orderId,
      detail: { domainName: order.domainName },
    });
    const audit = await adminStore.listAuditLogs(5000);
    const pack = {
      generatedAt: new Date().toISOString(),
      generatedBy: admin.email,
      customer: owner ? { email: owner.email, name: owner.displayName } : null,
      order,
      operation: op
        ? { action: op.action, state: op.state, reason: op.reason, years: op.years, createdAt: op.createdAt, updatedAt: op.updatedAt }
        : null,
      termsAccepted: consent,
      termsSummary: [
        'Card charged only once the registrar accepted the request; automatic refund if it later failed.',
        'No refund once the domain is delivered to the customer account.',
        '60-day transfer-out lock after delivery (ICANN).',
      ],
      domainNow: domain
        ? { name: domain.nameULabel, state: domain.lifecycleState, expiresAt: domain.expiresAt, transferLockUntil: domain.transferLockUntil ?? null }
        : null,
      registrarLive: live.reg === undefined ? 'unreachable' : live.reg ?? 'not held by us',
      stripeLive: live.stripe === undefined ? 'unreachable' : live.stripe ?? 'no payment',
      auditTrail: audit.filter((a) => a.target === order.orderId).reverse(),
      domainActivity: activity,
    };
    const shortId = order.orderId.slice(0, 8);
    if (req.query.format === 'zip') {
      const pdfBuf = await buildEvidencePdf(pack);
      const jsonBuf = Buffer.from(JSON.stringify(pack, null, 2), 'utf8');
      const zipBuf = buildZipArchive([
        { name: `evidence-${order.domainName}-${shortId}.pdf`, data: pdfBuf },
        { name: `evidence-${order.domainName}-${shortId}.json`, data: jsonBuf },
      ]);
      return reply
        .header('Content-Type', 'application/zip')
        .header('Content-Disposition', `attachment; filename="evidence-${order.domainName}-${shortId}.zip"`)
        .send(zipBuf);
    }
    return reply
      .header('Content-Disposition', `attachment; filename="evidence-${order.domainName}-${shortId}.json"`)
      .send(pack);
  });

  app.get<{ Params: { id: string } }>('/v1/admin/transfers/:id/verify', async (req) => {
    const admin = await requireAdmin(req, 'domains.operate');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const orderId = uuidParamSchema.parse(req.params.id);
    const order = await adminStore.findOrderByIdAdmin(orderId);
    if (!order || order.orderType !== 'TRANSFER') throw new ProblemError(404, 'TRANSFER_NOT_FOUND', 'Transfer not found');
    const op = order.operationId ? await adminStore.getOperation(order.tenantId, order.operationId) : null;
    const inAccount = (await adminStore.listDomains(order.tenantId)).some(
      (d) => d.nameALabel.toLowerCase() === order.domainName.toLowerCase(),
    );
    const { reg, stripe } = await liveTransferSources(order);
    const siblings = order.stripePaymentIntentId ? await adminStore.findOrdersByPaymentIntent(order.stripePaymentIntentId) : [order];
    const refundedOnSamePaymentMinor = siblings.reduce((sum, o) => sum + refundedSoFar(o), 0);
    const result = verifyTransfer({
      domainName: order.domainName,
      order: {
        paymentState: order.paymentState,
        fulfillmentState: order.fulfillmentState,
        totalMinor: order.totalMinor,
        taxMinor: order.taxMinor ?? 0,
        currency: order.currency,
        stripePaymentIntentId: order.stripePaymentIntentId ?? null,
      },
      operationState: op?.state ?? null,
      domainInAccount: inAccount,
      registrar: reg,
      stripe,
      refundedOnSamePaymentMinor,
    });
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'TRANSFER_VERIFIED',
      target: order.orderId,
      detail: { domainName: order.domainName, verdict: result.verdict },
    });
    return {
      ...result,
      checkedAt: new Date().toISOString(),
      sources: {
        ours: { operationState: op?.state ?? null, paymentState: order.paymentState, fulfillmentState: order.fulfillmentState, domainInAccount: inAccount },
        registrar: reg === undefined ? null : { status: reg?.status ?? 'NOT_HELD', rawStatus: reg?.rawStatus ?? null, expiresAt: reg?.expiresAt ?? null },
        stripe: stripe ?? null,
      },
      // Evidence for disputes: who accepted the terms, which version, when, and from where.
      consent: await adminStore.listTermsAcceptances(order.orderId),
    };
  });

  /**
   * Finish a refund that we recorded but Stripe never received (e.g. a crash between the two).
   * Re-checks Stripe live first and uses the order's refund idempotency key, so it cannot pay twice.
   */
  app.post<{ Params: { id: string } }>('/v1/admin/orders/:id/complete-refund', async (req) => {
    const admin = await requireAdmin(req, 'billing.manage');
    if (!adminStore || !paymentService?.isConfigured()) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Payments are not configured');
    const orderId = uuidParamSchema.parse(req.params.id);
    const order = await adminStore.findOrderByIdAdmin(orderId);
    if (!order || refundedSoFar(order) <= 0 || !order.stripePaymentIntentId) {
      throw new ProblemError(409, 'NOT_A_PENDING_REFUND', 'Only orders marked REFUNDED with a Stripe payment can be completed');
    }
    const summary = await paymentService.paymentSummary(order.stripePaymentIntentId);
    if (!summary) throw new ProblemError(503, 'STRIPE_UNAVAILABLE', 'Stripe could not be read; try again');
    const siblings = await adminStore.findOrdersByPaymentIntent(order.stripePaymentIntentId);
    const expected = siblings.reduce((sum, o) => sum + refundedSoFar(o), 0);
    if (summary.amountRefundedMinor >= expected) {
      throw new ProblemError(409, 'ALREADY_REFUNDED_AT_STRIPE', 'Stripe already shows this refund. Nothing to do.');
    }
    const amount = Math.min(refundedSoFar(order), expected - summary.amountRefundedMinor);
    await paymentService.refundIntent(order.stripePaymentIntentId, amount, `refund:${order.orderId}`);
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'REFUND_COMPLETED_AT_STRIPE',
      target: order.orderId,
      detail: { domainName: order.domainName, amountMinor: amount, currency: order.currency, stripeRefundedBefore: summary.amountRefundedMinor },
    });
    return { ok: true, amountMinor: amount };
  });

  /** Refund a captured order (its own amount only: batch orders share one Stripe payment). */
  app.post<{ Params: { id: string } }>('/v1/admin/orders/:id/refund', async (req) => {
    const admin = await requireAdmin(req, 'billing.manage');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const orderId = uuidParamSchema.parse(req.params.id);
    const body = z
      .object({
        reason: z.string().trim().min(3).max(500),
        override: z.boolean().optional(),
        /** Part of the payment to refund (price + tax, minor units). Leave out to refund everything that is left. */
        amountMinor: z.number().int().positive().optional(),
      })
      .parse(req.body ?? {});
    const order = await adminStore.findOrderByIdAdmin(orderId);
    if (!order) throw new ProblemError(404, 'ORDER_NOT_FOUND', 'Order not found');
    // Never refund a domain the customer actually received without a deliberate, logged override.
    const op = order.operationId ? await adminStore.getOperation(order.tenantId, order.operationId) : null;
    const { reg } = order.orderType === 'TRANSFER' ? await liveTransferSources({ domainName: order.domainName }) : { reg: null };
    const delivered = order.fulfillmentState === 'CONFIRMED' || refundWouldBeForDeliveredDomain(op?.state ?? null, order.orderType === 'TRANSFER' ? reg : null);
    if (delivered && !body.override) {
      throw new ProblemError(
        409,
        'REFUND_FOR_DELIVERED_DOMAIN',
        `${order.domainName} was delivered to the customer${reg?.status === 'ACTIVE' ? ' (the registrar confirms it is active in our account)' : ''}. Refunding gives them the domain and their money. Confirm with an override and a reason if this is intended.`,
      );
    }
    if (order.paymentState !== 'CAPTURED') {
      throw new ProblemError(409, 'ORDER_NOT_REFUNDABLE', 'Only paid (captured) orders can be refunded');
    }
    if (delivered) {
      // Four-eyes rule: when the team has 2+ admins, a delivered-domain refund needs a request by one
      // admin and approval by a different admin within 24 hours. A single-admin team is logged only.
      if ((await adminStore.countAdmins()) >= 2) {
        const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
        const requests = (await adminStore.listAuditLogs(2000)).filter(
          (l) => l.action === 'REFUND_OVERRIDE_REQUESTED' && l.target === order.orderId && new Date(l.createdAt).getTime() > dayAgo,
        );
        if (!requests.some((l) => l.actorUserId !== admin.userId)) {
          if (!requests.some((l) => l.actorUserId === admin.userId)) {
            await adminStore.createAuditLog({
              actorUserId: admin.userId,
              actorEmail: admin.email,
              action: 'REFUND_OVERRIDE_REQUESTED',
              target: order.orderId,
              detail: { domainName: order.domainName, reason: body.reason },
            });
          }
          throw new ProblemError(
            409,
            'SECOND_ADMIN_APPROVAL_REQUIRED',
            `Refund of delivered domain ${order.domainName} is requested. A different admin must approve it (refund with override) within 24 hours.`,
          );
        }
      }
    }
    if (!order.stripePaymentIntentId || !paymentService?.isConfigured()) {
      throw new ProblemError(409, 'REFUND_UNAVAILABLE', 'This order has no Stripe payment to refund');
    }
    const gross = order.totalMinor + (order.taxMinor ?? 0);
    const before = order.refundedMinor ?? 0;
    const remaining = gross - before;
    if (remaining <= 0) throw new ProblemError(409, 'ORDER_NOT_REFUNDABLE', 'This order was already refunded');
    const amount = body.amountMinor ?? remaining;
    if (amount > remaining) {
      throw new ProblemError(422, 'REFUND_TOO_LARGE', `Only ${formatMoneyMinor(remaining, order.currency)} is left to refund on this order`);
    }
    const after = before + amount;
    const full = after >= gross;
    // Claim the amount first (one conditional update on the state and the amount already refunded): of two
    // simultaneous refund requests only one wins, so the card is never refunded twice.
    const claimed = await adminStore.updateOrder(order.tenantId, order.orderId, {
      refundedMinor: after,
      ...(full ? { paymentState: 'REFUNDED' as const } : {}),
      expectPaymentState: 'CAPTURED',
      expectRefundedMinor: before,
    });
    if (!claimed) throw new ProblemError(409, 'ORDER_NOT_REFUNDABLE', 'This order was already refunded or changed');
    try {
      // The whole-order key stays `refund:<orderId>` so "Complete refund at Stripe" can safely repeat it.
      await paymentService.refundIntent(order.stripePaymentIntentId, amount, before === 0 && full ? `refund:${order.orderId}` : `refund:${order.orderId}:${before}:${amount}`);
    } catch (err) {
      await adminStore.updateOrder(order.tenantId, order.orderId, {
        refundedMinor: before,
        paymentState: 'CAPTURED',
        expectPaymentState: full ? 'REFUNDED' : 'CAPTURED',
        expectRefundedMinor: after,
      });
      throw err;
    }
    await adminStore
      .createNotification({
        tenantId: order.tenantId,
        category: 'billing',
        title: `${full ? 'Refund' : 'Partial refund'} issued for ${order.domainName}`,
        detail: `${full ? 'Your payment' : `${formatMoneyMinor(amount, order.currency)} of your payment`} has been refunded to the original card. It usually appears within 5-10 business days.`,
        targetRoute: `/billing/orders/${order.orderId}`,
        actionRequired: false,
      })
      .catch(() => undefined);
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: delivered ? 'ORDER_REFUNDED_OVERRIDE' : 'ORDER_REFUNDED',
      target: order.orderId,
      detail: { domainName: order.domainName, amountMinor: amount, partial: !full, refundedTotalMinor: after, currency: order.currency, reason: body.reason, delivered },
    });
    if (emailService) {
      const owner = await adminStore.findOwnerEmailByTenant(order.tenantId).catch(() => null);
      if (owner) {
        await emailService
          .sendRefundIssuedEmail({
            userId: owner.userId,
            to: owner.email,
            name: owner.displayName,
            domainName: order.domainName,
            totalFormatted: formatMoneyMinor(amount, order.currency),
            orderId: order.orderId,
          })
          .catch(() => undefined);
      }
    }
    return {
      order: { ...order, refundedMinor: after, paymentState: full ? ('REFUNDED' as const) : order.paymentState },
      refundedMinor: amount,
    };
  });

  // --- Fraud & risk: held checkouts and the blocklist ---

  /** Held checkouts, newest first. A hold whose card authorization has lapsed is marked EXPIRED on the way. */
  // ---- Registrar diagnostics: API log, balance and alert limits, force-sync ----
  app.get('/v1/admin/registrar', async (req) => {
    const admin = await requireAdmin(req, 'registrar.view');
    const diag = opts.registrarDiagnostics;
    if (!diag || !adminStore) throw new ProblemError(503, 'REGISTRAR_DIAGNOSTICS_UNAVAILABLE', 'Registrar diagnostics are not available on this server');
    const q = z.object({ refreshBalance: z.enum(['1', 'true']).optional() }).parse(req.query ?? {});
    await diag.flush();
    const [stats, balance, thresholds] = await Promise.all([
      adminStore.registrarCallStats(new Date(Date.now() - 24 * 3_600_000).toISOString()),
      diag.balance(Boolean(q.refreshBalance)),
      diag.thresholds(),
    ]);
    return {
      canManage: adminCan(admin, 'registrar.manage'),
      accountId: registrar?.accountId ?? null,
      loggingAvailable: diag.supportsLogs,
      stats,
      balance,
      thresholds,
    };
  });

  app.get('/v1/admin/registrar/calls', async (req) => {
    await requireAdmin(req, 'registrar.view');
    const diag = opts.registrarDiagnostics;
    if (!diag || !adminStore) throw new ProblemError(503, 'REGISTRAR_DIAGNOSTICS_UNAVAILABLE', 'Registrar diagnostics are not available on this server');
    const q = z
      .object({
        failed: z.enum(['1', 'true']).optional(),
        slowMs: z.coerce.number().int().min(1).max(600_000).optional(),
        limit: z.coerce.number().int().min(1).max(300).default(100),
      })
      .parse(req.query ?? {});
    await diag.flush();
    return { calls: await adminStore.listRegistrarCalls({ failedOnly: Boolean(q.failed), minDurationMs: q.slowMs, limit: q.limit }) };
  });

  app.put('/v1/admin/registrar/thresholds', async (req) => {
    const admin = await requireAdmin(req, 'registrar.manage');
    const diag = opts.registrarDiagnostics;
    if (!diag || !adminStore) throw new ProblemError(503, 'REGISTRAR_DIAGNOSTICS_UNAVAILABLE', 'Registrar diagnostics are not available on this server');
    const body = z.object({ warnBelow: z.number().min(0).max(10_000_000).nullable(), criticalBelow: z.number().min(0).max(10_000_000).nullable() }).parse(req.body ?? {});
    const thresholds = await diag.saveThresholds(body, admin.email);
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'REGISTRAR_THRESHOLDS_SET',
      target: 'registrar',
      detail: { ...thresholds },
    });
    return { thresholds };
  });

  app.post('/v1/admin/registrar/sync', async (req) => {
    const admin = await requireAdmin(req, 'registrar.manage');
    const diag = opts.registrarDiagnostics;
    if (!diag || !adminStore) throw new ProblemError(503, 'REGISTRAR_DIAGNOSTICS_UNAVAILABLE', 'Registrar diagnostics are not available on this server');
    const body = z.object({ domainName: z.string().trim().min(3).max(253), apply: z.boolean().default(false), reason: z.string().trim().max(500).optional() }).parse(req.body ?? {});
    if (body.apply && (body.reason ?? '').length < 3) throw new ProblemError(422, 'REASON_REQUIRED', 'Give a reason of at least 3 characters');
    const result = await diag.forceSync(body.domainName, body.apply);
    if (result.applied) {
      await adminStore.createAuditLog({
        actorUserId: admin.userId,
        actorEmail: admin.email,
        action: 'DOMAIN_FORCE_SYNCED',
        target: result.domainId,
        detail: { domainName: result.domainName, reason: body.reason, changes: result.changes.map((c) => c.field) },
      });
    }
    return result;
  });

  // ---- Background jobs: history, failed renewals, stuck registrations, run now ----
  const JOB_STEP_SCHEMA = z.enum(LIFECYCLE_STEPS);

  app.get('/v1/admin/jobs', async (req) => {
    const admin = await requireAdmin(req, 'jobs.view');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const runs = await adminStore.listJobRuns(100);

    // Failed renewals: attempts for an expiry date that never succeeded and are still unresolved.
    const since = new Date(Date.now() - 60 * 86_400_000).toISOString();
    const attempts = await adminStore.listRecentAutoRenewAttempts(since, 1000);
    const groups = new Map<string, typeof attempts>();
    for (const a of attempts) {
      const key = `${a.domainId}|${a.expiresAt}`;
      groups.set(key, [...(groups.get(key) ?? []), a]);
    }
    const failedRenewals = [];
    for (const list of groups.values()) {
      const latest = list[0]!;
      if (list.some((a) => a.outcome === 'RENEWED' || a.outcome === 'PENDING')) continue;
      if (latest.domainExpiresAt && new Date(latest.domainExpiresAt).getTime() !== new Date(latest.expiresAt).getTime()) continue;
      const owner = await adminStore.findOwnerEmailByTenant(latest.tenantId);
      failedRenewals.push({
        domainId: latest.domainId,
        tenantId: latest.tenantId,
        domainName: latest.domainName,
        customerEmail: owner?.email ?? null,
        expiresAt: latest.expiresAt,
        attempts: list.length,
        gaveUp: list.length >= 3,
        autoRenew: latest.domainAutoRenew,
        lastOutcome: latest.outcome,
        lastDetail: latest.detail,
        lastAttemptAt: latest.attemptedAt,
      });
      if (failedRenewals.length >= 100) break;
    }

    // Registrations / renewals whose registrar answer is still unknown after a few minutes.
    const stale = await adminStore.listStaleOperations({
      states: ['SUBMITTING', 'UNKNOWN_OUTCOME', 'REVIEW_REQUIRED'],
      updatedBefore: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
      limit: 100,
    });
    return {
      canRun: adminCan(admin, 'jobs.run'),
      runnerAvailable: Boolean(opts.lifecycle?.current),
      steps: LIFECYCLE_STEPS,
      runs,
      failedRenewals,
      stuckOperations: stale.map((o) => ({
        operationId: o.operationId,
        tenantId: o.tenantId,
        action: o.action,
        domainName: o.nameALabel,
        state: o.state,
        reason: o.reason,
        updatedAt: o.updatedAt,
      })),
    };
  });

  app.post('/v1/admin/jobs/run', async (req) => {
    const admin = await requireAdmin(req, 'jobs.run');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const control = opts.lifecycle?.current;
    if (!control) throw new ProblemError(503, 'JOBS_UNAVAILABLE', 'Background jobs are not running on this server');
    const body = z.object({ steps: z.array(JOB_STEP_SCHEMA).max(LIFECYCLE_STEPS.length).optional() }).parse(req.body ?? {});
    const only = body.steps && body.steps.length > 0 ? body.steps : undefined;
    const result = await control.scheduler.runExclusive(() => control.jobs.execute('manual', { only, startedBy: admin.email }));
    if (result.busy) throw new ProblemError(409, 'JOBS_BUSY', 'A background pass is already running. Try again in a minute.');
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'JOB_RUN_MANUAL',
      target: only ? only.join(',') : 'all',
      detail: { errors: result.value.errors.length },
    });
    return { summary: result.value };
  });

  app.post<{ Params: { domainId: string } }>('/v1/admin/jobs/renewals/:domainId/retry', async (req) => {
    const admin = await requireAdmin(req, 'jobs.run');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const control = opts.lifecycle?.current;
    if (!control) throw new ProblemError(503, 'JOBS_UNAVAILABLE', 'Background jobs are not running on this server');
    const domainId = uuidParamSchema.parse(req.params.domainId);
    const body = z.object({ tenantId: z.string().min(1), reason: z.string().trim().min(3).max(500) }).parse(req.body ?? {});
    const result = await control.scheduler.runExclusive(() => control.jobs.retryRenewal(body.tenantId, domainId));
    if (result.busy) throw new ProblemError(409, 'JOBS_BUSY', 'A background pass is already running. Try again in a minute.');
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'RENEWAL_RETRIED',
      target: domainId,
      detail: { reason: body.reason, outcome: result.value.outcome },
    });
    return result.value;
  });

  app.post<{ Params: { id: string } }>('/v1/admin/jobs/operations/:id/recheck', async (req) => {
    const admin = await requireAdmin(req, 'jobs.run');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const operationId = uuidParamSchema.parse(req.params.id);
    const existing = await adminStore.getOperationById(operationId);
    if (!existing) throw new ProblemError(404, 'OPERATION_NOT_FOUND', 'Operation not found');
    const op = await service.reconcile(existing.tenantId, existing.operationId);
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'OPERATION_RECHECKED',
      target: operationId,
      detail: { domainName: existing.nameALabel, state: op.state },
    });
    return { state: op.state, reason: op.reason ?? null };
  });

  app.get('/v1/admin/fraud/reviews', async (req) => {
    await requireAdmin(req, 'fraud.manage');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const q = z.object({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED']).optional() }).parse(req.query ?? {});
    const reviews = await adminStore.listFraudReviews(q.status, 200);
    const items = [];
    for (const r of reviews) {
      let status = r.status;
      const orders = (await Promise.all(r.orderIds.map((id) => adminStore.getOrder(r.tenantId, id)))).filter((o): o is NonNullable<typeof o> => Boolean(o));
      if (status === 'PENDING' && orders.some((o) => !o.fraudHold || o.paymentState !== 'AUTHORIZED')) {
        await adminStore.decideFraudReview(r.reviewId, { status: 'EXPIRED', decidedBy: 'system', reason: 'The card authorization lapsed before a decision was made' });
        status = 'EXPIRED';
      }
      const user = r.userId ? await adminStore.findUserById(r.userId) : null;
      const ageDays = user ? Math.floor((Date.now() - new Date(user.createdAt).getTime()) / 86_400_000) : null;
      items.push({
        ...r,
        status,
        customerEmail: user?.email ?? null,
        accountAgeDays: ageDays,
        ageHours: Math.floor((Date.now() - new Date(r.createdAt).getTime()) / 3_600_000),
        orders: orders.map((o) => ({ orderId: o.orderId, domainName: o.domainName, years: o.years, totalMinor: o.totalMinor, taxMinor: o.taxMinor ?? 0, currency: o.currency })),
      });
    }
    return { reviews: q.status ? items.filter((i) => i.status === q.status) : items };
  });

  async function decideReview(req: FastifyRequest, params: { id: string }, outcome: 'APPROVED' | 'REJECTED') {
    const admin = await requireAdmin(req, 'fraud.manage');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const reviewId = uuidParamSchema.parse(params.id);
    const body = z.object({ reason: z.string().trim().min(3, 'Give a short reason (3+ characters)').max(500) }).parse(req.body ?? {});
    const review = await adminStore.getFraudReview(reviewId);
    if (!review) throw new ProblemError(404, 'REVIEW_NOT_FOUND', 'Review not found');
    if (review.status !== 'PENDING') throw new ProblemError(409, 'REVIEW_ALREADY_DECIDED', `This review was already ${review.status.toLowerCase()}`);
    // Check the orders are still waiting before claiming the decision.
    await service.heldOrdersFor(review);
    const claimed = await adminStore.decideFraudReview(reviewId, { status: outcome, decidedBy: admin.email, reason: body.reason });
    if (!claimed) throw new ProblemError(409, 'REVIEW_ALREADY_DECIDED', 'Someone else already decided this review');
    let orders;
    try {
      if (outcome === 'APPROVED') orders = await service.releaseHeldCheckout(review);
      else await service.rejectHeldCheckout(review);
    } finally {
      await adminStore.createAuditLog({
        actorUserId: admin.userId,
        actorEmail: admin.email,
        action: outcome === 'APPROVED' ? 'FRAUD_REVIEW_APPROVED' : 'FRAUD_REVIEW_REJECTED',
        target: review.reviewId,
        detail: { orderIds: review.orderIds, reasons: review.reasons, decisionReason: body.reason },
      });
    }
    return { review: claimed, ...(orders ? { orders } : {}) };
  }
  app.post<{ Params: { id: string } }>('/v1/admin/fraud/reviews/:id/approve', (req) => decideReview(req, req.params, 'APPROVED'));
  app.post<{ Params: { id: string } }>('/v1/admin/fraud/reviews/:id/reject', (req) => decideReview(req, req.params, 'REJECTED'));

  app.get('/v1/admin/fraud/blocklist', async (req) => {
    await requireAdmin(req, 'fraud.manage');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    return { entries: await adminStore.listBlocklist() };
  });

  app.post('/v1/admin/fraud/blocklist', async (req) => {
    const admin = await requireAdmin(req, 'fraud.manage');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const body = z
      .object({
        kind: z.enum(['email', 'email_domain', 'ip', 'domain']),
        value: z.string().trim().min(2).max(253),
        reason: z.string().trim().min(3, 'Give a short reason (3+ characters)').max(500),
      })
      .parse(req.body ?? {});
    const value = normalizeBlocklistValue(body.kind as BlocklistKind, body.value);
    if (!value) {
      const hint = { email: 'an email address', email_domain: 'a domain such as example.com', ip: 'an IP address', domain: 'a domain name or a pattern such as *paypal*' }[body.kind];
      throw new ProblemError(422, 'BLOCKLIST_VALUE_INVALID', `Enter ${hint}`);
    }
    const entry = await adminStore.addBlocklistEntry({ kind: body.kind, value, reason: body.reason, createdBy: admin.email });
    forwarding?.clearCache(); // hosted sites are checked against the blocklist
    await adminStore.createAuditLog({ actorUserId: admin.userId, actorEmail: admin.email, action: 'BLOCKLIST_ADDED', target: `${body.kind}:${value}`, detail: { reason: body.reason } });
    return { entry };
  });

  app.delete<{ Params: { id: string } }>('/v1/admin/fraud/blocklist/:id', async (req) => {
    const admin = await requireAdmin(req, 'fraud.manage');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const removed = await adminStore.removeBlocklistEntry(uuidParamSchema.parse(req.params.id));
    if (!removed) throw new ProblemError(404, 'ENTRY_NOT_FOUND', 'Blocklist entry not found');
    forwarding?.clearCache();
    await adminStore.createAuditLog({ actorUserId: admin.userId, actorEmail: admin.email, action: 'BLOCKLIST_REMOVED', target: `${removed.kind}:${removed.value}`, detail: {} });
    return { ok: true };
  });

  /** Send the customer a copy of an order's invoice or credit note (PDF attached). */
  app.post<{ Params: { id: string } }>('/v1/admin/orders/:id/resend-invoice', async (req) => {
    const admin = await requireAdmin(req, 'billing.manage');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    if (!opts.invoiceService) throw new ProblemError(503, 'INVOICES_UNAVAILABLE', 'Invoices are not configured');
    if (!emailService) throw new ProblemError(503, 'EMAIL_UNAVAILABLE', 'Email is not configured');
    const orderId = uuidParamSchema.parse(req.params.id);
    const body = z.object({ kind: z.enum(['INVOICE', 'CREDIT_NOTE']).default('INVOICE') }).parse(req.body ?? {});
    const order = await adminStore.findOrderByIdAdmin(orderId);
    if (!order) throw new ProblemError(404, 'ORDER_NOT_FOUND', 'Order not found');
    const owner = await adminStore.findOwnerEmailByTenant(order.tenantId);
    if (!owner) throw new ProblemError(409, 'NO_RECIPIENT', 'This order has no account email to send to');
    const pdf = await opts.invoiceService.pdfFor(order, body.kind);
    const documentNumber = pdf.filename.replace(/\.pdf$/i, '');
    try {
      await emailService.sendInvoiceCopyEmail({
        userId: owner.userId,
        to: owner.email,
        name: owner.displayName,
        domainName: order.domainName,
        documentLabel: body.kind === 'CREDIT_NOTE' ? 'Credit note' : 'Invoice',
        documentNumber,
        orderId: order.orderId,
        pdf,
      });
    } catch (err) {
      throw new ProblemError(502, 'EMAIL_FAILED', err instanceof Error ? err.message : 'The email could not be sent');
    }
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'INVOICE_RESENT',
      target: order.orderId,
      detail: { domainName: order.domainName, kind: body.kind, documentNumber, sentTo: owner.email },
    });
    return { ok: true, documentNumber, sentTo: owner.email };
  });

  /** ICANN compliance & domain holds: list domains with verification, hold, WDRP, and RGP state. */
  app.get('/v1/admin/icann/domains', async (req) => {
    await requireAdmin(req, 'icann.manage');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const q = z
      .object({
        filter: z.enum(['all', 'holds', 'unverified', 'rgp']).optional(),
        search: z.string().max(120).optional(),
      })
      .parse(req.query);

    const allDomains = await adminStore.listAllDomains(1000);
    const verifications = opts.registrar?.listRegistrantVerifications
      ? await opts.registrar.listRegistrantVerifications().catch(() => [])
      : [];
    const verMap = new Map(verifications.map((v) => [v.domainName.toLowerCase(), v] as const));

    const ownerCache = new Map<string, string | null>();
    const items = await Promise.all(
      allDomains.map(async (d) => {
        if (!ownerCache.has(d.tenantId)) {
          const owner = await adminStore.findOwnerEmailByTenant(d.tenantId).catch(() => null);
          ownerCache.set(d.tenantId, owner?.email ?? null);
        }
        const ver = verMap.get(d.nameALabel.toLowerCase());
        return {
          domainId: d.domainId,
          tenantId: d.tenantId,
          nameALabel: d.nameALabel,
          nameULabel: d.nameULabel,
          lifecycleState: d.lifecycleState,
          expiresAt: d.expiresAt,
          registrarLock: d.registrarLock,
          transferLockUntil: d.transferLockUntil ?? null,
          registrantEmail: d.contacts?.registrant?.email ?? null,
          ownerEmail: ownerCache.get(d.tenantId) ?? null,
          holdType: d.holdType ?? null,
          holdReason: d.holdReason ?? null,
          holdBy: d.holdBy ?? null,
          holdAt: d.holdAt ?? null,
          verificationStatus: ver?.status ?? ('UNKNOWN' as const),
          verificationDeadline: ver?.deadline ?? null,
          lastWdrpSentAt: d.lastWdrpSentAt ?? null,
        };
      }),
    );

    const term = q.search?.trim().toLowerCase() ?? '';
    const filtered = items.filter((item) => {
      if (q.filter === 'holds' && !item.holdType) return false;
      if (q.filter === 'unverified' && item.verificationStatus !== 'PENDING' && item.verificationStatus !== 'FAILED') return false;
      if (q.filter === 'rgp' && item.lifecycleState !== 'EXPIRED' && item.lifecycleState !== 'REDEMPTION' && item.lifecycleState !== 'GRACE') {
        return false;
      }
      if (!term) return true;
      return (
        item.nameULabel.toLowerCase().includes(term) ||
        item.nameALabel.toLowerCase().includes(term) ||
        (item.ownerEmail ?? '').toLowerCase().includes(term) ||
        (item.registrantEmail ?? '').toLowerCase().includes(term)
      );
    });

    return { items: filtered };
  });

  /** Apply or lift an ICANN hold / UDRP dispute lock on a domain. */
  app.post('/v1/admin/icann/domains/:domainId/hold', async (req) => {
    const admin = await requireAdmin(req, 'icann.manage');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const { domainId } = z.object({ domainId: z.string().min(1) }).parse(req.params);
    const body = z
      .object({
        holdType: z.enum(['CLIENT_HOLD', 'SERVER_HOLD', 'UDRP_LOCK']).nullable(),
        reason: z.string().trim().min(3, 'Enter a reason (at least 3 characters)').max(500),
      })
      .parse(req.body);

    const domain = (await adminStore.listAllDomains(5000)).find((d) => d.domainId === domainId);
    if (!domain) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');

    const nowIso = new Date().toISOString();
    const updated = await adminStore.updateDomainSettings(domain.tenantId, domain.domainId, {
      holdType: body.holdType,
      holdReason: body.holdType ? body.reason : null,
      holdBy: body.holdType ? admin.email : null,
      holdAt: body.holdType ? nowIso : null,
      ...(body.holdType === 'UDRP_LOCK' ? { registrarLock: true } : {}),
    });
    if (!updated) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');
    forwarding?.invalidateHost(domain.nameALabel); // a hold takes effect on the web at once

    await adminStore.createDomainActivityLog({
      tenantId: domain.tenantId,
      domainId: domain.domainId,
      actorUserId: admin.userId,
      actorEmail: admin.email,
      category: 'LOCK',
      action: body.holdType ? `ICANN_${body.holdType}_APPLIED` : 'ICANN_HOLD_LIFTED',
      summary: body.holdType
        ? `Admin applied ${body.holdType} (${body.reason})`
        : `Admin lifted domain hold (${body.reason})`,
      detail: { holdType: body.holdType, reason: body.reason },
    });

    await adminStore.createNotification({
      tenantId: domain.tenantId,
      category: 'security',
      title: body.holdType
        ? `${domain.nameULabel}: ${body.holdType.replace('_', ' ')} applied`
        : `${domain.nameULabel}: domain hold lifted`,
      detail: body.reason,
      targetRoute: `/domains/${domain.domainId}`,
      actionRequired: Boolean(body.holdType),
    });

    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: body.holdType ? 'ICANN_HOLD_APPLIED' : 'ICANN_HOLD_LIFTED',
      target: domain.nameULabel,
      detail: { domainId: domain.domainId, holdType: body.holdType, reason: body.reason },
    });

    return { ok: true, domain: updated };
  });

  /** Resend ICANN registrant contact verification email for a domain. */
  app.post('/v1/admin/icann/domains/:domainId/resend-verification', async (req) => {
    const admin = await requireAdmin(req, 'icann.manage');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const { domainId } = z.object({ domainId: z.string().min(1) }).parse(req.params);
    const domain = (await adminStore.listAllDomains(5000)).find((d) => d.domainId === domainId);
    if (!domain) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');

    const owner = await adminStore.findOwnerEmailByTenant(domain.tenantId);
    const recipient = domain.contacts?.registrant?.email || owner?.email;
    if (!recipient) throw new ProblemError(400, 'NO_RECIPIENT', 'No registrant or owner email on file');

    if (!emailService) throw new ProblemError(503, 'EMAIL_UNAVAILABLE', 'Email service is not configured');
    await emailService.sendRegistrantVerificationEmail({
      to: recipient,
      name: owner?.displayName ?? domain.contacts?.registrant?.firstName ?? '',
      userId: owner?.userId,
      domainName: domain.nameULabel,
      deadline: null,
      failed: false,
    });

    await adminStore.createNotification({
      tenantId: domain.tenantId,
      category: 'security',
      title: `Verify contact email for ${domain.nameULabel}`,
      detail: 'An administrator resent your ICANN registrant verification email. Please confirm your contact details.',
      targetRoute: `/domains/${domain.domainId}`,
      actionRequired: true,
    });

    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'ICANN_VERIFICATION_RESENT',
      target: domain.nameULabel,
      detail: { domainId: domain.domainId, sentTo: recipient },
    });

    return { ok: true, sentTo: recipient };
  });

  /** Send annual ICANN WDRP (WHOIS Data Reminder Policy) email for a domain. */
  app.post('/v1/admin/icann/domains/:domainId/resend-wdrp', async (req) => {
    const admin = await requireAdmin(req, 'icann.manage');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const { domainId } = z.object({ domainId: z.string().min(1) }).parse(req.params);
    const domain = (await adminStore.listAllDomains(5000)).find((d) => d.domainId === domainId);
    if (!domain) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');

    const owner = await adminStore.findOwnerEmailByTenant(domain.tenantId);
    const registrantEmail = domain.contacts?.registrant?.email || owner?.email;
    if (!registrantEmail) throw new ProblemError(400, 'NO_RECIPIENT', 'No registrant or owner email on file');

    if (!emailService) throw new ProblemError(503, 'EMAIL_UNAVAILABLE', 'Email service is not configured');
    await emailService.sendAnnualWhoisReminderEmail({
      to: owner?.email || registrantEmail,
      name: owner?.displayName ?? domain.contacts?.registrant?.firstName ?? '',
      domainName: domain.nameULabel,
      registrantEmail,
      domainId: domain.domainId,
      userId: owner?.userId,
    });

    const sentAt = new Date().toISOString();
    await adminStore.updateDomainSettings(domain.tenantId, domain.domainId, { lastWdrpSentAt: sentAt });

    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'ICANN_WDRP_SENT',
      target: domain.nameULabel,
      detail: { domainId: domain.domainId, sentTo: owner?.email || registrantEmail },
    });

    return { ok: true, sentAt, sentTo: owner?.email || registrantEmail };
  });

  /** Admin RGP / Expired domain recovery: restores an expired or redemption domain back to ACTIVE. */
  app.post('/v1/admin/icann/domains/:domainId/restore', async (req) => {
    const admin = await requireAdmin(req, 'icann.manage');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const { domainId } = z.object({ domainId: z.string().min(1) }).parse(req.params);
    const body = z
      .object({
        reason: z.string().trim().min(3, 'Enter a recovery reason (at least 3 characters)').max(500),
      })
      .parse(req.body);

    const domain = (await adminStore.listAllDomains(5000)).find((d) => d.domainId === domainId);
    if (!domain) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');

    let expiresAt = domain.expiresAt;
    if (opts.registrar?.restoreDomain) {
      try {
        const res = await opts.registrar.restoreDomain(domain.nameALabel);
        if (res.expiresAt) expiresAt = res.expiresAt;
      } catch (err) {
        if (opts.registrar && process.env.REGISTRAR_PROVIDER === 'openprovider') {
          throw err;
        }
      }
    }

    const updated = await adminStore.updateDomainSettings(domain.tenantId, domain.domainId, {
      lifecycleState: 'ACTIVE',
      expiresAt,
      holdType: null,
      holdReason: null,
      holdBy: null,
      holdAt: null,
    });
    if (!updated) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');

    await adminStore.createDomainActivityLog({
      tenantId: domain.tenantId,
      domainId: domain.domainId,
      actorUserId: admin.userId,
      actorEmail: admin.email,
      category: 'LIFECYCLE',
      action: 'DOMAIN_RESTORED_BY_ADMIN',
      summary: `Admin restored domain ${domain.nameULabel} to ACTIVE (${body.reason})`,
      detail: { expiresAt, reason: body.reason },
    });

    await adminStore.createNotification({
      tenantId: domain.tenantId,
      category: 'renewal',
      title: `${domain.nameULabel} has been restored`,
      detail: `An administrator recovered your domain and restored it to active status (${body.reason}).`,
      targetRoute: `/domains/${domain.domainId}`,
      actionRequired: false,
    });

    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'ICANN_RGP_RESTORE',
      target: domain.nameULabel,
      detail: { domainId: domain.domainId, expiresAt, reason: body.reason },
    });

    return { ok: true, domain: updated };
  });

  /** Chargebacks reported by Stripe, newest first, with the order they belong to. */
  app.get('/v1/admin/disputes', async (req) => {
    await requireAdmin(req, 'orders.view');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const disputes = await adminStore.listPaymentDisputes(200);
    const items = await Promise.all(
      disputes.map(async (d) => {
        const order = d.orderId ? await adminStore.findOrderByIdAdmin(d.orderId) : null;
        return { ...d, domainName: order?.domainName ?? null };
      }),
    );
    return { disputes: items };
  });

  /** Give or take back account credit (a tracked balance; it is not spent automatically at checkout). */
  app.post<{ Params: { userId: string } }>('/v1/admin/customers/:userId/credits', async (req) => {
    const admin = await requireAdmin(req, 'billing.manage');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const userId = uuidParamSchema.parse(req.params.userId);
    const body = z
      .object({
        direction: z.enum(['add', 'remove']),
        amountMinor: z.number().int().positive().max(1_000_000_00),
        currency: z.string().trim().length(3).transform((c) => c.toUpperCase()),
        reason: adminReasonSchema,
      })
      .parse(req.body ?? {});
    const customer = await adminStore.findUserById(userId);
    if (!customer) throw new ProblemError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found');
    const signed = body.direction === 'add' ? body.amountMinor : -body.amountMinor;
    const balance = (await adminStore.getAccountCreditBalances(userId)).find((b) => b.currency === body.currency)?.balanceMinor ?? 0;
    if (balance + signed < 0) {
      throw new ProblemError(422, 'CREDIT_BELOW_ZERO', `The customer only has ${formatMoneyMinor(balance, body.currency)} of credit`);
    }
    const entry = await adminStore.addAccountCredit({ userId, amountMinor: signed, currency: body.currency, reason: body.reason, actorEmail: admin.email });
    // Tell the customer (the internal reason stays private).
    await adminStore
      .createNotification({
        tenantId: customer.tenantId,
        category: 'billing',
        title: signed > 0 ? 'Account credit added' : 'Account credit adjusted',
        detail:
          signed > 0
            ? `${formatMoneyMinor(signed, body.currency)} was added to your account credit.`
            : `${formatMoneyMinor(-signed, body.currency)} was taken from your account credit.`,
        targetRoute: '/billing/orders?tab=refunds',
        actionRequired: false,
      })
      .catch(() => undefined);
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: signed > 0 ? 'ACCOUNT_CREDIT_ADDED' : 'ACCOUNT_CREDIT_REMOVED',
      target: customer.email,
      detail: { userId, amountMinor: signed, currency: body.currency, reason: body.reason },
    });
    return { entry, balances: await adminStore.getAccountCreditBalances(userId) };
  });

  /** Set, change or clear a business customer's VAT/GST/tax ID. Clearing it also ends any tax exemption. */
  app.post<{ Params: { userId: string } }>('/v1/admin/customers/:userId/tax-id', async (req) => {
    const admin = await requireAdmin(req, 'billing.manage');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const userId = uuidParamSchema.parse(req.params.userId);
    const body = z.object({ taxId: z.string().trim().max(32).nullable(), reason: adminReasonSchema }).parse(req.body ?? {});
    const customer = await adminStore.findUserById(userId);
    if (!customer) throw new ProblemError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found');
    if (customer.accountType !== 'business') {
      throw new ProblemError(409, 'NOT_A_BUSINESS_ACCOUNT', 'A tax ID can only be added to a business account');
    }
    const taxId = body.taxId ? normalizeTaxId(body.taxId) : null;
    if (taxId) {
      const problem = validateTaxId(taxId, customer.country);
      if (problem) throw new ProblemError(422, 'TAX_ID_INVALID', problem);
    }
    let updated = await adminStore.updateUser(userId, { taxId });
    if (!taxId && customer.taxExempt) updated = await adminStore.setUserTaxExempt(userId, null);
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'CUSTOMER_TAX_ID_CHANGED',
      target: customer.email,
      detail: { userId, from: customer.taxId ?? null, to: taxId, reason: body.reason },
    });
    return { taxId: updated.taxId ?? null, taxExempt: Boolean(updated.taxExempt) };
  });

  /** Mark a business customer tax exempt (no tax is charged) or remove it. Needs a tax ID on file and a reason. */
  app.post<{ Params: { userId: string } }>('/v1/admin/customers/:userId/tax-exempt', async (req) => {
    const admin = await requireAdmin(req, 'billing.manage');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const userId = uuidParamSchema.parse(req.params.userId);
    const body = z.object({ exempt: z.boolean(), reason: adminReasonSchema }).parse(req.body ?? {});
    const customer = await adminStore.findUserById(userId);
    if (!customer) throw new ProblemError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found');
    if (body.exempt && (customer.accountType !== 'business' || !customer.taxId)) {
      throw new ProblemError(409, 'TAX_ID_REQUIRED', 'Add the customer\'s valid tax ID first. Only business accounts with a tax ID can be tax exempt.');
    }
    const updated = await adminStore.setUserTaxExempt(userId, body.exempt ? { reason: body.reason, by: admin.email } : null);
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: body.exempt ? 'CUSTOMER_TAX_EXEMPT_SET' : 'CUSTOMER_TAX_EXEMPT_REMOVED',
      target: customer.email,
      detail: { userId, taxId: customer.taxId ?? null, reason: body.reason },
    });
    return { taxExempt: Boolean(updated.taxExempt), reason: updated.taxExemptReason ?? null };
  });

  /**
   * Compare what the registrar holds and what Stripe charged with our records.
   * Anything listed here is money or a domain that has slipped between systems.
   */
  /** Cross-checks orders, Stripe and the registrar. Shared by the admin page and the background risk sweep. */
  async function collectReconciliationIssues() {
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const [orders, domains] = await Promise.all([adminStore.listAllOrders(5000), adminStore.listAllDomains(5000)]);
    let registrarDomains: Array<{ domainName: string; expiresAt?: string; status?: string }> | null = null;
    let registrarError: string | null = null;
    if (registrar) {
      try {
        registrarDomains = await registrar.listDomains();
      } catch (err) {
        registrarError = err instanceof Error ? err.message : 'Registrar unreachable';
      }
    }
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const issues: Array<{ kind: string; severity: 'high' | 'medium'; subject: string; detail: string; orderId?: string; domainId?: string }> = [];

    for (const o of orders) {
      if (o.paymentState === 'CAPTURED' && o.fulfillmentState === 'FAILED') {
        issues.push({ kind: 'CHARGED_NOT_DELIVERED', severity: 'high', subject: o.domainName, orderId: o.orderId,
          detail: 'Customer was charged but the registrar step failed. Refund or retry.' });
      }
      if (o.paymentState === 'AUTHORIZED' && o.fulfillmentState === 'CONFIRMED' && new Date(o.createdAt).getTime() < weekAgo) {
        issues.push({ kind: 'DELIVERED_NOT_CHARGED', severity: 'high', subject: o.domainName, orderId: o.orderId,
          detail: 'Domain was delivered but the payment hold was never captured (it may have expired).' });
      }
      // Card holds lapse after ~7 days: an order still only authorized after 5 days risks never being paid.
      const ageDays = (Date.now() - new Date(o.createdAt).getTime()) / 86_400_000;
      if (o.paymentState === 'AUTHORIZED' && o.fulfillmentState !== 'CONFIRMED' && o.fulfillmentState !== 'FAILED' && ageDays > 5) {
        issues.push({ kind: 'AUTH_HOLD_EXPIRING', severity: 'high', subject: o.domainName, orderId: o.orderId,
          detail: `Payment is only on hold (${Math.floor(ageDays)} days old); card holds expire after about 7 days. Check the order with Verify, then capture or cancel it.` });
      }
    }

    // Refunds we recorded must exist at Stripe (a crash between the two steps would leave a gap).
    if (paymentService?.isConfigured()) {
      const since = Date.now() - 60 * 24 * 60 * 60 * 1000;
      const refundedByPayment = new Map<string, number>();
      for (const o of orders) {
        if (refundedSoFar(o) <= 0 || !o.stripePaymentIntentId || new Date(o.updatedAt ?? o.createdAt).getTime() < since) continue;
        refundedByPayment.set(o.stripePaymentIntentId, (refundedByPayment.get(o.stripePaymentIntentId) ?? 0) + refundedSoFar(o));
      }
      for (const [pi, expected] of [...refundedByPayment].slice(0, 50)) {
        const live = await paymentService.paymentSummary(pi).catch(() => null);
        if (live && live.amountRefundedMinor < expected) {
          const o = orders.find((x) => x.stripePaymentIntentId === pi && refundedSoFar(x) > 0)!;
          issues.push({ kind: 'REFUND_NOT_AT_STRIPE', severity: 'high', subject: o.domainName, orderId: o.orderId,
            detail: `Marked refunded, but Stripe has refunded ${(live.amountRefundedMinor / 100).toFixed(2)} of ${(expected / 100).toFixed(2)} ${o.currency}. Use "Complete refund at Stripe".` });
        }
      }
    }

    if (registrarDomains) {
      const ours = new Map(domains.map((d) => [d.nameALabel.toLowerCase(), d]));
      const theirs = new Map(registrarDomains.map((d) => [d.domainName.toLowerCase(), d]));
      for (const [name, r] of theirs) {
        if (r.status === 'DELETED') continue;
        if (!ours.has(name)) {
          issues.push({ kind: 'AT_REGISTRAR_NOT_IN_APP', severity: 'medium', subject: name,
            detail: 'Registered in the upstream registrar account (and billed to you) but not linked to any customer.' });
        }
      }
      for (const d of domains) {
        if (d.lifecycleState !== 'ACTIVE') continue;
        const r = theirs.get(d.nameALabel.toLowerCase());
        if (!r) {
          issues.push({ kind: 'IN_APP_NOT_AT_REGISTRAR', severity: 'high', subject: d.nameULabel, domainId: d.domainId,
            detail: 'Customer sees this domain as active, but it is not in the upstream registrar account.' });
        } else if (r.expiresAt && d.expiresAt && Math.abs(new Date(r.expiresAt).getTime() - new Date(d.expiresAt).getTime()) > 2 * 24 * 60 * 60 * 1000) {
          issues.push({ kind: 'EXPIRY_MISMATCH', severity: 'medium', subject: d.nameULabel, domainId: d.domainId,
            detail: `Expiry differs: app ${d.expiresAt.slice(0, 10)}, registrar ${r.expiresAt.slice(0, 10)}.` });
        }
      }
    }
    return {
      checkedAt: new Date().toISOString(),
      registrarChecked: registrarDomains !== null,
      registrarError,
      issues,
    };
  }

  app.get('/v1/admin/reconciliation', async (req) => {
    await requireAdmin(req, 'billing.manage');
    return collectReconciliationIssues();
  });

  /**
   * Proactive risk sweep: re-runs reconciliation on a timer and emails the admin about each new
   * high-severity issue once (charged-not-delivered, refunds missing at Stripe, expiring card holds…).
   */
  const riskSweep = opts.riskSweep;
  if (riskSweep && adminStore && emailService) {
    const alerted = new Set<string>();
    const sweep = async () => {
      try {
        const { issues } = await collectReconciliationIssues();
        const fresh = issues.filter((i) => i.severity === 'high' && !alerted.has(`${i.kind}:${i.orderId ?? i.domainId ?? i.subject}`));
        if (fresh.length === 0) return;
        for (const i of fresh) alerted.add(`${i.kind}:${i.orderId ?? i.domainId ?? i.subject}`);
        await emailService.sendSystemAlert({
          to: riskSweep.alertEmail,
          subject: `Zoiko Domains: ${fresh.length} new issue${fresh.length === 1 ? '' : 's'} need attention`,
          detail: fresh.map((i) => `• [${i.kind}] ${i.subject}: ${i.detail}`).join('\n') + '\n\nOpen Admin → Reconciliation to act.',
        });
      } catch (err) {
        app.log.error({ err }, 'risk sweep failed');
      }
    };
    let timer: NodeJS.Timeout | undefined;
    app.addHook('onReady', async () => {
      timer = setInterval(() => void sweep(), riskSweep.intervalMs);
      timer.unref();
    });
    app.addHook('onClose', async () => {
      if (timer) clearInterval(timer);
    });
  }

  app.get('/v1/admin/customers', async (req) => {
    await requireAdmin(req, 'customers.view');
    if (!adminStore) {
      throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    }
    return { customers: await adminStore.listAllCustomers(500) };
  });

  /** Customer lookup by name, email, mobile number, customer id (also username / company). */
  app.get('/v1/admin/customers/search', async (req) => {
    await requireAdmin(req, 'customers.view');
    if (!adminStore) {
      throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    }
    const { q } = z.object({ q: z.string().trim().min(2).max(100) }).parse(req.query);
    return { customers: await adminStore.searchCustomers(q, 25) };
  });

  /** Everything we hold about one customer: profile, domains, orders, support tickets and abuse reports. */
  async function loadCustomerDetail(userId: string, action: string, actor: { userId: string; email: string }) {
    if (!adminStore) {
      throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    }
    const user = await adminStore.findUserById(userId);
    if (!user) {
      throw new ProblemError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found');
    }
    const {
      passwordHash: _pw,
      stripeCustomerId: _sc,
      registrarContactHandle,
      totpSecret,
      updatedAt: _updated,
      ...profile
    } = user;
    const [domains, orders, tickets, abuseReports, notes, creditEntries, creditBalances] = await Promise.all([
      adminStore.listDomains(user.tenantId),
      adminStore.listOrders(user.tenantId),
      adminStore.listSupportTickets(user.userId),
      adminStore.listAbuseReportsByReporterEmail(user.email, 100),
      adminStore.listAdminCustomerNotes(user.userId, 50),
      adminStore.listAccountCredits(user.userId, 50),
      adminStore.getAccountCreditBalances(user.userId),
    ]);
    await adminStore.createAuditLog({
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action,
      target: user.email,
      detail: { userId: user.userId, customerId: user.customerId },
    });
    return {
      customer: {
        ...profile,
        totpConfigured: Boolean(totpSecret),
        registrarContactHandle: registrarContactHandle ?? null,
      },
      domains,
      orders,
      tickets,
      abuseReports,
      notes,
      credits: { balances: creditBalances, entries: creditEntries },
    };
  }

  app.get<{ Params: { userId: string } }>('/v1/admin/customers/:userId', async (req) => {
    const admin = await requireAdmin(req, 'customers.view');
    return loadCustomerDetail(uuidParamSchema.parse(req.params.userId), 'ADMIN_CUSTOMER_VIEWED', admin);
  });

  app.get<{ Params: { userId: string } }>('/v1/admin/customers/:userId/export.pdf', async (req, reply) => {
    const admin = await requireAdmin(req, 'customers.export');
    const detail = await loadCustomerDetail(uuidParamSchema.parse(req.params.userId), 'ADMIN_CUSTOMER_EXPORTED', admin);
    const bytes = await buildCustomerReportPdf(detail as unknown as CustomerReportData);
    const id = String(detail.customer.customerId ?? 'customer');
    return reply
      .header('Content-Type', 'application/pdf')
      .header('Content-Disposition', `attachment; filename="customer-${id}.pdf"`)
      .header('Cache-Control', 'no-store')
      .send(Buffer.from(bytes));
  });

  // --- Admin actions on a customer's domains and account (always audit-logged, customer is told) ---
  const adminReasonSchema = z.string().trim().min(5, 'Give a short reason (5+ characters)').max(500);

  async function adminDomainContext(
    req: FastifyRequest,
    params: { userId: string; domainId: string },
    permission: AdminPermission,
  ) {
    const admin = await requireAdmin(req, permission);
    if (!adminStore) {
      throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    }
    const customer = await adminStore.findUserById(uuidParamSchema.parse(params.userId));
    if (!customer) throw new ProblemError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found');
    const domainId = uuidParamSchema.parse(params.domainId);
    // Tenant-scoped lookup: the domain must belong to this customer's workspace.
    const domain = await adminStore.getDomain(customer.tenantId, domainId);
    if (!domain) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'This domain does not belong to this customer');
    return { admin, customer, domain, domainId, store: adminStore };
  }

  async function recordAdminDomainAction(
    ctx: Awaited<ReturnType<typeof adminDomainContext>>,
    input: { action: string; category: 'LOCK' | 'NAMESERVERS' | 'LIFECYCLE'; summary: string; reason: string; detail?: Record<string, unknown> },
  ) {
    const { admin, customer, domain, domainId, store } = ctx;
    await store.createDomainActivityLog({
      tenantId: customer.tenantId,
      domainId,
      actorUserId: admin.userId,
      actorEmail: admin.email,
      category: input.category,
      action: input.action,
      summary: `Zoiko support: ${input.summary}`,
      detail: { reason: input.reason, ...(input.detail ?? {}) },
    });
    await store.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: input.action,
      target: domain.nameALabel,
      detail: { customerUserId: customer.userId, customerId: customer.customerId, domainId, reason: input.reason, ...(input.detail ?? {}) },
    });
    await store.createNotification({
      tenantId: customer.tenantId,
      category: 'account',
      title: `Zoiko support updated ${domain.nameULabel}`,
      detail: input.summary,
      targetRoute: `/domains/${domainId}`,
      actionRequired: false,
    });
  }

  app.post<{ Params: { userId: string; domainId: string } }>('/v1/admin/customers/:userId/domains/:domainId/lock', async (req) => {
    const ctx = await adminDomainContext(req, req.params, 'domains.manage');
    const body = z.object({ locked: z.boolean(), reason: adminReasonSchema }).parse(req.body);
    const customerActor = ctx.customer as unknown as AuthUser;
    const domain = domainDnsService
      ? await domainDnsService.updateSettingsWithLog(customerActor, ctx.domainId, { registrarLock: body.locked })
      : await service.updateDomainSettings(ctx.customer.tenantId, ctx.domainId, { registrarLock: body.locked });
    await recordAdminDomainAction(ctx, {
      action: body.locked ? 'ADMIN_DOMAIN_LOCKED' : 'ADMIN_DOMAIN_UNLOCKED',
      category: 'LOCK',
      summary: body.locked ? `Transfer lock turned on for ${domain.nameULabel}.` : `Transfer lock turned off for ${domain.nameULabel}.`,
      reason: body.reason,
    });
    return { domain };
  });

  app.post<{ Params: { userId: string; domainId: string } }>('/v1/admin/customers/:userId/domains/:domainId/nameservers', async (req) => {
    const ctx = await adminDomainContext(req, req.params, 'domains.manage');
    if (!domainDnsService) throw new ProblemError(503, 'DNS_UNAVAILABLE', 'DNS management not configured');
    const body = UpdateNameserversSchema.extend({ reason: adminReasonSchema }).parse(req.body);
    const { reason, ...input } = body;
    const domain = await domainDnsService.updateNameservers(ctx.customer as unknown as AuthUser, ctx.domainId, input);
    await recordAdminDomainAction(ctx, {
      action: 'ADMIN_DOMAIN_NAMESERVERS_CHANGED',
      category: 'NAMESERVERS',
      summary: input.mode === 'ZOIKO_DEFAULT' ? `Nameservers reset to Zoiko default for ${domain.nameULabel}.` : `Nameservers changed for ${domain.nameULabel}.`,
      reason,
      detail: { mode: input.mode, nameservers: input.nameservers ?? [] },
    });
    return { domain };
  });

  /** Complimentary extension (support goodwill): renews at the registrar without charging the customer. */
  app.post<{ Params: { userId: string; domainId: string } }>('/v1/admin/customers/:userId/domains/:domainId/extend', async (req) => {
    const ctx = await adminDomainContext(req, req.params, 'domains.extend');
    const body = z.object({ years: z.number().int().min(1).max(2), reason: adminReasonSchema }).parse(req.body);
    const operation = await service.extendDomainComplimentary(ctx.customer.tenantId, ctx.domainId, body.years);
    if (operation.state !== 'CONFIRMED') {
      throw new ProblemError(502, 'EXTEND_FAILED', operation.reason || 'The registrar did not confirm the extension. Check Reconciliation before retrying.');
    }
    const domain = await ctx.store.getDomain(ctx.customer.tenantId, ctx.domainId);
    await recordAdminDomainAction(ctx, {
      action: 'ADMIN_DOMAIN_EXTENDED',
      category: 'LIFECYCLE',
      summary: `${ctx.domain.nameULabel} was extended by ${body.years} year${body.years === 1 ? '' : 's'} at no charge.`,
      reason: body.reason,
      detail: { years: body.years, previousExpiry: ctx.domain.expiresAt, newExpiry: domain?.expiresAt ?? null },
    });
    return { domain };
  });

  app.post<{ Params: { userId: string } }>('/v1/admin/customers/:userId/notes', async (req) => {
    const admin = await requireAdmin(req, 'customers.notes');
    if (!adminStore) {
      throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    }
    const userId = uuidParamSchema.parse(req.params.userId);
    const body = z.object({ note: z.string().trim().min(1, 'Write a note').max(2000) }).parse(req.body);
    const customer = await adminStore.findUserById(userId);
    if (!customer) throw new ProblemError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found');
    const note = await adminStore.addAdminCustomerNote({ userId, authorUserId: admin.userId, authorEmail: admin.email, note: body.note });
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'ADMIN_CUSTOMER_NOTE_ADDED',
      target: customer.email,
      detail: { userId, customerId: customer.customerId },
    });
    return { note };
  });

  /** Account safety controls: suspend, reactivate, and sign out of every device. Always audit-logged with a reason. */
  async function adminAccountAction(
    req: FastifyRequest,
    params: { userId: string },
    action: 'suspend' | 'reactivate' | 'sign-out-everywhere',
  ) {
    const admin = await requireAdmin(req, action === 'sign-out-everywhere' ? 'accounts.signout' : 'accounts.security');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const userId = uuidParamSchema.parse(params.userId);
    const { reason } = z.object({ reason: adminReasonSchema }).parse(req.body);
    const customer = await adminStore.findUserById(userId);
    if (!customer) throw new ProblemError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found');
    if (action !== 'reactivate' && (customer.role === 'admin' || customer.userId === admin.userId)) {
      throw new ProblemError(403, 'CANNOT_RESTRICT_ADMIN', 'Administrator accounts cannot be suspended or signed out from here');
    }
    if (action === 'suspend' && customer.suspendedAt) {
      throw new ProblemError(409, 'ALREADY_SUSPENDED', 'This account is already suspended');
    }
    if (action === 'reactivate' && !customer.suspendedAt) {
      throw new ProblemError(409, 'NOT_SUSPENDED', 'This account is not suspended');
    }
    let updated = customer;
    if (action === 'suspend') updated = await adminStore.setUserSuspension(userId, { reason, by: admin.email });
    else if (action === 'reactivate') updated = await adminStore.setUserSuspension(userId, null);
    else await adminStore.revokeAllUserSessions(userId);
    if (action !== 'sign-out-everywhere') forwarding?.clearCache(); // the owner's sites are shown or hidden at once
    if (action !== 'sign-out-everywhere') {
      void emailService
        ?.sendAccountStatusEmail({
          userId,
          to: customer.email,
          name: customer.displayName,
          suspended: action === 'suspend',
        })
        .catch(() => undefined);
    }
    await adminStore.addAdminCustomerNote({
      userId,
      authorUserId: admin.userId,
      authorEmail: admin.email,
      note: `${action === 'suspend' ? 'Account suspended' : action === 'reactivate' ? 'Account reactivated' : 'Signed out of all devices'}: ${reason}`,
    });
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action:
        action === 'suspend' ? 'ADMIN_ACCOUNT_SUSPENDED' : action === 'reactivate' ? 'ADMIN_ACCOUNT_REACTIVATED' : 'ADMIN_ACCOUNT_SIGNED_OUT_EVERYWHERE',
      target: customer.email,
      detail: { userId, customerId: customer.customerId, reason },
    });
    return {
      ok: true,
      suspendedAt: updated.suspendedAt ?? null,
      suspendedReason: updated.suspendedReason ?? null,
    };
  }

  app.post<{ Params: { userId: string } }>('/v1/admin/customers/:userId/suspend', (req) =>
    adminAccountAction(req, req.params, 'suspend'),
  );
  app.post<{ Params: { userId: string } }>('/v1/admin/customers/:userId/reactivate', (req) =>
    adminAccountAction(req, req.params, 'reactivate'),
  );
  app.post<{ Params: { userId: string } }>('/v1/admin/customers/:userId/sign-out-everywhere', (req) =>
    adminAccountAction(req, req.params, 'sign-out-everywhere'),
  );

  // --- Admin roles: who can do what. Only a super admin manages other admins. ---
  app.get('/v1/admin/permissions', async (req) => {
    const admin = await requireAdmin(req, 'overview.view');
    const role = effectiveAdminRole(admin) as AdminRole;
    return { adminRole: role, permissions: adminPermissionList(role) };
  });

  app.get('/v1/admin/admins', async (req) => {
    await requireAdmin(req, 'admins.manage');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const admins = await adminStore.listAdminUsers();
    return {
      admins: admins.map((u) => ({
        userId: u.userId,
        email: u.email,
        displayName: u.displayName,
        adminRole: effectiveAdminRole(u) as AdminRole,
        createdAt: u.createdAt,
      })),
    };
  });

  app.post('/v1/admin/admins', async (req, reply) => {
    const admin = await requireAdmin(req, 'admins.manage');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const body = z
      .object({
        email: z.string().email(),
        password: z.string().min(8).max(200),
        firstName: z.string().trim().max(80).optional().default(''),
        lastName: z.string().trim().max(80).optional().default(''),
        adminRole: z.enum(ADMIN_ROLES as [AdminRole, ...AdminRole[]]),
      })
      .parse(req.body);
    const created = await authService.createAdminAccount(body);
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'ADMIN_CREATED',
      target: created.email,
      detail: { userId: created.userId, adminRole: body.adminRole },
    });
    return reply.status(201).send({
      admin: {
        userId: created.userId,
        email: created.email,
        displayName: created.displayName,
        adminRole: effectiveAdminRole(created) as AdminRole,
        createdAt: created.createdAt,
      },
    });
  });

  app.delete<{ Params: { userId: string } }>('/v1/admin/admins/:userId', async (req, reply) => {
    const admin = await requireAdmin(req, 'admins.manage');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const userId = uuidParamSchema.parse(req.params.userId);
    if (userId === admin.userId) {
      throw new ProblemError(403, 'CANNOT_REVOKE_SELF', 'You cannot revoke your own admin access. Ask another super admin.');
    }
    const target = await adminStore.findUserById(userId);
    if (!target || target.role !== 'admin') throw new ProblemError(404, 'ADMIN_NOT_FOUND', 'Administrator not found');
    // Never leave the console with no super admin who can manage admins.
    if (effectiveAdminRole(target) === 'super_admin') {
      const admins = await adminStore.listAdminUsers();
      const superAdmins = admins.filter((u) => effectiveAdminRole(u) === 'super_admin');
      if (superAdmins.length <= 1) {
        throw new ProblemError(409, 'LAST_SUPER_ADMIN', 'This is the last super admin. Make another account a super admin first.');
      }
    }
    await authService.revokeAdminAccount(userId);
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'ADMIN_REVOKED',
      target: target.email,
      detail: { userId, from: effectiveAdminRole(target) },
    });
    return reply.status(204).send();
  });

  app.patch<{ Params: { userId: string } }>('/v1/admin/admins/:userId/role', async (req) => {
    const admin = await requireAdmin(req, 'admins.manage');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const userId = uuidParamSchema.parse(req.params.userId);
    const body = z.object({ adminRole: z.enum(ADMIN_ROLES as [AdminRole, ...AdminRole[]]) }).parse(req.body);
    if (userId === admin.userId) {
      throw new ProblemError(403, 'CANNOT_CHANGE_OWN_ROLE', 'You cannot change your own role. Ask another super admin.');
    }
    const target = await adminStore.findUserById(userId);
    if (!target || target.role !== 'admin') throw new ProblemError(404, 'ADMIN_NOT_FOUND', 'Administrator not found');
    const before = effectiveAdminRole(target);
    const updated = await adminStore.setAdminRole(userId, body.adminRole);
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'ADMIN_ROLE_CHANGED',
      target: target.email,
      detail: { userId, from: before, to: body.adminRole },
    });
    return { userId, adminRole: effectiveAdminRole(updated) as AdminRole };
  });

  app.post<{ Params: { userId: string } }>('/v1/admin/customers/:userId/2fa/disable', async (req) => {
    const admin = await requireAdmin(req, 'accounts.security');
    if (!adminStore) {
      throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    }
    const userId = uuidParamSchema.parse(req.params.userId);
    const customer = await authService.adminDisableCustomerTwoFactor(userId);
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'ADMIN_CUSTOMER_2FA_DISABLED',
      target: customer.email,
      detail: { userId: customer.userId },
    });
    return { customer };
  });

  app.get('/v1/admin/domains', async (req) => {
    await requireAdmin(req, 'customers.view');
    if (!adminStore) {
      throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    }
    return { domains: await adminStore.listAllDomains(100) };
  });

  app.post<{ Params: { id: string } }>('/v1/admin/operations/:id/reconcile', async (req) => {
    const admin = await requireAdmin(req, 'domains.operate');
    if (!adminStore) {
      throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    }
    const operationId = uuidParamSchema.parse(req.params.id);
    const op = await adminStore.getOperationById(operationId);
    if (!op) {
      throw new ProblemError(404, 'OPERATION_NOT_FOUND', 'Operation not found');
    }
    const reconciled = await service.reconcile(op.tenantId, op.operationId);
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'OPERATION_RECONCILED',
      target: op.operationId,
      detail: {
        domainName: op.nameALabel,
        previousState: op.state,
        newState: reconciled.state,
      },
    });
    return publicOp(reconciled);
  });

  app.get('/v1/admin/audit-logs', async (req) => {
    await requireAdmin(req, 'audit.view');
    if (!adminStore) {
      throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    }
    return { logs: await adminStore.listAuditLogs(100) };
  });

  // ---------------------------------------------------------------- websites (abuse takedown)

  app.get('/v1/admin/sites', async (req) => {
    await requireAdmin(req, 'abuse.manage');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const q = z
      .object({
        status: z.enum(['LIVE', 'DRAFT', 'SUSPENDED']).optional(),
        q: z.string().trim().max(100).optional(),
        limit: z.coerce.number().int().min(1).max(200).default(100),
      })
      .parse(req.query ?? {});
    const rows = await adminStore.listStarterPagesForAdmin({ status: q.status, search: q.q, limit: q.limit });
    const owners = new Map<string, string | null>();
    for (const tenantId of new Set(rows.map((r) => r.tenantId))) {
      owners.set(tenantId, (await adminStore.findOwnerEmailByTenant(tenantId))?.email ?? null);
    }
    return { sites: rows.map((r) => ({ ...r, ownerEmail: owners.get(r.tenantId) ?? null })) };
  });

  async function setSiteSuspension(req: FastifyRequest, params: { id: string }, suspend: boolean) {
    const admin = await requireAdmin(req, 'abuse.manage');
    if (!opts.starterPageService || !adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Websites are not configured');
    const domainId = uuidParamSchema.parse(params.id);
    const body = z.object({ reason: z.string().trim().min(3, 'Give a short reason (3+ characters)').max(500) }).parse(req.body ?? {});
    const done = suspend
      ? await opts.starterPageService.suspend(admin.email, domainId, body.reason)
      : await opts.starterPageService.restore(admin.email, domainId);
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: suspend ? 'SITE_SUSPENDED' : 'SITE_RESTORED',
      target: domainId,
      detail: { domainName: done.domain.nameULabel, tenantId: done.domain.tenantId, reason: body.reason, wasLive: Boolean(done.page.published) },
    });
    return { ok: true, domainId, suspended: suspend };
  }
  app.post<{ Params: { id: string } }>('/v1/admin/sites/:id/suspend', (req) => setSiteSuspension(req, req.params, true));
  app.post<{ Params: { id: string } }>('/v1/admin/sites/:id/restore', (req) => setSiteSuspension(req, req.params, false));

  /** Admin abuse queue: open and law-enforcement reports first. */
  app.get('/v1/admin/abuse-reports', async (req) => {
    await requireAdmin(req, 'abuse.manage');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    return { reports: await adminStore.listAbuseReports(200) };
  });

  app.patch<{ Params: { id: string } }>('/v1/admin/abuse-reports/:id', async (req) => {
    const admin = await requireAdmin(req, 'abuse.manage');
    if (!adminStore) throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    const reportId = uuidParamSchema.parse(req.params.id);
    const body = z
      .object({
        status: z.enum(['OPEN', 'IN_PROGRESS', 'ACTIONED', 'REJECTED']),
        adminNote: z.string().trim().max(2000).nullable().optional(),
      })
      .parse(req.body);
    const previous = (await adminStore.listAbuseReports(1000)).find((r) => r.reportId === reportId);
    const report = await adminStore.updateAbuseReport(reportId, body.status, body.adminNote);
    if (!report) throw new ProblemError(404, 'ABUSE_REPORT_NOT_FOUND', 'Abuse report not found');
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'ABUSE_REPORT_UPDATED',
      target: report.reference,
      detail: { status: body.status, domain: report.domainName },
    });
    const outcomeEmailed =
      (body.status === 'ACTIONED' || body.status === 'REJECTED') && previous?.status !== body.status;
    if (outcomeEmailed) {
      void emailService
        ?.sendAbuseReportOutcomeEmail({
          to: report.reporterEmail,
          name: report.reporterName,
          reference: report.reference,
          domainName: report.domainName,
          actioned: body.status === 'ACTIONED',
          note: report.adminNote?.trim() || null,
        })
        .catch(() => undefined);
    }
    return { report, outcomeEmailed };
  });

  /** Admin monitoring: uptime probes, tracked errors, and alert dispatches. */
  app.get('/v1/admin/monitoring', async (req) => {
    await requireAdmin(req, 'system.manage');
    if (!monitoringService) {
      return {
        overall: 'operational',
        lastCheckedAt: null,
        components: [],
        errors: [],
        alerts: [],
        config: { webhookConfigured: false, alertEmailConfigured: false, intervalSeconds: 60 },
      };
    }
    return monitoringService.getSnapshot();
  });

  app.post('/v1/admin/monitoring/probe', async (req) => {
    await requireAdmin(req, 'system.manage');
    if (!monitoringService) {
      throw new ProblemError(503, 'MONITORING_UNAVAILABLE', 'Monitoring service is not configured');
    }
    await monitoringService.runUptimeChecks();
    return monitoringService.getSnapshot();
  });

  app.post<{ Params: { id: string } }>('/v1/admin/monitoring/errors/:id/resolve', async (req) => {
    await requireAdmin(req, 'system.manage');
    if (!monitoringService) {
      throw new ProblemError(503, 'MONITORING_UNAVAILABLE', 'Monitoring service is not configured');
    }
    const errorId = uuidParamSchema.parse(req.params.id);
    const updated = monitoringService.resolveError(errorId);
    if (!updated) throw new ProblemError(404, 'ERROR_NOT_FOUND', 'Tracked error not found');
    return { error: updated };
  });

  app.get('/v1/admin/support/tickets', async (req) => {
    await requireAdmin(req, 'tickets.manage');
    if (!adminStore) {
      throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    }
    return { tickets: await adminStore.listAllSupportTickets(100) };
  });

  app.patch<{ Params: { id: string } }>('/v1/admin/support/tickets/:id', async (req) => {
    const admin = await requireAdmin(req, 'tickets.manage');
    if (!adminStore) {
      throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    }
    const ticketId = uuidParamSchema.parse(req.params.id);
    const body = z
      .object({
        status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED']),
        note: z.string().trim().max(1000).optional(),
      })
      .parse(req.body);
    const updated = await adminStore.updateSupportTicketStatus(ticketId, body.status, body.note);
    if (!updated) {
      throw new ProblemError(404, 'TICKET_NOT_FOUND', 'Support ticket not found');
    }

    await adminStore.createNotification({
      tenantId: updated.tenantId,
      category: 'account',
      title: `Support ticket ${updated.reference} updated (${updated.status})`,
      detail: body.note || updated.subject,
      targetRoute: '/support?tab=requests',
      actionRequired: false,
    });

    const recipient = await adminStore.findUserById(updated.userId);
    if (recipient) {
      void emailService
        ?.sendIncidentOrTicketNoticeEmail({
          userId: recipient.userId,
          to: recipient.email,
          name: recipient.displayName,
          eventKey: 'support.ticket_updated',
          subject: `Support update (${updated.reference}): ${updated.status} — Zoiko Domains`,
          heading:
            updated.status === 'RESOLVED'
              ? `Support request ${updated.reference} resolved`
              : `Support request ${updated.reference} updated`,
          summary:
            body.note ||
            (updated.status === 'RESOLVED'
              ? `Your support request "${updated.subject}" has been marked as resolved.`
              : `Your support request "${updated.subject}" is now ${updated.status.replace('_', ' ')}.`),
          serviceLabel: `Support (${updated.category})`,
          reference: updated.reference,
          status: updated.status,
          ctaLabel: 'View support requests',
        })
        .catch(() => undefined);
    }

    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'SUPPORT_TICKET_UPDATED',
      target: ticketId,
      detail: { reference: updated.reference, status: updated.status },
    });

    const { tenantId: _t, userId: _u, ...ticketDto } = updated;
    return { ticket: ticketDto };
  });

  app.post<{ Params: { id: string } }>('/v1/admin/support/tickets/:id/reply', async (req) => {
    const admin = await requireAdmin(req, 'tickets.manage');
    if (!adminStore) {
      throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    }
    const ticketId = uuidParamSchema.parse(req.params.id);
    const body = z.object({ message: z.string().trim().min(1, 'Write a reply').max(4000) }).parse(req.body);
    const updated = await adminStore.addSupportTicketReply(ticketId, body.message);
    if (!updated) {
      throw new ProblemError(404, 'TICKET_NOT_FOUND', 'Support ticket not found');
    }

    await adminStore.createNotification({
      tenantId: updated.tenantId,
      category: 'account',
      title: `New reply on support ticket ${updated.reference}`,
      detail: body.message.length > 140 ? `${body.message.slice(0, 137)}...` : body.message,
      targetRoute: '/support?tab=requests',
      actionRequired: false,
    });

    const recipient = await adminStore.findUserById(updated.userId);
    if (recipient) {
      void emailService
        ?.sendIncidentOrTicketNoticeEmail({
          userId: recipient.userId,
          to: recipient.email,
          name: recipient.displayName,
          eventKey: 'support.ticket_updated',
          subject: `Reply to your support request ${updated.reference} - Zoiko Domains`,
          heading: `We replied to your support request ${updated.reference}`,
          summary: body.message,
          serviceLabel: `Support (${updated.category})`,
          reference: updated.reference,
          status: updated.status,
          ctaLabel: 'View support requests',
        })
        .catch(() => undefined);
    }

    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'SUPPORT_TICKET_REPLIED',
      target: ticketId,
      detail: { reference: updated.reference },
    });

    const { tenantId: _t, userId: _u, ...ticketDto } = updated;
    return { ticket: ticketDto };
  });

  app.get('/v1/admin/ticker', async (req) => {
    await requireAdmin(req, 'system.manage');
    if (!adminStore) {
      throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    }
    return { ticker: await adminStore.getSiteTicker() };
  });

  app.put('/v1/admin/ticker', async (req) => {
    const admin = await requireAdmin(req, 'system.manage');
    if (!adminStore) {
      throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    }
    const body = UpdateSiteTickerSchema.parse(req.body);
    const ticker = await adminStore.upsertSiteTicker(body);
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'SITE_TICKER_UPDATED',
      target: 'site_ticker',
      detail: { enabled: ticker.enabled, message: ticker.message, expiresAt: ticker.expiresAt },
    });
    return { ticker };
  });

  app.delete('/v1/admin/ticker', async (req) => {
    const admin = await requireAdmin(req, 'system.manage');
    if (!adminStore) {
      throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    }
    const ticker = await adminStore.upsertSiteTicker({
      enabled: false,
      message: '',
      messages: [],
      expiresAt: null,
    });
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'SITE_TICKER_DELETED',
      target: 'site_ticker',
      detail: {},
    });
    return { ticker };
  });

  app.get('/v1/admin/coupons', async (req) => {
    await requireAdmin(req, 'pricing');
    if (!adminStore) {
      throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    }
    return { coupons: await adminStore.listCoupons() };
  });

  app.post('/v1/admin/coupons', async (req, reply) => {
    const admin = await requireAdmin(req, 'pricing');
    if (!adminStore) {
      throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    }
    const body = CreateCouponSchema.parse(req.body);
    const existing = await adminStore.getCouponByCode(body.code);
    if (existing) {
      throw new ProblemError(409, 'COUPON_EXISTS', `Coupon code ${body.code} already exists`);
    }
    const coupon = await adminStore.createCoupon({ ...body, createdByUserId: admin.userId });
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'COUPON_CREATED',
      target: coupon.code,
      detail: {
        discountType: coupon.discountType,
        discountValue: coupon.discountValue,
        currency: coupon.currency,
      },
    });
    return reply.status(201).send({ coupon });
  });

  app.patch<{ Params: { id: string } }>('/v1/admin/coupons/:id', async (req) => {
    const admin = await requireAdmin(req, 'pricing');
    if (!adminStore) {
      throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    }
    const couponId = uuidParamSchema.parse(req.params.id);
    const body = UpdateCouponSchema.parse(req.body);
    const coupon = await adminStore.updateCoupon(couponId, body);
    if (!coupon) {
      throw new ProblemError(404, 'COUPON_NOT_FOUND', 'Coupon not found');
    }
    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'COUPON_UPDATED',
      target: coupon.code,
      detail: body,
    });
    return { coupon };
  });

  app.post('/v1/admin/incidents/notify', async (req, reply) => {
    const admin = await requireAdmin(req, 'system.manage');
    if (!adminStore) {
      throw new ProblemError(503, 'ADMIN_UNAVAILABLE', 'Admin store is not configured');
    }
    const body = z
      .object({
        userId: z.string().uuid().optional(),
        email: z.string().email().optional(),
        name: z.string().trim().max(120).optional(),
        reference: z.string().trim().min(3).max(64),
        serviceLabel: z.string().trim().min(2).max(120),
        heading: z.string().trim().min(4).max(160),
        subject: z.string().trim().min(4).max(200),
        summary: z.string().trim().min(10).max(2000),
        status: z.string().trim().max(80).optional(),
        deadline: z.string().trim().max(120).optional(),
        ctaLabel: z.string().trim().max(80).optional(),
        ctaUrl: z.string().url().optional(),
      })
      .refine((v) => Boolean(v.userId || v.email), {
        message: 'Provide either userId or email',
      })
      .parse(req.body);

    const targetUser = body.userId ? await adminStore.findUserById(body.userId) : null;
    const toEmail = body.email ?? targetUser?.email;
    if (!toEmail) {
      throw new ProblemError(404, 'USER_NOT_FOUND', 'Target user not found');
    }

    await emailService?.sendIncidentOrTicketNoticeEmail({
      userId: targetUser?.userId,
      to: toEmail,
      name: body.name ?? targetUser?.displayName ?? 'there',
      eventKey: 'incident.notice',
      subject: body.subject,
      heading: body.heading,
      summary: body.summary,
      serviceLabel: body.serviceLabel,
      reference: body.reference,
      status: body.status,
      deadline: body.deadline,
      ctaLabel: body.ctaLabel,
      ctaUrl: body.ctaUrl,
    });

    await adminStore.createAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'INCIDENT_NOTICE_SENT',
      target: body.reference,
      detail: { toEmail, serviceLabel: body.serviceLabel },
    });

    return reply.status(202).send({ ok: true, reference: body.reference });
  });

  if (opts.mailService) {
    registerMailRoutes(app, {
      mail: opts.mailService,
      billing: opts.mailBilling,
      externalDomains: opts.externalMailDomains,
      requireSession: (req) => requireSession(req),
      requireStepUp,
      requireAdmin: (r) => requireAdmin(r, 'pricing'),
      requireDomainAdmin: (r) => requireAdmin(r, 'domains.manage'),
      audit: async (admin, action, target, detail) => {
        await adminStore?.createAuditLog({ actorUserId: admin.userId, actorEmail: admin.email, action, target, detail });
      },
    });
  }

  if (opts.zalfieCatalog) {
    registerZalfieRoutes(app, {
      catalog: opts.zalfieCatalog,
      entitlements: opts.zalfieEntitlements,
      meter: opts.zalfieMeter,
      billing: opts.zalfieBilling,
      requireIdempotencyKey,
      requireBillingAdmin: (r) => requireAdmin(r, 'billing.manage'),
      hasDraft: async (tenantId, domainId) => Boolean(await opts.starterPageService?.get(tenantId, domainId)),
      requireSession: (r) => requireSession(r),
      requireAdmin: (r) => requireAdmin(r, 'pricing'),
      controls: opts.zalfieControls?.controls,
      audit: async (admin, action, target, detail) => {
        await adminStore?.createAuditLog({ actorUserId: admin.userId, actorEmail: admin.email, action, target, detail });
      },
    });
    if (opts.zalfieControls) {
      registerZalfieControlRoutes(app, {
        controls: opts.zalfieControls.controls,
        controlsStore: opts.zalfieControls.store,
        costs: opts.zalfieControls.costs,
        reports: opts.zalfieControls.reports,
        requireAdmin: (r, permission) => requireAdmin(r, permission),
        audit: async (admin, action, target, detail) => {
          await adminStore?.createAuditLog({ actorUserId: admin.userId, actorEmail: admin.email, action, target, detail });
        },
      });
    }
  }

  if (opts.webmail) {
    registerWebmailRoutes(app, { ...opts.webmail, isProd });
  }

  // Operator debug endpoint (development/test only).
  if (!isProd) {
    app.get('/v1/registrar/domains', async () => ({
      domains: await service.listRegistrarDomains(),
    }));
  }

  return app;
}

/** Customer-safe view: no request hash or internal account ids. */
function publicOp(op: import('./store/types.js').Operation) {
  return {
    id: op.operationId,
    action: op.action,
    domainName: op.nameALabel,
    domainId: op.domainId,
    state: op.state,
    reason: whiteLabel(op.reason),
    years: op.years,
    price: { amountMinor: op.priceMinor, currency: op.currency },
    nextAction: op.state === 'UNKNOWN_OUTCOME' || op.state === 'SUBMITTING' ? 'RECONCILE' : null,
    version: op.version,
    createdAt: op.createdAt,
    updatedAt: op.updatedAt,
  };
}
