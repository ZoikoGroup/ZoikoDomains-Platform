import {
  EXTENSIONS_CATALOG,
  detectChatbotLanguage,
  type ChatbotAction,
  type ChatbotDomainSummary,
  type ChatbotLanguage,
  type ChatbotResponseDto,
  type OrderDto,
} from '@zoiko/shared';

const LANGUAGE_NAMES: Record<ChatbotLanguage, string> = {
  en: 'English',
  hi: 'Hindi',
  es: 'Spanish',
  fr: 'French',
  ar: 'Arabic',
  de: 'German',
  pt: 'Portuguese',
};

const ALLOWED_NAV_ROUTES = new Set([
  '/domains/search',
  '/domains',
  '/builder',
  '/zalfie',
  '/zalfie/pricing',
  '/zalfie/billing',
  '/dns-security',
  '/dns-security?tab=templates',
  '/dns-security?tab=nameservers',
  '/dns-security?tab=dnssec',
  '/transfers',
  '/renewals',
  '/billing/orders',
  '/cart',
  '/connections',
  '/connections?tab=domain-forwarding',
  '/connections?tab=email-forwarding',
  '/connections?tab=email',
  '/email',
  '/email?tab=users',
  '/email?tab=forwards',
  '/email?tab=domains',
  '/email?tab=billing',
  '/bulk',
  '/renewals?tab=auto',
  '/renewals?tab=expired',
  '/transfers?tab=outbound',
  '/transfers?tab=status',
  '/billing/orders?tab=payment-methods',
  '/billing/orders?tab=tax-details',
  '/billing/orders?tab=refunds',
  '/account?tab=notifications',
  '/support?tab=contact',
  '/support?tab=requests',
  '/support?tab=abuse',
  '/dns-security?tab=history',
  '/account',
  '/account?tab=security',
  '/support',
  '/docs',
  '/status',
  '/abuse',
]);

const PUBLIC_NAV_ROUTES = new Set([
  '/domains/search',
  '/docs',
  '/status',
  '/abuse',
  '/support',
]);

const POPULAR_TLD_PRICING = EXTENSIONS_CATALOG
  .map((e) => `${e.tld}: reg $${(e.registrationMinor / 100).toFixed(2)}, renew $${(e.renewalMinor / 100).toFixed(2)}`)
  .join(' | ');

