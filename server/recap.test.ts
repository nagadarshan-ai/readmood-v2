import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RECAP_ANSWER_MAX, RECAP_MAX } from '../shared/recap.ts';

let signedIn = true;
// No Firestore: the rate limiter counts in memory.
vi.mock('./firebaseAdmin.ts', () => ({
  getAdminFirestore: async () => null,
  checkRequestToken: async () => (signedIn ? { status: 'ok', user: { uid: 'u1', emailVerified: false } } : { status: 'missing' }),
}));

const { MAX_RECAP_BODY_BYTES, recapHandler } = await import('./recap.ts');
const { resetMemoryRateLimits } = await import('./security.ts');

const book = { title: 'The Guide', author: 'R. K. Narayan' };
const first = { question: 'What happened?', answer: 'Raju shows tourists around Malgudi.' };
const QUESTIONS = { step: 'questions', book, answers: [first] };
const RECAP = { step: 'recap', book, answers: [first, { question: 'Why?', answer: 'I am not sure.' }, { question: 'Next?', answer: '' }] };

const sarvam = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const says = (content: unknown) =>
  sarvam.mockImplementation(async () => Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] }));

async function post(body: unknown) {
  const out = { status: 0, json: undefined as any };
  const res = {
    status: (code: number) => ((out.status = code), res),
    json: (b: unknown) => (out.json = b),
    send: () => undefined,
    setHeader: () => undefined,
  };
  await recapHandler({ method: 'POST', body, headers: {} }, res);
  return out;
}

beforeEach(() => {
  signedIn = true;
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

describe('POST /api/recap', () => {
  it('asks two questions about the first answer', async () => {
    says({ language: 'en', questions: ['Why does he do it?', ' What do you expect next? ', 'A third?'] });
    expect(await post(QUESTIONS)).toEqual({
      status: 200,
      json: { questions: ['Why does he do it?', 'What do you expect next?'], lang: 'en' },
    });
    const { messages } = JSON.parse(String(sarvam.mock.calls[0][1].body));
    expect(messages[0].content).toContain(JSON.stringify({ book, answers: [first] }));
    expect(messages[0].content).toContain('Never add plot');
  });

  it('writes a recap short enough to read aloud', async () => {
    says({ language: 'not a code', recap: 'You read on. '.repeat(100), revisit: ['why he lied', '', 'b', 'c'] });
    const { status, json } = await post(RECAP);
    expect(status).toBe(200);
    expect(json.text.length).toBeLessThanOrEqual(RECAP_MAX);
    expect(json.text.endsWith('read on.')).toBe(true);
    expect(json.revisit).toEqual(['why he lied', 'b']);
    expect(json).not.toHaveProperty('lang');
  });

  it('answers 503 when Sarvam gives nothing usable, or has no key', async () => {
    says({ language: 'en', questions: [], recap: ' ' });
    expect((await post(QUESTIONS)).status).toBe(503);
    expect((await post(RECAP)).status).toBe(503);
    vi.stubEnv('SARVAM_API_KEY', '');
    sarvam.mockClear();
    expect((await post(RECAP)).status).toBe(503);
    expect(sarvam).not.toHaveBeenCalled();
  });

  it('is for signed-in readers, and refuses bad bodies, before calling Sarvam', async () => {
    const long = { question: 'Q', answer: 'a'.repeat(RECAP_ANSWER_MAX + 1) };
    for (const body of [
      {},
      { ...QUESTIONS, step: 'other' },
      { ...QUESTIONS, answers: [] },
      { ...QUESTIONS, answers: [{ ...first, answer: ' ' }] },
      { ...QUESTIONS, answers: [long] },
      { ...RECAP, answers: [first, first, first, first] },
    ]) {
      expect((await post(body)).status).toBe(400);
    }
    signedIn = false;
    expect((await post(QUESTIONS)).status).toBe(401);
    expect(sarvam).not.toHaveBeenCalled();
  });

  it('stops after 30 requests an hour', async () => {
    says({ language: 'en', recap: 'You read.', revisit: [] });
    for (let i = 0; i < 30; i++) expect((await post(RECAP)).status).toBe(200);
    expect((await post(RECAP)).status).toBe(429);
  });

  it('three full answers in an Indian script fit in the body limit', () => {
    const answer = { question: 'ಕ'.repeat(300), answer: 'ಕ'.repeat(RECAP_ANSWER_MAX) };
    const body = JSON.stringify({ step: 'recap', book: { title: 'ಕ'.repeat(200), author: 'ಕ'.repeat(120) }, answers: [answer, answer, answer] });
    expect(Buffer.byteLength(body)).toBeLessThanOrEqual(MAX_RECAP_BODY_BYTES);
  });
});
