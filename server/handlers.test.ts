import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiftGroup } from '../shared/moodMemory/insights.ts';

const recs = () => [
  { book: { id: 'a', language: 'English', pages: 300, fiction: false, categories: ['Self-Help'] }, whyItFits: [] },
  { book: { id: 'b', language: 'English', pages: 350, fiction: true, categories: ['Thriller'] }, whyItFits: [] },
  { book: { id: 'k', language: 'Kannada', pages: 150, fiction: true, categories: ['Novel'] }, whyItFits: [] },
];
let sharedPayload: { success: boolean; needsClarification: boolean; recommendations: any[]; candidateCount: number };

vi.mock('./core.ts', () => ({
  getPipelineRecommendations: vi.fn(async () => sharedPayload),
  getQuotes: vi.fn(),
  isGoogleBooksKeyConfigured: () => false,
}));

const verifyRequestUid = vi.fn<(h: unknown) => Promise<string | null>>();
vi.mock('./firebaseAdmin.ts', () => ({
  verifyRequestUid: (h: unknown) => verifyRequestUid(h),
  isFirebaseAdminConfigured: () => false,
  isFirestoreDatabaseIdSet: () => false,
  adminSelfCheck: async () => ({ firebaseAdminInitialized: false, canVerifyTokens: false }),
  // No Firestore: the rate limiter counts in memory.
  getAdminFirestore: async () => null,
}));

const loadServerMoodLifts = vi.fn<(uid: string, mood: string) => Promise<LiftGroup[]>>();
vi.mock('./moodMemory.ts', async (importActual) => {
  const actual = await importActual<typeof import('./moodMemory.ts')>();
  return { ...actual, loadServerMoodLifts: (uid: string, mood: string) => loadServerMoodLifts(uid, mood) };
});

const { pipelineHandler } = await import('./handlers.ts');

const KANNADA_LIFT: LiftGroup = {
  moodBefore: 'stressed',
  kind: 'combo',
  value: 'short|Kannada|fiction',
  n: 5,
  avgLift: 3,
  avgEnergyChange: -2,
  baseline: 1.9,
  gap: 1.1,
  score: 0.8,
};

function call(body: unknown, headers: Record<string, string> = {}) {
  let status = 0;
  let json: any;
  const res = {
    status(code: number) {
      status = code;
      return res;
    },
    json(b: unknown) {
      json = b;
      return b;
    },
    setHeader() {},
  };
  return Promise.resolve(pipelineHandler({ method: 'POST', body, headers }, res)).then(() => ({ status, json }));
}

beforeEach(() => {
  sharedPayload = { success: true, needsClarification: false, recommendations: recs(), candidateCount: 3 };
  verifyRequestUid.mockReset();
  loadServerMoodLifts.mockReset();
});

describe('POST /api/recommendations/pipeline — Mood Memory', () => {
  it('does not personalise without a verified ID token', async () => {
    verifyRequestUid.mockResolvedValue(null);
    const { status, json } = await call({ userRequest: 'Stressed and tired', moodContext: { moodBefore: 'stressed' } });
    expect(status).toBe(200);
    expect(json.personalized).toBeUndefined();
    expect(loadServerMoodLifts).not.toHaveBeenCalled();
    expect(json.recommendations.map((r: any) => r.book.id)).toEqual(['a', 'b', 'k']);
  });

  it('ignores invalid moods without touching auth', async () => {
    const { json } = await call(
      { userRequest: 'x', moodContext: { moodBefore: 'furious' } },
      { authorization: 'Bearer t' }
    );
    expect(verifyRequestUid).not.toHaveBeenCalled();
    expect(json.personalized).toBeUndefined();
  });

  it('ignores client-supplied lifts and uses lifts re-read for the verified uid', async () => {
    verifyRequestUid.mockResolvedValue('alice');
    loadServerMoodLifts.mockResolvedValue([KANNADA_LIFT]);
    const forged = [{ ...KANNADA_LIFT, kind: 'genre', value: 'Self-help', score: 99, gap: 99 }];
    const { json } = await call(
      { userRequest: 'Stressed and tired', moodContext: { moodBefore: 'stressed', lifts: forged, uid: 'bob' }, lifts: forged },
      { authorization: 'Bearer good-token' }
    );
    expect(loadServerMoodLifts).toHaveBeenCalledWith('alice', 'stressed');
    expect(json.personalized).toBe(true);
    expect(json.recommendations[0].book.id).toBe('k');
    expect(json.recommendations[0].moodMemoryNote).toBe('Short Kannada fiction has helped you unwind before.');
    expect(json.recommendations.find((r: any) => r.book.id === 'a').moodMemoryNote).toBeUndefined();
  });

  it('does not mutate the shared (cached) payload', async () => {
    verifyRequestUid.mockResolvedValue('alice');
    loadServerMoodLifts.mockResolvedValue([KANNADA_LIFT]);
    await call({ userRequest: 'Stressed', moodContext: { moodBefore: 'stressed' } }, { authorization: 'Bearer t' });
    expect(sharedPayload.recommendations.map((r) => r.book.id)).toEqual(['a', 'b', 'k']);
    expect(sharedPayload.recommendations.every((r) => !('moodMemoryNote' in r))).toBe(true);
  });

  it('still returns results when reading Mood Memory fails', async () => {
    verifyRequestUid.mockResolvedValue('alice');
    loadServerMoodLifts.mockRejectedValue(new Error('firestore down'));
    const { status, json } = await call(
      { userRequest: 'Stressed', moodContext: { moodBefore: 'stressed' } },
      { authorization: 'Bearer t' }
    );
    expect(status).toBe(200);
    expect(json.recommendations).toHaveLength(3);
    expect(json.personalized).toBeUndefined();
  });
});

