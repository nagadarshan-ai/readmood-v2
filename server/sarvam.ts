/**
 * Sarvam 105B (https://docs.sarvam.ai): picks books for a mood and writes the
 * quote carousel. Server only; the key never reaches the browser.
 *
 * Env: SARVAM_API_KEY. Without it callers use their built-in lists.
 */
import { errorSummary } from '../shared/redact.ts';

const URL = 'https://api.sarvam.ai/v1/chat/completions';
const MODEL = 'sarvam-105b';
/** Covers the whole answer. The browser gives up after 25 s, and the books still have to be verified after this. */
const TIMEOUT_MS = 14_000;
/** The most Sarvam's Starter plan allows. */
const MAX_TOKENS = 4096;

// Stop calling for a while after a refusal that a retry can't fix straight away.
const PAUSE_MS: Record<number, number> = {
  402: 10 * 60_000, // out of credits
  403: 10 * 60_000, // key rejected
  429: 45_000, // rate limited
};
let pausedUntil = 0;

export function isSarvamConfigured(): boolean {
  return Boolean(process.env.SARVAM_API_KEY?.trim());
}

/** True when a key is set and Sarvam hasn't just refused a request. */
export function isSarvamAvailable(): boolean {
  return isSarvamConfigured() && Date.now() >= pausedUntil;
}

/**
 * One answer that follows `schema`, or null on any failure. Failures are logged
 * by status only: the prompt holds what the reader typed.
 */
export async function askSarvam(
  prompt: string,
  { name, schema, temperature }: { name: string; schema: object; temperature?: number }
): Promise<any | null> {
  try {
    const res = await fetch(URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'api-subscription-key': process.env.SARVAM_API_KEY!.trim() },
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: 'user', content: prompt }],
        max_tokens: MAX_TOKENS,
        reasoning_effort: null, // off: the reader is waiting
        response_format: { type: 'json_schema', json_schema: { name, strict: true, schema } },
        ...(temperature === undefined ? {} : { temperature }),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error(`[sarvam] ${name}: HTTP ${res.status}`);
      if (PAUSE_MS[res.status]) pausedUntil = Date.now() + PAUSE_MS[res.status];
      return null;
    }
    const content = (await res.json())?.choices?.[0]?.message?.content;
    // Some answers arrive wrapped in a Markdown code fence.
    return JSON.parse(String(content ?? '').replace(/^\s*```(?:json)?|```\s*$/g, ''));
  } catch (err) {
    // A JSON.parse message quotes the answer, so name that case instead of logging it.
    console.error(`[sarvam] ${name}:`, err instanceof SyntaxError ? 'answer was not valid JSON' : errorSummary(err));
    return null;
  }
}
