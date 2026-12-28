import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_SPOKEN_REASON, speechLanguage } from '../shared/speech.ts';

// No Firestore: the rate limiter counts in memory.
vi.mock('./firebaseAdmin.ts', () => ({ getAdminFirestore: async () => null }));

const { speakHandler } = await import('./speak.ts');
const { resetMemoryRateLimits } = await import('./security.ts');

const ENGLISH = { title: 'Malgudi Days', reason: 'Gentle small-town stories for a tired evening.' };
const KANNADA = { title: 'Malgudi Days', reason: 'ದಣಿದ ಸಂಜೆಗೆ ಹಗುರವಾದ ಕಥೆಗಳು.' };
const HINDI = { title: 'गोदान', reason: 'यह किताब मन को शांत करती है।' };

const sarvam = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const answer = (body: unknown, status = 200) => sarvam.mockImplementation(async () => Response.json(body, { status }));
const sent = () => JSON.parse(String(sarvam.mock.calls[0][1].body));

async function send(body: unknown, method = 'POST') {
  const out = { status: 0, json: undefined as any, sent: undefined as any, headers: {} as Record<string, string> };
  const res = {
    status: (code: number) => ((out.status = code), res),
    json: (b: unknown) => (out.json = b),
    send: (b: unknown) => (out.sent = b),
    setHeader: (name: string, value: string) => (out.headers[name] = value),
  };
  await speakHandler({ method, body, headers: {} }, res);
  return out;
}

beforeEach(() => {
  resetMemoryRateLimits();
  sarvam.mockReset();
  answer({ audios: [Buffer.from('mp3 bytes').toString('base64')] });
  vi.stubGlobal('fetch', sarvam);
  vi.stubEnv('SARVAM_API_KEY', 'test-key');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('speechLanguage', () => {
  it.each([
    [ENGLISH.reason, 'en-IN'],
    [KANNADA.reason, 'kn-IN'],
    [HINDI.reason, 'hi-IN'],
    ['ಕುವೆಂಪು ಅವರ Malegalalli Madumagalu ಮನಸ್ಸಿಗೆ ಹತ್ತಿರವಾಗುವ ಕಾದಂಬರಿ.', 'kn-IN'],
    ['ಮೂಕಜ್ಜಿಯ ಕನಸುಗಳು is a quiet novel for a reflective evening.', 'en-IN'],
    ['மனதை அமைதிப்படுத்தும் கதை.', 'ta-IN'],
    ['మనసుకు ప్రశాంతతనిచ్చే కథ.', 'te-IN'],
    ['മനസ്സിന് ശാന്തി നൽകുന്ന കഥ.', 'ml-IN'],
    ['মন শান্ত করার মতো একটি গল্প।', 'bn-IN'],
    ['મનને શાંત કરતી વાર્તા.', 'gu-IN'],
    ['ਮਨ ਨੂੰ ਸ਼ਾਂਤ ਕਰਨ ਵਾਲੀ ਕਹਾਣੀ।', 'pa-IN'],
    ['ମନକୁ ଶାନ୍ତ କରୁଥିବା କାହାଣୀ।', 'od-IN'],
    ['ذہن کو سکون دینے والی کہانی۔', null],
    ['1984!', null],
  ])('%s → %s', (text, language) => expect(speechLanguage(text)).toBe(language));

  it.each([
    ['मनाला शांत करणारी गोष्ट.', 'mr', 'mr-IN'],
    [HINDI.reason, 'hi', 'hi-IN'],
    ['मनलाई शान्त पार्ने कथा।', 'ne', null],
    ['মন শান্ত কৰা এটা কাহিনী।', 'as', null],
    [ENGLISH.reason, 'mr', 'en-IN'], // an English reason naming a Marathi book
  ])('%s, marked %s → %s', (text, lang, language) => expect(speechLanguage(text, lang)).toBe(language));
});

describe('POST /api/speak', () => {
  it('sends the title and reason to Bulbul and returns the MP3', async () => {
    const res = await send(ENGLISH);
    expect(res.status).toBe(200);
    expect(res.headers['Content-Type']).toBe('audio/mpeg');
    expect(res.sent.toString()).toBe('mp3 bytes');

    const [url, init] = sarvam.mock.calls[0];
    expect(url).toBe('https://api.sarvam.ai/text-to-speech');
    expect(init.headers).toMatchObject({ 'api-subscription-key': 'test-key' });
    expect(sent()).toMatchObject({
      text: 'Malgudi Days. Gentle small-town stories for a tired evening.',
      language_code: 'en-IN',
      model: 'bulbul:v3',
      speaker: 'ishita',
      output_audio_codec: 'mp3',
    });
  });

  it.each([
    [KANNADA, 'kn-IN'],
    [HINDI, 'hi-IN'],
    [{ title: 'श्यामची आई', reason: 'मनाला शांत करणारी गोष्ट.', lang: 'mr' }, 'mr-IN', 'priya'],
  ])('reads a reason in the language it is written in', async (body, language, speaker = 'ishita') => {
    await send(body);
    expect(sent()).toMatchObject({ language_code: language, speaker });
  });

  it('reads a recap question on its own, without a title', async () => {
    expect((await send({ title: '', reason: 'What happened next?' })).status).toBe(200);
    expect(sent().text).toBe('What happened next?');
  });

  it.each([
    ['nothing', undefined, 400],
    ['no text', { title: ENGLISH.title }, 400],
    ['a reason that is too long', { ...ENGLISH, reason: 'a'.repeat(MAX_SPOKEN_REASON + 1) }, 400],
    ['a language Bulbul does not speak', { title: 'मुनामदन', reason: 'मनलाई शान्त पार्ने कथा।', lang: 'ne' }, 422],
  ])('refuses %s without calling Sarvam', async (_name, body, status) => {
    expect((await send(body)).status).toBe(status);
    expect(sarvam).not.toHaveBeenCalled();
  });

  it.each([
    [400, 'speech_unavailable'],
    [402, 'speech_unavailable'],
    [429, 'speech_busy'],
    [500, 'speech_unavailable'],
  ])('turns Sarvam HTTP %i into 503 %s', async (theirs, code) => {
    answer({ error: { message: 'internal detail' } }, theirs);
    const res = await send(ENGLISH);
    expect(res).toMatchObject({ status: 503, json: { code } });
    expect(JSON.stringify(res.json)).not.toContain('internal detail');
  });

  it('says so when there is no audio, no answer or no key', async () => {
    const unavailable = { status: 503, json: { code: 'speech_unavailable' } };
    answer({ audios: [] });
    expect(await send(ENGLISH)).toMatchObject(unavailable);
    sarvam.mockRejectedValue(new TypeError('fetch failed'));
    expect(await send(ENGLISH)).toMatchObject(unavailable);
    sarvam.mockClear();
    vi.stubEnv('SARVAM_API_KEY', '');
    expect(await send(ENGLISH)).toMatchObject(unavailable);
    expect(sarvam).not.toHaveBeenCalled();
  });

  it('allows 20 readings in 10 minutes', async () => {
    for (let i = 0; i < 20; i++) expect((await send(ENGLISH)).status).toBe(200);
    expect(await send(ENGLISH)).toMatchObject({ status: 429, json: { code: 'rate_limited' } });
    expect(sarvam).toHaveBeenCalledTimes(20);
  });
});
