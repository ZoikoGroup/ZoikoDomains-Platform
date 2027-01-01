import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildChatbotReply, extractChatbotDomainsFromText } from '@zoiko/shared';
import { buildApp } from '../src/app.js';
import { enhanceChatbotReplyWithLlm } from '../src/services/chatbot-llm.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { MemoryStore } from '../src/store/memory.js';

describe('Support Chatbot (/v1/support/chat)', () => {
  it('guides and auto-redirects to Domain Search when asked how to buy or check a domain', async () => {
    const store = new MemoryStore();
    const app = buildApp(new DomainService(store, new FakeRegistrarAdapter()), new AuthService(store, { exposeDevPreviewOtp: false }), { store });

    const buyRes = await app.inject({
      method: 'POST',
      url: '/v1/support/chat',
      payload: { message: 'How do I buy a domain?' },
    });
    expect(buyRes.statusCode).toBe(200);
    expect(buyRes.json().action).toMatchObject({
      type: 'navigate',
      href: '/domains/search',
      autoRedirect: true,
    });

    const specificRes = await app.inject({
      method: 'POST',
      url: '/v1/support/chat',
      payload: { message: 'Check availability for mybrand.io' },
    });
    expect(specificRes.statusCode).toBe(200);
    expect(specificRes.json().action).toMatchObject({
      type: 'add_to_cart',
      domain: { domainName: 'mybrand.io' },
    });

    const followUpRes = await app.inject({
      method: 'POST',
      url: '/v1/support/chat',
      payload: {
        message: 'what about .com?',
        history: [{ role: 'user', text: 'Check availability for mybrand.io' }],
      },
    });
    expect(followUpRes.statusCode).toBe(200);
    expect(followUpRes.json().reply).toContain('mybrand.com');
  });

  it('routes DNS, transfers, billing, and rejects empty messages', async () => {
    const store = new MemoryStore();
    const app = buildApp(new DomainService(store, new FakeRegistrarAdapter()), new AuthService(store, { exposeDevPreviewOtp: false }), { store });

    const dnsRes = buildChatbotReply({
      message: 'How do I connect Google Workspace?',
      authenticated: true,
    });
    expect(dnsRes.action).toMatchObject({
      href: '/dns-security?tab=templates',
      autoRedirect: true,
    });

    const transferRes = buildChatbotReply({
      message: 'Where do I get my auth code to transfer?',
      authenticated: true,
    });
    expect(transferRes.action).toMatchObject({
      href: '/transfers',
      autoRedirect: true,
    });

    const invoiceRes = buildChatbotReply({
      message: 'Where can I download my invoices?',
      authenticated: true,
    });
    expect(invoiceRes.action).toMatchObject({
      href: '/billing/orders',
      autoRedirect: true,
    });

    const badRes = await app.inject({
      method: 'POST',
      url: '/v1/support/chat',
      payload: { message: '   ' },
    });
    expect(badRes.statusCode).toBe(422);
  });

  it('answers extension pricing, WHOIS privacy, bulk tools, informational questions, and login guards accurately', async () => {
    const store = new MemoryStore();
    const app = buildApp(new DomainService(store, new FakeRegistrarAdapter()), new AuthService(store, { exposeDevPreviewOtp: false }), { store });

    const aiRes = await app.inject({
      method: 'POST',
      url: '/v1/support/chat',
      payload: { message: 'How much is .ai?' },
    });
    expect(aiRes.statusCode).toBe(200);
    expect(aiRes.json().reply).toContain('.ai');
    expect(aiRes.json().reply).toContain('2 year');
    expect(aiRes.json().action.href).toBe('/domains/search?q=.ai');

    const whoisRes = buildChatbotReply({
      message: 'Is WHOIS privacy free?',
      authenticated: true,
    });
    expect(whoisRes.reply).toContain('free');
    expect(whoisRes.action).toMatchObject({ href: '/dns-security?tab=dnssec' });

    const bulkRes = buildChatbotReply({
      message: 'Can I register bulk domains?',
      authenticated: true,
    });
    expect(bulkRes.action).toMatchObject({ href: '/bulk' });

    const whatIsDomainRes = await app.inject({
      method: 'POST',
      url: '/v1/support/chat',
      payload: { message: 'what is domain' },
    });
    expect(whatIsDomainRes.statusCode).toBe(200);
    expect(whatIsDomainRes.json().reply).toContain('address on the internet');
    expect(whatIsDomainRes.json().action).toMatchObject({
      href: '/domains/search',
      autoRedirect: false,
    });

    const couponsRes = buildChatbotReply({
      message: 'How do coupons work?',
      authenticated: true,
    });
    expect(couponsRes.reply.toLowerCase()).toContain('coupon');
    expect(couponsRes.action).toMatchObject({
      href: '/cart',
      autoRedirect: true,
    });

    const dnsRecordsRes = buildChatbotReply({
      message: 'What is CNAME and MX?',
      authenticated: true,
    });
    expect(dnsRecordsRes.reply).toContain('CNAME');
    expect(dnsRecordsRes.reply).toContain('MX');

    const propRes = buildChatbotReply({
      message: 'How long does DNS propagation take?',
      authenticated: true,
    });
    expect(propRes.reply).toContain('TTL');

    const zoikoIdRes = buildChatbotReply({
      message: 'what is zoikoid',
      authenticated: true,
    });
    expect(zoikoIdRes.reply).toContain('Zoiko iD');
    expect(zoikoIdRes.reply).toContain('zoikoid.com');

    const zoikMailRes = buildChatbotReply({
      message: 'zoik mail',
      authenticated: true,
    });
    expect(zoikMailRes.reply).toContain('Zoiko Mail');
    expect(zoikMailRes.reply).toContain('zoikomail.com');

    const zoikoGroupRes = buildChatbotReply({
      message: 'What is Zoiko Group and its services?',
      authenticated: true,
    });
    expect(zoikoGroupRes.reply).toContain('Zoiko Group Inc.');
    expect(zoikoGroupRes.reply).toContain('ZoikoTech');
    expect(zoikoGroupRes.reply).toContain('Zoiko Communications');

    const zoikoMobileRes = buildChatbotReply({
      message: 'Tell me about Zoiko Mobile',
      authenticated: true,
    });
    expect(zoikoMobileRes.reply).toContain('Zoiko Mobile');
    expect(zoikoMobileRes.reply).toContain('Zoiko Orbit');

    const toggleRes = buildChatbotReply({
      message: 'Turn on auto-renew for zoikoapp.com',
      authenticated: true,
      domains: [{ domainId: 'dom-1', nameULabel: 'zoikoapp.com', autoRenew: false }],
    });
    expect(toggleRes.action).toMatchObject({
      type: 'toggle_autorenew',
      domainId: 'dom-1',
      nextValue: true,
    });

    const ticketRes = buildChatbotReply({
      message: 'Create a support ticket',
      authenticated: true,
    });
    expect(ticketRes.action).toMatchObject({
      type: 'open_ticket_form',
    });

    const troubleRes = buildChatbotReply({
      message: 'My website is not loading',
      authenticated: true,
    });
    expect(troubleRes.reply).toContain('Nameservers');
    expect(troubleRes.action).toMatchObject({ href: '/dns-security' });

    const ideasRes = await app.inject({
      method: 'POST',
      url: '/v1/support/chat',
      payload: { message: 'Suggest domain names for coffee shop' },
    });
    expect(ideasRes.statusCode).toBe(200);
    expect(ideasRes.json().action).toMatchObject({ type: 'domain_suggestions' });
    expect(ideasRes.json().action.domains.length).toBeGreaterThan(0);

    const dnsPreviewRes = buildChatbotReply({
      message: 'Show DNS records for zoikoapp.com',
      authenticated: true,
      domains: [{ domainId: 'dom-1', nameULabel: 'zoikoapp.com' }],
      dnsPreview: [{ type: 'A', name: '@', value: '192.0.2.10', ttl: 3600 }],
    });
    expect(dnsPreviewRes.reply).toContain('192.0.2.10');

    const feedbackRes = await app.inject({
      method: 'POST',
      url: '/v1/support/chat/feedback',
      payload: { messageId: 'b-1', helpful: true },
    });
    expect(feedbackRes.statusCode).toBe(200);
    expect(feedbackRes.json().ok).toBe(true);

    const unauthLoginRes = await app.inject({
      method: 'POST',
      url: '/v1/support/chat',
      payload: { message: 'Set up DNS or email', currentPath: '/login' },
    });
    expect(unauthLoginRes.statusCode).toBe(200);
    expect(unauthLoginRes.json().reply).toContain('Please login first');
    expect(unauthLoginRes.json().action).toBeUndefined();

    const unauthPublicRes = await app.inject({
      method: 'POST',
      url: '/v1/support/chat',
      payload: { message: 'Set up DNS or email', currentPath: '/domains/search' },
    });
    expect(unauthPublicRes.statusCode).toBe(200);
    expect(unauthPublicRes.json().action).toMatchObject({
      href: '/login',
      autoRedirect: false,
    });
  });

  it('covers greetings, taken domains, invoice preview, disable auto-renew, currency, and registrar transfers', () => {
    const greetRes = buildChatbotReply({ message: 'hi' });
    expect(greetRes.reply).toContain('Hi! How may I help you today?');

    const takenRes = buildChatbotReply({
      message: 'Check takenbrand.com',
      availabilityCheck: {
        domainName: 'takenbrand.com',
        displayName: 'takenbrand.com',
        available: false,
        premium: false,
        unitPriceMinor: 1299,
        currency: 'USD',
        years: 1,
      },
    });
    expect(takenRes.reply).toContain('already registered');
    expect(takenRes.action).toMatchObject({ type: 'navigate', href: '/domains/search?q=takenbrand' });

    const disableAutoRes = buildChatbotReply({
      message: 'Disable auto-renew for zoikoapp.com',
      authenticated: true,
      domains: [{ domainId: 'dom-1', nameULabel: 'zoikoapp.com', autoRenew: true }],
    });
    expect(disableAutoRes.action).toMatchObject({
      type: 'toggle_autorenew',
      domainId: 'dom-1',
      nextValue: false,
    });

    const invoicePreviewRes = buildChatbotReply({
      message: 'Show my latest invoice',
      authenticated: true,
      orders: [
        {
          orderId: 'ord-12345678',
          totalMinor: 1599,
          currency: 'USD',
          fulfillmentState: 'COMPLETED',
          createdAt: '2026-12-10T10:00:00.000Z',
        } as never,
      ],
    });
    expect(invoicePreviewRes.reply).toContain('$15.99');
    expect(invoicePreviewRes.action).toMatchObject({
      type: 'navigate',
      href: '/billing/orders/ord-12345678',
    });

    const godaddyRes = buildChatbotReply({
      message: 'How do I transfer from GoDaddy?',
      authenticated: true,
    });
    expect(godaddyRes.reply).toContain('EPP/Auth code');
    expect(godaddyRes.action).toMatchObject({ href: '/transfers' });

    const currencyRes = buildChatbotReply({
      message: 'What currencies do you support?',
      authenticated: true,
    });
    expect(currencyRes.reply).toContain('USD, INR, EUR, GBP');
    expect(currencyRes.action).toMatchObject({ href: '/account' });

    const hiRes = buildChatbotReply({ message: 'नमस्ते' });
    expect(hiRes.reply).toContain('नमस्ते');

    const esRes = buildChatbotReply({ message: 'Hola' });
    expect(esRes.reply).toContain('¡Hola!');

    const frRes = buildChatbotReply({ message: 'Bonjour' });
    expect(frRes.reply).toContain('Bonjour');

    const arRes = buildChatbotReply({ message: 'مرحبا' });
    expect(arRes.reply).toContain('مرحباً');

    const availWithBundle = buildChatbotReply({
      message: 'Check mynewstartup.com',
      availabilityCheck: {
        domainName: 'mynewstartup.com',
        displayName: 'mynewstartup.com',
        available: true,
        premium: false,
        unitPriceMinor: 1299,
        currency: 'USD',
        years: 1,
      },
    });
    expect(availWithBundle.action).toMatchObject({
      type: 'add_to_cart',
      bundles: expect.arrayContaining([
        expect.objectContaining({ id: 'whois_privacy' }),
        expect.objectContaining({ id: 'zoiko_mail' }),
        expect.objectContaining({ id: 'zoiko_cloud' }),
      ]),
    });
  });

  it('persists chat history and supports registrar lock and WHOIS privacy toggles', async () => {
    const store = new MemoryStore();
    await store.appendChatbotMessages('user-1', [
      { id: 'u-1', role: 'user', text: 'How much is .com?' },
      { id: 'b-1', role: 'assistant', text: '.com starts at $12.99' },
    ]);
    await store.updateChatbotFeedback('user-1', 'b-1', 'up');

    const saved = await store.listChatbotMessages('user-1', 30);
    expect(saved).toHaveLength(2);
    expect(saved[1]!.feedback).toBe('up');

    await store.clearChatbotMessages('user-1');
    expect(await store.listChatbotMessages('user-1', 30)).toHaveLength(0);

    const lockRes = buildChatbotReply({
      message: 'Unlock zoikoapp.com',
      authenticated: true,
      domains: [{ domainId: 'dom-1', nameULabel: 'zoikoapp.com', registrarLock: true }],
    });
    expect(lockRes.action).toMatchObject({
      type: 'toggle_domain_setting',
      setting: 'registrarLock',
      domainId: 'dom-1',
      nextValue: false,
    });

    const privacyRes = buildChatbotReply({
      message: 'Enable WHOIS privacy for zoikoapp.com',
      authenticated: true,
      domains: [{ domainId: 'dom-1', nameULabel: 'zoikoapp.com', privacyEnabled: false }],
    });
    expect(privacyRes.action).toMatchObject({
      type: 'toggle_domain_setting',
      setting: 'privacyEnabled',
      domainId: 'dom-1',
      nextValue: true,
    });

    const esBuy = buildChatbotReply({ message: 'How do I buy a domain?', language: 'es' });
    expect(esBuy.reply).toContain('Zoiko Domains');
    expect(esBuy.reply).toContain('extensiones');

    const hiDns = buildChatbotReply({ message: 'Set up DNS or email', language: 'hi' });
    expect(hiDns.reply).toContain('DNS & Security');
    expect(hiDns.reply).toContain('रिकॉर्ड्स');

    const frBilling = buildChatbotReply({ message: 'View my invoices', language: 'fr' });
    expect(frBilling.reply).toContain('factures PDF');
  });

  it('understands common spelling mistakes and typos across topics', () => {
    const buyTypo = buildChatbotReply({ message: 'how to buiy a domanin?', authenticated: true });
    expect(buyTypo.action).toMatchObject({ href: '/domains/search' });

    const transferTypo = buildChatbotReply({ message: 'where is my auth code to trasnfer?', authenticated: true });
    expect(transferTypo.action).toMatchObject({ href: '/transfers' });

    const invoiceTypo = buildChatbotReply({ message: 'whre are my biling invoces?', authenticated: true });
    expect(invoiceTypo.action).toMatchObject({ href: '/billing/orders' });

    const privacyTypo = buildChatbotReply({ message: 'is whois prvacy free?', authenticated: true });
    expect(privacyTypo.reply.toLowerCase()).toContain('whois privacy');

    const extTypo = buildChatbotReply({ message: 'what exstensions do you support?', authenticated: true });
    expect(extTypo.action).toMatchObject({ href: '/domains/search' });

    const frTypo = buildChatbotReply({ message: 'bonjor' });
    expect(frTypo.reply).toContain('Bonjour');

    const usdToInr = buildChatbotReply({ message: 'convert 10 USD to INR', authenticated: true });
    expect(usdToInr.reply).toContain('$10.00 (USD)');
    expect(usdToInr.reply).toContain('₹850.00 (INR)');

    const eurToUsd = buildChatbotReply({ message: '€9.20 in USD', authenticated: true });
    expect(eurToUsd.reply).toContain('€9.20 (EUR)');
    expect(eurToUsd.reply).toContain('$10.00 (USD)');

    const comInInr = buildChatbotReply({ message: 'How much is .com in INR?', authenticated: true });
    expect(comInInr.reply).toContain('₹');
    expect(comInInr.reply).toContain('.com');

    const followUpInr = buildChatbotReply({
      message: 'in inr',
      authenticated: true,
      history: [{ role: 'assistant', text: '.com (Generic): Registration starts at $12.99' }],
    });
    expect(followUpInr.reply).toContain('₹');
    expect(followUpInr.reply).toContain('.com');
    expect(followUpInr.action).toMatchObject({ autoRedirect: false });
  });

  it('compares extensions when the question names two of them', () => {
    for (const message of ['.com or .tech which is more professional', 'Which is better, .tech or .com?']) {
      const r = buildChatbotReply({ message, authenticated: true });
      expect(r.reply).toContain('.com (');
      expect(r.reply).toContain('.tech (');
      expect(r.reply).toMatch(/most recognised/);
      expect(r.action).toBeUndefined();
    }
    expect(buildChatbotReply({ message: 'price of .tech', authenticated: true }).reply).toContain('Registration starts at');
  });

  afterEach(() => {
    delete process.env.GROQ_API_KEY;
    delete process.env.GEMINI_API_KEY;
    vi.unstubAllGlobals();
  });

  it('enhances open-ended replies via Groq AI JSON output and falls back safely', async () => {
    process.env.GROQ_API_KEY = 'gsk_test_mock_key';
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                reply: 'You can point your domain to Vercel in one click from DNS & Security Templates.',
                suggestions: ['Set up Google Workspace', 'Check DNS propagation'],
                navigateHref: '/dns-security?tab=templates',
                navigateLabel: 'Open DNS Templates',
              }),
            },
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const base = buildChatbotReply({ message: 'How do I connect my site to Vercel and keep email working?', authenticated: true });
    const enhanced = await enhanceChatbotReplyWithLlm({
      message: 'How do I connect my site to Vercel and keep email working?',
      baseResponse: base,
      authenticated: true,
      currentPath: '/overview',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(enhanced.reply).toContain('Vercel');
    expect(enhanced.suggestions).toEqual(['Set up Google Workspace', 'Check DNS propagation']);

    const offTopic = buildChatbotReply({ message: 'What is the recipe for chocolate cake?', authenticated: true });
    expect(offTopic.reply).toContain('Zoiko Domains');
    expect(offTopic.action).toMatchObject({ href: '/docs', autoRedirect: false });

    const auditRes = buildChatbotReply({
      message: 'Audit my domains',
      authenticated: true,
      domains: [
        {
          domainId: 'dom-1',
          nameULabel: 'zoikoapp.com',
          registrarLock: true,
          privacyEnabled: false,
          dnssecEnabled: true,
          autoRenew: false,
        },
      ],
    });
    expect(auditRes.reply).toContain('Domain Health Audit');
    expect(auditRes.reply).toContain('WHOIS Privacy OFF');
    expect(auditRes.reply).toContain('Auto-Renew OFF');
  });

  it('treats "redirect A to B" as a forwarding setup, not a purchase, and reads .co.uk names whole', () => {
    const r = buildChatbotReply({
      message: 'can you set a temporary redirect to zoikotech.com for zoikodomains.co.uk?',
      authenticated: true,
      domains: [],
    });
    expect(r.reply).toContain('temporary (302)');
    expect(r.reply).toContain('from zoikodomains.co.uk to zoikotech.com');
    expect(r.reply).not.toMatch(/available for/i);
    expect(r.action).toMatchObject({ type: 'navigate', href: '/connections?tab=domain-forwarding' });

    const r2 = buildChatbotReply({
      message: 'redirect zoikodomains.co.uk to zoikotech.com permanently',
      authenticated: true,
      domains: [],
    });
    expect(r2.reply).toContain('permanent (301)');
    expect(r2.reply).toContain('from zoikodomains.co.uk to zoikotech.com');
  });

  it('answers how-to questions about the main site features and refuses unrelated topics', () => {
    const ask = (message: string) => buildChatbotReply({ message, authenticated: true, domains: [] });
    expect(ask('how do I turn on two factor login').action).toMatchObject({ href: '/account?tab=security' });
    expect(ask('how do I forward my domain to another website').action).toMatchObject({ href: '/connections?tab=domain-forwarding' });
    expect(ask('how do I set up email forwarding').action).toMatchObject({ href: '/connections?tab=email-forwarding' });
    expect(ask('how do I add a mailbox').action).toMatchObject({ href: '/email' });
    expect(ask('how do I turn on auto renew').action).toMatchObject({ href: '/renewals?tab=auto' });
    for (const off of ['who is the prime minister of india', 'what is the weather today', 'tell me a joke', 'write python code to sort a list']) {
      const r = ask(off);
      expect(r.reply).toContain('only help with the Zoiko Domains website');
    }
  });

  it('tells people the app is under maintenance when an announcement says so, and answers normally otherwise', async () => {
    const store = new MemoryStore();
    const app = buildApp(new DomainService(store, new FakeRegistrarAdapter()), new AuthService(store, { exposeDevPreviewOtp: false }), { store });
    const ask = async (message: string) =>
      (await app.inject({ method: 'POST', url: '/v1/support/chat', payload: { message } })).json() as { reply: string; action?: { href: string } };

    expect((await ask('how do I buy a domain?')).reply).not.toMatch(/maintenance/i);

    await store.upsertSiteTicker({ enabled: true, message: 'Scheduled maintenance tonight 10 PM UTC', messages: ['Scheduled maintenance tonight 10 PM UTC'], expiresAt: null });
    const down = await ask('how do I buy a domain?');
    expect(down.reply).toMatch(/under maintenance/i);
    expect(down.reply).toContain('Scheduled maintenance tonight');
    expect(down.action?.href).toBe('/status');

    // An ordinary promo announcement does not trigger it.
    await store.upsertSiteTicker({ enabled: true, message: 'New .tech offer this week', messages: ['New .tech offer this week'], expiresAt: null });
    expect((await ask('how do I buy a domain?')).reply).not.toMatch(/maintenance/i);

    // Switched off again: normal answers.
    await store.upsertSiteTicker({ enabled: false, message: 'Scheduled maintenance tonight', messages: ['Scheduled maintenance tonight'], expiresAt: null });
    expect((await ask('how do I buy a domain?')).reply).not.toMatch(/maintenance/i);
  });

  it('explains DNS record types instead of just opening the DNS page', () => {
    const ask = (message: string) => buildChatbotReply({ message, authenticated: true });
    expect(ask('txt').reply).toMatch(/TXT record stores text/i);
    expect(ask('what is a cname').reply).toMatch(/alias/i);
    expect(ask('what is mx record').reply).toMatch(/mail servers/i);
    expect(ask('how to add a TXT record').reply).toMatch(/Add DNS Record/);
    expect(ask('txt').action).toMatchObject({ autoRedirect: true });
    // Nameserver questions still go to the nameservers tab.
    expect(ask('change my nameservers').action).toMatchObject({ href: '/dns-security?tab=nameservers' });
  });

  it('answers definition questions about common terms accurately', () => {
    const ask = (message: string) => buildChatbotReply({ message, authenticated: true });
    expect(ask('authenticator mens').reply).toMatch(/6-digit code which changes every 30 seconds/);
    expect(ask('what is an authenticator app').reply).toMatch(/Google Authenticator/);
    expect(ask('what is 2fa').reply).toMatch(/second check after your password/);
    expect(ask('what is step up verification').reply).toMatch(/sensitive action/);
    expect(ask('passkey').reply).toMatch(/not available/i);
    expect(ask('what does ttl mean').reply).toMatch(/seconds/);
    expect(ask('what is dns propagation').reply).toMatch(/seen everywhere/);
    expect(ask('what is spf').reply).toMatch(/TXT record/);
    expect(ask('what is auto renew').action).toMatchObject({ href: '/renewals?tab=auto' });
    expect(ask('domain lock meaning').reply).toMatch(/transfer lock/i);
    // Step-by-step requests still get the how-to answer, not a definition.
    expect(ask('how do I enable 2fa').action).toMatchObject({ href: '/account?tab=security' });
    expect(ask('how do I enable 2fa').reply).not.toMatch(/6-digit code which changes/);
  });

  it('auto-adds available domains to cart and reports unavailable ones clearly', () => {
    const availRes = buildChatbotReply({
      message: 'Add sanemsathvika.com to cart.',
      authenticated: true,
      availabilityCheck: {
        domainName: 'sanemsathvika.com',
        displayName: 'sanemsathvika.com',
        available: true,
        premium: false,
        unitPriceMinor: 1299,
        currency: 'USD',
        years: 1,
      },
    });
    expect(availRes.action).toMatchObject({
      type: 'add_to_cart',
      autoAdd: true,
      domain: { domainName: 'sanemsathvika.com' },
    });
    expect(availRes.reply).toMatch(/Added sanemsathvika\.com/i);

    const unavailRes = buildChatbotReply({
      message: 'Add google.com to cart.',
      authenticated: true,
      availabilityCheck: {
        domainName: 'google.com',
        displayName: 'google.com',
        available: false,
        premium: false,
        unitPriceMinor: 1299,
        currency: 'USD',
        years: 1,
      },
    });
    expect(unavailRes.action?.type).toBe('navigate');
    expect(unavailRes.reply).toMatch(/not available|already registered/i);

    const fallbackRes = buildChatbotReply({
      message: 'Add sanemsathvika.com to cart.',
      authenticated: true,
      availabilityCheck: null,
    });
    expect(fallbackRes.reply).toMatch(/couldn't verify live availability/i);
    expect(fallbackRes.action).toMatchObject({ type: 'navigate', href: '/domains/search?q=sanemsathvika.com' });
  });

  it('does not confuse "current" with "currency" on EPP/transfer questions', () => {
    const res = buildChatbotReply({
      message: 'Where to find the EPP code in my current registrar',
      authenticated: true,
      currentPath: '/account',
    });
    expect(res.action).toMatchObject({ type: 'navigate', href: '/transfers' });
    expect(res.reply).not.toMatch(/currency/i);
  });

  it('explains ICANN, RGP, WDRP, IPS tag, and domain holds accurately', () => {
    const ask = (message: string) => buildChatbotReply({ message, authenticated: true });
    expect(ask('what is rgp').reply).toMatch(/Redemption Grace Period/i);
    expect(ask('what is rgp').action).toMatchObject({ href: '/renewals' });
    expect(ask('what is wdrp').reply).toMatch(/15 days|annual/i);
    expect(ask('what is ips tag').reply).toMatch(/REGISTRAR-EU/);
    expect(ask('what is ips tag').action).toMatchObject({ href: '/transfers' });
    expect(ask('what is clienthold').reply).toMatch(/pauses DNS/i);
    expect(ask('what is udrp').reply).toMatch(/dispute/i);
    expect(ask('Explore DNSSEC setup').action).toMatchObject({ href: '/dns-security?tab=dnssec' });
  });

  it('recognizes Customer ID and never pretends a bare number created a support ticket', () => {
    const idReply = buildChatbotReply({
      message: '13363933',
      authenticated: true,
      customerId: '13363933',
    });
    expect(idReply.reply).toContain('13363933');
    expect(idReply.reply).toMatch(/Customer ID/i);
    expect(idReply.reply).not.toMatch(/ticket.*created/i);
    expect(idReply.action).toMatchObject({ href: '/account?tab=security' });

    const otherNum = buildChatbotReply({
      message: '99887766',
      authenticated: true,
      customerId: '13363933',
    });
    expect(otherNum.reply).not.toMatch(/ticket.*created/i);
    expect(otherNum.action).toMatchObject({ href: '/support?tab=requests' });
  });

  it('handles ticket status, webmail login, OTP, dark mode, and account identity accurately', () => {
    const ask = (message: string) =>
      buildChatbotReply({
        message,
        authenticated: true,
        customerId: '13363933',
        userEmail: 'sathvika@zoikogroup.com',
      });
    expect(ask('my tickets').action).toMatchObject({ href: '/support?tab=requests' });
    expect(ask('check ticket status').action).toMatchObject({ href: '/support?tab=requests' });
    expect(ask('webmail login').action).toMatchObject({ href: '/email' });
    expect(ask('otp').action).toMatchObject({ href: '/account?tab=security' });
    expect(ask('dark mode').reply).toMatch(/Moon\/Sun/i);
    expect(ask('what is my email').reply).toContain('sathvika@zoikogroup.com');

    const aiBuilderRes = ask('ai chat builder means');
    expect(aiBuilderRes.reply).toContain('Guided Builder');
    expect(aiBuilderRes.action).toMatchObject({ href: '/zalfie' });

    const widgetsRes = ask('what widgets are in website builder?');
    expect(widgetsRes.reply).toContain('drag-and-drop widgets');
    expect(widgetsRes.reply).not.toMatch(/\bfree\b/i);
    expect(widgetsRes.action).toMatchObject({ href: '/zalfie' });
  });

  it('does not treat a bare extension such as .co.uk as a domain to look up', async () => {
    expect(extractChatbotDomainsFromText('how do i transfer a .co.uk domain to zoiko?')).toEqual([]);
    expect(extractChatbotDomainsFromText('transfer my .org.uk domain')).toEqual([]);
    expect(extractChatbotDomainsFromText('is example.co.uk available?')).toEqual(['example.co.uk']);
    const store = new MemoryStore();
    const app = buildApp(new DomainService(store, new FakeRegistrarAdapter()), new AuthService(store, { exposeDevPreviewOtp: false }), { store });
    const res = (await app.inject({ method: 'POST', url: '/v1/support/chat', payload: { message: 'How do I transfer a .co.uk domain to Zoiko?' } })).json() as { reply: string; action?: { href?: string; label?: string } };
    expect(res.reply).not.toMatch(/not available|already registered/i);
    expect(res.action?.label ?? '').not.toMatch(/Search alternatives/i);
    expect(res.reply).toMatch(/IPS tag/);
    // Signed in, the same question opens Transfers; signed out, the page asks to log in first.
    const signedIn = buildChatbotReply({ message: 'How do I transfer a .co.uk domain to Zoiko?', authenticated: true, domains: [] });
    expect(signedIn.action).toMatchObject({ href: '/transfers' });
    expect(signedIn.reply).not.toMatch(/expiry date/);
    expect(buildChatbotReply({ message: 'how do I transfer a .com domain to Zoiko?', authenticated: true, domains: [] }).reply).toMatch(/EPP/);
  });
  it('answers Zalfie questions about the builder, not Account Security', () => {
    const ask = (message: string) => buildChatbotReply({ message, authenticated: true, domains: [] });
    for (const q of ['How do I use the website builder?', 'What is Zalfie?', 'How do I publish my website?', 'How do I edit sections and alignment in the builder?', 'What widgets are in website builder?']) {
      const r = ask(q);
      expect(r.action, q).toMatchObject({ href: '/zalfie' });
      expect(r.reply, q).not.toMatch(/Account Security|2FA/);
      expect(r.reply, q).not.toContain('/builder');
    }
    expect(ask('How do I edit sections and alignment in the builder?').reply).toMatch(/Alignment/);
    expect(ask('How do I publish my website?').reply).toContain('Publish Live');
    expect(ask('How do I add pages in Zalfie?').reply).toContain('Pages');
    expect(ask('How much does Zalfie cost?').action).toMatchObject({ href: '/zalfie/pricing' });
    expect(ask('How do I edit the header and logo in Zalfie?').reply).toContain('Header');
    expect(ask('How do I undo or reset in Zalfie?').reply).toContain('Undo');
    expect(ask('How do I preview my site on mobile in Zalfie?').reply).toContain('Mobile');
    // .co.uk transfer questions must route to Transfers, not availability search.
    const coUkTransfer = buildChatbotReply({
      message: 'how do i transfer a .co.uk domain to zoiko?',
      authenticated: true,
      domains: [],
      availabilityCheck: {
        domainName: 'co.uk',
        displayName: 'co.uk',
        available: false,
        unitPriceMinor: 999,
        currency: 'USD',
        years: 1,
        premium: false,
      },
    });
    expect(coUkTransfer.action).toMatchObject({ href: '/transfers' });
    expect(coUkTransfer.reply).toMatch(/IPS tag|REGISTRAR-EU/i);
    // Real account-security questions still go to Account Security.
    expect(ask('how do I turn on two factor login').action).toMatchObject({ href: '/account?tab=security' });
  });
});
