/**
 * POST /api/transcribe turns a spoken mood or recap answer into text with Sarvam's Saaras
 * (https://docs.sarvam.ai/api-reference/speech-to-text/transcribe).
 *
 * The body is the recording itself, sent as application/octet-stream because
 * that is the one binary type Vercel hands over as a Buffer. The recording is
 * passed on and never stored or logged, and neither is the text.
 *
 * GET /api/transcribe wakes the function up before the recording arrives.
 *
 * Env: SARVAM_API_KEY. Without it POST answers 503.
 */
import { errorSummary } from '../shared/redact.ts';
import { MAX_VOICE_BYTES } from '../shared/voice.ts';
import { apiRoute, HttpError } from './http.ts';
import { isSarvamConfigured } from './sarvam.ts';
import { clientIp, rateLimit } from './security.ts';

const SPEECH_URL = 'https://api.sarvam.ai/speech-to-text';
const MODEL = 'saaras:v4';
const TIMEOUT_MS = 20_000;

const unavailable = () =>
  new HttpError(503, 'Voice isn’t available right now. Please type instead.', 'voice_unavailable');

/** The container a browser recorded in, read from the first bytes; null for anything else. */
export function audioType(audio: Buffer): 'webm' | 'ogg' | 'mp4' | null {
  if (audio.readUIntBE(0, 4) === 0x1a45dfa3) return 'webm'; // Chrome, Edge, Firefox
  if (audio.toString('latin1', 0, 4) === 'OggS') return 'ogg'; // older Firefox
  if (audio.toString('latin1', 4, 8) === 'ftyp') return 'mp4'; // Safari
  return null;
}

/** The words in a recording, in the language they were spoken in ('' when there are none). */
async function transcribe(audio: Buffer, type: string): Promise<string> {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(audio)], { type: `audio/${type}` }), `mood.${type}`);
  form.append('model', MODEL);
  form.append('mode', 'transcribe');
  form.append('language_code', 'unknown'); // Saaras works out the language

  let res: Response;
  try {
    res = await fetch(SPEECH_URL, {
      method: 'POST',
      headers: { 'api-subscription-key': process.env.SARVAM_API_KEY!.trim() },
      body: form,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.ok) return String((await res.json())?.transcript ?? '').trim();
  } catch (err) {
    console.error('[sarvam] transcribe:', err instanceof SyntaxError ? 'answer was not valid JSON' : errorSummary(err));
    throw unavailable();
  }

  console.error(`[sarvam] transcribe: HTTP ${res.status}`);
  if (res.status === 400) {
    throw new HttpError(422, 'We couldn’t read that recording. Please try again.', 'unreadable_audio');
  }
  if (res.status === 429) {
    throw new HttpError(503, 'Voice is busy right now. Try again in a minute, or type instead.', 'voice_busy');
  }
  throw unavailable();
}

export const transcribeHandler = apiRoute({
  // Called when the reader presses Speak, so a sleeping function starts while they talk
  // instead of after. The shared rate limit also opens the database connection.
  GET: async (req, res) => {
    await rateLimit({ key: `transcribe-ready:${clientIp(req)}`, limit: 60, windowSeconds: 600 });
    return res.status(200).json({ ready: isSarvamConfigured() });
  },
  POST: async (req, res) => {
    const audio = req.body;
    const type = Buffer.isBuffer(audio) && audio.length >= 12 ? audioType(audio) : null;
    if (!type) throw new HttpError(415, 'Please send a recording.', 'not_audio');
    if ((audio as Buffer).length > MAX_VOICE_BYTES) {
      throw new HttpError(413, 'That recording is too long.', 'payload_too_large');
    }
    if (!isSarvamConfigured()) throw unavailable();
    // Every clip costs Sarvam credits: per-IP cap, shared across instances.
    await rateLimit({
      key: `transcribe:${clientIp(req)}`,
      limit: 30,
      windowSeconds: 600,
      message: 'Too many recordings. Please wait a few minutes, or type instead.',
    });

    const text = await transcribe(audio as Buffer, type);
    if (!text) throw new HttpError(422, 'We didn’t hear any words. Please try again.', 'no_speech');
    return res.status(200).json({ text });
  },
});
