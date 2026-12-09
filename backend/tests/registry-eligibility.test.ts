import { describe, expect, it } from 'vitest';
import { checkRegistryEligibility, registryRuleFor } from '@zoiko/shared';

const personalUS = { country: 'US', accountType: 'personal' as const, companyName: null };
const bizCA = { country: 'CA', accountType: 'business' as const, companyName: 'Maple Ltd' };

describe('registry eligibility', () => {
  it('maps TLDs to rules', () => {
    expect(registryRuleFor('shop.us')).toBe('us');
    expect(registryRuleFor('x.ca')).toBe('ca');
    expect(registryRuleFor('x.eu')).toBe('eu');
    expect(registryRuleFor('x.de')).toBe('de');
    expect(registryRuleFor('x.com')).toBeNull();
  });

  it('.us needs nexus and purpose, matching the account type', () => {
    expect(checkRegistryEligibility('a.us', personalUS, null)).toHaveLength(2);
    expect(checkRegistryEligibility('a.us', personalUS, { usNexusCategory: 'C11', usPurpose: 'P3' })).toEqual([]);
    expect(checkRegistryEligibility('a.us', personalUS, { usNexusCategory: 'C21', usPurpose: 'P1' })).toHaveLength(1);
  });

  it('.ca needs a legal type and Canadian presence', () => {
    expect(checkRegistryEligibility('a.ca', bizCA, { caLegalType: 'CCO' })).toEqual([]);
    expect(checkRegistryEligibility('a.ca', { ...bizCA, country: 'US' }, { caLegalType: 'CCO' })).toHaveLength(1);
    expect(checkRegistryEligibility('a.ca', { country: 'GB', accountType: 'personal' }, { caLegalType: 'CCT' })).toEqual([]);
    expect(checkRegistryEligibility('a.ca', bizCA, {})).toHaveLength(1);
  });

  it('.eu accepts EU/EEA residents, or EU citizens abroad', () => {
    expect(checkRegistryEligibility('a.eu', { country: 'NO', accountType: 'personal' }, null)).toEqual([]);
    expect(checkRegistryEligibility('a.eu', { country: 'US', accountType: 'personal' }, null)).toHaveLength(1);
    expect(checkRegistryEligibility('a.eu', { country: 'US', accountType: 'personal' }, { euCitizenship: 'FR' })).toEqual([]);
    expect(checkRegistryEligibility('a.eu', { country: 'US', accountType: 'business', companyName: 'X' }, { euCitizenship: 'FR' })).toHaveLength(1);
  });

  it('.de and generic TLDs need nothing', () => {
    expect(checkRegistryEligibility('a.de', {}, null)).toEqual([]);
    expect(checkRegistryEligibility('a.com', {}, null)).toEqual([]);
  });
});
