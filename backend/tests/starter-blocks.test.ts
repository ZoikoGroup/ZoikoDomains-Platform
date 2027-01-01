import { contrastRatio, isStarterConfirmableKind, parseStarterPills, parseStarterReviews, parseStarterStats, readableOn, serializeStarterPills, serializeStarterReviews, serializeStarterStats, StarterPageContentSchema, starterEditClearsSample, starterSampleBlocks, type AuthUser } from '@zoiko/shared';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { ForwardingService } from '../src/services/forwarding-service.js';
import { StarterPageGenerator, type WebsiteAiLimits } from '../src/services/starter-page-generator.js';
import { renderStarterPageHtml } from '../src/services/starter-page-renderer.js';
import { StarterPageService } from '../src/services/starter-page-service.js';
import type { AiTextProvider, AiTextRequest, AiTextResult } from '../src/services/website-ai-provider.js';
import { MemoryStore } from '../src/store/memory.js';

const good = {
  headline: 'Gentle grooming for happy dogs',
  tagline: 'Calm, careful and kind.',
  description: 'We groom dogs and cats with patience, using gentle products and plenty of treats along the way.',
  ctaLabel: 'Ask about a booking',
  accentColor: '#9a3412',
  sections: [
    { title: 'Bath and brush', body: 'A warm bath, gentle shampoo and a full brush out.', icon: 'heart' },
    { title: 'Nail care', body: 'A tidy trim for comfortable paws.', icon: 'star' },
    { title: 'Good to know', body: 'Ask us about any special care your pet needs.', icon: 'check' },
  ],
};
const reply = (o: Record<string, unknown> = {}): AiTextResult => ({ text: JSON.stringify({ ...good, ...o }), inputTokens: 100, outputTokens: 200 });

const LIMITS: WebsiteAiLimits = { dailyLimit: 50, monthlyCapUsd: 25, priceInPerMtokUsd: 0.15, priceOutPerMtokUsd: 0.6, maxConcurrent: 8 };


const base = { category: 'business' as const, siteTitle: 'Paws and Polish', description: 'A dog grooming salon', colorPreference: '' };

async function createCustomer(app: ReturnType<typeof buildApp>, email: string) {
  const signup = await app.inject({
    method: 'POST', url: '/v1/auth/signup',
    payload: {
      account: { firstName: 'F', lastName: 'U', email, password: 'StrongPassword1!' },
      profile: {
        accountType: 'personal', country: 'US', phoneCountryCode: 'US', phoneDialCode: '+1', phoneNumber: '4155551234',
        addressLine1: '100 Market St', city: 'San Francisco', stateRegion: 'CA', postalCode: '94105', acceptedTerms: true,
      },
    },
  });
  const { devPreviewCode } = signup.json() as { devPreviewCode: string };
  const verify = await app.inject({ method: 'POST', url: '/v1/auth/signup/verify-otp', payload: { email, code: devPreviewCode } });
  const setCookie = verify.headers['set-cookie'];
  const cookie = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(';')[0]!;
  await app.inject({ method: 'POST', url: '/v1/auth/signup/complete', headers: { cookie }, payload: { twoFactorEnabled: false } });
}

