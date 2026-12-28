/**
 * Recommendation pipeline (getPipelineRecommendations): normal mood queries
 * return books, a failing book API is worked around, and a failing or missing
 * Sarvam is reported as such rather than hidden. `fetch` is stubbed, for Sarvam and the catalogues: no network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LanguageName } from '../shared/languages.ts';
import { speechLanguage } from '../shared/speech.ts';
import { TEST_BOOKS } from '../tests/fixtures/books.ts';

/** Stands in for Sarvam's chat endpoint: gets the request body, returns a response. */
const sarvam = vi.fn();
/** Stands in for Prism. Down unless a test says otherwise, so the books stay unchecked. */
const prism = vi.fn();
const answer = (content: string) => json({ choices: [{ message: { content } }] });

const ENV = ['SARVAM_API_KEY', 'GOOGLE_BOOKS_API_KEY'] as const;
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

const PICKS = Array.from({ length: 12 }, (_, i) => ({ title: `Quiet Harbour ${i + 1}`, author: 'Some Author', reason: `Calm reason ${i + 1}.` }));
const sarvamPicks = () => sarvam.mockResolvedValue(answer(JSON.stringify({ books: PICKS })));
const WITH_SARVAM = { SARVAM_API_KEY: 'test-key' };

async function load(env: Partial<Record<(typeof ENV)[number], string>> = {}) {
  for (const k of ENV) delete process.env[k];
  Object.assign(process.env, env);
  vi.resetModules(); // fresh in-memory caches and Sarvam pause per test
  return import('./core.ts');
}

