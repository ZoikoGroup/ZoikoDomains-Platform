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

const TIMEOUT_MS = 40_000;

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
          // A full page (6 to 9 sections, a design and sample blocks) is long, and a reasoning model spends part of the
          // allowance thinking first: too small a limit leaves it with no answer at all.
          max_tokens: model.startsWith('openai/gpt-oss') ? 7000 : 3500,
          ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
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
        // Groq says how long to wait when a per-minute limit is hit ("try again in 157.5ms" / "2.4s").
        const wait = /try again in ([\d.]+)(ms|s)\b/i.exec(errBody);
        const waitMs = wait ? Math.ceil(parseFloat(wait[1]!) * (wait[2]!.toLowerCase() === 's' ? 1000 : 1)) : 0;
        return { errStatus: res.status, waitMs } as const;
      }
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const text = json.choices?.[0]?.message?.content;
      if (!text) {
        console.warn(`[website-ai] Groq returned no text (finish_reason: ${json.choices?.[0]?.finish_reason ?? 'unknown'})`);
        return null;
      }
      return { text, inputTokens: json.usage?.prompt_tokens, outputTokens: json.usage?.completion_tokens };
    });

  const sendModel = async (model: string): Promise<AiTextResult | { errStatus: number } | null> => {
    let attempt = await send(model, true);
    if (attempt && 'errStatus' in attempt && attempt.errStatus === 400) attempt = await send(model, false);
    // A short wait for the per-minute limit to clear is better than falling back to standard text.
    for (let i = 0; i < 2 && attempt && 'errStatus' in attempt && attempt.errStatus === 429 && attempt.waitMs && attempt.waitMs <= 15_000; i++) {
      await new Promise((r) => setTimeout(r, attempt && 'waitMs' in attempt ? attempt.waitMs! + 250 : 500));
      attempt = await send(model, true);
    }
    return attempt;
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
  const model = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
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
          generationConfig: { temperature: 0.5, maxOutputTokens: 4000, responseMimeType: 'application/json' },
        }),
      },
    );
    if (!res.ok) {
      console.warn(`[website-ai] Gemini HTTP ${res.status}`);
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
