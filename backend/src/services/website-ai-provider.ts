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

const TIMEOUT_MS = 10_000;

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

async function callGroq(req: AiTextRequest, apiKey: string): Promise<AiTextResult | null> {
  const model = process.env.GROQ_MODEL?.trim() || 'openai/gpt-oss-20b';
  return withTimeout(async (signal) => {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      signal,
      body: JSON.stringify({
        model,
        temperature: 0.5,
        max_tokens: 1800,
        ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: req.user },
        ],
      }),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const text = json.choices?.[0]?.message?.content;
    if (!text) return null;
    return { text, inputTokens: json.usage?.prompt_tokens, outputTokens: json.usage?.completion_tokens };
  });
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
    if (!res.ok) return null;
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
      const r = await callGroq(req, groqKey);
      if (r) return r;
    }
    if (geminiKey) return callGemini(req, geminiKey);
    return null;
  };
}