beforeEach(() => {
  for (const k of ENV) saved[k] = process.env[k];
  sarvam.mockReset();
  fetchMock.mockReset();
  prism.mockReset().mockImplementation(async () => json({}, 503));
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
    String(url) === 'https://api.sarvam.ai/v2/systemone'
      ? prism(JSON.parse(String(init?.body)), init)
      : String(url).startsWith('https://api.sarvam.ai/') ? sarvam(JSON.parse(String(init?.body)), init) : fetchMock(url, init)
  );
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  for (const k of ENV) (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]));
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('getPipelineRecommendations', () => {
  it('normal mood query with Sarvam: returns the books Sarvam picked, verified by Google Books', async () => {
    sarvamPicks();
    fetchMock.mockImplementation(async (url: string) => json(googleBooksFor(url)));
    const { getPipelineRecommendations } = await load({ SARVAM_API_KEY: 'test-key', GOOGLE_BOOKS_API_KEY: 'books-key' });

    const out = await getPipelineRecommendations('I feel stressed and want something calm');

    expect(out).toMatchObject({ success: true, needsClarification: false, noBooksYet: false });
    expect(out.recommendations).toHaveLength(12);
    expect(out.candidateCount).toBe(12);
    expect(out.recommendations.map((r) => r.book.title)).toEqual(PICKS.map((p) => p.title));
    for (const r of out.recommendations) {
      expect(r.book.id).toMatch(/^gb_/);
      expect(r.book.coverUrl).toMatch(/^https:\/\//);
      expect(r.book.coverUrl).not.toContain('edge=curl');
      expect(r.reason).toMatch(/^Calm reason/);
      expect(Array.isArray(r.book.prices)).toBe(true);
    }
    expect(sarvam).toHaveBeenCalledTimes(1);
    const [body, init] = sarvam.mock.calls[0];
    expect(body).toMatchObject({ model: 'sarvam-105b', reasoning_effort: null, response_format: { type: 'json_schema' } });
    expect(body.messages[0].content).toContain('I feel stressed and want something calm');
    expect(init.headers['api-subscription-key']).toBe('test-key');
    expect(String(fetchMock.mock.calls[0][0])).toContain('&key=books-key');
  });

  it('no Sarvam key and an empty catalogue: says there are no books yet, without calling anything', async () => {
    const { getPipelineRecommendations } = await load({ GOOGLE_BOOKS_API_KEY: 'books-key' });

    const out = await getPipelineRecommendations('I am sad and need cheering up');

    expect(out).toMatchObject({ success: true, recommendations: [], candidateCount: 0, noBooksYet: true });
    expect(sarvam).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('no Sarvam key but books in the catalogue: no server picks, and not "no books yet"', async () => {
    const { getPipelineRecommendations } = await load();
    const { CATALOG_BOOKS } = await import('../src/api/catalog.ts');
    CATALOG_BOOKS.push(TEST_BOOKS[0]); // this test's own copy: load() resets modules

    expect(await getPipelineRecommendations('something calm')).toMatchObject({ recommendations: [], noBooksYet: false });
  });

  it('no Google Books key: still verifies books, without a key in the URL', async () => {
    sarvamPicks();
    fetchMock.mockImplementation(async (url: string) => json(googleBooksFor(url)));
    const { getPipelineRecommendations, isGoogleBooksKeyConfigured } = await load(WITH_SARVAM);

    expect(isGoogleBooksKeyConfigured()).toBe(false);
    const out = await getPipelineRecommendations('something calm for a rainy evening');

    expect(out.recommendations.length).toBeGreaterThan(0);
    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.includes('googleapis.com/books'))).toBe(true);
    expect(urls.every((u) => !u.includes('key='))).toBe(true);
  });

  it('every book API failing: says so instead of showing books nobody checked', async () => {
    sarvamPicks();
    fetchMock.mockRejectedValue(new Error('network down'));
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    await expect(getPipelineRecommendations('I need a good laugh')).rejects.toMatchObject({ status: 503, code: 'catalogue_unavailable' });
  });

  it('leaves out an invented title, even when a catalogue answers with some other book', async () => {
    sarvamPicks();
    fetchMock.mockImplementation(async (url: string) =>
      url.includes('googleapis.com') ? json(googleBooksFor('intitle:Something%20Else')) : json({ docs: [] })
    );
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    expect((await getPipelineRecommendations('I need a good laugh')).recommendations).toEqual([]);
  });

  it('Google Books down but Open Library up: uses Open Library', async () => {
    sarvamPicks();
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('googleapis.com')) return json({}, 503);
      if (url.includes('openlibrary.org')) {
        const title = decodeURIComponent(/title=([^&]+)/.exec(url)?.[1] || 'Unknown');
        return json({ docs: [{ key: `/works/OL${title.length}W`, title, author_name: ['Some Author'], cover_i: 42, ratings_average: 4.1, subject: ['Fiction'], language: ['eng'], number_of_pages_median: 250 }] });
      }
      return json({}, 404);
    });
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    const out = await getPipelineRecommendations('I need a good laugh');

    expect(out.recommendations.length).toBeGreaterThan(0);
    expect(out.recommendations.every((r) => r.matchLabel === 'Good match')).toBe(true);
  });

  it.each([429, 402, 403])('Sarvam refusing with %i: reports a temporary failure and pauses calls', async (status) => {
    sarvam.mockResolvedValue(json({}, status));
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    await expect(getPipelineRecommendations('I am sad and need cheering up')).rejects.toMatchObject({ status: 503, code: 'picks_unavailable' });
    await expect(getPipelineRecommendations('I need a good laugh')).rejects.toMatchObject({ status: 503 });
    expect(sarvam).toHaveBeenCalledTimes(1);
  });

  it('Sarvam timing out: reports a temporary failure, and never logs what the reader typed', async () => {
    sarvam.mockRejectedValue(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    await expect(getPipelineRecommendations('I am sad and need cheering up')).rejects.toMatchObject({ status: 503 });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('cheering up');
  });

  it('Sarvam returning junk JSON: reports a temporary failure', async () => {
    sarvam.mockResolvedValue(answer('not json at all'));
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    await expect(getPipelineRecommendations('I am sad and need cheering up')).rejects.toMatchObject({ status: 503 });
  });

  it('Sarvam briefly overloaded: tries once more', async () => {
    const books = Array.from({ length: 12 }, (_, i) => ({ title: `Second Try ${i + 1}`, author: 'Some Author', reason: 'Fits.' }));
    sarvam.mockResolvedValueOnce(json({}, 503)).mockResolvedValue(answer(JSON.stringify({ books })));
    fetchMock.mockImplementation(async (url: string) => json(googleBooksFor(url)));
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    expect((await getPipelineRecommendations('I need a good laugh')).recommendations).toHaveLength(12);
    expect(sarvam).toHaveBeenCalledTimes(2);
  });

  it('Sarvam answering with too few books: asks again, and shows the few if that fails', async () => {
    const pick = (i: number) => ({ title: `Pick ${i}`, author: 'Some Author', reason: 'Fits.' });
    const short = answer(JSON.stringify({ books: [pick(1)] }));
    fetchMock.mockImplementation(async (url: string) => json(googleBooksFor(url)));
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    sarvam.mockResolvedValueOnce(short).mockResolvedValueOnce(answer(JSON.stringify({ books: Array.from({ length: 12 }, (_, i) => pick(i)) })));
    expect((await getPipelineRecommendations('I need a good laugh')).recommendations).toHaveLength(12);

    sarvam.mockResolvedValueOnce(short).mockResolvedValueOnce(json({}, 503));
    expect((await getPipelineRecommendations('something calm')).recommendations).toHaveLength(1);
  });

  it('caches a successful answer for the same query', async () => {
    sarvamPicks();
    fetchMock.mockImplementation(async (url: string) => json(googleBooksFor(url)));
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    const first = await getPipelineRecommendations('Something calm');
    const calls = fetchMock.mock.calls.length;
    const second = await getPipelineRecommendations('  something CALM ');

    expect(first.cached).toBeUndefined();
    expect(second.cached).toBe(true);
    expect(second.recommendations).toEqual(first.recommendations);
    expect(fetchMock.mock.calls.length).toBe(calls);
  });

  it('a reader who has seen some books gets others, by name, and never the cached list', async () => {
    sarvamPicks();
    fetchMock.mockImplementation(async (url: string) => json(googleBooksFor(url)));
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    const first = (await getPipelineRecommendations('Something calm')).recommendations;
    const seen = first.slice(0, 10);
    const more = await getPipelineRecommendations('Something calm', [], seen.map((r) => r.book.id), undefined, { shownTitles: seen.map((r) => r.book.title) });

    expect(more.recommendations.map((r) => r.book.title)).toEqual(['Quiet Harbour 11', 'Quiet Harbour 12']);
    expect(sarvam.mock.calls[1][0].messages[0].content).toContain('avoid repeating: Quiet Harbour 1; Quiet Harbour 2');
    expect((await getPipelineRecommendations('Something calm')).recommendations).toHaveLength(12);
  });

  it('drops study guides and summaries returned by the catalogue', async () => {
    sarvamPicks();
    fetchMock.mockImplementation(async (url: string) => {
      const body = googleBooksFor(url);
      body.items[0].volumeInfo.title = `Summary of ${body.items[0].volumeInfo.title}`;
      return json(body);
    });
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    const out = await getPipelineRecommendations('I need a good laugh');
    expect(out.recommendations.every((r) => !/summary of/i.test(r.book.title))).toBe(true);
  });
});

