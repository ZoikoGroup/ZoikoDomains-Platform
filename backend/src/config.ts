import { config as loadEnv } from 'dotenv';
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
  OPENPROVIDER_DEFAULT_HANDLE: z.string().optional(),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default('Zoiko Domains <no-reply@zoikodomains.com>'),
  EMAIL_REPLY_TO: z.string().email().default('support@zoikodomains.com'),
  APP_PUBLIC_URL: z.string().url().default('http://localhost:3001'),
  // Background lifecycle jobs (auto-renew, reminders, reconciliation, transfer polling)
  JOBS_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  JOBS_INTERVAL_SECONDS: z.coerce.number().int().min(30).default(300),
  AUTO_RENEW_LEAD_DAYS: z.coerce.number().int().min(1).max(60).default(14),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // Print field names only, never values (they may be secrets).
  const fields = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
  throw new Error(`Invalid environment configuration: ${fields}`);
}

export const config = parsed.data;

// Safety guard: the prototype must never talk to the production registrar API.
if (config.REGISTRAR_ADAPTER === 'openprovider' && !config.OPENPROVIDER_API_URL.includes('api.sandbox.openprovider.nl')) {
  throw new Error('Refusing to start: OPENPROVIDER_API_URL must be the sandbox (api.sandbox.openprovider.nl) in this prototype.');
}
