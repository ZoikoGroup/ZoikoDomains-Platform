import { describe, expect, it } from 'vitest';
import { fromMinorUnits, toMinorUnits } from '../src/domain/money.js';
import { InvalidDomainNameError, normalizeDomainName } from '../src/domain/names.js';

describe('money', () => {
  it('converts decimals to minor units without float drift', () => {
    expect(toMinorUnits(21.99)).toBe(2199);
    expect(toMinorUnits(0.1 + 0.2)).toBe(30);
    expect(toMinorUnits(10)).toBe(1000);
    expect(fromMinorUnits(2199)).toBe(21.99);
  });
  it('rejects invalid amounts', () => {
    expect(() => toMinorUnits(-1)).toThrow();
    expect(() => toMinorUnits(Number.NaN)).toThrow();
    expect(() => fromMinorUnits(1.5)).toThrow();
  });
});

describe('domain names', () => {
  it('normalizes case, whitespace and trailing dot', () => {
    const n = normalizeDomainName('  Example.COM. ');
    expect(n).toMatchObject({ aLabel: 'example.com', sld: 'example', tld: 'com' });
  });
  it('converts IDN to A-label and keeps a U-label for display', () => {
    const n = normalizeDomainName('münchen.de');
    expect(n.aLabel).toBe('xn--mnchen-3ya.de');
    expect(n.uLabel).toBe('münchen.de');
  });
  it.each(['nodot', '-bad.com', 'bad-.com', 'a..com', 'x.123', `${'a'.repeat(64)}.com`])('rejects %s', (input) => {
    expect(() => normalizeDomainName(input)).toThrow(InvalidDomainNameError);
  });
});