describe('the Prism check', () => {
  /** Prism's answers by book number; anything not given is a confident yes. */
  const prismSays = (nouls: Record<string, number>) =>
    prism.mockImplementation(async (body) =>
      json({ answers: Object.fromEntries(Object.keys(body.questions).map((id) => [id, { type: 'noul', noul: nouls[id] ?? 0.95 }])) })
    );
  const search = async (options: { prism?: 'act' | 'score' } = { prism: 'act' }) => {
    const mood = 'something calm';
    sarvamPicks();
    fetchMock.mockImplementation(async (url: string) => json(googleBooksFor(url)));
    const { getPipelineRecommendations } = await load(WITH_SARVAM);
    return { getPipelineRecommendations, recs: (await getPipelineRecommendations(mood, ['war'], [], undefined, options)).recommendations };
  };

  it('removes a poor fit and labels the others by fit', async () => {
    prismSays({ fits_1: 0.1, fits_2: 0.3, fits_3: 0.6 });
    const { recs } = await search();

    expect(recs).toHaveLength(11);
    expect(recs.slice(0, 3).map((r) => [r.book.title, r.matchLabel, r.reason])).toEqual([
      ['Quiet Harbour 2', 'Worth a look', 'Calm reason 2.'],
      ['Quiet Harbour 3', 'Good match', 'Calm reason 3.'],
      ['Quiet Harbour 4', 'Strong match', 'Calm reason 4.'],
    ]);
    expect(recs.every((r) => r.fitChecked)).toBe(true);
    expect(Object.keys(prism.mock.calls[0][0].questions)).toHaveLength(12); // fit only, not reasons
  });

  it('asks everything in one request, and keeps the reason out of the question about fit', async () => {
    prismSays({});
    await search({ prism: 'score' });

    expect(prism).toHaveBeenCalledTimes(1);
    const [body, init] = prism.mock.calls[0];
    expect(init.headers['api-subscription-key']).toBe('test-key');
    expect(body.model).toBe('sarvam-prism');
    expect(Object.keys(body.questions)).toHaveLength(24);
    expect(body.state).toMatchObject({ reader_request: 'something calm', topics_to_avoid: ['war'], books: { book_1: { title: 'Quiet Harbour 1', subjects: ['Fiction'] } } });
    expect(JSON.stringify([body.state, body.questions.fits_1])).not.toContain('Calm reason');
    expect(body.questions.reason_1.instructions).toContain('Calm reason 1.');
  });

  it.each([
    ['refuses', () => json({}, 403)],
    ['sends junk', () => json({ answers: { fits_1: { noul: 'yes' } } })],
    ['fails', () => Promise.reject(new DOMException('something calm', 'TimeoutError'))],
  ])('when Prism %s: shows the books as before, and 105B keeps working', async (_, reply) => {
    prism.mockImplementation(async () => reply());
    const { getPipelineRecommendations, recs } = await search();

    expect(recs).toHaveLength(12);
    expect(recs.every((r) => r.matchLabel === 'Strong match' && r.fitChecked === undefined)).toBe(true);
    expect((await getPipelineRecommendations('another mood', [], [], undefined, { prism: 'act' })).recommendations).toHaveLength(12);
  });

  it.each([
    ['a server error', () => json({}, 503)],
    ['a dropped connection', () => Promise.reject(new TypeError('fetch failed'))],
  ])('tries once more after %s', async (_, reply) => {
    prismSays({ fits_1: 0.1 });
    prism.mockImplementationOnce(async () => reply());
    const { recs } = await search();
    expect(recs).toHaveLength(11);
    expect(prism).toHaveBeenCalledTimes(2);
  });

  it('tells a test search why there are no scores', async () => {
    const { recs } = await search({ prism: 'score' });
    expect(recs[0].prism).toMatchObject({ failed: 'HTTP 503' });
  });

  describe('a short list', () => {
    const more = [PICKS[0], ...Array.from({ length: 5 }, (_, i) => ({ title: `Second Shelf ${i + 1}`, author: 'Some Author', reason: 'Calm too.' }))];
    /** Leaves `kept` of the 12 books after the first check. */
    const run = async (kept: number, second: () => unknown, mode: 'act' | 'score' = 'act') => {
      const poor = Object.fromEntries(Array.from({ length: 12 - kept }, (_, i) => [`fits_${i + 1}`, 0.05]));
      prismSays({ fits_1: 0.05 });
      prism.mockImplementationOnce(async (body) => json({ answers: Object.fromEntries(Object.keys(body.questions).map((id) => [id, { noul: poor[id] ?? 0.9 }])) }));
      sarvam.mockResolvedValueOnce(answer(JSON.stringify({ books: PICKS }))).mockImplementation(async () => second());
      fetchMock.mockImplementation(async (url: string) => json(googleBooksFor(url)));
      const { getPipelineRecommendations } = await load(WITH_SARVAM);
      return (await getPipelineRecommendations('something calm', [], [], undefined, { prism: mode })).recommendations.map((r) => r.book.title);
    };

    it('asks for other books once, checks them too, and never brings back a removed one', async () => {
      const titles = await run(5, () => answer(JSON.stringify({ books: more })));
      expect(titles).toEqual([...PICKS.slice(7).map((p) => p.title), ...more.slice(2).map((p) => p.title)]);
      expect(sarvam).toHaveBeenCalledTimes(2);
      const prompt = sarvam.mock.calls[1][0].messages[0].content;
      expect(prompt).toContain('Pick 6 real');
      expect(prompt).toContain('pick other books: Quiet Harbour 1; Quiet Harbour 2');
    });

    it('keeps the short list when the second request fails', async () => {
      expect(await run(5, () => json({}, 500))).toHaveLength(5);
    });

    it("doesn't ask again when 6 are left, or in a test search", async () => {
      expect(await run(6, () => json({}, 500))).toHaveLength(6);
      expect(sarvam).toHaveBeenCalledTimes(1);
      sarvam.mockReset();
      expect(await run(0, () => json({}, 500), 'score')).toHaveLength(12);
      expect(sarvam).toHaveBeenCalledTimes(1);
    });
  });

  it('gives up on a slow answer after its time limit', async () => {
    prism.mockImplementation((_, init) => new Promise((_ok, fail) => init.signal.addEventListener('abort', () => fail(init.signal.reason))));
    vi.resetModules();
    const { checkMatches } = await import('./prism.ts');
    expect(await checkMatches({ mood: 'calm', avoid: [] }, [{ title: 'Emma', authors: ['Jane Austen'], details: { language: 'English', subjects: [] } }], 20)).toEqual({ failed: 'timed out' });
  });

  it.each([
    ['a Hindi search', 'मुझे सुकून देने वाली किताब चाहिए', 'hin'],
    ['a Hindi book in an English search', 'something calm', 'hin'],
  ])('changes nothing for %s', async (_, mood, code) => {
    prismSays({ fits_1: 0.01 });
    const pick = { title: 'Godan', titleLatin: 'Godan', author: 'Premchand', authorLatin: 'Premchand', reason: 'सुकून।' };
    sarvam.mockImplementation(async (body) =>
      body.input !== undefined ? json({ translated_text: body.input }) : answer(JSON.stringify({ books: body.response_format.json_schema.name === 'shelf_picks' ? [] : [pick] }))
    );
    fetchMock.mockImplementation(async (url: string) =>
      json(url.includes('googleapis.com') ? {} : { docs: [{ key: '/works/OL1W', title: 'Godan', author_name: ['Premchand'], language: [code], subject: ['Fiction'] }] })
    );
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    const { recommendations } = await getPipelineRecommendations(mood, [], [], undefined, { prism: 'act' });
    expect(recommendations).toMatchObject([{ matchLabel: 'Good match', reason: 'सुकून।' }]);
    expect(prism).not.toHaveBeenCalled();

    const scored = await getPipelineRecommendations(mood, [], [], undefined, { prism: 'score' });
    expect(scored.recommendations[0].prism).toMatchObject({ fits: 0.01, keep: false });
    expect(prism.mock.calls[0][0].state.books.book_1.language_of_this_edition).toBe('Hindi');
  });

  it("doesn't ask Prism unless told to, as for gifts", async () => {
    const { recs } = await search({});
    expect(recs).toHaveLength(12);
    expect(prism).not.toHaveBeenCalled();
  });

  it('only scoring: the same books, reasons and labels as without Prism, with the scores beside them and never in the shared cache', async () => {
    prismSays({ fits_1: 0.1, reason_2: 0.2 });
    const { getPipelineRecommendations, recs } = await search({ prism: 'score' });
    const forReaders = (await getPipelineRecommendations('something calm', ['war'])).recommendations;

    expect(recs.map(({ prism: _, ...rec }) => rec)).toEqual(forReaders);
    expect(recs[0].prism).toMatchObject({ fits: 0.1, keep: false });
    expect(recs[1].prism).toMatchObject({ reasonTrue: 0.2, keep: true, matchLabel: 'Strong match' });
    expect(forReaders.some((r) => 'prism' in r)).toBe(false);
  });
});

