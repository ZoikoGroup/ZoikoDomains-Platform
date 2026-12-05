import { buildApp } from './app.js';
import { config } from './config.js';
import { pool } from './db/pool.js';
import { createRegistrar } from './registrar/index.js';
import { AuthService } from './services/auth-service.js';
import { DomainDnsService } from './services/domain-dns-service.js';
import { DomainService } from './services/domain-service.js';
import { EmailService } from './services/email-service.js';
import { PaymentService, RealStripeGateway } from './services/payment-service.js';
import { PricingService } from './services/pricing-service.js';
import { PostgresStore } from './store/postgres.js';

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
  const domainService = new DomainService(store, registrar, paymentService, pricingService, emailService);

  const app = buildApp(domainService, authService, {
    logger: true,
    isProduction: config.NODE_ENV === 'production',
    paymentService,
    pricingService,
    domainDnsService,
    store,
    registrar,
  });
  await app.listen({ port: config.PORT, host: config.HOST });

  const shutdown = async () => {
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
