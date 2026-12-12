import { describe, expect, it } from 'vitest';
import { buildChatbotReply } from '@zoiko/shared';
import { buildApp } from '../src/app.js';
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
});
