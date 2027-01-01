import { removeStarterSampleBlocks, StarterPageContentSchema, starterSampleBlocks, type AuthUser, type StarterPageSection } from '@zoiko/shared';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { ForwardingService } from '../src/services/forwarding-service.js';
import { StarterPageGenerator, type WebsiteAiLimits } from '../src/services/starter-page-generator.js';
import { applyRecipe, DEFAULT_RECIPE_EXTRAS, parseRecipeExtras, RECIPES } from '../src/services/starter-recipes.js';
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


const card = (title: string, over: Partial<StarterPageSection> = {}): StarterPageSection => ({ title, body: 'Text', icon: 'star', ...over });
const kinds = (list: StarterPageSection[]) => list.map((s) => s.kind ?? 'card');

describe('reading the model\'s wording for the extra blocks', () => {
  it('keeps good wording', () => {
    const e = parseRecipeExtras({
      stats: [{ value: '12 yrs', label: 'In business' }, { value: '300+', label: 'Customers' }, { value: '4.8', label: 'Rating' }],
      prices: [{ label: 'Trim', price: '$30' }, { label: 'Colour', price: '$80' }],
      reviews: [{ quote: 'Lovely work.', name: 'Customer name', rating: 4 }, { quote: 'Would return.', name: 'Customer name', rating: 5 }],
      band: { title: 'Come and see us', body: 'We would love to meet you.', button: 'Say hello' },
    });
    expect(e.stats[0]).toEqual({ value: '12 yrs', label: 'In business' });
    expect(e.prices).toHaveLength(2);
    expect(e.reviews[0]!.rating).toBe(4);
    expect(e.band.button).toBe('Say hello');
  });

  it('replaces anything unusable with the safe defaults', () => {
    for (const raw of [undefined, null, 'text', 42, [], {}, { stats: 'x', prices: {}, reviews: [null, 3], band: [] }]) {
      expect(parseRecipeExtras(raw)).toEqual(DEFAULT_RECIPE_EXTRAS);
    }
  });

  it('refuses markup, web addresses and the line separator inside an item', () => {
    const e = parseRecipeExtras({
      stats: [{ value: '1', label: 'a|b' }, { value: '2', label: '<b>x</b>' }, { value: '3', label: 'see https://x.test' }, { value: '4', label: 'fine' }],
      reviews: [{ quote: 'ok', name: 'n' }, { quote: 'two', name: 'm', rating: 9 }],
    });
    expect(e.stats).toEqual(DEFAULT_RECIPE_EXTRAS.stats); // only one usable figure: the whole row is replaced
    expect(e.reviews.map((r) => r.rating)).toEqual([5, 5]); // a bad rating becomes 5, not an error
  });

  it('replaces a row that would be too thin, and an incomplete band', () => {
    expect(parseRecipeExtras({ stats: [{ value: '1', label: 'a' }, { value: '2', label: 'b' }] }).stats).toEqual(DEFAULT_RECIPE_EXTRAS.stats);
    expect(parseRecipeExtras({ band: { title: 'Only a title' } }).band).toEqual(DEFAULT_RECIPE_EXTRAS.band);
  });

  it('cuts over-long items instead of keeping them', () => {
    const e = parseRecipeExtras({ stats: [{ value: 'x'.repeat(13), label: 'a' }, { value: '1', label: 'b' }, { value: '2', label: 'c' }, { value: '3', label: 'd' }] });
    expect(e.stats.map((s) => s.value)).toEqual(['1', '2', '3']);
  });
});

