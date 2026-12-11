import { describe, expect, it } from 'vitest';
import { OPENPROVIDER_IPS_TAG, transferRuleFor } from '@zoiko/shared';

describe('transferRuleFor', () => {
  it('uses the IPS tag for every UK ending', () => {
    for (const d of ['a.uk', 'a.co.uk', 'a.org.uk', 'a.me.uk', 'a.ltd.uk', 'a.plc.uk', 'A.CO.UK']) {
      expect(transferRuleFor(d)).toMatchObject({ method: 'IPS_TAG', ipsTag: OPENPROVIDER_IPS_TAG, addsYear: false });
    }
  });
  it('uses an auth code everywhere else, with ending-specific rules', () => {
    expect(transferRuleFor('a.com')).toMatchObject({ method: 'AUTH_CODE', addsYear: true, lockDays: 60 });
    expect(transferRuleFor('a.de')).toMatchObject({ method: 'AUTH_CODE', addsYear: false, lockDays: 0 });
    expect(transferRuleFor('a.eu')).toMatchObject({ method: 'AUTH_CODE', addsYear: true, lockDays: 0 });
    expect(transferRuleFor('uk.com').method).toBe('AUTH_CODE'); // .com, not a UK ending
    expect(transferRuleFor('a.io').method).toBe('AUTH_CODE');
  });
  it('the Openprovider tag is REGISTRAR-EU', () => {
    expect(OPENPROVIDER_IPS_TAG).toBe('REGISTRAR-EU');
  });
});