/** Built per request: the long price list is only sent when the question is about prices, so the prompt stays small (the model has a tight per-minute token budget). */
const PRICE_QUESTION = /pric|cost|cheap|expens|how much|fee|renew|extension|tld|compar|vs\b|better|\.[a-z]{2,}\b|currency|inr|usd|eur|gbp/i;
const buildSystemKnowledge = (message: string) => `You are Zoiko Assistant, the smart customer support assistant for Zoiko Domains (part of Zoiko Group Inc.).
Rules:
1. Reply concisely in 2-4 clear, helpful sentences in the EXACT same language as the user's message (if Hindi, reply in Hindi; if Spanish, reply in Spanish; if Arabic, reply in Arabic; etc.).
2. Answer the user's ACTUAL question directly in the first sentence. Never reply with a generic price list or page redirect when they asked something else (comparisons, recommendations, how-to, "what happens if...", "is X free"). The "Reference answer" in the context holds verified platform facts: use only the parts that help, never paste it blindly. For general domain-industry questions (which extension to choose, how DNS, WHOIS, transfers, SSL or email work) give accurate general knowledge and tie it to Zoiko features and catalog prices. If the user is not signed in and asks about their own account data, answer in general terms and say they can sign in to see their own details. If you are not sure about a Zoiko-specific fact, say what you do know and suggest contacting support at /support instead of guessing.
3. Never invent prices, policies or account data. Only use the catalog prices, exchange rates, or live user context provided. When comparing extensions, compare registration AND renewal price, and say which fits the user's stated purpose.
4. SCOPE: you ONLY answer questions about the Zoiko Domains website and its main features (see the Website map below): domain search and registration, pricing, cart and checkout, renewals, transfers, DNS and security, Zalfie, the Website Builder (/zalfie — Guided Builder / AI chat builder, Edit Fields, widgets, Navigator), Connections (website, domain forwarding, email forwarding), Zoiko Mail and webmail, bulk tools, billing and invoices, account and security settings, support and abuse reporting, docs, and service status. Note: "AI chat builder" / "AI builder" / "Guided Builder" in Zoiko Domains refers to the Guided Builder inside Zalfie, the Website Builder (/zalfie), never a third-party chatbot tool. General domain concepts are fine only to explain how one of these features works. Do NOT answer anything else (weather, news, sports, cooking, entertainment, general coding or homework, opinions, other companies' products, or how to use other websites). For those, reply in one short sentence that you only help with Zoiko Domains (do not suggest other websites, searches or resources), then offer 2 relevant website topics. Zoiko Group's other products may be named in one line with their website, but give no further detail. Never claim to have done an action you cannot do from chat (and never claim a support ticket was created or invent a ticket number); tell the user the exact page and steps instead.
5. Always return valid JSON with this exact shape:
   {
     "reply": "your concise answer",
     "suggestions": ["short follow-up 1", "short follow-up 2"],
     "navigateHref": "/optional/route-from-allowlist",
     "navigateLabel": "Open Page"
   }
   Only include "navigateHref" and "navigateLabel" when opening a page clearly helps the user.

Website map (customer area; menu names exactly as shown in the left sidebar):
- Overview (/overview): domain counts, expiring soon, quick actions, recent activity, account and billing summary.
- My Domains (/domains): All Domains, Contacts & Verification. Domain search: /domains/search. Cart: /cart (top-right cart icon), then Checkout.
- Renewals & Recovery (/renewals): Upcoming Renewals, Expired Domains, Auto-Renewal, Renewal History.
- Transfers (/transfers): Transfer to Zoiko, Transfer from Zoiko, Transfer Status.
- DNS & Security (/dns-security): DNS Management, One-click Setup, Nameservers, Subdomains, Child NS, Redirects, DNSSEC, Add-ons, DNS History, Domain Security.
- Bulk Tools (/bulk): Bulk Search, Bulk Registration, Bulk Transfer, Bulk DNS, Bulk History.
- Email (/email): Overview, Email Users, Forwards, Domains & DNS, Plan & Billing, and Open Webmail (webmail at mail.zoikodomains.com). Zoiko Mail is paid per mailbox, billed monthly or yearly; current plan prices are shown under Email > Plan & Billing and in cart/checkout (never quote a mail price from memory).
- Connections (/connections): Connect a Website, Use Another Email Provider, Domain Forwarding (301 permanent or 302 temporary URL redirects, can keep the path), Email Forwarding. Forwarding works for domains in the user's own workspace that use Zoiko nameservers.
- Zalfie, the Website Builder (/zalfie; the old /builder address opens it; plans at /zalfie/pricing and billing at /zalfie/billing): AI website builder for a Zoiko domain (never invent prices; refer plan/pricing questions to /zalfie/pricing or Support). Starts with a 5-step setup wizard (Category, About, Look & Brand with colours/fonts/logo, Content & Links, Pages & Finish — all optional with "Decide for me"). Inside the editor, there are three tabs on the left: (1) Guided Builder (AI chat) to generate and refine copy, layout, sections, and styles via chat prompts with suggestions, Copy, and "Reset to before this message"; (2) Edit Fields with drag-and-drop widgets (Heading, Text, Image, Button, Divider, Spacer, Image Card, Bullets, Points, Quote, Accordion, Gallery, Social Links, Pricing Card, Stats, Price list, Reviews), Content/Style/Advanced tabs, Outer Section selection, Reset Field, Apply to all for cards, Header/Footer/Logo editing, and independent Desktop & Mobile overrides; (3) Pages tab to add and edit extra pages (About, Services, Contact, Privacy Policy, Terms, Blank). Also includes Undo/Redo (Ctrl+Z / Ctrl+Y), Desktop/Mobile preview, Full Preview with shareable preview links, Save Draft, Publish Live, Unpublish, and previous-version rollback.
- Billing & Orders (/billing/orders): Orders & Invoices (PDF invoices), Payment Methods, Billing & Tax Details, Refunds & Credits. Account Settings (/account): Profile, Security (authenticator-app 2FA, email 2FA, sessions), Notification Preferences, default currency.
- Help & Support (/support): Help Center, Contact Support (opens a ticket with a reference like #12345678-1), My Support Requests, Report Abuse (/abuse also works without login). Docs: /docs. Service Status: /status. Notification bell and dark-mode toggle are in the top bar; this assistant also supports voice input and many languages.
- Checkout: choose term (1-10 years), optional free WHOIS privacy, optional Zoiko Mail, optional auto-renew, one promo code per order, accept the Registration Agreement, pay by card (Stripe). Completed registrations are final.
- Admin console is for Zoiko staff only; never explain it or reveal anything about it.

Allowed navigation routes:
${Array.from(ALLOWED_NAV_ROUTES).join(', ')}

Platform Facts:
- Zoiko Domains supports ${EXTENSIONS_CATALOG.length} domain extensions. ${PRICE_QUESTION.test(message) ? `Catalog pricing (USD, registration/renewal per year): ${POPULAR_TLD_PRICING}.` : 'For exact prices of an extension, say they are shown live in Domain Search and the Extensions list (never quote a price you were not given).'} Registration is 1-10 years (.ai requires 2-year minimum).
- Every domain includes FREE CORE Domain Protection (registrar transfer lock, DNSSEC, authoritative DNS) and FREE WHOIS Privacy Protection.
- DNS & Security: A, AAAA, CNAME, MX, TXT, SRV, CAA, NS records, custom nameservers, child NS/glue, subdomains, DNS history rollback, and One-Click DNS Setup (Google Workspace, Microsoft 365, Vercel, Netlify).
- Websites & Email: 301/302 URL forwarding, email forwarding, domain parking.
- Renewals & Transfers: Manual/auto-renew (runs ~14 days before expiry), ~30-day expired grace + ~30-day Redemption Grace Period (RGP restore); inbound transfers add +1 year and require unlock + EPP auth code (except .uk/.co.uk/.org.uk, which order first and then set Nominet IPS tag to REGISTRAR-EU); ICANN enforces a 60-day transfer lock after new registrations or owner changes.
- ICANN & Holds: New registrations and contact email edits require ICANN registrant verification within 15 days; annual WDRP reminders ask registrants to review WHOIS details; clientHold/serverHold pause DNS for compliance/billing/abuse, and UDRP locks freeze transfers during disputes.
- Billing & Currency: Display currency supports USD (1), INR (85), EUR (0.92), GBP (0.79), CAD (1.38), AUD (1.54); card checkout settles in USD via Stripe. Supports promo/coupon codes (1 per order), account credits, PDF invoices, VAT/GST tax IDs & tax exemptions, and full/partial refunds with numbered credit notes.
- Navigation rule: Only include "navigateHref" when it matches the user's topic (e.g. /transfers for EPP/transfers, /dns-security for DNS/SSL/WHOIS privacy, /renewals for expiry/RGP, /billing/orders for invoices/refunds, /account ONLY for profile/2FA/currency/notifications). Do NOT suggest /account for transfer or DNS questions.
- Nameservers: Zoiko default nameservers are ns1.zoikodomains.com and ns2.zoikodomains.com (never invent other hostnames). Customers can switch to custom nameservers under DNS & Security > Nameservers.
- Refunds: domain registrations and renewals are final once completed (no cancellations or refunds, including for spelling mistakes), so customers should verify the name, extension and term before paying. The card is only charged if the registration succeeds. Refunds issued by Zoiko come with a numbered credit note; invoices and credit notes are PDFs in Billing & Orders.
- Security: TOTP authenticator-app 2FA (passkeys are NOT available), active session management, ICANN 15-day email verification, public abuse reporting (/abuse), live service status (/status).
- Zoiko Group Inc. (zoikogroup.com) also runs other products (Zoiko Mail zoikomail.com, Zoiko Cloud zoikocloud.com, Zoiko iD zoikoid.com, Zoiko Communications zoikocomm.com, and more). Name them in one line only; give no further detail.`;