describe('POST /api/recommendations/pipeline — input and limits', () => {
  it('trims oversized input instead of failing the search', async () => {
    const core = await import('./core.ts');
    const { status } = await call({ userRequest: 'x'.repeat(5000), avoid: [1, 'war', ...Array(100).fill('a')], shownBookIds: Array(1000).fill('id') });
    expect(status).toBe(200);
    const [request, avoid, shown] = (core.getPipelineRecommendations as any).mock.calls.at(-1);
    expect(request).toHaveLength(500);
    expect(avoid).toHaveLength(30);
    expect(avoid[0]).toBe('war');
    expect(shown).toHaveLength(300);
  });

  it('a raw error never reaches the reader', async () => {
    const core = await import('./core.ts');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    (core.getPipelineRecommendations as any).mockRejectedValueOnce(new Error('upstream: API key AIza-secret invalid'));
    const { status, json } = await call({ userRequest: 'calm' });
    expect(status).toBe(500);
    expect(JSON.stringify(json)).not.toContain('AIza');
  });

  it('rate-limits one IP at 60 searches per 10 minutes', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 61; i++) statuses.push((await call({ userRequest: 'calm' }, { 'x-forwarded-for': '203.0.113.77' })).status);
    expect(statuses.slice(0, 60).every((s) => s === 200)).toBe(true);
    expect(statuses[60]).toBe(429);
  });
});


describe('POST /api/recommendations/pipeline, in parts', () => {
  async function callStream(search: (onBooks: (recs: any[]) => void) => Promise<unknown>, body = {}, headers = {}) {
    const core = await import('./core.ts');
    (core.getPipelineRecommendations as any).mockImplementationOnce((...args: any[]) => search(args[4].onBooks));
    const out = { status: 0, json: undefined as any, lines: [] as any[], ended: false };
    const res = {
      status: (code: number) => ((out.status = code), res),
      json: (b: unknown) => (out.json = b),
      setHeader() {},
      write: (line: string) => out.lines.push(JSON.parse(line)),
      end: () => (out.ended = true),
    };
    await pipelineHandler({ method: 'POST', body: { userRequest: 'calm', stream: true, ...body }, headers: { 'x-forwarded-for': '203.0.113.9', ...headers } }, res);
    return out;
  }

  it('sends each group and then the whole list, with Mood Memory notes in both', async () => {
    verifyRequestUid.mockResolvedValue('alice');
    loadServerMoodLifts.mockImplementation(() => new Promise((ok) => setTimeout(() => ok([KANNADA_LIFT]), 20))); // slower than the books
    const out = await callStream(
      async (onBooks) => (onBooks([recs()[0]]), onBooks([recs()[2]]), sharedPayload),
      { moodContext: { moodBefore: 'stressed' } },
      { authorization: 'Bearer t' }
    );
    expect(out.lines.map((l) => Object.keys(l)[0])).toEqual(['books', 'books', 'done']);
    expect(out.lines[1].books[0].moodMemoryNote).toContain('Kannada');
    expect(out.lines[2].done.recommendations.map((r: any) => r.book.id)).toEqual(['k', 'a', 'b']);
    expect(out).toMatchObject({ status: 200, ended: true, json: undefined });
  });

  it('an answer that is ready at once, or an error before the first book, is plain JSON with its own status', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await callStream(async () => sharedPayload)).toMatchObject({ status: 200, lines: [], json: { candidateCount: 3 } });
    expect(await callStream(async () => Promise.reject(new Error('secret')))).toMatchObject({ status: 500, lines: [] });
  });

  it('an error after the first book says so and ends the answer', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const out = await callStream(async (onBooks) => (onBooks([recs()[0]]), Promise.reject(new Error('secret'))));
    expect(out.lines.at(-1)).toEqual({ failed: true });
    expect(out.ended).toBe(true);
  });
});
