import { config } from '../config.js';
import { FakeRegistrarAdapter } from './fake.js';
import { OpenproviderAdapter } from './openprovider.js';
import type { RegistrarAdapter } from './types.js';

/** Build the configured adapter. */
export function createRegistrar(): RegistrarAdapter {
  switch (config.REGISTRAR_ADAPTER) {
    case 'openprovider': {
      if (!config.OPENPROVIDER_USERNAME || !config.OPENPROVIDER_PASSWORD) {
        throw new Error('OPENPROVIDER_USERNAME and OPENPROVIDER_PASSWORD must be set in .env');
      }
      return new OpenproviderAdapter({
        baseUrl: config.OPENPROVIDER_API_URL,
        username: config.OPENPROVIDER_USERNAME,
        password: config.OPENPROVIDER_PASSWORD,
        defaultHandle: config.OPENPROVIDER_DEFAULT_HANDLE,
        nsGroup: config.OPENPROVIDER_NS_GROUP,
        balanceCurrency: process.env.OPENPROVIDER_BALANCE_CURRENCY ?? 'USD',
      });
    }
    case 'fake':
      return new FakeRegistrarAdapter();
  }
}