interface LlmStructuredOutput {
  reply?: string;
  suggestions?: string[];
  navigateHref?: string;
  navigateLabel?: string;
}

function parseLlmJson(rawText: string): LlmStructuredOutput | null {
  const cleaned = rawText.trim().replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  try {
    return JSON.parse(cleaned) as LlmStructuredOutput;
  } catch {
    return cleaned ? { reply: cleaned } : null;
  }
}

async function callGroq(prompt: string, apiKey: string, system: string): Promise<LlmStructuredOutput | null> {
  const configuredModel = process.env.GROQ_MODEL?.trim();
  const candidates = Array.from(
    new Set(
      [configuredModel, 'openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b'].filter(
        (m): m is string => Boolean(m),
      ),
    ),
  );

  // Reasoning models (gpt-oss) sometimes fail Groq's strict JSON mode: retry the same model once
  // in plain mode (the reply is parsed leniently), then try the next model. Overall cap keeps chat snappy.
  const deadline = Date.now() + 14_000;
  for (const model of candidates) {
    for (const jsonMode of [true, false]) {
      const remaining = deadline - Date.now();
      if (remaining < 1_500) return null;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), Math.min(8_000, remaining));
      try {
        const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          signal: controller.signal,
          body: JSON.stringify({
            model,
            temperature: 0.3,
            max_tokens: 500,
            ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
            ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
            messages: [
              { role: 'system', content: system },
              { role: 'user', content: prompt },
            ],
          }),
        });
        if (res.status === 404) break; // model not available: next model
        if (res.status === 401 || res.status === 403 || res.status === 429) return null;
        if (!res.ok) continue; // e.g. JSON-mode failure: retry plain, then next model
        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = json.choices?.[0]?.message?.content;
        const parsed = content ? parseLlmJson(content) : null;
        if (parsed?.reply?.trim()) return parsed;
      } catch {
        // timeout / network: fall through to the next attempt
      } finally {
        clearTimeout(timeoutId);
      }
    }
  }
  return null;
}