describe('Indian languages', () => {
  const filters = (language: LanguageName) => ({ language, length: 'any', kind: 'any' }) as const;
  const doc = (id: number, title: string, author: string, language: string, extra = {}) => ({ key: `/works/OL${id}W`, title, author_name: [author], language: [language], subject: ['Fiction'], ...extra });
  /** Sarvam's two answers: its own picks, and its choice from the shelf. */
  const sarvamAnswers = (picks: object[], shelf: object[]) =>
    sarvam.mockImplementation(async (body) =>
      body.input !== undefined ? json({ translated_text: translate(body) }) : answer(JSON.stringify({ books: body.response_format.json_schema.name === 'shelf_picks' ? shelf : picks }))
    );
  let translate: (body: any) => string;
  const sent = (name: string) => sarvam.mock.calls.map((c) => c[0]).find((b) => b.response_format?.json_schema.name === name);
  const translations = () => sarvam.mock.calls.map((c) => c[0]).filter((b) => b.input !== undefined);
  const openLibrary = (byPick: object[], shelf: object[]) =>
    fetchMock.mockImplementation(async (url: string) =>
      url.includes('googleapis.com') ? json({}) : json({ docs: url.includes('readinglog') ? shelf : byPick })
    );
  beforeEach(() => {
    translate = (b) => b.input;
  });

  it('Kannada: checks Latin-letter catalogue entries, adds shelf books once, and gives reasons in Kannada', async () => {
    const karvalo = doc(1, 'Kārvālō', 'Ke. Pi. Pūrṇacandra Tējasvi', 'kan');
    sarvamAnswers(
      [
        { title: 'ಕರ್ವಾಲೊ', titleLatin: 'Karvalo', author: 'ಪೂರ್ಣಚಂದ್ರ ತೇಜಸ್ವಿ', authorLatin: 'K. P. Poornachandra Tejaswi', reason: 'ಶಾಂತವಾದ ಕಥೆ.' },
        { title: 'ಇಲ್ಲದ ಪುಸ್ತಕ', titleLatin: 'Illada Pustaka', author: 'ಯಾರೋ', authorLatin: 'Yaro', reason: 'ಕಲ್ಪನೆ.' },
      ],
      [{ number: 1, known: true, reason: 'ಮತ್ತೆ.' }, { number: 2, known: true, reason: 'ಒಳ್ಳೆಯದು.' }, { number: 99, known: true, reason: 'ಇಲ್ಲ.' }]
    );
    openLibrary([karvalo], [karvalo, doc(2, 'Parva', 'Es. El. Bhairappa', 'kan')]);
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    const { recommendations } = await getPipelineRecommendations('something calm', [], [], filters('Kannada'));

    expect(recommendations.map((r) => [r.book.id, r.book.language, r.reason, r.reasonLang])).toEqual([
      ['ol_OL1W', 'Kannada', 'ಶಾಂತವಾದ ಕಥೆ.', 'kn'],
      ['ol_OL2W', 'Kannada', 'ಒಳ್ಳೆಯದು.', 'kn'],
    ]);
    expect(sent('book_picks').messages[0].content).toContain('sentence in Kannada');
    expect(translations()).toEqual([]);
  });

  it('Maithili: translates the mood to English for 105B and the reasons back', async () => {
    sarvamAnswers([], [{ number: 1, known: true, reason: 'A gentle family story.' }]);
    translate = (b) => (b.target_language_code === 'en-IN' ? 'I want peace' : 'मैथिली कारण');
    openLibrary([], [doc(3, 'Kanyadan', 'Harimohan Jha', 'mai')]);
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    const { recommendations } = await getPipelineRecommendations('हमरा शांति चाही', [], [], filters('Maithili'));

    expect(recommendations).toMatchObject([{ book: { title: 'Kanyadan', language: 'Maithili' }, reason: 'मैथिली कारण', reasonLang: 'mai' }]);
    expect(sent('shelf_picks').messages[0].content).toContain('I want peace');
    expect(translations().map((b) => [b.source_language_code, b.target_language_code])).toEqual([['mai-IN', 'en-IN'], ['en-IN', 'mai-IN']]);
  });

  it('keeps English reasons when the translation loses a line, and never translates for gifts', async () => {
    sarvamAnswers([], [{ number: 1, known: true, reason: 'One.' }, { number: 2, known: true, reason: 'Two.' }]);
    translate = () => 'only one line';
    openLibrary([], [doc(4, 'First Book', 'A. Writer', 'sat'), doc(5, 'Another Story', 'B. Poet', 'sat')]);
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    const kept = await getPipelineRecommendations('calm', [], [], filters('Santali'));
    expect(kept.recommendations.map((r) => [r.reason, r.reasonLang])).toEqual([['One.', undefined], ['Two.', undefined]]);
    const before = translations().length;
    await getPipelineRecommendations('calm', [], [], filters('Santali'), { localReasons: false });
    expect(translations()).toHaveLength(before);
  });

  it('a language with no listed books gives an empty answer, not an error or a guess', async () => {
    sarvamAnswers([{ title: 'बर', titleLatin: 'Bor', author: 'कोई', authorLatin: 'Koi', reason: 'x' }], []);
    openLibrary([], []);
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    expect(await getPipelineRecommendations('calm', [], [], filters('Bodo'))).toMatchObject({ recommendations: [], noBooksYet: false });
  });

  it('a search in English explains a Kannada book in Kannada and an English one in English', async () => {
    sarvamAnswers(
      [
        { title: 'Parva', author: 'S. L. Bhyrappa', reason: 'An epic, calmly told.' },
        { title: 'Emma', author: 'Jane Austen', reason: 'A light comedy.' },
        ...Array.from({ length: 4 }, (_, i) => ({ title: `Unlisted ${i}`, author: 'Nobody', reason: 'x' })),
      ],
      []
    );
    translate = () => 'ಶಾಂತವಾಗಿ ಹೇಳಿದ ಮಹಾಕಾವ್ಯ.';
    openLibrary([doc(9, 'Parva', 'S. L. Bhairappa', 'kan'), doc(10, 'Emma', 'Jane Austen', 'fre', { language: ['fre', 'eng'] })], []);
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    const { recommendations } = await getPipelineRecommendations('something calm');
    expect(recommendations.map((r) => [r.book.language, r.reason, r.reasonLang])).toEqual([
      ['Kannada', 'ಶಾಂತವಾಗಿ ಹೇಳಿದ ಮಹಾಕಾವ್ಯ.', 'kn'],
      ['English', 'A light comedy.', undefined],
    ]);
    expect(speechLanguage(recommendations[0].reason)).toBe('kn-IN'); // what Listen reads
  });

  it('asks for Kannada reasons when an English request names Kannada, and translates any that come back in English', async () => {
    sarvamAnswers([{ title: 'ಪರ್ವ', titleLatin: 'Parva', author: 'ಭೈರಪ್ಪ', authorLatin: 'Bhyrappa', reason: 'Calm.' }], []);
    translate = () => 'ಶಾಂತ.';
    openLibrary([doc(9, 'Parva', 'S. L. Bhairappa', 'kan')], []);
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    const { recommendations } = await getPipelineRecommendations('a calm Kannada book');
    expect(sent('book_picks').messages[0].content).toContain('sentence in Kannada');
    expect(recommendations).toMatchObject([{ reason: 'ಶಾಂತ.', reasonLang: 'kn' }]);
  });

  it('a Hindi request without the filter gets Hindi books, labelled Hindi, with Hindi reasons', async () => {
    sarvamAnswers([{ title: 'गोदान', titleLatin: 'Godaan', author: 'प्रेमचंद', authorLatin: 'Premchand', reason: 'सुकून देती है।' }], []);
    openLibrary([doc(8, 'Godāna', 'Premacanda', 'hin')], []);
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    const out = await getPipelineRecommendations('मुझे सुकून देने वाली किताब चाहिए');
    expect(out).toMatchObject({ language: 'Hindi', recommendations: [{ book: { language: 'Hindi' }, reasonLang: 'hi' }] });
  });

  it('says only what the catalogue lists about a book Sarvam does not know', async () => {
    sarvamAnswers([], [
      { number: 1, known: false, reason: 'ಕುವೆಂಪು ಅವರ ಕವನ ಸಂಕಲನ.' },
      { number: 2, known: false, reason: 'ಊಹೆ.' },
      { number: 3, known: true, reason: 'ಶಾಂತ.' },
    ]);
    translate = (b) => `ಅನುವಾದ: ${b.input}`;
    openLibrary([], [
      doc(11, 'Edegārike', 'Śrīdhar', 'kan', { subject: ['Serie:Mysteries', 'Kannada Detective and mystery stories'], first_publish_year: 2004 }),
      doc(12, 'Hesaru', 'Yaro', 'kan', { subject: undefined }),
      doc(13, 'Parva', 'Bhairappa', 'kan', { subject: ['Kannada fiction', 'History and criticism'] }),
      doc(14, 'Sāhitya mattu yugadharma', 'A. N. Krishnarao', 'kan', { subject: ['Kannada literature', 'History and criticism'] }),
      doc(15, 'Kannada Kaipidi', 'Kuvempu', 'kan', { subject: ['grammar', 'Kannada poetry'] }),
    ]);
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    const { recommendations } = await getPipelineRecommendations('calm', [], [], filters('Kannada'));
    expect(recommendations.map((r) => [r.book.title, r.reason])).toEqual([
      ['Edegārike', 'ಅನುವಾದ: The library catalogue lists this book under: Kannada Detective and mystery stories, first published in 2004.'],
      ['Parva', 'ಶಾಂತ.'],
    ]);
    const prompt = sent('shelf_picks').messages[0].content;
    expect(prompt).toContain('1. Edegārike by Śrīdhar (Kannada Detective and mystery stories; first published 2004)');
    expect(prompt).not.toMatch(/yugadharma|Kaipidi/); // a study of literature and a grammar
  });

  it('shows the edition in the language asked for', async () => {
    sarvamAnswers([], [{ number: 1, known: true, reason: 'r' }]);
    openLibrary([], [doc(6, 'The Guide', 'R. K. Narayan', 'eng', { language: ['eng', 'tam'], editions: { docs: [{ title: 'வழிகாட்டி', language: ['tam'], cover_i: 7 }] } })]);
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    const [rec] = (await getPipelineRecommendations('calm', [], [], filters('Tamil'))).recommendations;
    expect(rec.book).toMatchObject({ title: 'வழிகாட்டி', language: 'Tamil', availableLanguages: ['English', 'Tamil'], coverUrl: expect.stringContaining('/7-M.jpg') });
  });
});

