import {
  StarterIntakeSchema,
  StarterPageContentSchema,
  STARTER_PAGE_LAUNCH_CATEGORIES,
  starterIntakeQuestions,
  type AuthUser,
  type StarterIntake,
} from '@zoiko/shared';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { ForwardingService } from '../src/services/forwarding-service.js';
import { intakeForModel, intakeStrings, StarterPageGenerator, type WebsiteAiLimits } from '../src/services/starter-page-generator.js';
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

const intake = (over: Partial<StarterIntake> = {}): StarterIntake => ({
  version: 1,
  answers: [
    { key: 'name', value: 'Paws and Polish', source: 'customer' },
    { key: 'location', value: 'Leeds, UK', source: 'customer' },
    { key: 'audience', value: 'busy dog owners', source: 'customer' },
    { key: 'goal', value: 'Get bookings', source: 'customer' },
  ],
  ...over,
});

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
const sentIntake = (req: AiTextRequest) => (JSON.parse(req.user) as { intake?: { answers: Array<{ question: string; answer: string; source: string }>; contact?: Record<string, string> } }).intake;

describe('intake questions', () => {
  it('has four questions, starting with the name, for every launch category', () => {
    for (const category of STARTER_PAGE_LAUNCH_CATEGORIES) {
      const qs = starterIntakeQuestions(category);
      expect(qs, category).toHaveLength(4);
      expect(qs[0]!.key, category).toBe('name');
      expect(qs.at(-1)!.key, category).toBe('goal');
      expect(new Set(qs.map((q) => q.key)).size, category).toBe(4);
    }
  });

  it('asks about a launch date for a coming-soon page and about the work for a portfolio', () => {
    expect(starterIntakeQuestions('coming_soon').map((q) => q.key)).toContain('launch');
    expect(starterIntakeQuestions('portfolio').map((q) => q.key)).toContain('focus');
  });

  it('uses the business questions for a type that has none of its own', () => {
    expect(starterIntakeQuestions('store')).toEqual(starterIntakeQuestions('business'));
  });
});

describe('intake schema', () => {
  it('accepts normal answers and fills in the defaults', () => {
    const parsed = StarterIntakeSchema.parse({ answers: [{ key: 'goal', value: 'Get calls' }] });
    expect(parsed.version).toBe(1);
    expect(parsed.answers[0]).toEqual({ key: 'goal', value: 'Get calls', source: 'customer' });
  });

  it('accepts "Decide for me" with an empty value', () => {
    expect(StarterIntakeSchema.safeParse({ answers: [{ key: 'location', value: '', source: 'decided' }] }).success).toBe(true);
  });

  it('rejects markup, unknown questions, unknown sources and too many answers', () => {
    expect(StarterIntakeSchema.safeParse({ answers: [{ key: 'goal', value: '<script>x</script>' }] }).success).toBe(false);
    expect(StarterIntakeSchema.safeParse({ answers: [{ key: 'password', value: 'x' }] }).success).toBe(false);
    expect(StarterIntakeSchema.safeParse({ answers: [{ key: 'goal', value: 'x', source: 'robot' }] }).success).toBe(false);
    const seven = Array.from({ length: 7 }, () => ({ key: 'goal', value: 'x' }));
    expect(StarterIntakeSchema.safeParse({ answers: seven }).success).toBe(false);
    expect(StarterIntakeSchema.safeParse({ answers: [{ key: 'goal', value: 'x'.repeat(201) }] }).success).toBe(false);
  });

  it('limits the optional contact details', () => {
    expect(StarterIntakeSchema.safeParse({ contact: { phone: '+44 113 496 0000', address: '1 High St, Leeds', hours: 'Mon-Fri 9-5' } }).success).toBe(true);
    expect(StarterIntakeSchema.safeParse({ contact: { phone: '1'.repeat(41) } }).success).toBe(false);
  });
});

describe('what the model is told', () => {
  it('uses our own question wording and marks decided answers as empty', () => {
    const payload = intakeForModel('business', intake({ answers: [{ key: 'name', value: 'X', source: 'customer' }, { key: 'location', value: 'ignored', source: 'decided' }] }))!;
    expect(payload.answers[0]).toEqual({ question: 'What is your business called?', answer: 'X', source: 'customer' });
    expect(payload.answers[1]).toEqual({ question: 'Where are you located?', answer: '', source: 'decided' });
  });

  it('drops answers to questions the category does not ask', () => {
    const payload = intakeForModel('blog', intake({ answers: [{ key: 'launch', value: 'March', source: 'customer' }, { key: 'goal', value: 'Grow readers', source: 'customer' }] }))!;
    expect(payload.answers).toHaveLength(1);
    expect(payload.answers[0]!.question).toContain('goal');
  });

  it('treats an empty customer answer as decided, and returns null when there is nothing to say', () => {
    expect(intakeForModel('business', intake({ answers: [{ key: 'goal', value: '', source: 'customer' }] }))!.answers[0]!.source).toBe('decided');
    expect(intakeForModel('business', undefined)).toBeNull();
    expect(intakeForModel('business', { version: 1, answers: [] })).toBeNull();
  });

  it('lists every typed answer and contact detail for content screening', () => {
    expect(intakeStrings(intake({ contact: { phone: '123', address: '', hours: 'Mon-Fri' } }))).toEqual(
      ['Paws and Polish', 'Leeds, UK', 'busy dog owners', 'Get bookings', '123', 'Mon-Fri'],
    );
    expect(intakeStrings(undefined)).toEqual([]);
  });
});

