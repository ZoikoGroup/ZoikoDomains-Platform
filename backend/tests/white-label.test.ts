import { describe, expect, it } from 'vitest';
import { whiteLabel } from '../src/domain/white-label.js';

describe('whiteLabel', () => {
  it('hides upstream provider names from customer text', () => {
    expect(whiteLabel('Openprovider: authorisation code invalid')).toBe('Zoiko Domains: authorisation code invalid');
    expect(whiteLabel('uses ns1.openprovider.nl, ns2.openprovider.be, ns3.openprovider.eu now')).toBe('uses Zoiko DNS nameservers now');
    expect(whiteLabel('SOGo calendar via mailcow')).toBe('Zoiko Domains calendar via Zoiko Domains');
    expect(whiteLabel(null)).toBeNull();
  });
});

describe('white label: provider help links', () => {
  it('drops provider knowledge-base links instead of mangling them', async () => {
    const { whiteLabel } = await import('../src/domain/white-label.js');
    const out = whiteLabel('An error has occurred. For more information please check https://openprovider.help/books/quick-start/page/whoops');
    expect(out).toBe('An error has occurred.');
  });
});
