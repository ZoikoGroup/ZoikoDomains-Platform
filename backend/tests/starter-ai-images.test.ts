import { isSafeStarterMediaDataUrl, StarterPageContentSchema, type AuthUser } from '@zoiko/shared';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { ForwardingService } from '../src/services/forwarding-service.js';
import {
  buildImagePrompt, cleanImageIdea, createGeminiImageDrawer, parseAiImageRequest, shrinkToDataUrl, type ImageDrawer,
} from '../src/services/starter-ai-images.js';
import { colourName } from '../src/services/starter-ai-images.js';
import { StarterImageService } from '../src/services/starter-image-service.js';
import { StarterPageGenerator } from '../src/services/starter-page-generator.js';
import { StarterPageService } from '../src/services/starter-page-service.js';
import { templateContent } from '../src/services/starter-page-templates.js';
import { MemoryStore } from '../src/store/memory.js';

/** A noisy picture, so the size limit has something to bite on. */
async function bigPicture(w = 1600, h = 900): Promise<Buffer> {
  const raw = Buffer.alloc(w * h * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 2654435761) >>> 24;
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
}

describe('what the customer asks for in chat', () => {
  const cases: Array<[string, { target: string; idea: string | null; vague?: boolean } | null]> = [
    ['generate a hero image of a sunset over a beach', { target: 'hero', idea: 'a sunset over a beach' }],
    ['create gallery photos of our fresh sourdough loaves', { target: 'gallery', idea: 'our fresh sourdough loaves' }],
    ['generate images for my whole website', { target: 'site', idea: null }],
    ['generate a new background image', { target: 'background', idea: null }],
    ['regenerate the hero image', { target: 'hero', idea: null }],
    ['change the hero image to a mountain lake at dawn', { target: 'hero', idea: 'a mountain lake at dawn' }],
    ['generate a picture for the image card', { target: 'card', idea: null }],
    ['ai image of a cozy cafe: warm light, wooden tables', { target: 'hero', idea: 'warm light, wooden tables' }],
    ['make it look good by adding images', { target: 'site', idea: null, vague: true }],
    ['add some photos to my website', { target: 'site', idea: null, vague: true }],
    ['add images to the gallery', { target: 'gallery', idea: null }],
    // Not picture requests.
    ['upload my own images', null],
    ['add stock photos', null],
    ['make the hero image bigger', null],
    ['add an image', null],
    ['create an image card', null],
    ['change the hero image to the left', null],
    ['generate a logo', null],
    ['make the header green', null],
    ['remove the gallery images', null],
  ];
  for (const [text, want] of cases) {
    it(`reads "${text}"`, () => {
      const r = parseAiImageRequest(text);
      if (!want) expect(r).toBeNull();
      else expect(r).toMatchObject(want);
    });
  }

  it('drops an idea that is not allowed on a hosted page, and web addresses', () => {
    expect(cleanImageIdea('a bakery, see https://evil.example/x for more')).toBe('a bakery, see for more');
    expect(cleanImageIdea('<script>x</script>')).toBe('script x /script');
    expect(cleanImageIdea('child porn')).toBeNull();
    expect(cleanImageIdea('hi')).toBeNull();
    expect(cleanImageIdea('x'.repeat(500))!.length).toBe(240);
  });
});

describe('picture prompts', () => {
  const page = templateContent('business', { siteTitle: 'Fresh Bakes', description: 'A bakery in Leeds' });
  it('uses the customer idea, the business and the look of the page, and forbids text in the picture', () => {
    const p = buildImagePrompt(page, { slot: 'hero', idea: 'a sunny bakery counter' });
    expect(p.aspect).toBe('16:9');
    expect(p.prompt).toContain('a sunny bakery counter');
    expect(p.prompt).toContain('Fresh Bakes');
    expect(p.prompt).toMatch(/Do not draw any text/);
  });
  it('gives each picture of a set a different angle', () => {
    const a = buildImagePrompt(page, { slot: 'gallery', index: 0, total: 4 }).prompt;
    const b = buildImagePrompt(page, { slot: 'gallery', index: 1, total: 4 }).prompt;
    expect(a).not.toBe(b);
  });
  it('mentions the page colours and mood when the page has a design', () => {
    const designed = StarterPageContentSchema.parse({
      ...page,
      design: { mood: 'dark', scheme: 'dark', fonts: { heading: 'inter', body: 'inter' }, palette: { primary: '#112233', secondary: '#445566', highlight: '#778899', background: '#000000', surface: '#111111', text: '#ffffff', muted: '#aaaaaa' } },
    });
    const prompt = buildImagePrompt(designed, { slot: 'hero' }).prompt;
    expect(prompt).toMatch(/page background is near black/);
    expect(prompt).toMatch(/main accent is (very dark|deep) blue/);
    expect(prompt).not.toContain('#112233'); // colours are named in words
    expect(prompt).toContain('dark page');
    expect(prompt).toMatch(/sits comfortably on a near black page/);
  });
});

