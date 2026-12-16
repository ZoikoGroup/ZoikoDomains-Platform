import { describe, expect, it } from 'vitest';
import { splitStreetNumber, toOpenproviderPhone } from '../src/registrar/contact-format.js';
import { profileGaps } from '../src/services/domain-service.js';

describe('registrant contact formatting', () => {
  it('converts profile phones with their real country code', () => {
    expect(toOpenproviderPhone('+91 9876543210')).toEqual({ country_code: '+91', area_code: '987', subscriber_number: '6543210' });
    expect(toOpenproviderPhone('+44 020 7946 0958')).toEqual({ country_code: '+44', area_code: '207', subscriber_number: '9460958' });
    expect(toOpenproviderPhone('+1 (415) 555-0100')).toEqual({ country_code: '+1', area_code: '415', subscriber_number: '5550100' });
    // Compact form (no space) works too, using the international code lengths.
    expect(toOpenproviderPhone('+14155550101')).toEqual({ country_code: '+1', area_code: '415', subscriber_number: '5550101' });
    expect(toOpenproviderPhone('+919876543210')).toEqual({ country_code: '+91', area_code: '987', subscriber_number: '6543210' });
    expect(toOpenproviderPhone('+971501234567')).toEqual({ country_code: '+971', area_code: '501', subscriber_number: '234567' });
    expect(toOpenproviderPhone('9876543210')).toBeNull();
    expect(toOpenproviderPhone('+91 12')).toBeNull();
  });

  it('takes the house number from the address when there is one', () => {
    expect(splitStreetNumber('123 Main Street')).toEqual({ number: '123', street: 'Main Street' });
    expect(splitStreetNumber('Keizersgracht 12a')).toEqual({ street: 'Keizersgracht', number: '12a' });
    expect(splitStreetNumber('Flat 4B, Rose Villa')).toEqual({ street: 'Flat 4B, Rose Villa' });
  });

  it('lists what a profile is missing before a domain can be registered to it', () => {
    const full = { firstName: 'A', lastName: 'B', email: 'a@b.co', phone: '+91 9876543210', addressLine1: '1 Rd', city: 'X', postalCode: '1', country: 'IN' };
    expect(profileGaps(full)).toEqual([]);
    expect(profileGaps({ ...full, phone: '9876543210', city: '' })).toEqual(['phone country code', 'city']);
  });
});

describe('postcodes', () => {
  it('formats UK postcodes the way Nominet requires', async () => {
    const { normalizePostalCode: formatPostcode } = await import('@zoiko/shared');
    expect(formatPostcode('BR29RN', 'GB')).toBe('BR2 9RN');
    expect(formatPostcode(' sw1a1aa ', 'GB')).toBe('SW1A 1AA');
    expect(formatPostcode('EC1A 1BB', 'GB')).toBe('EC1A 1BB');
    expect(formatPostcode('500 001', 'IN')).toBe('500001');
    expect(formatPostcode('1234ab', 'NL')).toBe('1234 AB');
    expect(formatPostcode('00950', 'PL')).toBe('00-950');
    expect(formatPostcode('k1a0b1', 'CA')).toBe('K1A 0B1');
    expect(formatPostcode('1000001', 'JP')).toBe('100-0001');
    expect(formatPostcode(formatPostcode('BR29RN', 'GB'), 'GB')).toBe('BR2 9RN'); // idempotent
  });
});
