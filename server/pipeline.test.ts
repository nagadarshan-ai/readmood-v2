/**
 * Recommendation pipeline (getPipelineRecommendations): normal mood queries
 * return books, a failing book API is worked around, and a failing or missing
 * Sarvam is reported as such rather than hidden. `fetch` is stubbed, for Sarvam and the catalogues: no network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LanguageName } from '../shared/languages.ts';
import { TEST_BOOKS } from '../tests/fixtures/books.ts';

/** The committed list of recent books: empty unless a test fills it. */
const newBooks = vi.hoisted((): Record<string, object[]> => ({}));
vi.mock('./newBooks.data.ts', () => ({ NEW_BOOKS: newBooks, SHELVES: {} }));

/** Stands in for Sarvam's chat endpoint: gets the request body, returns a response. */
const sarvam = vi.fn();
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
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
    String(url).startsWith('https://api.sarvam.ai/') ? sarvam(JSON.parse(String(init?.body)), init) : fetchMock(url, init)
  );
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  for (const language of Object.keys(newBooks)) delete newBooks[language];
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
      [{ number: 1, reason: 'ಮತ್ತೆ.' }, { number: 2, reason: 'ಒಳ್ಳೆಯದು.' }, { number: 99, reason: 'ಇಲ್ಲ.' }]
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
    sarvamAnswers([], [{ number: 1, reason: 'A gentle family story.' }]);
    translate = (b) => (b.target_language_code === 'en-IN' ? 'I want peace' : 'मैथिली कारण');
    openLibrary([], [doc(3, 'Kanyadan', 'Harimohan Jha', 'mai')]);
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    const { recommendations } = await getPipelineRecommendations('हमरा शांति चाही', [], [], filters('Maithili'));

    expect(recommendations).toMatchObject([{ book: { title: 'Kanyadan', language: 'Maithili' }, reason: 'मैथिली कारण', reasonLang: 'mai' }]);
    expect(sent('shelf_picks').messages[0].content).toContain('I want peace');
    expect(translations().map((b) => [b.source_language_code, b.target_language_code])).toEqual([['mai-IN', 'en-IN'], ['en-IN', 'mai-IN']]);
  });

  it('keeps English reasons when the translation loses a line, and never translates for gifts', async () => {
    sarvamAnswers([], [{ number: 1, reason: 'One.' }, { number: 2, reason: 'Two.' }]);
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

  it('a Hindi request without the filter gets Hindi books, labelled Hindi, with Hindi reasons', async () => {
    sarvamAnswers([{ title: 'गोदान', titleLatin: 'Godaan', author: 'प्रेमचंद', authorLatin: 'Premchand', reason: 'सुकून देती है।' }], []);
    openLibrary([doc(8, 'Godāna', 'Premacanda', 'hin')], []);
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    const out = await getPipelineRecommendations('मुझे सुकून देने वाली किताब चाहिए');
    expect(out).toMatchObject({ language: 'Hindi', recommendations: [{ book: { language: 'Hindi' }, reasonLang: 'hi' }] });
  });

  it('shows the edition in the language asked for', async () => {
    sarvamAnswers([], [{ number: 1, reason: 'r' }]);
    openLibrary([], [doc(6, 'The Guide', 'R. K. Narayan', 'eng', { language: ['eng', 'tam'], editions: { docs: [{ title: 'வழிகாட்டி', language: ['tam'], cover_i: 7 }] } })]);
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    const [rec] = (await getPipelineRecommendations('calm', [], [], filters('Tamil'))).recommendations;
    expect(rec.book).toMatchObject({ title: 'வழிகாட்டி', language: 'Tamil', availableLanguages: ['English', 'Tamil'], coverUrl: expect.stringContaining('/7-M.jpg') });
  });
});

describe('new books', () => {
  const YEAR = new Date().getFullYear();
  const novel = (id: number, title: string, extra = {}) => ({ key: `/works/OL${id}W`, title, author_name: ['New Author'], first_publish_year: YEAR, language: ['eng'], subject: ['Fiction'], description: `About ${title}.`, ...extra });
  const answers = (shelf: object[]) =>
    sarvam.mockImplementation(async (body) => answer(JSON.stringify({ books: body.response_format.json_schema.name === 'shelf_picks' ? shelf : PICKS })));
  const shelfPrompt = () => sarvam.mock.calls.map((c) => c[0]).find((b) => b.response_format.json_schema.name === 'shelf_picks')?.messages[0].content;

  it('an English search mixes in new books Sarvam chose from the list, and ignores numbers that are not on it', async () => {
    newBooks.English = [novel(1, 'Fresh Start'), novel(2, 'Second Wind')];
    answers([{ number: 2, reason: 'Hopeful.' }, { number: 40, reason: 'Invented.' }, { number: 0, reason: 'Invented.' }]);
    fetchMock.mockImplementation(async (url: string) => json(googleBooksFor(url)));
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    const { recommendations } = await getPipelineRecommendations('something hopeful');

    expect(recommendations).toHaveLength(12);
    expect(recommendations.slice(0, 3).map((r) => r.book.title)).toEqual(['Quiet Harbour 1', 'Second Wind', 'Quiet Harbour 2']);
    expect(recommendations[1]).toMatchObject({ reason: 'Hopeful.', book: { id: 'ol_OL2W', firstPublished: YEAR, summary: 'About Second Wind.' } });
    expect(shelfPrompt()).toContain(`1. Fresh Start by New Author (Fiction, NEW ${YEAR}): About Fresh Start.`);
  });

  it('labels a book that is in English and other languages as English', async () => {
    newBooks.English = [novel(1, 'Everywhere', { language: ['dut', 'eng'] })];
    sarvam.mockImplementation(async (body) => answer(JSON.stringify({ books: body.response_format.json_schema.name === 'shelf_picks' ? [] : [{ title: 'Everywhere', author: 'New Author', reason: 'r' }] })));
    fetchMock.mockImplementation(async (url: string) => (url.includes('googleapis.com') ? json({}, 429) : json({ docs: [novel(1, 'Everywhere', { language: ['dut', 'eng'] })] })));
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    expect((await getPipelineRecommendations('calm')).recommendations[0].book.language).toBe('English');
  });

  it('keeps new books to the filters, and still shows them when every catalogue is down', async () => {
    newBooks.English = [novel(1, 'Long Novel', { number_of_pages_median: 700 }), novel(2, 'Short Novel', { number_of_pages_median: 150 })];
    answers([{ number: 1, reason: 'Quick.' }]);
    fetchMock.mockRejectedValue(new Error('network down'));
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    const { recommendations } = await getPipelineRecommendations('calm', [], [], { language: 'any', length: 'short', kind: 'any' });
    expect(recommendations.map((r) => r.book.title)).toEqual(['Short Novel']);
  });

  it('in a crisis: does not send the reader\'s words, keeps their language and leaves out bleak books', async () => {
    newBooks.Hindi = [novel(1, 'Dark', { language: ['hin'], description: 'A murder in a small town.' }), novel(2, 'Light', { language: ['hin'] })];
    answers([{ number: 1, reason: 'a' }, { number: 2, reason: 'b' }]);
    fetchMock.mockResolvedValue(json({ docs: [] }));
    const { getPipelineRecommendations } = await load(WITH_SARVAM);

    const out = await getPipelineRecommendations('मैं मरना चाहता हूँ');

    expect(out.language).toBe('Hindi');
    expect(out.recommendations.map((r) => r.book.title)).toEqual(['Light']);
    expect(JSON.stringify(sarvam.mock.calls.map((c) => c[0]))).not.toContain('मरना');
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