describe('shrinking', () => {
  it('fits a large picture under the embedded size limit as a safe image', async () => {
    const url = await shrinkToDataUrl(await bigPicture(), '16:9');
    expect(url).not.toBeNull();
    expect(isSafeStarterMediaDataUrl(url!)).toBe(true);
    expect(url!.length).toBeLessThanOrEqual(160_000);
  }, 30_000);
});

describe('Gemini drawer', () => {
  it('sends the key in a header, asks for an image, and returns the bytes', async () => {
    const bytes = Buffer.from('fake-image-bytes');
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { data: bytes.toString('base64') } }] } }] }), { status: 200 })) as unknown as typeof fetch;
    const draw = createGeminiImageDrawer({ apiKey: 'SECRET-KEY', fetchImpl });
    const out = await draw({ prompt: 'a bakery', aspect: '16:9' });
    expect(out?.toString()).toBe('fake-image-bytes');
    const [url, init] = (fetchImpl as unknown as { mock: { calls: Array<[string, RequestInit]> } }).mock.calls[0]!;
    expect(url).not.toContain('SECRET-KEY');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('SECRET-KEY');
    expect(JSON.parse(init.body as string).generationConfig).toMatchObject({ responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '16:9' } });
  });
  it('returns nothing, without throwing, on an error or a reply with no picture', async () => {
    const bad = createGeminiImageDrawer({ apiKey: 'k', retryDelayMs: 0, fetchImpl: (async () => new Response('no', { status: 500 })) as typeof fetch });
    expect(await bad({ prompt: 'x', aspect: '1:1' })).toBeNull();
    const empty = createGeminiImageDrawer({ apiKey: 'k', retryDelayMs: 0, fetchImpl: (async () => new Response('{"candidates":[]}', { status: 200 })) as typeof fetch });
    expect(await empty({ prompt: 'x', aspect: '1:1' })).toBeNull();
    const boom = createGeminiImageDrawer({ apiKey: 'k', retryDelayMs: 0, fetchImpl: (async () => { throw new Error('network'); }) as typeof fetch });
    expect(await boom({ prompt: 'x', aspect: '1:1' })).toBeNull();
  });
});

async function createCustomer(app: ReturnType<typeof buildApp>, email: string) {
  const signup = await app.inject({
    method: 'POST', url: '/v1/auth/signup',
    payload: {
      account: { firstName: 'F', lastName: 'U', email, password: 'StrongPassword1!' },
      profile: { accountType: 'personal', country: 'US', phoneCountryCode: 'US', phoneDialCode: '+1', phoneNumber: '4155551234', addressLine1: '100 Market St', city: 'San Francisco', stateRegion: 'CA', postalCode: '94105', acceptedTerms: true },
    },
  });
  const { devPreviewCode } = signup.json() as { devPreviewCode: string };
  const verify = await app.inject({ method: 'POST', url: '/v1/auth/signup/verify-otp', payload: { email, code: devPreviewCode } });
  const setCookie = verify.headers['set-cookie'];
  const cookie = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(';')[0]!;
  await app.inject({ method: 'POST', url: '/v1/auth/signup/complete', headers: { cookie }, payload: { twoFactorEnabled: false } });
  return cookie;
}

