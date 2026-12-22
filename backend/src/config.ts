import { config as loadEnv } from 'dotenv';
import { isLiveOpenproviderUrl, registrarTargetProblem } from './registrar/target.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadEnv({ path: path.resolve(__dirname, '../../.env') });
loadEnv();

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1),
  REGISTRAR_ADAPTER: z.enum(['openprovider', 'fake']).default('fake'),
  OPENPROVIDER_USERNAME: z.string().optional(),
  OPENPROVIDER_PASSWORD: z.string().optional(),
  OPENPROVIDER_API_URL: z.string().url().default('https://api.sandbox.openprovider.nl/v1'),
  /** Must be "true" to use the LIVE Openprovider API (real domains, real wallet). Off by default. */
  OPENPROVIDER_ALLOW_LIVE: z.preprocess((v) => String(v ?? '').trim().toLowerCase() === 'true', z.boolean()),
  OPENPROVIDER_DEFAULT_HANDLE: z.string().optional(),
  /** Openprovider nameserver group used at registration (dns-zoiko once Zoiko's own DNS is live). */
  OPENPROVIDER_NS_GROUP: z.string().trim().min(1).default('dns-openprovider'),
  /** "Zoiko default" nameservers (comma separated). Read by domain/nameservers.ts; defaults to the registrar's. */
  DEFAULT_NAMESERVERS: z.string().optional(),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: z.string().optional(),
  /**
   * stripe: calculate VAT/GST/sales tax with Stripe Tax and add it at checkout (turn on Stripe
   * Tax and add your registrations in the Stripe Dashboard first). off: no tax is charged.
   */
  TAX_MODE: z.enum(['off', 'stripe']).default('off'),
  /** Stripe product tax code for domains/hosting (default: electronically supplied services). */
  STRIPE_TAX_CODE: z.string().regex(/^txcd_\d{8}$/).default('txcd_10000000'),
  /** Seller details printed on invoices. */
  SELLER_LEGAL_NAME: z.string().default('Zoiko Domains'),
  SELLER_ADDRESS: z.string().optional(),
  /** Our tax registrations for invoices, e.g. "GB VAT: GB123456789; IN GSTIN: 27AAAAA0000A1Z5". */
  SELLER_TAX_IDS: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  // --- Break-glass admin bootstrap (operational recovery) ---
  // When ADMIN_BOOTSTRAP_EMAIL + ADMIN_BOOTSTRAP_PASSWORD are set, that admin account is
  // created/updated (role=admin, super_admin, email pre-verified) on startup from env.
  ADMIN_BOOTSTRAP_EMAIL: z.string().email().optional(),
  ADMIN_BOOTSTRAP_PASSWORD: z.string().min(12).optional(),
  ADMIN_BOOTSTRAP_NAME: z.string().default('Zoiko Admin'),
  // When true, admin sign-in is password-only (no 2FA). Env-gated recovery escape hatch; turn
  // off once email/authenticator 2FA is usable again. See loginAdmin() for the security note.
  ADMIN_2FA_DISABLED: z
    .string()
    .optional()
    .transform((v) => v === 'true' || v === '1'),
  EMAIL_FROM: z.string().default('Zoiko Domains <no-reply@zoikodomains.com>'),
  EMAIL_REPLY_TO: z.string().email().default('support@zoikodomains.com'),
  /** Inbox that receives public abuse reports (ICANN RAA 3.18 abuse contact). */
  ABUSE_EMAIL: z.string().email().default('abuse@zoikodomains.com'),
  APP_PUBLIC_URL: z.string().url().default('http://localhost:3001'),
  /** Extra browser origins allowed to call the API (comma-separated), e.g. a staging web app. */
  CORS_ALLOWED_ORIGINS: z.string().optional(),
  /**
   * Proxies in front of the API whose X-Forwarded-For is trusted for client IPs (rate limits,
   * audit logs): comma-separated IPs/CIDRs, e.g. 127.0.0.1 when the web app proxies on the same
   * host. Unset = trust none (safe: clients cannot spoof their IP, but all share the proxy's).
   */
  TRUST_PROXY: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : undefined)),
  /** Encrypts secrets at rest (authenticator seeds). 32+ characters; required in production. Keep it safe: losing it disables everyone's authenticator. */
  DATA_ENCRYPTION_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(32).optional()),
  /** Signs "verify it's you" step-up tokens. At least 32 characters; required in production. */
  STEP_UP_SECRET: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(32).optional()),
  // URL forwarding / parked pages: public IPv4 of the forwarding server (DNS points here)
  FORWARDING_IPV4: z.preprocess((v) => (v === '' ? undefined : v), z.ipv4().optional()),
  // Port the forwarding server listens on (unset = not started)
  // Interface the forwarding server binds to (Caddy runs on the same machine)
  FORWARDING_HOST: z.string().min(1).default('127.0.0.1'),
  FORWARDING_PORT: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional()),
  // Background lifecycle jobs (auto-renew, reminders, reconciliation, transfer polling)
  JOBS_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  JOBS_INTERVAL_SECONDS: z.coerce.number().int().min(30).default(300),
  AUTO_RENEW_LEAD_DAYS: z.coerce.number().int().min(1).max(60).default(14),
  // Uptime monitoring & error alerts
  MONITORING_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  MONITORING_INTERVAL_SECONDS: z.coerce.number().int().min(15).default(60),
  ALERT_WEBHOOK_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),
  ALERT_EMAIL: z.preprocess((v) => (v === '' ? undefined : v), z.string().email().optional()),
  // Website builder: AI text drafting limits
  WEBSITE_AI_DAILY_LIMIT: z.coerce.number().int().min(0).max(1000).default(10),
  WEBSITE_AI_MONTHLY_CAP_USD: z.coerce.number().min(0).max(100_000).default(25),
  // Estimated price per million tokens, used to count spend against the cap. Set these to your provider's real prices.
  WEBSITE_AI_PRICE_IN_PER_MTOK_USD: z.coerce.number().min(0).max(1000).default(0.15),
  WEBSITE_AI_PRICE_OUT_PER_MTOK_USD: z.coerce.number().min(0).max(1000).default(0.6),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // Print field names only, never values (they may be secrets).
  const fields = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
  throw new Error(`Invalid environment configuration: ${fields}`);
}

