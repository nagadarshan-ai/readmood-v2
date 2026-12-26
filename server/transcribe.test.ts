import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// No Firestore: the rate limiter counts in memory.
vi.mock('./firebaseAdmin.ts', () => ({ getAdminFirestore: async () => null }));

const { transcribeHandler } = await import('./transcribe.ts');
const { resetMemoryRateLimits } = await import('./security.ts');
const { MAX_VOICE_BYTES } = await import('../shared/voice.ts');

const webm = (size = 64) => Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(size - 4)]);
const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(32)]);

const sarvam = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const answer = (body: unknown, status = 200) => sarvam.mockImplementation(async () => Response.json(body, { status }));

async function send(body: unknown, method = 'POST') {
  const out = { status: 0, json: undefined as any };
  const res = {
    status: (code: number) => ((out.status = code), res),
    json: (b: unknown) => (out.json = b),
    send: () => undefined,
    setHeader: () => undefined,
  };
  await transcribeHandler({ method, body, headers: {} }, res);
  return out;
}

beforeEach(() => {
  resetMemoryRateLimits();
  sarvam.mockReset();
  vi.stubGlobal('fetch', sarvam);
  vi.stubEnv('SARVAM_API_KEY', 'test-key');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('POST /api/transcribe', () => {
  it('sends the recording to Saaras and returns the words', async () => {
    answer({ transcript: ' ಮನಸ್ಸು ಹಗುರ ಮಾಡುವ ಪುಸ್ತಕ ಬೇಕು ', language_code: 'kn-IN' });
    expect(await send(webm())).toEqual({ status: 200, json: { text: 'ಮನಸ್ಸು ಹಗುರ ಮಾಡುವ ಪುಸ್ತಕ ಬೇಕು' } });

    const [url, init] = sarvam.mock.calls[0];
    expect(url).toBe('https://api.sarvam.ai/speech-to-text');
    expect(init.headers).toEqual({ 'api-subscription-key': 'test-key' });
    const form = init.body as FormData;
    expect(form.get('model')).toBe('saaras:v4');
    expect(form.get('mode')).toBe('transcribe');
    expect(form.get('language_code')).toBe('unknown');
    const file = form.get('file') as File;
    expect([file.name, file.type, file.size]).toEqual(['mood.webm', 'audio/webm', 64]);
  });

  it("accepts Safari's MP4 recordings", async () => {
    answer({ transcript: 'something gentle' });
    expect((await send(mp4)).status).toBe(200);
    expect(((sarvam.mock.calls[0][1].body as FormData).get('file') as File).type).toBe('audio/mp4');
  });

  it.each([
    ['nothing', undefined, 415],
    ['JSON', { audio: 'x' }, 415],
    ['a file that is not a recording', Buffer.from('<html>not a recording</html>'), 415],
    ['a recording that is too big', webm(MAX_VOICE_BYTES + 1), 413],
  ])('refuses %s without calling Sarvam', async (_name, body, status) => {
    expect((await send(body)).status).toBe(status);
    expect(sarvam).not.toHaveBeenCalled();
  });

  it('wakes up on GET without calling Sarvam', async () => {
    expect(await send(undefined, 'GET')).toEqual({ status: 200, json: { ready: true } });
    expect(sarvam).not.toHaveBeenCalled();
  });

  it('refuses other methods', async () => {
    expect((await send(undefined, 'DELETE')).status).toBe(405);
  });

  it('says so when no words were heard', async () => {
    answer({ transcript: '' });
    expect(await send(webm())).toMatchObject({ status: 422, json: { code: 'no_speech' } });
  });

  it.each([
    [400, 422, 'unreadable_audio'],
    [402, 503, 'voice_unavailable'],
    [403, 503, 'voice_unavailable'],
    [429, 503, 'voice_busy'],
    [500, 503, 'voice_unavailable'],
  ])('turns Sarvam HTTP %i into %i %s', async (theirs, ours, code) => {
    answer({ error: { message: 'internal detail' } }, theirs);
    const res = await send(webm());
    expect(res).toMatchObject({ status: ours, json: { code } });
    expect(JSON.stringify(res.json)).not.toContain('internal detail');
  });

  it('asks the reader to type when Sarvam cannot be reached or has no key', async () => {
    sarvam.mockRejectedValue(new TypeError('fetch failed'));
    expect(await send(webm())).toMatchObject({ status: 503, json: { code: 'voice_unavailable' } });
    sarvam.mockClear();
    vi.stubEnv('SARVAM_API_KEY', '');
    expect(await send(webm())).toMatchObject({ status: 503, json: { code: 'voice_unavailable' } });
    expect(sarvam).not.toHaveBeenCalled();
  });

  it('allows 30 recordings in 10 minutes', async () => {
    answer({ transcript: 'cozy' });
    for (let i = 0; i < 30; i++) expect((await send(webm())).status).toBe(200);
    expect(await send(webm())).toMatchObject({ status: 429, json: { code: 'rate_limited' } });
    expect(sarvam).toHaveBeenCalledTimes(30);
  });
});

it('vercel.json lets the app pages, and only them, use the microphone', () => {
  const rules: { source: string; headers: { key: string; value: string }[] }[] = JSON.parse(readFileSync('vercel.json', 'utf8')).headers;
  const microphone = rules.flatMap(({ source, headers }) =>
    headers.filter((h) => h.key === 'Permissions-Policy').map((h) => [source, /microphone=\(.*?\)/.exec(h.value)?.[0]])
  );
  expect(microphone).toEqual([
    ['/((?!api/|g/|b/).*)', 'microphone=(self)'],
    ['/g/(.*)', 'microphone=()'],
    ['/b/(.*)', 'microphone=()'],
    ['/api/(.*)', 'microphone=()'],
  ]);
});