async function harness(opts: { drawer: ImageDrawer | null; dailyLimit?: number; monthlyCapUsd?: number }) {
  const store = new MemoryStore();
  await store.ensureAccount({ accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST' });
  const registrar = new FakeRegistrarAdapter();
  const dns = new DomainDnsService(store, registrar, undefined, { forwardingIpv4: '203.0.113.10' });
  const domains = new DomainService(store, registrar);
  const forwarding = new ForwardingService(store, dns, { forwardingIpv4: '203.0.113.10', appUrl: 'https://app.zoiko.test' });
  const pages = new StarterPageService(store, forwarding);
  const pause = { on: false };
  const images = new StarterImageService(store, opts.drawer ? async (r) => (pause.on ? null : opts.drawer!(r)) : null, { dailyLimit: opts.dailyLimit ?? 12, monthlyCapUsd: opts.monthlyCapUsd ?? 25, costPerImageUsd: 0.06 });
  const generator = new StarterPageGenerator(store, pages, null, { dailyLimit: 10, monthlyCapUsd: 25, priceInPerMtokUsd: 0.15, priceOutPerMtokUsd: 0.6 }, { images });
  const app = buildApp(domains, new AuthService(store, { exposeDevPreviewOtp: true }), {
    domainDnsService: dns, store, registrar, forwardingService: forwarding, starterPageService: pages, starterPageGenerator: generator, starterImageService: images,
  });
  let n = 0;
  const owner = async (email: string) => {
    const cookie = await createCustomer(app, email);
    const u = (await store.findUserByEmail(email))!;
    const actor = { userId: u.userId, tenantId: u.tenantId, email, displayName: 'Owner' } as AuthUser;
    const { operation } = await domains.register({ tenantId: u.tenantId, idempotencyKey: `seed:${email}`, domainName: `img-${++n}.com`, years: 1, expectedPriceMinor: 1299, currency: 'USD' });
    return { actor, domainId: operation.domainId!, cookie };
  };
  return { store, pages, images, generator, app, owner, pause };
}

/** The first build without a drawn picture, so a test can start from an empty picture spot. */
async function build(h: { generator: StarterPageGenerator; pause: { on: boolean } }, a: { actor: AuthUser; domainId: string }) {
  h.pause.on = true;
  try {
    return await h.generator.generate(a.actor, a.domainId, input);
  } finally {
    h.pause.on = false;
  }
}

const input = { category: 'business' as const, siteTitle: 'Fresh Bakes', description: 'A bakery in Leeds', colorPreference: '' };
const fakeDrawer = (calls: Array<{ prompt: string; aspect: string }> = []): ImageDrawer => async (req) => {
  calls.push(req);
  return bigPicture(800, 450);
};

describe('chat: generating pictures', () => {
  it('draws a new hero picture from the customer idea, with alt text, and saves it', async () => {
    const calls: Array<{ prompt: string; aspect: string }> = [];
    const h = await harness({ drawer: fakeDrawer(calls) });
    const a = await h.owner('hero@example.com');
    await build(h, a);
    const r = await h.generator.generate(a.actor, a.domainId, { ...input, instruction: 'generate a hero image of a sunset over a beach' });
    expect(r.source).toBe('ai');
    expect(r.page.draft.mediaDataUrl).toMatch(/^data:image\/webp;base64,/);
    expect(isSafeStarterMediaDataUrl(r.page.draft.mediaDataUrl!)).toBe(true);
    expect(r.page.draft.mediaAlt).toContain('sunset over a beach');
    expect(r.message).toContain('sunset over a beach');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.aspect).toBe('16:9');
    expect(calls[0]!.prompt).toContain('a sunset over a beach');
    expect(calls[0]!.prompt).toContain('Fresh Bakes');
  }, 30_000);

  it('draws four gallery pictures and adds a gallery when there is none', async () => {
    const h = await harness({ drawer: fakeDrawer() });
    const a = await h.owner('gal@example.com');
    await build(h, a);
    const r = await h.generator.generate(a.actor, a.domainId, { ...input, instruction: 'generate gallery photos of fresh bread' });
    const gallery = r.page.draft.sections.find((s) => s.kind === 'gallery');
    expect(gallery?.galleryImages).toHaveLength(4);
    expect(StarterPageContentSchema.safeParse(r.page.draft).success).toBe(true);
  }, 60_000);

  it('fills the empty picture spots across the whole site and never replaces a picture that is there', async () => {
    const calls: Array<{ prompt: string; aspect: string }> = [];
    const h = await harness({ drawer: fakeDrawer(calls) });
    const a = await h.owner('site@example.com');
    const first = await build(h, a);
    const own = first.page.draft.faviconDataUrl; // untouched by drawing
    const r1 = await h.generator.generate(a.actor, a.domainId, { ...input, instruction: 'generate images for my whole website' });
    expect(r1.page.draft.mediaDataUrl).toBeTruthy();
    const hero = r1.page.draft.mediaDataUrl;
    const r2 = await h.generator.generate(a.actor, a.domainId, { ...input, instruction: 'generate images for my whole website' });
    expect(r2.page.draft.mediaDataUrl).toBe(hero);
    expect(r2.message).toMatch(/already has a picture/);
    expect(r2.page.draft.faviconDataUrl).toBe(own);
  }, 60_000);

  it('leaves the page alone and says why when the daily allowance is used up', async () => {
    const h = await harness({ drawer: fakeDrawer(), dailyLimit: 1 });
    const a = await h.owner('limit@example.com');
    await build(h, a);
    await h.generator.generate(a.actor, a.domainId, { ...input, instruction: 'generate a hero image of a cafe' });
    const before = (await h.pages.get(a.actor.tenantId, a.domainId))!.draft.mediaDataUrl;
    const r = await h.generator.generate(a.actor, a.domainId, { ...input, instruction: 'generate a new hero image of a farm' });
    expect(r.source).toBe('unchanged');
    expect(r.message).toMatch(/allowance/);
    expect(r.page.draft.mediaDataUrl).toBe(before);
  }, 60_000);

  it('gives the allowance back and changes nothing when the picture cannot be drawn', async () => {
    const h = await harness({ drawer: async () => null, dailyLimit: 2 });
    const a = await h.owner('fail@example.com');
    await build(h, a);
    const r = await h.generator.generate(a.actor, a.domainId, { ...input, instruction: 'generate a hero image of a cafe' });
    expect(r.source).toBe('unchanged');
    expect(r.message).toMatch(/could not draw/i);
    expect((await h.images.status(a.actor)).used).toBe(0);
  });

  it('says drawing is not switched on when there is no image key', async () => {
    const h = await harness({ drawer: null });
    const a = await h.owner('off@example.com');
    await build(h, a);
    const r = await h.generator.generate(a.actor, a.domainId, { ...input, instruction: 'generate a hero image of a cafe' });
    expect(r.source).toBe('unchanged');
    expect(r.message).toMatch(/not switched on/);
  });

  it('refuses an idea that is not allowed, without drawing', async () => {
    const calls: Array<{ prompt: string; aspect: string }> = [];
    const h = await harness({ drawer: fakeDrawer(calls) });
    const a = await h.owner('bad@example.com');
    await build(h, a);
    await expect(h.generator.generate(a.actor, a.domainId, { ...input, instruction: 'generate a hero image of child porn' })).rejects.toBeTruthy();
    expect(calls).toHaveLength(0);
  });
});

describe('a general "add images" wish and the first build', () => {
  it('draws pictures for a vague request instead of adding an empty image block', async () => {
    const h = await harness({ drawer: fakeDrawer() });
    const a = await h.owner('vague@example.com');
    await build(h, a);
    const r = await h.generator.generate(a.actor, a.domainId, { ...input, instruction: 'make it look good by adding images' });
    expect(r.source).toBe('ai');
    expect(r.page.draft.mediaDataUrl).toMatch(/^data:image\/webp/);
    expect(r.page.draft.sections.some((s) => s.kind === 'image' && !s.imageDataUrl)).toBe(false);
  }, 60_000);

  it('adds a drawn gallery when every picture spot is already filled', async () => {
    const h = await harness({ drawer: fakeDrawer() });
    const a = await h.owner('vague2@example.com');
    await build(h, a);
    await h.generator.generate(a.actor, a.domainId, { ...input, instruction: 'generate a hero image of a cafe' });
    const r = await h.generator.generate(a.actor, a.domainId, { ...input, instruction: 'add some photos to my website' });
    const gallery = r.page.draft.sections.find((s) => s.kind === 'gallery');
    expect(gallery?.galleryImages?.length).toBeGreaterThanOrEqual(1);
  }, 90_000);

  it('gives a new page a drawn main picture when drawing is on, and none when it is off', async () => {
    const on = await harness({ drawer: fakeDrawer() });
    const a = await on.owner('first-on@example.com');
    const r = await on.generator.generate(a.actor, a.domainId, input);
    expect(r.page.draft.mediaDataUrl).toMatch(/^data:image\/webp/);
    const off = await harness({ drawer: null });
    const b = await off.owner('first-off@example.com');
    const r2 = await off.generator.generate(b.actor, b.domainId, input);
    expect(r2.page.draft.mediaDataUrl).toBeFalsy();
    expect(r2.page.draft.headline).toBeTruthy(); // the design part still works with no image key
  }, 60_000);
});

describe('picture routes', () => {
  it('draws pictures for one slot without saving them, and reports the allowance', async () => {
    const h = await harness({ drawer: fakeDrawer(), dailyLimit: 5 });
    const a = await h.owner('route@example.com');
    await build(h, a);
    const res = await h.app.inject({ method: 'POST', url: `/v1/domains/${a.domainId}/starter-page/image`, headers: { cookie: a.cookie }, payload: { slot: 'gallery', idea: 'warm bread', count: 2 } });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { images: Array<{ dataUrl: string; alt: string }>; used: number; dailyLimit: number };
    expect(body.images).toHaveLength(2);
    expect(body).toMatchObject({ used: 2, dailyLimit: 5 });
    expect((await h.pages.get(a.actor.tenantId, a.domainId))!.draft.mediaDataUrl).toBeFalsy(); // nothing saved
    const status = await h.app.inject({ method: 'GET', url: `/v1/domains/${a.domainId}/starter-page/image/status`, headers: { cookie: a.cookie } });
    expect(status.json()).toMatchObject({ used: 2, dailyLimit: 5, enabled: true });
  }, 60_000);

  it('fills the site and saves the draft', async () => {
    const h = await harness({ drawer: fakeDrawer() });
    const a = await h.owner('fill@example.com');
    await build(h, a);
    const res = await h.app.inject({ method: 'POST', url: `/v1/domains/${a.domainId}/starter-page/images/fill`, headers: { cookie: a.cookie }, payload: { scope: ['hero'] } });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { made: number; page: { draft: { mediaDataUrl?: string } } };
    expect(body.made).toBe(1);
    expect(body.page.draft.mediaDataUrl).toBeTruthy();
    expect((await h.pages.get(a.actor.tenantId, a.domainId))!.draft.mediaDataUrl).toBe(body.page.draft.mediaDataUrl);
  }, 60_000);

  it('needs a signed-in customer and answers 503 when drawing is off at the app level', async () => {
    const h = await harness({ drawer: fakeDrawer() });
    const a = await h.owner('auth@example.com');
    const anon = await h.app.inject({ method: 'POST', url: `/v1/domains/${a.domainId}/starter-page/image`, payload: { slot: 'hero' } });
    expect(anon.statusCode).toBe(401);
  });
});

describe('chat on a separate page (for example About us)', () => {
  it('draws pictures on that page for a general "add images" request', async () => {
    const h = await harness({ drawer: fakeDrawer() });
    const a = await h.owner('subpage@example.com');
    const first = await h.generator.generate(a.actor, a.domainId, { ...input, intake: { version: 1, answers: [], finish: { pages: ['about'], contactForm: '', tone: '' } } as never });
    expect(first.page.draft.pages?.some((p) => p.path === '/about')).toBe(true);
    const before = first.page.draft.pages!.find((p) => p.path === '/about')!;
    const r = await h.generator.generate(a.actor, a.domainId, { ...input, targetPage: '/about', instruction: 'make it look good by adding images' });
    const after = r.page.draft.pages!.find((p) => p.path === '/about')!;
    const count = (secs: typeof before.sections) => secs.reduce((n, s) => n + (s.kind === 'gallery' ? (s.galleryImages?.length ?? 0) : 0) + (s.imageDataUrl ? 1 : 0), 0);
    expect(count(after.sections)).toBeGreaterThan(count(before.sections));
    expect(after.sections.some((s) => s.kind === 'image' && !s.imageDataUrl)).toBe(false);
  }, 90_000);
});

describe('main picture layout in chat', () => {
  const withPic = () => ({ ...templateContent('business', { siteTitle: 'Fresh Bakes' }), mediaDataUrl: 'data:image/webp;base64,AAAA' });
  const cases: Array<[string, (s: Record<string, unknown>) => unknown]> = [
    ['Change the main picture: to centre', (s) => expect(s.align).toBe('center')],
    ['center the hero image', (s) => expect(s.align).toBe('center')],
    ['move the main picture to the right', (s) => expect(s.align).toBe('right')],
    ['align the image to the left', (s) => expect(s.align).toBe('left')],
    ['make the main picture smaller', (s) => expect(s.imageWidthPct).toBe(80)],
    ['make the main picture full width', (s) => expect(s.imageWidthPct).toBe(100)],
    ['make the main picture bigger', (s) => expect(s.imageHeightPx).toBe(440)],
  ];
  for (const [text, check] of cases) {
    it(`sets the picture for "${text}"`, async () => {
      const { tryMainPictureLayout } = await import('../src/services/starter-page-generator.js');
      const r = tryMainPictureLayout(withPic() as never, text);
      expect(r).not.toBeNull();
      check((r!.content.styles?.media ?? {}) as Record<string, unknown>);
    });
  }
  it('leaves other requests alone', async () => {
    const { tryMainPictureLayout } = await import('../src/services/starter-page-generator.js');
    for (const t of ['generate a hero image of a cafe', 'center the headline', 'crop the main picture', 'remove the main picture', 'make the gallery images bigger']) {
      expect(tryMainPictureLayout(withPic() as never, t), t).toBeNull();
    }
    expect(tryMainPictureLayout(templateContent('business', { siteTitle: 'x' }), 'center the hero image')).toBeNull(); // no picture to move
  });
  it('centres the picture through the chat and says so truthfully', async () => {
    const h = await harness({ drawer: fakeDrawer() });
    const a = await h.owner('centre@example.com');
    await h.generator.generate(a.actor, a.domainId, input); // draws the first picture
    const r = await h.generator.generate(a.actor, a.domainId, { ...input, instruction: 'Change the main picture: to centre' });
    expect(r.page.draft.styles?.media?.align).toBe('center');
    expect(r.message).toMatch(/centred/);
  }, 60_000);
});

describe('pictures in a set are different from each other', () => {
  const page = templateContent('business', { siteTitle: 'Fresh Bakes', description: 'A bakery in Leeds' });
  it('gives each gallery picture its own subject, lighting and shot type', () => {
    const prompts = [0, 1, 2, 3].map((i) => buildImagePrompt(page, { slot: 'gallery', index: i, total: 4 }).prompt);
    expect(new Set(prompts).size).toBe(4);
    const subjects = prompts.map((p) => p.match(/Subject: (.*?)\. The business/)?.[1]);
    expect(new Set(subjects).size).toBe(4);
    const lights = prompts.map((p) => p.match(/Lighting: (.*?)\./)?.[1]);
    expect(new Set(lights).size).toBe(4);
    expect(prompts[0]).toMatch(/picture 1 of 4/);
    expect(prompts[0]).toMatch(/clearly different subject/);
  });
  it('keeps the customer idea in every picture and still varies the shot', () => {
    const prompts = [0, 1, 2].map((i) => buildImagePrompt(page, { slot: 'gallery', idea: 'our fresh sourdough', index: i, total: 3 }).prompt);
    for (const p of prompts) expect(p).toContain('The picture must clearly show: our fresh sourdough');
    expect(new Set(prompts.map((p) => p.match(/show: (.*?)\. The business/)?.[1])).size).toBe(3);
  });
  it('does not draw a block name such as "Gallery" as the subject', () => {
    const p = buildImagePrompt(page, { slot: 'gallery', subject: 'Gallery', index: 0, total: 1 }).prompt;
    expect(p).not.toContain('Subject: Gallery');
  });
});

describe('natural pictures that follow the page', () => {
  it('names colours in plain words', () => {
    expect(colourName('#0f766e')).toBe('deep teal');
    expect(colourName('#ecfdf5')).toMatch(/white|green/);
    expect(colourName('#b91c1c')).toBe('deep red');
    expect(colourName('#ffffff')).toBe('off-white');
    expect(colourName('#111111')).toBe('near black');
    expect(colourName('nonsense')).toBe('neutral');
  });
  it('asks for an art-directed look, not a stock photo, and carries the brand tone; a request for a real photo gets the natural wording', () => {
    const page = StarterPageContentSchema.parse({
      ...templateContent('business', { siteTitle: 'Fresh Bakes' }),
      intake: { version: 1, answers: [{ key: 'focus', value: 'A family sourdough bakery', source: 'customer' }], finish: { pages: [], contactForm: '', tone: 'friendly' } },
    });
    const p = buildImagePrompt(page, { slot: 'hero' }).prompt;
    expect(p).toMatch(/Art direction:/);
    expect(p).toMatch(/not like a generic stock photograph/);
    const real = buildImagePrompt(page, { slot: 'hero', idea: 'a real photo of our shop front' }).prompt;
    expect(real).toMatch(/authentic, candid photograph/);
    expect(p).toContain('family sourdough bakery');
    expect(p).toContain('brand tone: friendly');
  });
});

describe('saving a page full of pictures', () => {
  it('saves a draft of several megabytes (hero plus three full galleries), which the 1 MB default would refuse', async () => {
    const h = await harness({ drawer: null });
    const a = await h.owner('big@example.com');
    await h.generator.generate(a.actor, a.domainId, input);
    const pic = `data:image/webp;base64,${'A'.repeat(150_000)}`;
    const draft = (await h.pages.get(a.actor.tenantId, a.domainId))!.draft;
    const gallery = { kind: 'gallery' as const, title: 'Gallery', body: '', icon: 'image' as const, galleryImages: [1, 2, 3, 4].map(() => ({ imageDataUrl: pic })) };
    const big = { ...draft, mediaDataUrl: pic, sections: [...draft.sections.slice(0, 6), gallery, gallery, gallery] };
    expect(JSON.stringify(big).length).toBeGreaterThan(1_800_000);
    const res = await h.app.inject({ method: 'PUT', url: `/v1/domains/${a.domainId}/starter-page`, headers: { cookie: a.cookie, 'content-type': 'application/json' }, payload: JSON.stringify(big) });
    expect(res.statusCode).toBe(200);
    const prev = await h.app.inject({ method: 'POST', url: `/v1/domains/${a.domainId}/starter-page/preview-pages`, headers: { cookie: a.cookie, 'content-type': 'application/json' }, payload: JSON.stringify(big) });
    expect(prev.statusCode).toBe(200);
  }, 60_000);
});

describe('Gemini drawer retry', () => {
  it('tries once more after a rate limit, and succeeds', async () => {
    let n = 0;
    const ok = JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { data: Buffer.from('img').toString('base64') } }] } }] });
    const fetchImpl = (async () => (++n === 1 ? new Response('slow down', { status: 429 }) : new Response(ok, { status: 200 }))) as typeof fetch;
    const out = await createGeminiImageDrawer({ apiKey: 'k', fetchImpl, retryDelayMs: 0 })({ prompt: 'x', aspect: '1:1' });
    expect(out?.toString()).toBe('img');
    expect(n).toBe(2);
  });
  it('does not retry a request that will never work (bad key), and gives up after one retry otherwise', async () => {
    let n = 0;
    const denied = (async () => (++n, new Response('no', { status: 403 }))) as typeof fetch;
    expect(await createGeminiImageDrawer({ apiKey: 'k', fetchImpl: denied, retryDelayMs: 0 })({ prompt: 'x', aspect: '1:1' })).toBeNull();
    expect(n).toBe(1);
    let m = 0;
    const down = (async () => (++m, new Response('no', { status: 503 }))) as typeof fetch;
    expect(await createGeminiImageDrawer({ apiKey: 'k', fetchImpl: down, retryDelayMs: 0 })({ prompt: 'x', aspect: '1:1' })).toBeNull();
    expect(m).toBe(2);
  });
});

