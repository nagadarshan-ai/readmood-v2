/**
 * Sarvam (https://docs.sarvam.ai). 105B picks books for a mood and writes the
 * quote carousel; Sarvam Translate covers the Indian languages 105B doesn't
 * write. Server only; the key never reaches the browser.
 *
 * Env: SARVAM_API_KEY. Without it there are no picks or quotes.
 */
import { errorSummary } from '../shared/redact.ts';

const CHAT_URL = 'https://api.sarvam.ai/v1/chat/completions';
const TRANSLATE_URL = 'https://api.sarvam.ai/translate';
const MODEL = 'sarvam-105b';
/** Covers the whole answer. The browser gives up after 25 s, and the books still have to be verified after this. */
export const CHAT_TIMEOUT_MS = 14_000;
/** An answer usually takes 3 to 6 s, so don't retry with less time than this left. */
const RETRY_NEEDS_MS = 7_000;
/** The most Sarvam's Starter plan allows. */
const MAX_TOKENS = 4096;
/** The longest text Sarvam Translate accepts. */
const MAX_TRANSLATE_CHARS = 2000;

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

const jsonHeaders = () => ({ 'content-type': 'application/json', 'api-subscription-key': process.env.SARVAM_API_KEY!.trim() });

interface Ask {
  name: string;
  schema: object;
  temperature?: number;
  /** False for an answer worth asking again for, such as a list with too few items. */
  isComplete?: (answer: any) => boolean;
  /** Called with each item of the answer's list as soon as Sarvam has written it. A second attempt can repeat items. */
  onItem?: (item: any) => void;
}

/** Reads `{"books": [{...}, {...}]}` as it arrives, and calls `onItem` with each finished object in the list. */
export function listReader(onItem: (item: any) => void): (chunk: string) => void {
  let inList = false;
  let depth = 0;
  let inString = false;
  let escaped = false;
  let item = '';
  return (chunk) => {
    for (const ch of chunk) {
      if (!inList) {
        inList = ch === '[';
        continue;
      }
      if (depth > 0) item += ch;
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
      } else if (ch === '"') inString = true;
      else if (ch === '{' && depth++ === 0) item = ch;
      else if (ch === '}' && --depth === 0) onItem(JSON.parse(item));
    }
  };
}

/** The text of a streamed chat answer (server-sent events), passed to `onText` in pieces and returned whole. */
async function readStream(body: ReadableStream<Uint8Array>, onText: (text: string) => void): Promise<string> {
  const decoder = new TextDecoder();
  let content = '';
  let unread = '';
  const readLine = (line: string) => {
    const data = /^data:\s*(\{.*)$/.exec(line.trim())?.[1]; // skips blank lines and "[DONE]"
    const text = data && JSON.parse(data)?.choices?.[0]?.delta?.content;
    if (!text) return;
    content += text;
    onText(text);
  };
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    const lines = (unread + decoder.decode(chunk, { stream: true })).split('\n');
    unread = lines.pop()!;
    lines.forEach(readLine);
  }
  readLine(unread);
  return content;
}

/**
 * One answer that follows `schema`, or null on any failure. A failure or an
 * incomplete answer that comes back quickly is tried once more; if that fails
 * too, the incomplete answer is returned.
 */
export async function askSarvam(
  prompt: string,
  { timeoutMs = CHAT_TIMEOUT_MS, ...ask }: Ask & { timeoutMs?: number }
): Promise<any | null> {
  const deadline = Date.now() + timeoutMs;
  const first = await attempt(prompt, ask, timeoutMs);
  const left = deadline - Date.now();
  if (first !== null && (ask.isComplete?.(first) ?? true)) return first;
  if (first !== null) console.error(`[sarvam] ${ask.name}: answer was incomplete`);
  if (left < RETRY_NEEDS_MS || !isSarvamAvailable()) return first;
  return (await attempt(prompt, ask, left)) ?? first;
}

/** Failures are logged by status only: the prompt holds what the reader typed. */
async function attempt(prompt: string, { name, schema, temperature, onItem }: Ask, timeoutMs: number): Promise<any | null> {
  const items: any[] = [];
  try {
    const res = await fetch(CHAT_URL, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: 'user', content: prompt }],
        max_tokens: MAX_TOKENS,
        reasoning_effort: null, // off: the reader is waiting
        response_format: { type: 'json_schema', json_schema: { name, strict: true, schema } },
        ...(temperature === undefined ? {} : { temperature }),
        ...(onItem ? { stream: true } : {}),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      console.error(`[sarvam] ${name}: HTTP ${res.status}`);
      if (PAUSE_MS[res.status]) pausedUntil = Date.now() + PAUSE_MS[res.status];
      return null;
    }
    const isStream = onItem && res.body && res.headers.get('content-type')?.includes('text/event-stream');
    const content = isStream
      ? await readStream(
          res.body!,
          listReader((item) => {
            items.push(item);
            onItem(item);
          })
        )
      : (await res.json())?.choices?.[0]?.message?.content;
    // Some answers arrive wrapped in a Markdown code fence.
    return JSON.parse(String(content ?? '').replace(/^\s*```(?:json)?|```\s*$/g, ''));
  } catch (err) {
    // A JSON.parse message quotes the answer, so name that case instead of logging it.
    console.error(`[sarvam] ${name}:`, err instanceof SyntaxError ? 'answer was not valid JSON' : errorSummary(err));
    // Cut off part-way: the items already passed on are the answer.
    if (items.length > 0) return { [Object.keys((schema as { properties: object }).properties)[0]]: items };
    return null;
  }
}

/** `text` in another language, or null on any failure. `from` and `to` are Sarvam's codes ("mai-IN"). */
export async function translateWithSarvam(text: string, from: string, to: string, timeoutMs: number): Promise<string | null> {
  if (text.length > MAX_TRANSLATE_CHARS) return null;
  try {
    const res = await fetch(TRANSLATE_URL, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ input: text, source_language_code: from, target_language_code: to, model: 'sarvam-translate:v1' }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      console.error(`[sarvam] translate: HTTP ${res.status}`);
      return null;
    }
    return String((await res.json())?.translated_text ?? '').trim() || null;
  } catch (err) {
    console.error('[sarvam] translate:', errorSummary(err));
    return null;
  }
}
