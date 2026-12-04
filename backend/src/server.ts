import { buildApp } from './app.js';
import { config } from './config.js';
import { pool } from './db/pool.js';
import { createRegistrar } from './registrar/index.js';
import { AuthService } from './services/auth-service.js';
import { DomainService } from './services/domain-service.js';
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

  const authService = new AuthService(store, {
    exposeDevPreviewOtp: config.NODE_ENV !== 'production',
  });
  const domainService = new DomainService(store, registrar);

  const app = buildApp(domainService, authService, {
    logger: true,
    isProduction: config.NODE_ENV === 'production',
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
