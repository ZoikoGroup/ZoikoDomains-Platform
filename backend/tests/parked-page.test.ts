import { describe, expect, it } from 'vitest';
import { parkedAsset, parkedFormAction, parkedPageHtml } from '../src/parked-page.js';

const html = parkedPageHtml('zoikoenterprises.com', 'https://app.zoiko.test/');

describe('the parked page', () => {
  it('shows the design: domain, status lines, owner and visitor sides, footer', () => {
    for (const text of [
      'Parked domain', 'zoikoenterprises.com', 'This domain is registered', 'through Zoiko Domains.', 'A website has not been connected yet.',
      'Domain owner', 'Put your domain to work.', 'Manage my domain', 'This page never asks for your password.',
      'Website', 'Business email', 'Forwarding', 'Visitor', 'Find your own', 'perfect domain.', 'Search',
      'Contact the owner of this domain', 'Domain parking by Zoiko Domains', 'Report abuse', 'Visit Zoiko Domains',
    ]) expect(html).toContain(text);
    expect(html).toContain('<title>zoikoenterprises.com - registered with Zoiko Domains</title>');
  });

  it('points every link at the app and searches with a plain form', () => {
    expect(html).toContain('href="https://app.zoiko.test/domains"');
    expect(html).toContain('action="https://app.zoiko.test/domains/search" method="get"');
    expect(html).toContain('name="q"');
    expect(html).toContain('href="https://app.zoiko.test/support"');
    expect(html).toContain('href="https://app.zoiko.test/abuse"');
    expect(html).toContain('/contact?domain=zoikoenterprises.com');
  });

  it('needs no scripts and no other website for its font or picture', () => {
    expect(html).not.toContain('<script');
    expect(html).not.toMatch(/onclick|onload|javascript:/i);
    expect(html).toContain('/_zoiko/parked/manrope.woff2');
    expect(html).toContain('/_zoiko/parked/logo.png');
    expect(html).not.toMatch(/src="https?:|url\(https?:/);
  });

  it('escapes the domain name', () => {
    const bad = parkedPageHtml('<img src=x onerror=alert(1)>.com', 'https://app.zoiko.test');
    expect(bad).not.toContain('<img src=x');
    expect(bad).toContain('&lt;img src=x');
  });

  it('allows the search form to go to the app only', () => {
    expect(parkedFormAction('https://app.zoiko.test/some/path')).toBe('https://app.zoiko.test');
    expect(parkedFormAction('not a url')).toBe("'none'");
  });

  it('serves only its own two files', async () => {
    const font = await parkedAsset('manrope.woff2');
    expect(font?.type).toBe('font/woff2');
    expect(font?.body.subarray(0, 4).toString()).toBe('wOF2');
    const logo = await parkedAsset('logo.png');
    expect(logo?.type).toBe('image/png');
    expect(logo?.body.subarray(1, 4).toString()).toBe('PNG');
    for (const name of ['../parked-page.ts', 'manrope-latin.woff2', '..%2f..%2fpackage.json', '__proto__', 'constructor', '']) {
      expect(await parkedAsset(name)).toBeNull();
    }
  });
});