async function callGemini(prompt: string, apiKey: string, system: string): Promise<LlmStructuredOutput | null> {
  const model = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 2_800);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: `${system}\n\n${prompt}` }] }],
          generationConfig: {
            temperature: 0.35,
            maxOutputTokens: 350,
            responseMimeType: 'application/json',
          },
        }),
      },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const content = json.candidates?.[0]?.content?.parts?.[0]?.text;
    return content ? parseLlmJson(content) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

const PRESERVE_ACTION_TYPES = new Set([
  'add_to_cart',
  'domain_suggestions',
  'toggle_domain_setting',
  'toggle_autorenew',
  'open_ticket_form',
]);

/** Questions (what/how/which/compare/is it...) need a real answer, not a canned page redirect. */
function isInformationalQuestion(message: string): boolean {
  const m = message.trim().toLowerCase();
  return (
    m.includes('?') ||
    /^(what|whats|how|why|which|when|where|who|is|are|can|could|does|do|did|will|would|should|explain|tell me|compare|difference)\b/.test(m) ||
    /\b(vs|versus|better|best|difference|recommend|professional|worth|safe|should i|how long|how much|what happens)\b/.test(m)
  );
}

const LOGIN_PREFIX = /^Please login first[^.]*\.\s*/i;

export async function enhanceChatbotReplyWithLlm(input: {
  message: string;
  baseResponse: ChatbotResponseDto;
  authenticated: boolean;
  currentPath?: string;
  language?: ChatbotLanguage | 'auto';
  domains?: ChatbotDomainSummary[];
  orders?: OrderDto[];
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
}): Promise<ChatbotResponseDto> {
  const groqKey = process.env.GROQ_API_KEY?.trim();
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (!groqKey && !geminiKey) {
    return input.baseResponse;
  }

  const informational = isInformationalQuestion(input.message);

  // Keep verified interactive actions fast & deterministic. A login guard only applies to commands,
  // not to questions, which should simply be answered.
  if (
    (input.baseResponse.action && PRESERVE_ACTION_TYPES.has(input.baseResponse.action.type)) ||
    (!informational && input.baseResponse.reply.startsWith('Please login first'))
  ) {
    return input.baseResponse;
  }

  // Skip external model call when deterministic engine already gave a direct verified action (unless it's the generic fallback or a long multi-part query)
  const wordCount = input.message.trim().split(/\s+/).length;
  const isGenericFallback = input.baseResponse.reply.startsWith("I'm focused on helping");
  if (input.baseResponse.action && !isGenericFallback && wordCount <= 8 && !informational) {
    return input.baseResponse;
  }

  const detectedLang =
    input.language && input.language !== 'auto'
      ? input.language
      : detectChatbotLanguage(input.message);

  const contextLines: string[] = [
    `User language: ${LANGUAGE_NAMES[detectedLang]} (always reply in this language).`,
    `User authenticated: ${input.authenticated ? 'yes' : 'no'}.`,
  ];
  if (input.currentPath) {
    contextLines.push(`Current page: ${input.currentPath}`);
  }
  if (input.domains && input.domains.length > 0) {
    contextLines.push(
      `User domains (${input.domains.length}): ${input.domains
        .slice(0, 8)
        .map(
          (d) =>
            `${d.nameULabel} (state=${d.lifecycleState ?? 'ACTIVE'}, expires=${d.expiresAt ?? 'n/a'}, autoRenew=${Boolean(d.autoRenew)}, lock=${Boolean(d.registrarLock)}, dnssec=${Boolean(d.dnssecEnabled)}, privacy=${Boolean(d.privacyEnabled)})`,
        )
        .join('; ')}`,
    );
  }
  if (input.orders && input.orders.length > 0) {
    contextLines.push(
      `User orders (${input.orders.length}): latest=${input.orders[0]!.fulfillmentState} ($${(input.orders[0]!.totalMinor / 100).toFixed(2)} ${input.orders[0]!.currency})`,
    );
  }
  contextLines.push(`Reference answer: ${input.baseResponse.reply.replace(LOGIN_PREFIX, '')}`);

  const historyText = (input.history ?? [])
    .slice(-6)
    .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.text}`)
    .join('\n');

  const prompt = [
    'Context:',
    ...contextLines,
    historyText ? `\nRecent conversation:\n${historyText}` : '',
    `\nUser message: ${input.message}`,
    '\nRespond in JSON now:',
  ]
    .filter(Boolean)
    .join('\n');

  const preferGemini = process.env.CHATBOT_LLM_PROVIDER?.trim().toLowerCase() === 'gemini';
  let parsed: LlmStructuredOutput | null = null;
  if (preferGemini) {
    if (geminiKey) parsed = await callGemini(prompt, geminiKey, buildSystemKnowledge(input.message));
    if (!parsed && groqKey) parsed = await callGroq(prompt, groqKey, buildSystemKnowledge(input.message));
  } else {
    if (groqKey) parsed = await callGroq(prompt, groqKey, buildSystemKnowledge(input.message));
    if (!parsed && geminiKey) parsed = await callGemini(prompt, geminiKey, buildSystemKnowledge(input.message));
  }

  const replyText = parsed?.reply?.trim();
  if (!replyText) {
    if (informational) {
      // No model answer available: drop the login redirect, keep the verified facts.
      const { action: _drop, ...rest } = input.baseResponse;
      const keep = input.baseResponse.action && input.baseResponse.action.type === 'navigate' && !input.baseResponse.action.href.startsWith('/login')
        ? { action: { ...input.baseResponse.action, autoRedirect: false } }
        : {};
      return { ...rest, reply: input.baseResponse.reply.replace(LOGIN_PREFIX, ''), ...keep };
    }
    return input.baseResponse;
  }

  let nextAction: ChatbotAction | undefined = input.baseResponse.action;
  if (informational && nextAction?.type === 'navigate') {
    // The user asked a question: never jump to another page on their behalf, and never to the sign-in page.
    nextAction = nextAction.href.startsWith('/login') ? undefined : { ...nextAction, autoRedirect: false };
  }
  if (!nextAction && parsed?.navigateHref && ALLOWED_NAV_ROUTES.has(parsed.navigateHref)) {
    if (input.authenticated || PUBLIC_NAV_ROUTES.has(parsed.navigateHref)) {
      nextAction = {
        type: 'navigate',
        label: parsed.navigateLabel?.trim() || 'Open Page',
        href: parsed.navigateHref,
        autoRedirect: false,
      };
    }
  }

  const nextSuggestions =
    Array.isArray(parsed?.suggestions) && parsed.suggestions.length > 0
      ? parsed.suggestions.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, 3)
      : input.baseResponse.suggestions;

  const { action: _baseAction, ...baseWithoutAction } = input.baseResponse;
  return {
    ...baseWithoutAction,
    reply: replyText,
    ...(nextAction ? { action: nextAction } : {}),
    ...(nextSuggestions ? { suggestions: nextSuggestions } : {}),
  };
}
