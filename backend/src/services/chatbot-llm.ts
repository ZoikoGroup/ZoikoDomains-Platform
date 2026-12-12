import {
  EXTENSIONS_CATALOG,
  detectChatbotLanguage,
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

const SYSTEM_KNOWLEDGE = `You are Zoiko Assistant, the official customer support assistant for Zoiko Domains (part of Zoiko Group Inc.).
Rules:
1. Reply concisely in 2-4 clear sentences in the EXACT same language as the user's message (if Hindi, reply in Hindi; if Spanish, reply in Spanish; if Arabic, reply in Arabic; etc.).
2. Never say "I don't know" or "Sorry I cannot connect". Always give a helpful, accurate answer.
3. Never invent prices or fake account data. Only use the facts below or the live user context provided.
4. Keep the tone friendly, helpful, and direct.

Platform Facts:
- Zoiko Domains supports ${EXTENSIONS_CATALOG.length} domain extensions (.com, .ai, .io, .net, .org, .co, .app, .dev, .in, .uk, etc.). Registration is 1-10 years (.ai requires 2-year minimum).
- Every domain includes FREE CORE Domain Protection (registrar transfer lock, DNSSEC, authoritative DNS) and FREE WHOIS Privacy Protection.
- DNS & Security: A, AAAA, CNAME, MX, TXT, SRV, CAA, NS records, custom nameservers, child NS/glue, subdomains, DNS history rollback, and One-Click DNS Setup (Google Workspace, Microsoft 365, Vercel, Netlify).
- Websites & Email: 301/302 URL forwarding, email forwarding, domain parking.
- Renewals & Transfers: Manual/auto-renew (runs ~14 days before expiry), 30-day grace + 30-day redemption restore; inbound transfers add +1 year and require unlock + EPP auth code; ICANN enforces a 60-day transfer lock after new registrations or owner changes.
- Billing: Stripe checkout (settles in USD; display currency supports USD, INR, EUR, GBP, etc.), promo/coupon codes (percentage or fixed-amount, 1 per order), PDF invoices, VAT/GST tax IDs, refunds.
- Security: TOTP 2FA, passkeys, active session management, ICANN 15-day email verification, public abuse reporting (/abuse), live service status (/status).
- Zoiko Group Inc. (zoikogroup.com, Sacramento CA & London UK):
  * ZoikoTech Inc.: Zoiko Domains, Zoiko Mail (zoikomail.com - business email & calendar), Zoiko Cloud (zoikocloud.com - cloud hosting), Zoiko iD (zoikoid.com - identity & SSO), ZoikoTime, ZoikoSuite / Zoiko Payroll / Zoiko HR, ZoikoNex, ZoikoShield / ZoikoAssure, BookingOrbit, ZoikoPal, ZoikoSema, ZoikoStream.
  * Zoiko Communications Group (zoikocomm.com): Zoiko Mobile (USA & UK), Zoiko Orbit (global eSIM/SIM across 200+ countries), Zoiko Telecom Ltd (UK), GoLite Mobile, DriverX Mobile.
  * Zoiko Healthcare (ZoikoMeds), Zoiko Supply Group, and Financial Services & Fintech.`;

export async function enhanceChatbotReplyWithLlm(input: {
  message: string;
  baseResponse: ChatbotResponseDto;
  authenticated: boolean;
  domains?: ChatbotDomainSummary[];
  orders?: OrderDto[];
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
}): Promise<ChatbotResponseDto> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return input.baseResponse;
  }

  // Keep deterministic responses intact for direct action/login-guard messages when English
  const detectedLang = detectChatbotLanguage(input.message);
  const model = process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash';

  const contextLines: string[] = [
    `User language detected: ${LANGUAGE_NAMES[detectedLang]} (always match the user's language).`,
    `User authenticated: ${input.authenticated ? 'yes' : 'no'}.`,
  ];
  if (input.domains && input.domains.length > 0) {
    contextLines.push(
      `User domains (${input.domains.length}): ${input.domains
        .slice(0, 8)
        .map((d) => `${d.nameULabel} (${d.lifecycleState ?? 'ACTIVE'}, autoRenew=${Boolean(d.autoRenew)})`)
        .join(', ')}`,
    );
  }
  if (input.orders && input.orders.length > 0) {
    contextLines.push(`User orders count: ${input.orders.length}, latest state: ${input.orders[0]!.fulfillmentState}`);
  }
  contextLines.push(`Verified baseline answer: ${input.baseResponse.reply}`);

  const historyText = (input.history ?? [])
    .slice(-4)
    .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.text}`)
    .join('\n');

  const prompt = [
    SYSTEM_KNOWLEDGE,
    '',
    'Context:',
    ...contextLines,
    historyText ? `\nRecent conversation:\n${historyText}` : '',
    `\nUser message: ${input.message}`,
    '\nWrite the final helpful assistant reply:',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4_500);
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.35,
            maxOutputTokens: 260,
          },
        }),
      },
    );
    clearTimeout(timeoutId);
    if (!res.ok) return input.baseResponse;

    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const llmText = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!llmText) return input.baseResponse;

    return {
      ...input.baseResponse,
      reply: llmText,
    };
  } catch {
    return input.baseResponse;
  }
}
