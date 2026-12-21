/**
 * Text drafting for the website builder. Asks Groq first and Google Gemini second, using the same
 * keys as the chatbot (GROQ_API_KEY, GEMINI_API_KEY). Returns the raw text and how many tokens
 * were used, so the caller can count spend. Prompts and replies are never logged.
 */

export interface AiTextRequest {
  system: string;
  user: string;
}

export interface AiTextResult {
  text: string;
  /** Tokens as reported by the provider; undefined when it did not say (the caller then estimates). */
  inputTokens?: number;
  outputTokens?: number;
}

/** Returns null when no provider could answer (not configured, rate-limited, timed out, error). */
export type AiTextProvider = (req: AiTextRequest) => Promise<AiTextResult | null>;

const TIMEOUT_MS = 20_000;

async function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await run(controller.signal);
  } catch {
    return null; // timeout or network error
  } finally {
    clearTimeout(timer);
  }
}

async function callGroq(req: AiTextRequest, apiKey: string, allowModelFallback: boolean): Promise<AiTextResult | null> {
  const primaryModel = process.env.GROQ_MODEL?.trim() || 'openai/gpt-oss-120b';
  const send = (model: string, useJsonMode: boolean) =>
    withTimeout(async (signal) => {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        signal,
        body: JSON.stringify({
          model,
          temperature: 0.25,
          max_tokens: model.startsWith('openai/gpt-oss') ? 1800 : 1200,
          ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'medium' } : {}),
          ...(useJsonMode ? { response_format: { type: 'json_object' } } : {}),
          messages: [
            { role: 'system', content: req.system },
            { role: 'user', content: req.user },
          ],
        }),
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        console.warn(`[website-ai] Groq HTTP ${res.status}: ${errBody.slice(0, 200)}`);
        return { errStatus: res.status } as const;
      }
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const text = json.choices?.[0]?.message?.content;
      if (!text) return null;
      return { text, inputTokens: json.usage?.prompt_tokens, outputTokens: json.usage?.completion_tokens };
    });

  const sendModel = async (model: string): Promise<AiTextResult | { errStatus: number } | null> => {
    const firstTry = await send(model, true);
    if (firstTry && 'errStatus' in firstTry && firstTry.errStatus === 400) {
      return send(model, false);
    }
    return firstTry;
  };

  const tryFallbacks = async () => {
    if (!allowModelFallback) return null;
    for (const alt of ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b']) {
      if (alt === primaryModel) continue;
      const altRes = await sendModel(alt);
      if (altRes && !('errStatus' in altRes)) return altRes;
    }
    return null;
  };

  const first = await sendModel(primaryModel);
  if (!first) return tryFallbacks();
  if ('errStatus' in first) {
    if (first.errStatus === 400 || first.errStatus === 429) return tryFallbacks();
    return null;
  }
  return first;
}

async function callGemini(req: AiTextRequest, apiKey: string): Promise<AiTextResult | null> {
  const model = process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash';
  return withTimeout(async (signal) => {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        // The key goes in a header, not the address, so it cannot end up in a log line.
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: req.system }] },
          contents: [{ role: 'user', parts: [{ text: req.user }] }],
          generationConfig: { temperature: 0.5, maxOutputTokens: 1800, responseMimeType: 'application/json' },
        }),
      },
    );
    if (!res.ok) {
      console.warn(`[website-ai] Groq HTTP ${res.status}`);
      return null;
    }
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };
    const text = json.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) return null;
    return { text, inputTokens: json.usageMetadata?.promptTokenCount, outputTokens: json.usageMetadata?.candidatesTokenCount };
  });
}

/** The configured provider chain, or null when no key is set (templates are used instead). */
export function createWebsiteAiProvider(env: NodeJS.ProcessEnv = process.env): AiTextProvider | null {
  const groqKey = env.GROQ_API_KEY?.trim();
  const geminiKey = env.GEMINI_API_KEY?.trim();
  if (!groqKey && !geminiKey) return null;
  return async (req) => {
    if (groqKey) {
      const r = await callGroq(req, groqKey, !geminiKey);
      if (r) return r;
    }
    if (geminiKey) return callGemini(req, geminiKey);
    return null;
  };
}