describe('the blocks each website type gets', () => {
  // Stock samples are never forced in, so these tests give the model's own (non-default) figures, prices and reviews.
  const OWN = { ...DEFAULT_RECIPE_EXTRAS, stats: [...DEFAULT_RECIPE_EXTRAS.stats], prices: [...DEFAULT_RECIPE_EXTRAS.prices], reviews: [...DEFAULT_RECIPE_EXTRAS.reviews] };
  const cards = [card('One'), card('Two'), card('Three')];
  it('business: figures, cards, prices, reviews, then the call-to-action strip', () => {
    expect(kinds(applyRecipe('business', cards, OWN))).toEqual(['stats', 'card', 'card', 'card', 'price_pills', 'reviews', 'booking_band']);
  });
  it('store: cards, prices, reviews, strip', () => {
    expect(kinds(applyRecipe('store', cards, OWN))).toEqual(['card', 'card', 'card', 'price_pills', 'reviews', 'booking_band']);
  });
  it('portfolio: cards and the strip. Blog and coming soon: only the cards', () => {
    expect(kinds(applyRecipe('portfolio', cards, DEFAULT_RECIPE_EXTRAS))).toEqual(['card', 'card', 'card', 'booking_band']);
    expect(kinds(applyRecipe('blog', cards, DEFAULT_RECIPE_EXTRAS))).toEqual(['card', 'card', 'card']);
    expect(kinds(applyRecipe('coming_soon', cards, DEFAULT_RECIPE_EXTRAS))).toEqual(['card', 'card', 'card']);
  });
  it('has a recipe for every launch type, and an unknown type gets only the cards', () => {
    for (const c of ['business', 'store', 'portfolio', 'blog', 'coming_soon']) expect(RECIPES[c], c).toBeTruthy();
    expect(kinds(applyRecipe('unheard-of', cards, DEFAULT_RECIPE_EXTRAS))).toEqual(['card', 'card', 'card']);
  });
  it('marks stats, prices and reviews as sample, and the strip and cards as not', () => {
    const out = applyRecipe('business', cards, OWN);
    expect(out.filter((s) => s.sample).map((s) => s.kind)).toEqual(['stats', 'price_pills', 'reviews']);
    expect(StarterPageContentSchema.safeParse({ category: 'business', siteTitle: 'X', headline: 'H', ctaLabel: 'Go', sections: out }).success).toBe(true);
  });
  it('tags only the first card, and only on business and store pages with more than one card', () => {
    expect(applyRecipe('business', cards, DEFAULT_RECIPE_EXTRAS).filter((s) => s.badge).map((s) => s.title)).toEqual(['One']);
    expect(applyRecipe('store', cards, DEFAULT_RECIPE_EXTRAS).filter((s) => s.badge)).toHaveLength(1);
    expect(applyRecipe('blog', cards, DEFAULT_RECIPE_EXTRAS).filter((s) => s.badge)).toHaveLength(0);
    expect(applyRecipe('business', [card('Solo')], DEFAULT_RECIPE_EXTRAS).filter((s) => s.badge)).toHaveLength(0);
  });
  it('does not add a block the model already wrote, and keeps a tag the model chose', () => {
    const out = applyRecipe('business', [card('One', { badge: 'New' }), card('Figures', { kind: 'stats', body: '1|a' }), card('Two')], DEFAULT_RECIPE_EXTRAS);
    expect(out.filter((s) => s.kind === 'stats')).toHaveLength(1);
    expect(out.find((s) => s.title === 'One')!.badge).toBe('New');
  });
  it('never goes past the page limit', () => {
    const many = Array.from({ length: 22 }, (_, i) => card(`Card ${i}`));
    expect(applyRecipe('business', many, OWN)).toHaveLength(24);
  });
});

describe('removing sample blocks', () => {
  it('removes them everywhere, including inside boxes, and leaves everything else', () => {
    const list = [
      card('Keep'),
      card('Gone', { kind: 'stats', sample: true }),
      card('Box', { kind: 'container', children: [card('Inner gone', { kind: 'reviews', sample: true }), card('Inner keep')] }),
    ];
    const out = removeStarterSampleBlocks(list);
    expect(out.map((s) => s.title)).toEqual(['Keep', 'Box']);
    expect(out[1]!.children!.map((s) => s.title)).toEqual(['Inner keep']);
    expect(starterSampleBlocks(out)).toEqual([]);
    expect(list).toHaveLength(3); // the original is not changed
  });
});