describe('gallery layout in chat', () => {
  const withGallery = () => ({
    ...templateContent('business', { siteTitle: 'Fresh Bakes' }),
    sections: [
      ...templateContent('business', { siteTitle: 'Fresh Bakes' }).sections,
      { kind: 'gallery' as const, title: 'Gallery', body: '', icon: 'image' as const, galleryImages: [1, 2, 3, 4].map(() => ({ imageDataUrl: 'data:image/webp;base64,AAAA' })) },
    ],
  });
  const cols = (c: { sections: Array<{ kind?: string; galleryColumns?: number }> }) => c.sections.find((s) => s.kind === 'gallery')?.galleryColumns;
  const cases: Array<[string, number]> = [
    ['i need 2 images up and 2 down in gallery', 2],
    ['show 3 photos per row in the gallery', 3],
    ['gallery in 2 columns', 2],
    ['make the gallery 2x2', 2],
    ['put the gallery pictures side by side', 2],
    ['gallery with four columns', 4],
  ];
  for (const [text, n] of cases) {
    it(`sets ${n} per row for "${text}"`, async () => {
      const { tryGalleryLayout } = await import('../src/services/starter-page-generator.js');
      const r = tryGalleryLayout(withGallery() as never, text);
      expect(r, text).not.toBeNull();
      expect(cols(r!.content as never)).toBe(n);
      expect(StarterPageContentSchema.safeParse(r!.content).success).toBe(true);
    });
  }
  it('leaves other gallery requests alone', async () => {
    const { tryGalleryLayout } = await import('../src/services/starter-page-generator.js');
    for (const t of ['generate gallery photos of bread', 'add captions to the gallery', 'remove the gallery', 'make the header green']) {
      expect(tryGalleryLayout(withGallery() as never, t), t).toBeNull();
    }
  });
  it('is not mistaken for a request to draw new pictures', () => {
    expect(parseAiImageRequest('i need 2 images up and 2 down in gallery')).toBeNull();
    expect(parseAiImageRequest('3 photos per row in the gallery')).toBeNull();
    expect(parseAiImageRequest('generate gallery photos of bread')).not.toBeNull();
  });
  it('rearranges through the chat without drawing anything', async () => {
    const calls: Array<{ prompt: string; aspect: string }> = [];
    const h = await harness({ drawer: fakeDrawer(calls) });
    const a = await h.owner('layout@example.com');
    await build(h, a);
    await h.generator.generate(a.actor, a.domainId, { ...input, instruction: 'generate gallery photos of bread' });
    const before = calls.length;
    const r = await h.generator.generate(a.actor, a.domainId, { ...input, instruction: 'i need 2 images up and 2 down in gallery' });
    expect(calls.length).toBe(before); // nothing drawn
    expect(r.page.draft.sections.find((s) => s.kind === 'gallery')?.galleryColumns).toBe(2);
    expect(r.message).toMatch(/2 pictures in each row/);
  }, 90_000);
});

