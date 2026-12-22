import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AuthUser, StarterPageContent } from '@zoiko/shared';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { buildForwardingApp } from '../src/forwarding-app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { ForwardingService } from '../src/services/forwarding-service.js';
import { renderStarterPageHtml } from '../src/services/starter-page-renderer.js';
import { StarterPageGenerator } from '../src/services/starter-page-generator.js';
import { makePublishedSiteProvider, StarterPageService } from '../src/services/starter-page-service.js';
import { MemoryStore } from '../src/store/memory.js';

/**
 * Load checks. They run in-process (the real servers, a real network socket, an in-memory store), so
 * they show whether the code holds up and how many database lookups a crowd causes; they do not measure
 * the production machine or its database. The time limits are loose on purpose, so a slow laptop or CI
 * runner does not fail them; they catch something being badly wrong, not small changes.
 */

const IP = '203.0.113.10';
const render = (c: StarterPageContent, name: string) => renderStarterPageHtml(c, name, { year: 2026 });
const content = { category: 'business', siteTitle: 'Fresh Bakes', headline: 'Fresh bread', ctaLabel: 'Order' };

async function harness() {
  const store = new MemoryStore();
  await store.ensureAccount({ accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST' });
  const registrar = new FakeRegistrarAdapter();
  const dns = new DomainDnsService(store, registrar, undefined, { forwardingIpv4: IP });
  const domains = new DomainService(store, registrar);
  const forwarding = new ForwardingService(store, dns, { forwardingIpv4: IP, appUrl: 'https://app.zoiko.test', publishedSite: makePublishedSiteProvider(store, render) });
  const pages = new StarterPageService(store, forwarding);
  const app = buildApp(domains, new AuthService(store, { exposeDevPreviewOtp: true }), { domainDnsService: dns, store, registrar, forwardingService: forwarding, starterPageService: pages });
  // Raise the per-IP rate limit in this load harness so single-IP socket bursts test caching, not throttling.
  const web = buildForwardingApp(forwarding, { rateLimit: { max: 100_000, windowMs: 60_000 } });
  const owner = async (email: string) => {
    // The first customer signs up through the app; the rest are created directly, because signing up
    // is rate-limited per address, which is not what these tests measure.
    const u = (await store.findUserByEmail(email)) ?? (await store.createUser({
      tenantId: `t-${email}`, customerId: `c-${email}`, email, passwordHash: 'x', displayName: 'U', firstName: 'U', lastName: 'U',
    } as Parameters<MemoryStore['createUser']>[0]));
    return { actor: { userId: u.userId, tenantId: u.tenantId, email, displayName: 'Owner' } as AuthUser, tenantId: u.tenantId };
  };
  return { store, domains, forwarding, pages, app, web, owner };
}

const percentile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;

describe('public server under load', () => {
  const open: Array<() => Promise<unknown>> = [];
  afterAll(async () => { for (const close of open) await close(); });

  it('shares one lookup when a crowd arrives for the same cold site', async () => {
    const h = await harness();
    const { actor } = await h.owner('crowd@example.com');
    const { operation } = await h.domains.register({ tenantId: actor.tenantId, idempotencyKey: 'seed:crowd.com', domainName: 'crowd.com', years: 1, expectedPriceMinor: 1299, currency: 'USD' });
    await h.pages.saveDraft(actor, operation.domainId!, content);
    await h.pages.publish(actor, operation.domainId!, { acceptRules: true });
    h.forwarding.clearCache();

    const lookups = vi.spyOn(h.store, 'findDomainByName');
    const replies = await Promise.all(Array.from({ length: 400 }, () => h.web.inject({ method: 'GET', url: '/', headers: { host: 'crowd.com' } })));
    expect(replies.every((r) => r.statusCode === 200)).toBe(true);
    expect(lookups).toHaveBeenCalledTimes(1); // 400 visitors, one database lookup
    h.forwarding.clearCache();
    lookups.mockClear();
    await Promise.all(Array.from({ length: 50 }, () => h.web.inject({ method: 'GET', url: '/_zoiko/tls-check?domain=crowd.com' })));
    expect(lookups).toHaveBeenCalledTimes(1); // certificate checks share it too
  });

  it('serves 200 sites to 100 visitors at once over a real socket, with every request answered and few lookups', async () => {
    const h = await harness();
    const { actor } = await h.owner('many@example.com');
    const names: string[] = [];
    for (let i = 0; i < 200; i++) {
      const name = `load-${i}.com`;
      const { operation } = await h.domains.register({ tenantId: actor.tenantId, idempotencyKey: `seed:${name}`, domainName: name, years: 1, expectedPriceMinor: 1299, currency: 'USD' });
      const id = operation.domainId!;
      await h.store.saveStarterDraft(actor.tenantId, id, { ...content, tagline: '', description: '', contactEmail: null, ctaUrl: '#contact', themePreset: 'teal', accentColor: '#0a7c78', sections: [] } as StarterPageContent);
      await h.store.publishStarterPage(actor.tenantId, id);
      names.push(name);
    }
    await h.web.listen({ port: 0, host: '127.0.0.1' });
    open.push(() => h.web.close());
    const port = (h.web.server.address() as AddressInfo).port;
    const agent = new http.Agent({ keepAlive: true, maxSockets: 100 });

    const get = (host: string) =>
      new Promise<{ status: number; ms: number; bytes: number }>((resolve, reject) => {
        const t = performance.now();
        const req = http.request({ host: '127.0.0.1', port, path: '/', headers: { host }, agent }, (res) => {
          let bytes = 0;
          res.on('data', (d: Buffer) => (bytes += d.length));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, ms: performance.now() - t, bytes }));
        });
        req.on('error', reject);
        req.end();
      });

    const lookups = vi.spyOn(h.store, 'findDomainByName');
    const pageReads = vi.spyOn(h.store, 'getStarterPage');
    const TOTAL = 4000;
    const CONCURRENCY = 100;
    let next = 0;
    const times: number[] = [];
    const statuses = new Map<number, number>();
    const started = performance.now();
    await Promise.all(
      Array.from({ length: CONCURRENCY }, async () => {
        while (next < TOTAL) {
          const i = next++;
          const host = i % 5 === 0 ? `www.${names[i % names.length]}` : names[i % names.length]!;
          const r = await get(host);
          times.push(r.ms);
          statuses.set(r.status, (statuses.get(r.status) ?? 0) + 1);
          expect(r.bytes).toBeGreaterThan(1000);
        }
      }),
    );
    const seconds = (performance.now() - started) / 1000;
    agent.destroy();

    times.sort((a, b) => a - b);
    const p50 = percentile(times, 50), p95 = percentile(times, 95), p99 = percentile(times, 99);
    console.log(`public server: ${TOTAL} requests, ${CONCURRENCY} at once, ${(TOTAL / seconds).toFixed(0)} req/s, p50 ${p50.toFixed(1)}ms p95 ${p95.toFixed(1)}ms p99 ${p99.toFixed(1)}ms; ${lookups.mock.calls.length} domain lookups, ${pageReads.mock.calls.length} page reads`);

    expect([...statuses.keys()]).toEqual([200]); // nothing failed, nothing dropped
    expect(times).toHaveLength(TOTAL);
    expect(p95).toBeLessThan(1500);
    // 200 sites x (bare + www) = 400 hosts. Without sharing and the cache this would be 4000 lookups.
    expect(lookups.mock.calls.length).toBeLessThanOrEqual(400);
    expect(pageReads.mock.calls.length).toBeLessThanOrEqual(400);
  }, 120_000);
});