describe('a new page is built with its recipe', () => {
  it('uses the model\'s wording for the extra blocks', async () => {
    const extras = {
      stats: [{ value: '12 yrs', label: 'Grooming dogs' }, { value: '900+', label: 'Happy dogs' }, { value: '4.9', label: 'Rating' }],
      band: { title: 'Book a groom', body: 'We will be in touch soon.', button: 'Ask about a slot' },
    };
    const { provider, seen } = recorder(reply({ extras }));
    const h = await harness(provider);
    const { actor, domainId } = await h.owner();
    const res = await h.generator.generate(actor, domainId, base);
    const sections = res.page.draft.sections;
    // The order depends on the site name; the cards are always there, the closing band is always last.
    expect(kinds(sections).filter((k) => k === 'card')).toHaveLength(3);
    expect(kinds(sections)).toContain('stats');
    expect(kinds(sections).filter((k) => k !== 'divider').at(-1)).toBe('booking_band');
    expect(sections.find((s) => s.kind === 'stats')!.body).toContain('12 yrs|Grooming dogs');
    expect(sections.at(-1)).toMatchObject({ title: 'Book a groom', ctaLabel: 'Ask about a slot' });
    const priced = sections.find((s) => s.kind === 'price_pills');
    if (priced) expect(priced.body).toContain('Standard|$40'); // not supplied: default
    expect(StarterPageContentSchema.safeParse(res.page.draft).success).toBe(true);
    expect(seen[0]!.system).toContain('Also return "extras"');
  });

  it('falls back to safe wording when the model sends none or sends rubbish', async () => {
    for (const extras of [undefined, 'nope', { stats: [{ value: '<b>', label: 'x' }] }]) {
      const h = await harness(recorder(reply({ extras })).provider);
      const { actor, domainId } = await h.owner();
      const res = await h.generator.generate(actor, domainId, base);
      expect(res.source).toBe('ai');
      // Nothing usable from the model: no stock figures, prices or reviews are forced onto the page.
      expect(kinds(res.page.draft.sections)).not.toContain('reviews');
      expect(kinds(res.page.draft.sections)).not.toContain('price_pills');
      expect(kinds(res.page.draft.sections)).toContain('booking_band');
    }
  });

  it('gives blog and coming-soon pages only their cards, and a plain footer for coming soon', async () => {
    for (const category of ['blog', 'coming_soon'] as const) {
      const h = await harness(recorder().provider);
      const { actor, domainId } = await h.owner();
      const res = await h.generator.generate(actor, domainId, { ...base, category });
      expect(kinds(res.page.draft.sections), category).toEqual(['card', 'card', 'card']);
    }
  });

  it('gives the standard text page its recipe too', async () => {
    const h = await harness(null);
    const { actor, domainId } = await h.owner();
    const res = await h.generator.generate(actor, domainId, base);
    expect(res.source).toBe('template');
    expect(kinds(res.page.draft.sections)).toContain('booking_band');
    expect(starterSampleBlocks(res.page.draft.sections).length).toBeGreaterThan(0);
  });

  it('starts business pages with the dark footer and a text-and-picture hero', async () => {
    const h = await harness(recorder().provider);
    const { actor, domainId } = await h.owner();
    const res = await h.generator.generate(actor, domainId, base);
    expect(res.page.draft.chrome?.footer.layout).toBe('dark');
    expect(['split', 'split-left']).toContain(res.page.draft.layout?.hero);
  });

  it('never adds blocks on an edit, and tells the model not to send extras', async () => {
    const { provider, seen } = recorder(reply({ extras: { band: { title: 'x', body: 'y', button: 'z' } } }));
    const h = await harness(provider);
    const { actor, domainId } = await h.owner();
    const first = await h.generator.generate(actor, domainId, base);
    const edit = await h.generator.generate(actor, domainId, { ...base, instruction: 'make the tagline friendlier' });
    expect(kinds(edit.page.draft.sections)).toEqual(kinds(first.page.draft.sections));
    expect(seen.at(-1)!.system).toContain('Never return "design" or "extras" when revising');
  });

  it('leaves an older page without these blocks alone when it is edited', async () => {
    const h = await harness(recorder().provider);
    const { actor, domainId } = await h.owner();
    await h.pages.saveDraft(actor, domainId, StarterPageContentSchema.parse({ category: 'business', siteTitle: 'Old', headline: 'Old page', ctaLabel: 'Go', sections: [card('Old card')] }));
    const edit = await h.generator.generate(actor, domainId, { ...base, instruction: 'make the tagline friendlier' });
    expect(kinds(edit.page.draft.sections)).not.toContain('stats');
    expect(kinds(edit.page.draft.sections)).not.toContain('booking_band');
  });
});

describe('split card rows', () => {
  it('removes a divider that leaves one card alone, and keeps other dividers', async () => {
    const { mergeSplitCardRows } = await import('../src/services/starter-recipes.js');
    const c = (t: string) => ({ title: t, body: '', icon: 'star' }) as never;
    const d = { kind: 'divider', title: 'Divider', body: '', icon: 'star', placement: 'grid' } as never;
    const out = mergeSplitCardRows([c('a'), c('b'), d, c('c')]);
    expect(out.map((s: { title: string }) => s.title)).toEqual(['a', 'b', 'c']);
    const big = mergeSplitCardRows([c('a'), c('b'), c('c'), d, c('d'), c('e'), c('f')]);
    expect(big).toHaveLength(7);
  });
});

describe('headings that suit the site', () => {
  it('uses a person\'s voice for a portfolio and drops a subtitle that repeats the intro', async () => {
    const { applyRecipe, DEFAULT_RECIPE_EXTRAS } = await import('../src/services/starter-recipes.js');
    const { dropRepeatedHeadingText } = await import('../src/services/starter-page-generator.js');
    const out = applyRecipe('portfolio', [{ title: 'Work', body: '', icon: 'star' }] as never, { ...DEFAULT_RECIPE_EXTRAS }, undefined, 'x');
    expect(out.map((s: { title: string }) => s.title).join('|')).not.toMatch(/Our numbers|What customers say|Prices/);
    const list = dropRepeatedHeadingText(
      [{ kind: 'heading', title: 'About Me', body: 'Computer Science student and React developer delivering responsive interfaces' }, { kind: 'heading', title: 'Skills', body: 'What I work with every day' }] as never,
      'I am a Computer Science student and React developer delivering responsive, user-friendly interfaces.',
    ) as Array<{ body: string }>;
    expect(list[0]!.body).toBe('');
    expect(list[1]!.body).toBe('What I work with every day');
  });
});

