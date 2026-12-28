/**
 * POST /api/speak reads a recommended book's title and reason aloud, or a
 * reader's recap and its questions, with Sarvam's Bulbul
 * (https://docs.sarvam.ai/api-reference/text-to-speech/convert).
 * Answers with an MP3. Neither the text nor the audio is stored or logged.
 *
 * Env: SARVAM_API_KEY. Without it POST answers 503.
 */
import { z } from 'zod';
import { errorSummary } from '../shared/redact.ts';
import { MAX_SPOKEN_REASON, MAX_SPOKEN_TITLE, speechLanguage, type SpeechLanguage } from '../shared/speech.ts';
import { apiRoute, HttpError, readJsonBody } from './http.ts';
import { isSarvamConfigured } from './sarvam.ts';
import { clientIp, rateLimit } from './security.ts';

const SPEECH_URL = 'https://api.sarvam.ai/text-to-speech';
/** v3 rather than v4-flash: its voices speak every language, while each v4-flash voice is made for one or two. */
const MODEL = 'bulbul:v3';
/**
 * A woman's voice for each language. Except for Hindi, these are ones Sarvam recommends for it
 * (https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/bulbul-v3-best-practices).
 */
const VOICES: Record<SpeechLanguage, string> = {
  'en-IN': 'ishita',
  'hi-IN': 'ishita', // the same voice as English and Kannada
  'kn-IN': 'ishita',
  'ta-IN': 'ishita',
  'te-IN': 'neha',
  'ml-IN': 'pooja',
  'bn-IN': 'roopa',
  'pa-IN': 'roopa',
  'mr-IN': 'priya',
  'gu-IN': 'priya',
  'od-IN': 'ritu',
};
/** A little slower than normal speech, for a calm reading. */
const PACE = 0.9;
const TIMEOUT_MS = 20_000;

const BodySchema = z.object({
  /** Read first, with a pause after it. Left out for a question. */
  title: z.string().trim().max(MAX_SPOKEN_TITLE).optional(),
  reason: z.string().trim().min(1).max(MAX_SPOKEN_REASON),
  /** The reason's `lang` code, when it isn't English. */
  lang: z.string().max(10).optional(),
});

const unavailable = () => new HttpError(503, 'Listening isn’t available right now. Please try again later.', 'speech_unavailable');

async function speak(text: string, language: SpeechLanguage): Promise<Buffer> {
  let res: Response;
  try {
    res = await fetch(SPEECH_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'api-subscription-key': process.env.SARVAM_API_KEY!.trim() },
      body: JSON.stringify({
        text,
        language_code: language,
        model: MODEL,
        speaker: VOICES[language],
        pace: PACE,
        output_audio_codec: 'mp3',
        enable_preprocessing: true, // reads numbers and mixed scripts properly
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.ok) {
      const audio = Buffer.from(String((await res.json())?.audios?.[0] ?? ''), 'base64');
      if (audio.length > 0) return audio;
      console.error('[sarvam] speak: answer had no audio');
      throw unavailable();
    }
  } catch (err) {
    if (err instanceof HttpError) throw err;
    console.error('[sarvam] speak:', err instanceof SyntaxError ? 'answer was not valid JSON' : errorSummary(err));
    throw unavailable();
  }

  console.error(`[sarvam] speak: HTTP ${res.status}`);
  if (res.status === 429) {
    throw new HttpError(503, 'Listening is busy right now. Please try again in a minute.', 'speech_busy');
  }
  throw unavailable();
}

export const speakHandler = apiRoute({
  POST: async (req, res) => {
    const { title, reason, lang } = BodySchema.parse(readJsonBody(req));
    const language = speechLanguage(reason, lang);
    if (!language) {
      throw new HttpError(422, 'We can’t read this language aloud yet.', 'unsupported_language');
    }
    if (!isSarvamConfigured()) throw unavailable();
    // Every reading costs Sarvam credits: per-IP cap, shared across instances.
    await rateLimit({
      key: `speak:${clientIp(req)}`,
      limit: 20,
      windowSeconds: 600,
      message: 'That’s a lot of listening. Please wait a few minutes and try again.',
    });

    // The full stop makes the voice pause after the title.
    const audio = await speak(title ? `${title.replace(/[.\s]+$/, '')}. ${reason}` : reason, language);
    res.setHeader('Content-Type', 'audio/mpeg');
    return res.status(200).send(audio);
  },
});