export const config = parsed.data;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
/** True only for a developer machine: dev mode AND the app is served from localhost. */
export const isLocalDevelopment =
  config.NODE_ENV !== 'production' && LOCAL_HOSTS.has(new URL(config.APP_PUBLIC_URL).hostname);

// Production must fail closed: never fall back to fake payments/registrations or skip webhook checks.
if (config.NODE_ENV === 'production') {
  const missing: string[] = [];
  if (process.env.REGISTRAR_ADAPTER !== 'openprovider') missing.push('REGISTRAR_ADAPTER=openprovider');
  if (!config.OPENPROVIDER_USERNAME || !config.OPENPROVIDER_PASSWORD) missing.push('OPENPROVIDER_USERNAME/OPENPROVIDER_PASSWORD');
  if (!config.STRIPE_SECRET_KEY) missing.push('STRIPE_SECRET_KEY');
  if (!config.STRIPE_WEBHOOK_SECRET) missing.push('STRIPE_WEBHOOK_SECRET');
  if (config.TAX_MODE === 'stripe' && !config.SELLER_TAX_IDS) missing.push('SELLER_TAX_IDS (required on tax invoices when TAX_MODE=stripe)');
  if (!config.RESEND_API_KEY) missing.push('RESEND_API_KEY');
  if (!config.STEP_UP_SECRET) missing.push('STEP_UP_SECRET');
  if (!config.DATA_ENCRYPTION_KEY) missing.push('DATA_ENCRYPTION_KEY');
  if (new URL(config.APP_PUBLIC_URL).protocol !== 'https:') missing.push('APP_PUBLIC_URL (https)');
  if (missing.length) throw new Error(`Refusing to start in production without: ${missing.join(', ')}`);
} else if (!isLocalDevelopment) {
  console.warn(
    `[config] NODE_ENV=${config.NODE_ENV} but APP_PUBLIC_URL is not localhost. ` +
      'Set NODE_ENV=production on deployed servers (secure cookies, HSTS). Dev code previews stay off.',
  );
}

// Safety guard: the live registrar (real domains, real money) needs an explicit switch.
// (registrarTargetProblem / isLiveOpenproviderUrl live in registrar/target.ts, imported at the top.)
const registrarProblem = registrarTargetProblem({
  adapter: config.REGISTRAR_ADAPTER,
  apiUrl: config.OPENPROVIDER_API_URL,
  allowLive: config.OPENPROVIDER_ALLOW_LIVE,
});
if (registrarProblem) throw new Error(`Refusing to start: ${registrarProblem}`);
if (config.REGISTRAR_ADAPTER === 'openprovider' && isLiveOpenproviderUrl(config.OPENPROVIDER_API_URL)) {
  console.warn('[config] LIVE Openprovider API in use: registrations are real and charged to the reseller wallet.');
}

