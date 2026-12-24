/**
 * Recommendation pipeline (getPipelineRecommendations): normal mood queries
 * return books, and every external dependency can fail without the reader
 * getting an empty screen. `fetch` and the Gemini SDK are stubbed: no network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const generateContent = vi.fn();
const geminiConstructed = vi.fn();
vi.mock('@google/genai', async (importActual) => {
  const actual = await importActual<typeof import('@google/genai')>();
  return {
    ...actual,
    GoogleGenAI: class {
      models = { generateContent };
      constructor(opts: unknown) {
        geminiConstructed(opts);
      }
    },
  };
});

const ENV = ['GEMINI_API_KEY', 'GOOGLE_BOOKS_API_KEY'] as const;
const saved: Record<string, string | undefined> = {};
const fetchMock = vi.fn();

/** A Google Books volume for whatever title the pipeline asks about. */
function googleBooksFor(url: string) {
  const title = decodeURIComponent(/intitle:([^+&]+)/.exec(url)?.[1] || 'Unknown');
  const id = title.replace(/[^A-Za-z0-9]/g, '').slice(0, 20) || 'x';
  return {
    items: [
      {
        id,
        volumeInfo: {
          title,
          authors: ['Some Author'],
          description: `${title} is a novel about people finding their way.`,
          categories: ['Fiction'],
          language: 'en',
          pageCount: 300,
          averageRating: 4.2,
          imageLinks: { thumbnail: 'http://books.google.com/cover.jpg&edge=curl' },
        },
      },
    ],
  };
}

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });

async function load(env: Partial<Record<(typeof ENV)[number], string>> = {}) {
  for (const k of ENV) delete process.env[k];
  Object.assign(process.env, env);
  vi.resetModules(); // fresh in-memory caches and Gemini back-off per test
  return import('./core.ts');
}

beforeEach(() => {
  for (const k of ENV) saved[k] = process.env[k];
  generateContent.mockReset();
  geminiConstructed.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  for (const k of ENV) (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]));
  vi.unstubAllGlobals();
});