describe('building a site with an intake', () => {
  it('sends the answers to the model and keeps them with the draft', async () => {
    const { provider, seen } = recorder();
    const h = await harness(provider);
    const { actor, domainId } = await h.owner();
    const res = await h.generator.generate(actor, domainId, { ...base, intake: intake({ contact: { phone: '0113 496 0000', address: '', hours: 'Mon-Fri 9-5' } }) });

    expect(res.source).toBe('ai');
    expect(sentIntake(seen[0]!)!.answers.map((a) => a.answer)).toEqual(['Paws and Polish', 'Leeds, UK', 'busy dog owners', 'Get bookings']);
    expect(sentIntake(seen[0]!)!.contact).toEqual({ phone: '0113 496 0000', hours: 'Mon-Fri 9-5' });
    expect(res.page.draft.intake?.answers).toHaveLength(4);
    expect(StarterPageContentSchema.safeParse(res.page.draft).success).toBe(true);
    // And it is stored: a fresh read gives it back.
    expect((await h.pages.get(actor.tenantId, domainId))!.draft.intake?.answers[3]!.value).toBe('Get bookings');
  });

  it('still works with no intake at all, and saves none', async () => {
    const { provider, seen } = recorder();
    const h = await harness(provider);
    const { actor, domainId } = await h.owner();
    const res = await h.generator.generate(actor, domainId, base);
    expect(res.source).toBe('ai');
    expect(sentIntake(seen[0]!)).toBeUndefined();
    expect(res.page.draft.intake).toBeUndefined();
  });

  it('lets the model suggest a name only when the customer chose "Decide for me" for it', async () => {
    const decided = intake({ answers: [{ key: 'name', value: '', source: 'decided' }, { key: 'goal', value: 'Get calls', source: 'customer' }] });
    const h1 = await harness(recorder(reply({ siteTitle: 'Happy Tails Grooming' })).provider);
    const o1 = await h1.owner();
    const named = await h1.generator.generate(o1.actor, o1.domainId, { ...base, siteTitle: 'Grooming 1', intake: decided });
    expect(named.page.draft.siteTitle).toBe('Happy Tails Grooming');
    expect(named.page.draft.headline).toBe('Gentle grooming for happy dogs');

    const h2 = await harness(recorder(reply({ siteTitle: 'Happy Tails Grooming' })).provider);
    const o2 = await h2.owner();
    const kept = await h2.generator.generate(o2.actor, o2.domainId, { ...base, intake: intake() });
    expect(kept.page.draft.siteTitle).toBe('Paws and Polish'); // customer's own name is never replaced
  });

  it('keeps the customer title when the suggested name is unusable', async () => {
    const decided = intake({ answers: [{ key: 'name', value: '', source: 'decided' }] });
    const h = await harness(recorder(reply({ siteTitle: '<b>Bad</b> name' })).provider);
    const { actor, domainId } = await h.owner();
    const res = await h.generator.generate(actor, domainId, { ...base, siteTitle: 'Grooming 3', intake: decided });
    expect(res.source).toBe('ai'); // the page is still built
    expect(res.page.draft.siteTitle).toBe('Grooming 3');
  });

  it('keeps the intake when the model is unavailable and the standard text is used', async () => {
    const h = await harness(null);
    const { actor, domainId } = await h.owner();
    const res = await h.generator.generate(actor, domainId, { ...base, intake: intake() });
    expect(res.source).toBe('template');
    expect(res.page.draft.intake?.answers[1]!.value).toBe('Leeds, UK');
  });

  it('keeps the intake through later edits and tells the model about it again', async () => {
    const { provider, seen } = recorder();
    const h = await harness(provider);
    const { actor, domainId } = await h.owner();
    await h.generator.generate(actor, domainId, { ...base, intake: intake() });
    const edit = await h.generator.generate(actor, domainId, { ...base, instruction: 'make the tagline friendlier' });

    expect(edit.page.draft.intake?.answers).toHaveLength(4);
    const second = seen.at(-1)!;
    expect((JSON.parse(second.user) as { task: string }).task).toBe('revise');
    expect(sentIntake(second)!.answers[0]!.answer).toBe('Paws and Polish');
  });

  it('refuses unsafe text typed into an answer before anything is spent', async () => {
    const { provider, seen } = recorder();
    const h = await harness(provider);
    const { actor, domainId } = await h.owner();
    const bad = intake({ answers: [{ key: 'goal', value: 'Make it look like the Apple ID login', source: 'customer' }] });
    await expect(h.generator.generate(actor, domainId, { ...base, intake: bad })).rejects.toMatchObject({ code: 'CONTENT_NOT_ALLOWED' });
    expect(seen).toHaveLength(0);
    expect(await h.pages.get(actor.tenantId, domainId)).toBeNull();
  });

  it('rejects a malformed intake with a clear error', async () => {
    const h = await harness(recorder().provider);
    const { actor, domainId } = await h.owner();
    await expect(
      h.generator.generate(actor, domainId, { ...base, intake: { version: 1, answers: [{ key: 'goal', value: '<b>x</b>', source: 'customer' }] } }),
    ).rejects.toMatchObject({ status: 422 });
  });
});