describe('getQuotes', () => {
  const quotes = Array.from({ length: 10 }, (_, i) => ({ quote: `"Line ${i + 1}."`, author: 'Jane Austen', book: 'Emma', mood: 'calm' }));

  it('returns Sarvam\'s quotes, also when they arrive in a code fence', async () => {
    sarvam.mockResolvedValue(answer('```json\n' + JSON.stringify({ quotes }) + '\n```'));
    const { getQuotes } = await load({ SARVAM_API_KEY: 'test-key' });
    const out = await getQuotes('calm', 'night');
    expect(out).toHaveLength(10);
    expect(out[0]).toEqual({ quote: 'Line 1.', author: 'Jane Austen', book: 'Emma', mood: 'calm' });
  });

  it('has no quotes without a key', async () => {
    const { getQuotes } = await load();
    expect(await getQuotes('calm', 'night')).toEqual([]);
    expect(sarvam).not.toHaveBeenCalled();
  });
});

describe('books in parts', () => {
  const encoder = new TextEncoder();
  /** Sarvam's streamed answer, sent by the test piece by piece. */
  const streamed = () => {
    let out!: ReadableStreamDefaultController<Uint8Array>;
    const response = new Response(new ReadableStream({ start: (c) => void (out = c) }), { headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
    return {
      response,
      say: (content: string) => out.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`)),
      end: () => (out.enqueue(encoder.encode('data: {"choices":[],"usage":{}}\n\ndata: [DONE]\n\n')), out.close()),
      fail: () => out.error(new TypeError('terminated')),
    };
  };
  const start = async (options = {}, mood = 'something calm') => {
    const stream = streamed();
    sarvam.mockResolvedValueOnce(stream.response);
    fetchMock.mockImplementation(async (url: string) => json(googleBooksFor(url)));
    const { getPipelineRecommendations } = await load(WITH_SARVAM);
    const parts: string[][] = [];
    const all = getPipelineRecommendations(mood, [], [], undefined, { onBooks: (recs) => parts.push(recs.map((r) => r.book.title)), ...options });
    return { stream, parts, all };
  };

  it('passes on the first book while Sarvam is still writing the others', async () => {
    const { stream, parts, all } = await start();
    stream.say(`{"books": [${JSON.stringify(PICKS[0])}, {"title": "Quiet Har`);
    await vi.waitFor(() => expect(parts).toEqual([['Quiet Harbour 1']]));

    stream.say(`${JSON.stringify(PICKS[1]).slice('{"title":"Quiet Har'.length)}, ${PICKS.slice(2).map((p) => JSON.stringify(p)).join(',')}]}`);
    stream.end();
    const { recommendations } = await all;

    expect(sarvam.mock.calls[0][0].stream).toBe(true);
    expect(recommendations).toHaveLength(12);
    expect(parts.flat()).toEqual(recommendations.map((r) => r.book.title));
  });

  it('never passes on a book that Prism removes', async () => {
    prism.mockImplementation(async (body) =>
      json({ answers: Object.fromEntries(Object.keys(body.questions).map((id) => [id, { noul: body.state.books[id.replace('fits', 'book')].title === 'Quiet Harbour 2' ? 0.05 : 0.9 }])) })
    );
    const { stream, parts, all } = await start({ prism: 'act' });
    stream.say(JSON.stringify({ books: PICKS }));
    stream.end();
    expect((await all).recommendations).toHaveLength(11);
    expect(parts.flat()).toHaveLength(11);
    expect(parts.flat()).not.toContain('Quiet Harbour 2');
  });

  it('keeps the books that came before the connection broke', async () => {
    const { stream, parts, all } = await start();
    sarvam.mockResolvedValue(json({}, 503));
    stream.say(`{"books": [${JSON.stringify(PICKS[0])}, {"title"`);
    await vi.waitFor(() => expect(parts).toHaveLength(1));
    stream.fail();
    expect((await all).recommendations.map((r) => r.book.title)).toEqual(['Quiet Harbour 1']);
  });

  it('reads books with brackets, quotes and Indian scripts in them, however they are cut', async () => {
    const { listReader } = await import('./sarvam.ts');
    const books = [{ title: 'A {Curly} [Book]', reason: 'She said \\"}\\" \\\\' }, { title: 'ಪರ್ವ', reason: '' }];
    for (const size of [1, 7, 500]) {
      const read: unknown[] = [];
      const feed = listReader((item) => read.push(item));
      const text = '```json\n' + JSON.stringify({ books }) + '\n```';
      for (let i = 0; i < text.length; i += size) feed(text.slice(i, i + size));
      expect(read).toEqual(books);
    }
  });
});

describe('the mood chips', () => {
  const saved = new Map<string, any>();
  const DAY = 24 * 60 * 60_000;
  const CHIP = 'Bored, fast-paced';
  const setUp = async () => {
    vi.doMock('./firebaseAdmin.ts', () => ({
      getAdminFirestore: async () => ({
        collection: (name: string) => ({
          doc: (id: string) => ({
            get: async () => ({ data: () => saved.get(`${name}/${id}`) }),
            set: async (data: any) => void saved.set(`${name}/${id}`, data),
          }),
        }),
      }),
    }));
    sarvamPicks();
    fetchMock.mockImplementation(async (url: string) => json(googleBooksFor(url)));
    return load(WITH_SARVAM); // a new server instance
  };
  const act = { prism: 'act' } as const;
  beforeEach(() => saved.clear());
  afterEach(() => vi.doUnmock('./firebaseAdmin.ts'));

  it('are ready on every server instance after one search, without the books this reader turned down', async () => {
    await (await setUp()).getPipelineRecommendations(CHIP, [], [], undefined, act);
    await vi.waitFor(() => expect(saved.size).toBe(1));
    const other = await setUp();
    sarvam.mockClear();

    const out = await other.getPipelineRecommendations(CHIP, ['quiet harbour 3'], [], undefined, act);
    expect(out.cached).toBe(true);
    expect(out.recommendations).toHaveLength(11);
    expect(sarvam).not.toHaveBeenCalled();
  });

  it('show an older list at once and replace it for the next reader', async () => {
    await (await setUp()).getPipelineRecommendations(CHIP, [], [], undefined, act);
    await vi.waitFor(() => expect(saved.size).toBe(1));
    const [entry] = saved.values();
    entry.savedAt -= 2 * DAY;
    const { getPipelineRecommendations } = await setUp();
    sarvam.mockClear();

    expect((await getPipelineRecommendations(CHIP, [], [], undefined, act)).cached).toBe(true);
    await vi.waitFor(() => expect([...saved.values()][0].savedAt).toBeGreaterThan(Date.now() - DAY));
    expect(sarvam).toHaveBeenCalledTimes(1);
  });

  it('never store what a reader typed, or a short list', async () => {
    const { getPipelineRecommendations } = await setUp();
    await getPipelineRecommendations('bored after my breakup', [], [], undefined, act);
    sarvam.mockResolvedValue(answer(JSON.stringify({ books: PICKS.slice(0, 3) })));
    await getPipelineRecommendations(CHIP, [], [], undefined, act);
    await new Promise((r) => setTimeout(r, 20));
    expect(saved.size).toBe(0);
  });
});
