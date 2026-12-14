import { afterEach, describe, expect, it } from 'vitest';
import { OPENPROVIDER_NAMESERVERS, brandedDefaultNameservers, defaultNameservers, isDefaultNameservers, presentNameservers } from '../src/domain/nameservers.js';

describe('default nameservers', () => {
  const saved = process.env.DEFAULT_NAMESERVERS;
  afterEach(() => {
    if (saved === undefined) delete process.env.DEFAULT_NAMESERVERS;
    else process.env.DEFAULT_NAMESERVERS = saved;
  });

  it("use the registrar's working nameservers until Zoiko DNS is configured", () => {
    delete process.env.DEFAULT_NAMESERVERS;
    expect(defaultNameservers()).toEqual(OPENPROVIDER_NAMESERVERS);
    expect(isDefaultNameservers(['NS3.openprovider.eu.', 'ns1.openprovider.nl', 'ns2.openprovider.be'])).toBe(true);
    expect(isDefaultNameservers(['ns1.custom.com', 'ns2.custom.com'])).toBe(false);
    // Customers see "default" (empty), never the registrar's hostnames; custom ones are shown as set.
    expect(presentNameservers([...OPENPROVIDER_NAMESERVERS])).toEqual([]);
    expect(presentNameservers(['ns1.custom.com', 'ns2.custom.com'])).toEqual(['ns1.custom.com', 'ns2.custom.com']);
  });

  it('switch to branded nameservers by configuration only', () => {
    process.env.DEFAULT_NAMESERVERS = 'ns1.zoikodomains.com, ns2.zoikodomains.com, NS3.zoikodomains.com.';
    expect(defaultNameservers()).toEqual(['ns1.zoikodomains.com', 'ns2.zoikodomains.com', 'ns3.zoikodomains.com']);
    // A single name is never enough: fall back to the working set.
    process.env.DEFAULT_NAMESERVERS = 'ns1.zoikodomains.com';
    expect(defaultNameservers()).toEqual(OPENPROVIDER_NAMESERVERS);
  });
});

describe('brandedDefaultNameservers', () => {
  const saved = process.env.DEFAULT_NAMESERVERS;
  afterEach(() => {
    if (saved === undefined) delete process.env.DEFAULT_NAMESERVERS;
    else process.env.DEFAULT_NAMESERVERS = saved;
  });

  it('shows Zoiko names when they are the configured default', () => {
    process.env.DEFAULT_NAMESERVERS = 'ns1.zoikodomains.com,ns2.zoikodomains.com';
    expect(brandedDefaultNameservers()).toEqual(['ns1.zoikodomains.com', 'ns2.zoikodomains.com']);
  });

  it('never reveals the registrar nameservers', () => {
    delete process.env.DEFAULT_NAMESERVERS;
    expect(brandedDefaultNameservers()).toEqual([]);
    process.env.DEFAULT_NAMESERVERS = 'ns1.openprovider.nl,ns2.openprovider.be';
    expect(brandedDefaultNameservers()).toEqual([]);
  });
});
