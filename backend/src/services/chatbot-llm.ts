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
  '/dns-security',
  '/dns-security?tab=templates',
  '/dns-security?tab=nameservers',
  '/dns-security?tab=dnssec',
  '/transfers',
  '/renewals',
  '/billing/orders',
  '/cart',
  '/connections',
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

const POPULAR_TLD_PRICING = EXTENSIONS_CATALOG.slice(0, 12)
  .map((e) => `${e.tld}: reg $${(e.registrationMinor / 100).toFixed(2)}, renew $${(e.renewalMinor / 100).toFixed(2)}`)
  .join(' | ');

const SYSTEM_KNOWLEDGE = `You are Zoiko Assistant, the smart customer support assistant for Zoiko Domains (part of Zoiko Group Inc.).
Rules:
1. Reply concisely in 2-4 clear, helpful sentences in the EXACT same language as the user's message (if Hindi, reply in Hindi; if Spanish, reply in Spanish; if Arabic, reply in Arabic; etc.).
2. Never say "I don't know" or "Sorry I cannot connect". Always give a helpful, accurate answer grounded in the facts below.
3. Never invent prices or fake account data. Only use the catalog prices, exchange rates, or live user context provided.
4. Stay strictly on-topic for Zoiko Domains, domain management (buying, pricing, DNS, SSL, email, transfers, renewals, WHOIS privacy, billing, security, account settings), and Zoiko Group services. If the user asks something unrelated to this website or domains (such as weather, cooking, sports, movies, or general coding), politely explain that you only assist with Zoiko Domains and Zoiko services, and offer relevant website topics.
5. Always return valid JSON with this exact shape:
   {
     "reply": "your concise answer",
     "suggestions": ["short follow-up 1", "short follow-up 2"],
     "navigateHref": "/optional/route-from-allowlist",
     "navigateLabel": "Open Page"
   }
   Only include "navigateHref" and "navigateLabel" when opening a page clearly helps the user.

Allowed navigation routes:
${Array.from(ALLOWED_NAV_ROUTES).join(', ')}

Platform Facts:
- Zoiko Domains supports ${EXTENSIONS_CATALOG.length} domain extensions. Sample pricing (USD): ${POPULAR_TLD_PRICING}. Registration is 1-10 years (.ai requires 2-year minimum).
- Every domain includes FREE CORE Domain Protection (registrar transfer lock, DNSSEC, authoritative DNS) and FREE WHOIS Privacy Protection.
- DNS & Security: A, AAAA, CNAME, MX, TXT, SRV, CAA, NS records, custom nameservers, child NS/glue, subdomains, DNS history rollback, and One-Click DNS Setup (Google Workspace, Microsoft 365, Vercel, Netlify).
- Websites & Email: 301/302 URL forwarding, email forwarding, domain parking.
- Renewals & Transfers: Manual/auto-renew (runs ~14 days before expiry), 30-day grace + 30-day redemption restore; inbound transfers add +1 year and require unlock + EPP auth code; ICANN enforces a 60-day transfer lock after new registrations or owner changes.
- Billing & Currency: Display currency supports USD (1), INR (85), EUR (0.92), GBP (0.79), CAD (1.38), AUD (1.54); card checkout settles in USD via Stripe. Supports promo/coupon codes (1 per order), PDF invoices, VAT/GST tax IDs, and refunds.
- Security: TOTP 2FA, passkeys, active session management, ICANN 15-day email verification, public abuse reporting (/abuse), live service status (/status).
- Zoiko Group Inc. (zoikogroup.com, Sacramento CA & London UK):
  * ZoikoTech Inc.: Zoiko Domains, Zoiko Mail (zoikomail.com - business email & calendar), Zoiko Cloud (zoikocloud.com - cloud hosting), Zoiko iD (zoikoid.com - identity & SSO), ZoikoTime, ZoikoSuite / Zoiko Payroll / Zoiko HR, ZoikoNex, ZoikoShield / ZoikoAssure, BookingOrbit, ZoikoPal, ZoikoSema, ZoikoStream.
  * Zoiko Communications Group (zoikocomm.com): Zoiko Mobile (USA & UK), Zoiko Orbit (global eSIM/SIM across 200+ countries), Zoiko Telecom Ltd (UK), GoLite Mobile, DriverX Mobile.
  * Zoiko Healthcare (ZoikoMeds), Zoiko Supply Group, and Financial Services & Fintech.`;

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

async function callGroq(prompt: string, apiKey: string): Promise<LlmStructuredOutput | null> {
  const configuredModel = process.env.GROQ_MODEL?.trim();
  const candidates = Array.from(
    new Set(
      [configuredModel, 'openai/gpt-oss-20b', 'llama-3.3-70b-versatile', 'qwen/qwen3.8-27b'].filter(
        (m): m is string => Boolean(m),
      ),
    ),
  );

  for (const model of candidates) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3_500);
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
          temperature: 0.35,
          max_tokens: 800,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: SYSTEM_KNOWLEDGE },
            { role: 'user', content: prompt },
          ],
        }),
      });
      if (res.status === 404) {
        continue;
      }
      if (!res.ok) return null;
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = json.choices?.[0]?.message?.content;
      return content ? parseLlmJson(content) : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timeoutId);
    }
  }
  return null;
}

async function callGemini(prompt: string, apiKey: string): Promise<LlmStructuredOutput | null> {
  const model = process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash';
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
          contents: [{ role: 'user', parts: [{ text: `${SYSTEM_KNOWLEDGE}\n\n${prompt}` }] }],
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

  // Keep verified interactive actions, currency conversions, and login guards fast & deterministic
  if (
    (input.baseResponse.action && PRESERVE_ACTION_TYPES.has(input.baseResponse.action.type)) ||
    input.baseResponse.reply.startsWith('Please login first')
  ) {
    return input.baseResponse;
  }

  // Skip external model call when deterministic engine already gave a direct verified action (unless it's the generic fallback or a long multi-part query)
  const wordCount = input.message.trim().split(/\s+/).length;
  const isGenericFallback = input.baseResponse.reply.startsWith("I'm focused on helping");
  if (input.baseResponse.action && !isGenericFallback && wordCount <= 8) {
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
  contextLines.push(`Reference answer: ${input.baseResponse.reply}`);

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
    if (geminiKey) parsed = await callGemini(prompt, geminiKey);
    if (!parsed && groqKey) parsed = await callGroq(prompt, groqKey);
  } else {
    if (groqKey) parsed = await callGroq(prompt, groqKey);
    if (!parsed && geminiKey) parsed = await callGemini(prompt, geminiKey);
  }

  const replyText = parsed?.reply?.trim();
  if (!replyText) {
    return input.baseResponse;
  }

  let nextAction: ChatbotAction | undefined = input.baseResponse.action;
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

  return {
    ...input.baseResponse,
    reply: replyText,
    ...(nextAction ? { action: nextAction } : {}),
    ...(nextSuggestions ? { suggestions: nextSuggestions } : {}),
  };
}