describe('getPipelineRecommendations', () => {
  it('normal mood query with Gemini: returns the books Gemini picked, verified by Google Books', async () => {
    const picks = Array.from({ length: 12 }, (_, i) => ({ title: `Quiet Harbour ${i + 1}`, author: 'Some Author', reason: `Calm reason ${i + 1}.` }));
    generateContent.mockResolvedValue({ text: JSON.stringify(picks) });
    fetchMock.mockImplementation(async (url: string) => json(googleBooksFor(url)));
    const { getPipelineRecommendations } = await load({ GEMINI_API_KEY: 'test-key', GOOGLE_BOOKS_API_KEY: 'books-key' });

    const out = await getPipelineRecommendations('I feel stressed and want something calm');

    expect(out).toMatchObject({ success: true, needsClarification: false });
    expect(out.recommendations).toHaveLength(12);
    expect(out.candidateCount).toBe(12);
    expect(out.recommendations.map((r) => r.book.title)).toEqual(picks.map((p) => p.title));
    for (const r of out.recommendations) {
      expect(r.book.id).toMatch(/^gb_/);
      expect(r.book.coverUrl).toMatch(/^https:\/\//);
      expect(r.book.coverUrl).not.toContain('edge=curl');
      expect(r.reason).toMatch(/^Calm reason/);
      expect(Array.isArray(r.book.prices)).toBe(true);
    }
    expect(generateContent).toHaveBeenCalled();
    expect(String(fetchMock.mock.calls[0][0])).toContain('&key=books-key');
  });

  it('no Gemini key: uses the built-in mood lists and never builds a Gemini client', async () => {
    fetchMock.mockImplementation(async (url: string) => json(googleBooksFor(url)));
    const { getPipelineRecommendations, isGeminiConfigured } = await load({ GOOGLE_BOOKS_API_KEY: 'books-key' });

    expect(isGeminiConfigured()).toBe(false);
    const out = await getPipelineRecommendations('I am sad and need cheering up');

    expect(out.success).toBe(true);
    expect(out.recommendations.length).toBeGreaterThanOrEqual(6);
    expect(out.recommendations.map((r) => r.book.title)).toContain('A Man Called Ove');
    expect(geminiConstructed).not.toHaveBeenCalled();
    expect(generateContent).not.toHaveBeenCalled();
  });

  it('no Google Books key: still verifies books, without a key in the URL', async () => {
    fetchMock.mockImplementation(async (url: string) => json(googleBooksFor(url)));
    const { getPipelineRecommendations, isGoogleBooksKeyConfigured } = await load();

    expect(isGoogleBooksKeyConfigured()).toBe(false);
    const out = await getPipelineRecommendations('something calm for a rainy evening');

    expect(out.recommendations.length).toBeGreaterThan(0);
    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.includes('googleapis.com/books'))).toBe(true);
    expect(urls.every((u) => !u.includes('key='))).toBe(true);
  });

  it('no keys and every catalogue call failing: falls back to typographic book cards instead of nothing', async () => {
    fetchMock.mockRejectedValue(new Error('network down'));
    const { getPipelineRecommendations } = await load();

    const out = await getPipelineRecommendations('I need a good laugh');

    expect(out.success).toBe(true);
    expect(out.recommendations.length).toBeGreaterThanOrEqual(6);
    for (const r of out.recommendations) {
      expect(r.book.id).toMatch(/^rec_/);
      expect(r.book.title).toBeTruthy();
      expect(r.book.coverBgColor).toBeTruthy();
    }
  });

  it('Google Books down but Open Library up: uses Open Library', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('googleapis.com')) return json({}, 503);
      if (url.includes('openlibrary.org')) {
        const title = decodeURIComponent(/title=([^&]+)/.exec(url)?.[1] || 'Unknown');
        return json({ docs: [{ key: `/works/OL${title.length}W`, title, author_name: ['Some Author'], cover_i: 42, ratings_average: 4.1, subject: ['Fiction'], language: ['eng'], number_of_pages_median: 250 }] });
      }
      return json({}, 404);
    });
    const { getPipelineRecommendations } = await load();

    const out = await getPipelineRecommendations('I need a good laugh');

    expect(out.recommendations.length).toBeGreaterThan(0);
    expect(out.recommendations.every((r) => r.matchLabel === 'Good match')).toBe(true);
  });

  it('Gemini quota error (429): falls back to the built-in lists', async () => {
    generateContent.mockRejectedValue(Object.assign(new Error('429 quota exceeded'), { status: 429 }));
    fetchMock.mockImplementation(async (url: string) => json(googleBooksFor(url)));
    const { getPipelineRecommendations } = await load({ GEMINI_API_KEY: 'test-key' });

    const out = await getPipelineRecommendations('I am sad and need cheering up');

    expect(out.success).toBe(true);
    expect(out.recommendations.map((r) => r.book.title)).toContain('A Man Called Ove');
  });

  it('Gemini returning junk JSON: falls back to the built-in lists', async () => {
    generateContent.mockResolvedValue({ text: 'not json at all' });
    fetchMock.mockImplementation(async (url: string) => json(googleBooksFor(url)));
    const { getPipelineRecommendations } = await load({ GEMINI_API_KEY: 'test-key' });

    const out = await getPipelineRecommendations('I am sad and need cheering up');
    expect(out.recommendations.map((r) => r.book.title)).toContain('A Man Called Ove');
  });

  it('caches a successful answer for the same query', async () => {
    fetchMock.mockImplementation(async (url: string) => json(googleBooksFor(url)));
    const { getPipelineRecommendations } = await load();

    const first = await getPipelineRecommendations('Something calm');
    const calls = fetchMock.mock.calls.length;
    const second = await getPipelineRecommendations('  something CALM ');

    expect(first.cached).toBeUndefined();
    expect(second.cached).toBe(true);
    expect(second.recommendations).toEqual(first.recommendations);
    expect(fetchMock.mock.calls.length).toBe(calls);
  });

  it('drops study guides and summaries returned by the catalogue', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      const body = googleBooksFor(url);
      body.items[0].volumeInfo.title = `Summary of ${body.items[0].volumeInfo.title}`;
      return json(body);
    });
    const { getPipelineRecommendations } = await load();

    const out = await getPipelineRecommendations('I need a good laugh');
    expect(out.recommendations.every((r) => !/summary of/i.test(r.book.title))).toBe(true);
  });
});
