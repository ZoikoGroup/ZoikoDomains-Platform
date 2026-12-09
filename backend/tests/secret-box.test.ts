import { afterEach, describe, expect, it } from 'vitest';
import { isSealed, openSecret, sealSecret } from '../src/services/secret-box.js';

const KEY = 'unit-test-key-0123456789abcdef-0123456789';
afterEach(() => { delete process.env.DATA_ENCRYPTION_KEY; });

describe('secret-box (TOTP seeds at rest)', () => {
  it('encrypts with a key and decrypts back; ciphertext differs each time', () => {
    process.env.DATA_ENCRYPTION_KEY = KEY;
    const a = sealSecret('JBSWY3DPEHPK3PXP')!;
    const b = sealSecret('JBSWY3DPEHPK3PXP')!;
    expect(isSealed(a)).toBe(true);
    expect(a).not.toContain('JBSWY3DPEHPK3PXP');
    expect(a).not.toBe(b);
    expect(openSecret(a)).toBe('JBSWY3DPEHPK3PXP');
    expect(sealSecret(a)).toBe(a); // never double-encrypts
  });

  it('still reads legacy plaintext, and passes null through', () => {
    process.env.DATA_ENCRYPTION_KEY = KEY;
    expect(openSecret('JBSWY3DPEHPK3PXP')).toBe('JBSWY3DPEHPK3PXP');
    expect(sealSecret(null)).toBeNull();
    expect(openSecret(null)).toBeNull();
  });

  it('rejects tampered ciphertext and a wrong key', () => {
    process.env.DATA_ENCRYPTION_KEY = KEY;
    const sealed = sealSecret('JBSWY3DPEHPK3PXP')!;
    const raw = Buffer.from(sealed.slice(7), 'base64');
    raw[raw.length - 1]! ^= 1;
    expect(() => openSecret(`enc:v1:${raw.toString('base64')}`)).toThrow();
    process.env.DATA_ENCRYPTION_KEY = `${KEY}-other`;
    expect(() => openSecret(sealed)).toThrow();
  });

  it('without a key leaves values unchanged (local development)', () => {
    expect(sealSecret('JBSWY3DPEHPK3PXP')).toBe('JBSWY3DPEHPK3PXP');
  });
});