async function harness(provider: AiTextProvider | null) {
  const store = new MemoryStore();
  await store.ensureAccount({ accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST' });
  const registrar = new FakeRegistrarAdapter();
  const dns = new DomainDnsService(store, registrar, undefined, { forwardingIpv4: '203.0.113.10' });
  const domains = new DomainService(store, registrar);
  const forwarding = new ForwardingService(store, dns, { forwardingIpv4: '203.0.113.10', appUrl: 'https://app.zoiko.test' });
  const pages = new StarterPageService(store, forwarding);
  const app = buildApp(domains, new AuthService(store, { exposeDevPreviewOtp: true }), { domainDnsService: dns, store, registrar, forwardingService: forwarding });
  const generator = new StarterPageGenerator(store, pages, provider, LIMITS, {});
  let n = 0;
  const owner = async () => {
    const email = `intake${++n}@example.com`;
    const domain = `grooming-${n}.com`;
    await createCustomer(app, email);
    const u = (await store.findUserByEmail(email))!;
    const actor = { userId: u.userId, tenantId: u.tenantId, email, displayName: 'Owner' } as AuthUser;
    const { operation } = await domains.register({
      tenantId: u.tenantId, idempotencyKey: `seed:${domain}`, domainName: domain, years: 1, expectedPriceMinor: 1299, currency: 'USD',
    });
    return { actor, domainId: operation.domainId! };
  };
  return { generator, pages, owner };
}

function recorder(result: AiTextResult | null = reply()) {
  const seen: AiTextRequest[] = [];
  const provider: AiTextProvider = async (req) => {
    seen.push(req);
    return result;
  };
  return { provider, seen };
}


const page = (over: Record<string, unknown> = {}) =>
  StarterPageContentSchema.parse({
    category: 'business', siteTitle: 'Fresh Bakes', headline: 'Welcome', tagline: 'Baked every morning', ctaLabel: 'Book now',
    sections: [{ title: 'Sourdough', body: 'Slow and tasty.', icon: 'star' }], ...over,
  });
const block = (kind: string, body: string, over: Record<string, unknown> = {}) => ({ kind, title: 'Heading', body, icon: 'star', ...over });
const html = (c: ReturnType<typeof page>) => renderStarterPageHtml(c, 'fresh-bakes.com', { year: 2030 });

describe('reading the lines of a block', () => {
  it('reads stats, skips lines that do not fit, and stops at four', () => {
    const body = '15+|Years\nno separator\n|nothing\nThisValueIsTooLong1|x\n500+|Customers\n4.9|Rating\n10|Awards\n99|Extra';
    expect(parseStarterStats(body).map((s) => s.value)).toEqual(['15+', '500+', '4.9', '10']);
  });
  it('reads prices and the recommended one', () => {
    expect(parseStarterPills('*Standard|$40\nExtended | $65\nbroken')).toEqual([
      { label: 'Standard', price: '$40', recommended: true },
      { label: 'Extended', price: '$65', recommended: false },
    ]);
  });
  it('reads up to three reviews and a rating between 1 and 5', () => {
    const r = parseStarterReviews('Great|Ann|5\nGood|Bob|9\nFine|Cy\nExtra|Di|4');
    expect(r).toEqual([
      { quote: 'Great', name: 'Ann', rating: 5 },
      { quote: 'Good', name: 'Bob', rating: null },
      { quote: 'Fine', name: 'Cy', rating: null },
    ]);
  });
});

describe('sample content rules', () => {
  it('finds sample blocks wherever they are, and says which can be confirmed', () => {
    const found = starterSampleBlocks([
      block('stats', '1|a', { sample: true }),
      block('container', '', { children: [block('reviews', 'q|n|5', { sample: true, title: 'Reviews' })] }),
      block('text', 'plain'),
    ]);
    expect(found.map((f) => [f.path, f.kind, f.confirmable])).toEqual([[[0], 'stats', true], [[1, 0], 'reviews', false]]);
    expect(isStarterConfirmableKind('price_pills')).toBe(true);
    expect(isStarterConfirmableKind('reviews')).toBe(false);
  });
  it('treats any edit of stats or prices as the customer\'s own', () => {
    expect(starterEditClearsSample('stats', { title: 'T', body: '1|a' }, { title: 'T', body: '2|a' })).toBe(true);
    expect(starterEditClearsSample('price_pills', { title: 'T', body: 'a|$1' }, { title: 'New', body: 'a|$1' })).toBe(true);
    expect(starterEditClearsSample('stats', { title: 'T', body: '1|a' }, { title: 'T', body: '1|a' })).toBe(false);
  });
  it('only treats reviews as the customer\'s own when every review has been replaced', () => {
    const before = { title: 'R', body: 'Great|Ann|5\nGood|Bob|4' };
    expect(starterEditClearsSample('reviews', before, { title: 'R', body: 'Great!|Ann|5\nGood|Bob|4' })).toBe(false); // one changed
    expect(starterEditClearsSample('reviews', before, { title: 'R', body: 'Great|Ann|5\nMine|Me|5' })).toBe(false); // one kept
    expect(starterEditClearsSample('reviews', before, { title: 'R', body: 'Mine|Me|5\nAlso mine|Me|4' })).toBe(true);
    expect(starterEditClearsSample('reviews', before, { title: 'R', body: '' })).toBe(false);
  });
});

describe('the new blocks in a page', () => {
  it('accepts them, a badge and the sample flag, and refuses markup in a badge', () => {
    expect(() => page({ sections: [block('stats', '1|a', { sample: true }), block('card', 'x', { badge: 'Popular' })] })).not.toThrow();
    expect(() => page({ sections: [block('card', 'x', { badge: '<b>Hi</b>' })] })).toThrow();
    expect(() => page({ sections: [block('card', 'x', { badge: 'x'.repeat(21) })] })).toThrow();
  });

  it('draws the stats row', () => {
    const h = html(page({ sections: [block('stats', '15+|Years in business\n500+|Customers')] }));
    expect(h).toContain('class="blk-full blk-stats"');
    expect(h).toContain('<div class="stat-v">15+</div><div class="stat-l">Years in business</div>');
    expect(h.match(/class="stat"/g)).toHaveLength(2);
  });

  it('draws the price list with the recommended one marked', () => {
    const h = html(page({ sections: [block('price_pills', '*Standard|$40\nExtended|$65')] }));
    expect(h).toContain('class="pill pill-rec"');
    expect(h).toContain('Recommended');
    expect(h.match(/class="pill"/g)).toHaveLength(1);
  });

  it('draws reviews with stars a screen reader can read', () => {
    const h = html(page({ sections: [block('reviews', 'Lovely bread|Ann P.|4')] }));
    expect(h).toContain('aria-label="4 out of 5"');
    expect(h).toContain('&ldquo;Lovely bread&rdquo;');
    expect(h).toContain('Ann P.');
  });

  it('escapes what the customer typed', () => {
    const h = html(page({ sections: [block('reviews', 'Great & <i>good</i>|"Bob" & Co|5', { title: 'Tom & Jerry' })] }));
    expect(h).toContain('Great &amp; &lt;i&gt;good&lt;/i&gt;');
    expect(h).toContain('&quot;Bob&quot; &amp; Co');
    expect(h).toContain('Tom &amp; Jerry');
  });

  it('draws nothing for a block with no usable lines', () => {
    const h = html(page({ sections: [block('stats', 'just words'), block('reviews', '')] }));
    expect(h).not.toContain('class="blk-full blk-stats"');
    expect(h).not.toContain('class="blk-full blk-reviews"');
  });

  it('puts a small tag on a card and not on a block that is not a card', () => {
    const h = html(page({ sections: [block('card', 'Fresh', { badge: 'Popular' }), block('text', 'Words', { badge: 'Nope' })] }));
    expect(h).toContain('<span class="badge">Popular</span>');
    expect(h).not.toContain('>Nope<');
  });

  it('adds its styles only to pages that use these blocks', () => {
    expect(html(page({ sections: [block('stats', '1|a')] }))).toContain('.stat-row{');
    const plain = html(page());
    expect(plain).not.toContain('.stat-row{');
    expect(plain).not.toContain('.badge{');
  });
});

describe('the model and sample blocks', () => {
  it('marks a stats block the model wrote as sample, and tells it about the block', async () => {
    const { provider, seen } = recorder(reply({ sections: [...good.sections, { title: 'Our numbers', body: '15+|Years in business', icon: 'trending', kind: 'stats' }] }));
    const h = await harness(provider);
    const { actor, domainId } = await h.owner();
    const res = await h.generator.generate(actor, domainId, base);
    const stats = res.page.draft.sections.find((s) => s.kind === 'stats')!;
    expect(stats.sample).toBe(true);
    // The page's own recipe adds reviews (and sometimes a price list), also as samples; the model's stats block is not doubled.
    expect(res.page.draft.sections.filter((s) => s.kind === 'stats')).toHaveLength(1);
    const sampleKinds = res.page.draft.sections.filter((s) => s.sample).map((s) => s.kind);
    expect(sampleKinds).toContain('stats');
    expect(sampleKinds).not.toContain('reviews'); // no reviews unless the model or the customer supplies them
    expect(seen[0]!.system).toContain('"stats"');
    expect(seen[0]!.system).toContain('"reviews"');
  });

  it('keeps a confirmed block confirmed through an edit that does not touch it, and keeps a card tag', async () => {
    const h = await harness(recorder().provider);
    const { actor, domainId } = await h.owner();
    const first = await h.generator.generate(actor, domainId, base);
    await h.pages.saveDraft(actor, domainId, {
      ...first.page.draft,
      sections: [...first.page.draft.sections.map((s) => (s.title === 'Bath and brush' ? { ...s, badge: 'Popular' } : s)), block('stats', '15+|Years', { title: 'Numbers' })],
    });
    const edit = await h.generator.generate(actor, domainId, { ...base, instruction: 'make the tagline friendlier' });
    expect(edit.page.draft.sections.find((x) => x.title === 'Bath and brush')!.badge).toBe('Popular');
    expect(edit.page.draft.sections.find((s) => s.title === 'Numbers')!.sample).toBeUndefined();
  });
});

describe('writing rows back as lines', () => {
  it('round-trips stats, prices and reviews through the readers the page uses', () => {
    const stats = [{ value: '15+', label: 'Years' }, { value: '2k', label: 'Customers' }];
    expect(parseStarterStats(serializeStarterStats(stats))).toEqual(stats);
    const pills = [{ label: 'Trim', price: '$30', recommended: false }, { label: 'Colour', price: '$80', recommended: true }];
    expect(parseStarterPills(serializeStarterPills(pills))).toEqual(pills);
    const reviews = [{ quote: 'Lovely', name: 'Ann', rating: 5 }, { quote: 'Fine', name: 'Bob', rating: null }];
    expect(parseStarterReviews(serializeStarterReviews(reviews))).toEqual(reviews);
  });

  it('never lets typed text split or break a line', () => {
    expect(serializeStarterStats([{ value: '1|2', label: 'a\nb|c' }])).toBe('1 2|a b c');
    expect(parseStarterStats(serializeStarterStats([{ value: '1|2', label: 'a\nb|c' }]))).toHaveLength(1);
    expect(serializeStarterReviews([{ quote: 'x|y\nz', name: 'n', rating: 5 }]).split('\n')).toHaveLength(1);
  });

  it('marks only one price as recommended, and keeps within the limits', () => {
    const body = serializeStarterPills([
      { label: 'A', price: '1', recommended: true },
      { label: 'B', price: '2', recommended: true },
    ]);
    expect(body.split('\n').filter((l) => l.startsWith('*'))).toHaveLength(1);
    expect(serializeStarterStats(Array.from({ length: 9 }, (_, i) => ({ value: String(i), label: 'x' }))).split('\n')).toHaveLength(4);
    expect(serializeStarterReviews(Array.from({ length: 9 }, () => ({ quote: 'q', name: 'n', rating: 5 }))).split('\n')).toHaveLength(3);
    expect(serializeStarterPills(Array.from({ length: 20 }, () => ({ label: 'l', price: 'p', recommended: false }))).split('\n')).toHaveLength(8);
  });

  it('drops a row that has been emptied, and keeps a half-typed one', () => {
    expect(serializeStarterStats([{ value: '', label: '' }, { value: '5', label: '' }])).toBe('5|');
    expect(serializeStarterReviews([{ quote: '', name: 'x', rating: 5 }])).toBe('');
  });

  it('picks black or white text that reads on any colour', () => {
    let seed = 11;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    for (let i = 0; i < 500; i++) {
      const c = `#${[0, 0, 0].map(() => Math.floor(rnd() * 256).toString(16).padStart(2, '0')).join('')}`;
      expect(contrastRatio(readableOn(c), c), c).toBeGreaterThanOrEqual(4.5);
    }
  });
});
