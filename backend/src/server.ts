import { buildApp } from './app.js';
import { config } from './config.js';
import { pool } from './db/pool.js';
import { createRegistrar } from './registrar/index.js';
import { AddonService } from './services/addon-service.js';
import { AuthService } from './services/auth-service.js';
import { DomainDnsService } from './services/domain-dns-service.js';
import { DomainService } from './services/domain-service.js';
import { EmailService } from './services/email-service.js';
import { LifecycleJobs, LifecycleJobScheduler } from './services/lifecycle-jobs.js';
import { PaymentService, RealStripeGateway } from './services/payment-service.js';
import { PricingService } from './services/pricing-service.js';
import { PostgresStore } from './store/postgres.js';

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
    strictOtp: config.NODE_ENV === 'production',
  });

  const stripeGateway = config.STRIPE_SECRET_KEY
    ? new RealStripeGateway(config.STRIPE_SECRET_KEY)
    : null;
  const paymentService = new PaymentService(store, stripeGateway, {
    publishableKey: config.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY,
    webhookSecret: config.STRIPE_WEBHOOK_SECRET,
    emailService,
  });

  const authService = new AuthService(
    store,
    { exposeDevPreviewOtp: config.NODE_ENV !== 'production' },
    emailService,
  );
  const pricingService = new PricingService(store);
  const domainDnsService = new DomainDnsService(store, registrar, emailService);
  const addonService = new AddonService(store, domainDnsService);
  const domainService = new DomainService(
    store,
    registrar,
    paymentService,
    pricingService,
    emailService,
    addonService,
  );

  const app = buildApp(domainService, authService, {
    logger: true,
    isProduction: config.NODE_ENV === 'production',
    paymentService,
    pricingService,
    domainDnsService,
    emailService,
    store,
    registrar,
  });
  await app.listen({ port: config.PORT, host: config.HOST });

  let scheduler: LifecycleJobScheduler | null = null;
  if (config.JOBS_ENABLED) {
    const jobs = new LifecycleJobs(
      store,
      registrar,
      domainService,
      paymentService,
      emailService,
      { autoRenewLeadDays: config.AUTO_RENEW_LEAD_DAYS },
      { info: (m) => app.log.info(m), warn: (m) => app.log.warn(m), error: (m) => app.log.error(m) },
    );
    scheduler = new LifecycleJobScheduler(
      jobs,
      config.JOBS_INTERVAL_SECONDS * 1000,
      (fn) => withAdvisoryLock(LIFECYCLE_LOCK_KEY, fn),
      { info: (m) => app.log.info(m), warn: (m) => app.log.warn(m), error: (m) => app.log.error(m) },
    );
    scheduler.start();
    app.log.info(`[lifecycle] jobs every ${config.JOBS_INTERVAL_SECONDS}s`);
  }

  const shutdown = async () => {
    await scheduler?.stop();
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