describe('tidying a generated page', () => {
  it('removes a heading with nothing under it, renames the stock FAQ title, and skips invented prices', async () => {
    const { tidyGeneratedSections } = await import('../src/services/starter-page-generator.js');
    const { applyRecipe, DEFAULT_RECIPE_EXTRAS } = await import('../src/services/starter-recipes.js');
    const out = tidyGeneratedSections(
      [
        { kind: 'heading', title: 'Skills' }, { kind: 'heading', title: 'How I Work' }, { kind: 'card', title: 'A' },
        { kind: 'divider', title: 'Divider' }, { kind: 'heading', title: 'Frequently Asked Questions' }, { kind: 'accordion', title: 'Q' },
      ] as never,
      'Hale & Co Legal',
    ) as Array<{ kind: string; title: string }>;
    expect(out.map((s) => s.title)).toEqual(['How I Work', 'A', 'Divider', 'Questions about Hale & Co Legal', 'Q', 'How can I get in touch?']);
    const page = applyRecipe('business', [{ title: 'One', body: '', icon: 'star' }] as never, DEFAULT_RECIPE_EXTRAS);
    expect(page.some((s) => s.kind === 'price_pills')).toBe(false);
  });
});

describe('invented customers', () => {
  it('drops every testimonial unless the customer gave their own words', async () => {
    const { tidyGeneratedSections } = await import('../src/services/starter-page-generator.js');
    const list = [
      { kind: 'card', title: 'A', body: '' },
      { kind: 'reviews', title: 'Client Feedback', body: 'Great work.|Client A|5\nNice.|Client B|5' },
      { kind: 'quote', title: 'Customer name', body: 'Lovely.' },
      { kind: 'reviews', title: 'Kind words', body: 'Great.|Maria Lopez|5' },
    ] as never;
    expect((tidyGeneratedSections(list, 'X', false) as Array<{ title: string }>).map((s) => s.title)).toEqual(['A']);
    expect(tidyGeneratedSections(list, 'X', true)).toHaveLength(4);
  });
});

describe('FAQ accordions', () => {
  it('splits a FAQ packed into one accordion into one accordion per question', async () => {
    const { splitCombinedAccordions } = await import('../src/services/starter-page-generator.js');
    const one = [{ kind: 'accordion', title: 'How I Work', body: 'What is the process?\nI start with a chat, then build.\n---\nDo you offer support?\nYes, ask me.' }] as never;
    const out = splitCombinedAccordions(one) as Array<{ kind: string; title: string; body: string }>;
    expect(out.map((s) => s.title)).toEqual(['What is the process?', 'Do you offer support?']);
    expect(out[0]!.body).toBe('I start with a chat, then build.');
    const fine = [{ kind: 'accordion', title: 'Do you work remotely?', body: 'Yes, I do.' }] as never;
    expect(splitCombinedAccordions(fine)).toHaveLength(1);
  });
  it('treats durations as claims the customer must give', async () => {
    const { inventedClaims } = await import('../src/services/starter-claims.js');
    expect(inventedClaims('usually 6-8 weeks', 'a web studio')).not.toHaveLength(0);
    expect(inventedClaims('usually 6-8 weeks', 'delivery in 6-8 weeks')).toHaveLength(0);
  });
});

describe('reviews from the model', () => {
  it('are dropped unless the customer gave their own words', async () => {
    const { recipeExtras } = await import('../src/services/starter-page-generator.js');
    const { applyRecipe, DEFAULT_RECIPE_EXTRAS } = await import('../src/services/starter-recipes.js');
    const raw = { reviews: [{ quote: 'Great work overall.', name: 'Sam', rating: 5 }, { quote: 'Would book again.', name: 'Lee', rating: 5 }] };
    const none = applyRecipe('business', [{ title: 'A', body: '', icon: 'star' }] as never, recipeExtras(raw, false), undefined, 'a');
    expect(none.some((s: { kind?: string }) => s.kind === 'reviews')).toBe(false);
    expect(recipeExtras(raw, true).reviews).toHaveLength(2);
    expect(DEFAULT_RECIPE_EXTRAS.reviews).toHaveLength(2);
  });
});
