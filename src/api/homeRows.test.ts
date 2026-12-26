/** Loading and filling the personal rows, with Firebase and the search itself mocked. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const stored = new Map<string, string>();
const storage = {
  get length() {
    return stored.size;
  },
  key: (i: number) => [...stored.keys()][i] ?? null,
  getItem: (k: string) => stored.get(k) ?? null,
  setItem: (k: string, v: string) => void stored.set(k, v),
  removeItem: (k: string) => void stored.delete(k),
};
Object.assign(globalThis, { window: { localStorage: storage, sessionStorage: storage, dispatchEvent: () => true, addEventListener: () => {} } });

const fakeAuth: { currentUser: { uid: string } | null } = { currentUser: { uid: 'alice' } };
const search = vi.fn();
vi.mock('./firebase', () => ({ auth: fakeAuth, db: {} }));
vi.mock('./pipeline', () => ({ runRecommendationPipeline: search }));

const { fillRows, loadRow, readHistory, savedRow, rowKey } = await import('./homeRows');
const { writeCache } = await import('./readerCache');

// Titles and names far enough apart that none passes for a misspelling of another.
const TITLES: Record<string, string> = { a: 'Lantern', b: 'Monsoon', c: 'Orchard', d: 'Quicksilver', e: 'Harbour', f: 'Zenith', p: 'Cardamom', q: 'Nightfall', r: 'Bluebird' };
const book = (id: string, title = TITLES[id]) =>
  ({ id, title, authors: [`${TITLES[id]}son`], language: 'English', categories: [], fiction: true, pages: 200, summary: '' }) as any;
const rec = (id: string) => ({ book: book(id), matchLabel: 'Good match', whyItFits: [], twoLineOverview: '', reason: `Reason ${id}` }) as any;
const found = (...ids: string[]) => ({ recommendations: ids.map(rec) });
const finish = (id: string, completedAt: string) => ({ bookId: id, shelf: 'finished', completedAt, book: book(id) });

beforeEach(() => {
  vi.useRealTimers();
  stored.clear();
  search.mockReset();
  fakeAuth.currentUser = { uid: 'alice' };
});

describe('personal rows', () => {
  it('reads the most recently finished book first', () => {
    writeCache('shelves', [finish('p', '2026-12-01'), finish('q', '2026-12-20')]);
    expect(readHistory().rows[0].title).toBe('Because you finished Nightfall');
  });

  it('survives damaged cache entries', () => {
    writeCache('shelves', 'oops');
    writeCache('sessions', [null, { moodBefore: 3 }]);
    writeCache('moodFeedback', [{ bookId: 'x' }]);
    expect(readHistory().rows).toEqual([]);
  });

  it('searches once a day, and again after a new book is finished', async () => {
    writeCache('shelves', [finish('p', '2026-12-01')]);
    const [row] = readHistory().rows;
    expect(savedRow(row)).toBeNull();
    search.mockResolvedValue(found('a', 'b'));
    const [one, two] = await Promise.all([loadRow(row), loadRow(row)]);
    expect(one).toEqual(two);
    await loadRow(row);
    expect(search).toHaveBeenCalledTimes(1);
    expect(savedRow(row)).toHaveLength(2);

    writeCache('shelves', [finish('q', '2026-12-20'), finish('p', '2026-12-01')]);
    expect(savedRow(readHistory().rows[0])).toBeNull();

    vi.useFakeTimers({ now: Date.now() + 25 * 60 * 60 * 1000 });
    expect(savedRow(row)).toBeNull();
    search.mockResolvedValue({ recommendations: [], isFallback: false });
    expect(await loadRow(row)).toHaveLength(2); // yesterday's books when the search fails
    await loadRow(row);
    expect(search).toHaveBeenCalledTimes(2); // and no retry straight away
  });

  it('never saves one reader’s row under another account', async () => {
    writeCache('shelves', [finish('r', '2026-12-01')]);
    const [row] = readHistory().rows;
    search.mockImplementation(async () => {
      fakeAuth.currentUser = { uid: 'bob' };
      return found('a');
    });
    await loadRow(row);
    expect([...stored.keys()].filter((k) => k.includes('homeRow'))).toEqual([]);
  });

  it('leaves out books on a shelf, turned down or already on the page', () => {
    writeCache('shelves', [finish('p', '2026-12-03'), finish('q', '2026-12-02'), finish('r', '2026-12-01')]);
    writeCache('moodFeedback', [{ bookId: 'a', bookTitle: 'Lantern', fits: false }]);
    const history = readHistory();
    const [first, second] = history.rows;
    const filled = fillRows(history, {
      [rowKey(first)]: ['q', 'a', 'b', 'c', 'd', 'e'].map(rec),
      [rowKey(second)]: ['b', 'e', 'f'].map(rec),
    });
    expect(filled.map((r) => r.books.map((x) => x.book.id))).toEqual([['b', 'c', 'd'], ['e', 'f']]);
  });

  it('prefers a row by different authors', () => {
    writeCache('shelves', [finish('p', '2026-12-03')]);
    const history = readHistory();
    const by = (id: string, author: string) => ({ ...rec(id), book: { ...book(id), authors: [author] } });
    const ids = (recs: any[]) => fillRows(history, { [rowKey(history.rows[0])]: recs })[0].books.map((r) => r.book.id);
    const same = ['a', 'b', 'c'].map((id) => by(id, 'Lee Harper'));
    expect(ids([...same, by('d', 'Mira Nair'), by('e', 'Omar Khan')])).toEqual(['a', 'd', 'e']);
    expect(ids(same)).toHaveLength(3); // better than a short row
  });
});