describe('website drafting under load', () => {
  it('copes with 450 requests at once from 30 customers: no failures, limits held, provider never overloaded', async () => {
    const h = await harness();
    let running = 0;
    let peak = 0;
    let calls = 0;
    const provider = async () => {
      calls++;
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 15));
      running--;
      return {
        text: JSON.stringify({
          headline: 'Fresh bread, baked daily', tagline: 'Small batches.', description: 'We bake sourdough and pastries every morning using local flour.',
          ctaLabel: 'Order today',
          sections: [
            { title: 'Bread', body: 'Slow-fermented sourdough.', icon: 'heart' },
            { title: 'Hours', body: 'Open every morning.', icon: 'clock' },
            { title: 'Find us', body: 'On the high street.', icon: 'map' },
          ],
        }),
        inputTokens: 300, outputTokens: 250,
      };
    };
    const DAILY = 10;
    const generator = new StarterPageGenerator(h.store, h.pages, provider, { dailyLimit: DAILY, monthlyCapUsd: 25, priceInPerMtokUsd: 0.15, priceOutPerMtokUsd: 0.6, maxConcurrent: 8 });

    const customers: Array<{ actor: AuthUser; domainId: string }> = [];
    for (let i = 0; i < 30; i++) {
      const { actor } = await h.owner(`load-${i}@example.com`);
      const { operation } = await h.domains.register({ tenantId: actor.tenantId, idempotencyKey: `seed:draft-${i}.com`, domainName: `draft-${i}.com`, years: 1, expectedPriceMinor: 1299, currency: 'USD' });
      customers.push({ actor, domainId: operation.domainId! });
    }

    const input = { category: 'business' as const, siteTitle: 'Fresh Bakes', description: 'A bakery in Leeds', colorPreference: '', instruction: '' };
    const started = performance.now();
    const results = await Promise.allSettled(customers.flatMap((c) => Array.from({ length: 15 }, () => generator.generate(c.actor, c.domainId, input))));
    const seconds = (performance.now() - started) / 1000;

    const ok = results.filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof generator.generate>>> => r.status === 'fulfilled');
    const refused = results.filter((r) => r.status === 'rejected');
    const ai = ok.filter((r) => r.value.source === 'ai').length;
    const template = ok.filter((r) => r.value.source === 'template').length;
    console.log(`drafting: ${results.length} requests in ${seconds.toFixed(1)}s: ${ai} written by the AI, ${template} template text, ${refused.length} over the daily limit; provider peak ${peak} at once, ${calls} calls`);

    expect(results).toHaveLength(450);
    expect(refused.every((r) => (r as PromiseRejectedResult).reason?.code === 'AI_DAILY_LIMIT')).toBe(true); // the only failure is the limit
    expect(peak).toBeLessThanOrEqual(8);
    expect(calls).toBeLessThanOrEqual(30 * DAILY);
    expect(ai + template + refused.length).toBe(450);
    for (const c of customers) {
      expect(await h.store.getWebsiteAiUsed(c.actor.tenantId, new Date().toISOString().slice(0, 10))).toBeLessThanOrEqual(DAILY);
      expect(await h.pages.get(c.actor.tenantId, c.domainId)).not.toBeNull(); // everyone ended up with a draft
    }
  }, 120_000);
});