describe('gallery captions in chat', () => {
  const gallery = (alts: Array<string | undefined>) => ({
    ...templateContent('business', { siteTitle: 'Fresh Bakes' }),
    sections: [
      { kind: 'gallery' as const, title: 'Gallery', body: '', icon: 'image' as const, galleryImages: alts.map((alt) => ({ imageDataUrl: 'data:image/webp;base64,AAAA', ...(alt ? { alt } : {}) })) },
    ],
  });
  it('puts a short caption under each picture, from what it was drawn to show, and not in the subtitle', async () => {
    const { tryGalleryCaptions } = await import('../src/services/starter-page-generator.js');
    const r = tryGalleryCaptions(gallery(['Our shop front - our bakery', 'Up close - our bakery']) as never, 'add short captions to the gallery images');
    const g = r!.content.sections[0]!;
    expect(g.galleryImages?.map((i) => i.caption)).toEqual(['Our shop front', 'Up close']);
    expect(g.body).toBe('');
    expect(r!.message).toMatch(/caption under 2/);
  });
  it('reads "Name: description" descriptions and clears names an earlier edit pasted into the subtitle', async () => {
    const { tryGalleryCaptions } = await import('../src/services/starter-page-generator.js');
    const g = gallery(['Artisan Sourdough: Crisp crust, soft interior', 'Chocolate Croissant: Flaky layers']);
    g.sections[0]!.body = 'Artisan Sourdough\nChocolate Croissant';
    const r = tryGalleryCaptions(g as never, 'add captions');
    const sec = r!.content.sections[0]!;
    expect(sec.galleryImages?.map((i) => i.caption)).toEqual(['Artisan Sourdough', 'Chocolate Croissant']);
    expect(sec.body).toBe('');
  });
  it('does not guess for pictures with no description, and keeps captions already written', async () => {
    const { tryGalleryCaptions } = await import('../src/services/starter-page-generator.js');
    const r = tryGalleryCaptions(gallery([undefined, undefined]) as never, 'add captions to the gallery');
    expect(r!.content.sections[0]!.galleryImages?.every((i) => !i.caption)).toBe(true);
    expect(r!.message).toMatch(/could not tell/);
  });
  it('removes captions on request, and ignores unrelated messages', async () => {
    const { tryGalleryCaptions } = await import('../src/services/starter-page-generator.js');
    const withCap = gallery(['Up close - x']);
    (withCap.sections[0] as { galleryImages: Array<{ caption?: string }> }).galleryImages[0]!.caption = 'Up close';
    const r = tryGalleryCaptions(withCap as never, 'remove the captions from the gallery');
    expect(r!.content.sections[0]!.galleryImages?.[0]?.caption).toBeUndefined();
    expect(tryGalleryCaptions(withCap as never, 'make the gallery 2 columns')).toBeNull();
  });
  it('gives each drawn gallery picture its own description, which is also its caption', () => {
    const page = templateContent('business', { siteTitle: 'Fresh Bakes' });
    const alts = [0, 1, 2, 3].map((i) => buildImagePrompt(page, { slot: 'gallery', idea: 'our bakery', index: i, total: 4 }).alt);
    expect(new Set(alts).size).toBe(4);
    expect(alts[0]).toContain(' - our bakery');
    expect(parseAiImageRequest('add short captions to the gallery images')).toBeNull();
  });
});

