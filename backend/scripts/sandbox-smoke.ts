/**
 * Smoke test against the Openprovider SANDBOX: availability -> register -> read back -> list.
 * Never prints credentials. Refuses to run against production.
 *   npm run sandbox:smoke
 */
import { config as loadEnv } from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OpenproviderAdapter } from '../src/registrar/openprovider.js';
import { RegistrarError } from '../src/registrar/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadEnv({ path: path.resolve(__dirname, '../../.env') });
loadEnv();

async function main(): Promise<void> {
  const baseUrl = process.env.OPENPROVIDER_API_URL ?? '';
  const username = process.env.OPENPROVIDER_USERNAME ?? '';
  const password = process.env.OPENPROVIDER_PASSWORD ?? '';
  if (!baseUrl.includes('api.sandbox.openprovider.nl')) {
    throw new Error('Refusing: OPENPROVIDER_API_URL is not the sandbox');
  }
  if (!username || !password) {
    throw new Error('Set OPENPROVIDER_USERNAME and OPENPROVIDER_PASSWORD in .env');
  }

  const adapter = new OpenproviderAdapter({
    baseUrl,
    username,
    password,
    defaultHandle: process.env.OPENPROVIDER_DEFAULT_HANDLE,
  });
  const name = `zoiko-proto-${Date.now().toString(36)}.com`;

  const [quote] = await adapter.checkAvailability([name]);
  console.log('1. availability:', quote);
  if (!quote?.available || !quote.purchasePrice) throw new Error('Test name unexpectedly unavailable');

  try {
    const result = await adapter.register({ domainName: name, years: 1, expectedPrice: quote.purchasePrice });
    console.log('2. register:', result);
  } catch (err) {
    if (err instanceof RegistrarError) console.log('2. register error:', err.kind, err.status, err.message);
    else throw err;
  }

  console.log('3. read back:', await adapter.getDomain(name));
  console.log('4. domains in sandbox account:', (await adapter.listDomains()).length);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