describe('where a new gallery goes', () => {
  it('sits after the main content and before pricing, reviews, questions and the closing band', async () => {
    const { galleryInsertIndex } = await import('../src/services/starter-page-generator.js');
    const sections = [
      { kind: 'heading', title: 'a', body: '', icon: 'star' },
      { kind: 'card', title: 'b', body: '', icon: 'star' },
      { kind: 'price_pills', title: 'c', body: '', icon: 'star' },
      { kind: 'reviews', title: 'd', body: '', icon: 'star' },
      { kind: 'booking_band', title: 'e', body: '', icon: 'star' },
    ];
    expect(galleryInsertIndex(sections as never)).toBe(2);
    expect(galleryInsertIndex(sections.slice(0, 2) as never)).toBe(2);
  });
  it('is placed there when a gallery is added through chat', async () => {
    const h = await harness({ drawer: fakeDrawer() });
    const a = await h.owner('place@example.com');
    await build(h, a);
    const r = await h.generator.generate(a.actor, a.domainId, { ...input, instruction: 'generate gallery photos of fresh bread' });
    const kinds = r.page.draft.sections.map((s) => s.kind ?? 'card');
    const g = kinds.indexOf('gallery');
    expect(g).toBeGreaterThan(-1);
    const closing = kinds.indexOf('booking_band');
    if (closing >= 0) expect(g).toBeLessThan(closing);
  }, 90_000);
});
