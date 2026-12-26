/**
 * The reader's taste profile and the personal rows on Discover, from this
 * account's own data. Nothing new is stored in the account: the books in each
 * row are cached on this device for a day (readmood:<uid>:homeRow:<id>).
 */
import { filtersKey } from '../../shared/filters.ts';
import { planRows, RowPlan } from '../../shared/homeRows.ts';
import { isSameWriter } from '../../shared/bookMatch.ts';
import { buildTasteProfile, rankForReader, sameBook, TasteProfile } from '../../shared/taste.ts';
import { CATALOG_BOOKS } from './catalog';
import { getDiscoveredBooks } from './discoveredBooks';
import { getAvoidListFromFeedback, getMoodFeedback, MoodFeedbackItem } from './moodFeedback';
import { runRecommendationPipeline } from './pipeline';
import { cacheScope, readCache, writeCache } from './readerCache';
import { Book, BookRecommendation, ReadingSession, ShelfItem } from './types';

const ROW_TTL_MS = 24 * 60 * 60 * 1000;
/** After a failed search, wait this long before trying that row again. */
const RETRY_MS = 10 * 60 * 1000;
export const BOOKS_PER_ROW = 3;
/** Spares, so that a row has several authors and stays full when the reader says "Not for me". */
const BOOKS_KEPT = 12;

export interface ReaderHistory {
  profile: TasteProfile;
  shelf: ShelfItem[];
  feedback: MoodFeedbackItem[];
  sessions: ReadingSession[];
  rows: RowPlan[];
}

const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]).filter(Boolean) : []);
const finishedAt = (i: ShelfItem) => i.completedAt || i.updatedAt || '';

/** Everything this device knows about the reader's taste, read from their own cache. */
export function readHistory(): ReaderHistory {
  const known = new Map<string, Book>(
    [...getDiscoveredBooks(), ...list<Book>(readCache<unknown>('customBooks', [])), ...CATALOG_BOOKS].map((b) => [b.id, b])
  );
  const shelf = list<ShelfItem>(readCache<unknown>('shelves', []))
    .map((i) => ({ ...i, book: i.book ?? known.get(i.bookId) }))
    .sort((a, b) => finishedAt(b).localeCompare(finishedAt(a)));
  shelf.forEach((i) => i.book && known.set(i.bookId, i.book));
  const feedback = getMoodFeedback().filter((f) => f && typeof f.bookTitle === 'string');
  const sessions = list<ReadingSession>(readCache<unknown>('sessions', []));
  const profile = buildTasteProfile({ shelf, feedback: feedback.map((f) => ({ ...f, book: known.get(f.bookId) })) });
  return { profile, shelf, feedback, sessions, rows: planRows(profile, sessions) };
}

interface CachedRow {
  key: string;
  at: number;
  recommendations: BookRecommendation[];
}

/** Identifies what a row was filled for, so that new history refills it. */
export const rowKey = (row: RowPlan) => `${row.request}##${filtersKey(row.filters)}`;

const running = new Map<string, Promise<BookRecommendation[]>>();
const failedAt = new Map<string, number>();

function cachedRow(row: RowPlan, scope = cacheScope()): { books: BookRecommendation[]; isFresh: boolean } {
  const cached = readCache<CachedRow | null>(`homeRow:${row.id}`, null, { scope });
  const books = cached?.key === rowKey(row) ? list<BookRecommendation>(cached.recommendations) : [];
  return { books, isFresh: Boolean(cached) && books.length > 0 && Date.now() - cached!.at < ROW_TTL_MS };
}

/** Today's books for a row, when this device already has them. */
export function savedRow(row: RowPlan): BookRecommendation[] | null {
  const { books, isFresh } = cachedRow(row);
  return isFresh ? books : null;
}

/** The row's books: today's from this device, or a new search. Empty when none can be had. */
export function loadRow(row: RowPlan): Promise<BookRecommendation[]> {
  const scope = cacheScope(); // the reader may sign out while the search runs
  const key = rowKey(row);
  const { books: kept, isFresh } = cachedRow(row, scope);
  if (isFresh) return Promise.resolve(kept);

  const id = `${scope}|${key}`;
  if (Date.now() - (failedAt.get(id) ?? 0) < RETRY_MS) return Promise.resolve(kept);
  const already = running.get(id);
  if (already) return already;

  const search = runRecommendationPipeline(row.request, getAvoidListFromFeedback(), undefined, row.filters)
    .then((res) => {
      const books = res.isFallback ? [] : res.recommendations.slice(0, BOOKS_KEPT);
      if (books.length === 0) {
        failedAt.set(id, Date.now());
        return kept; // yesterday's books beat an empty row
      }
      if (cacheScope() === scope) writeCache(`homeRow:${row.id}`, { key, at: Date.now(), recommendations: books }, { scope });
      return books;
    })
    .finally(() => running.delete(id));
  running.set(id, search);
  return search;
}

export interface FilledRow {
  plan: RowPlan;
  books: BookRecommendation[];
}

/**
 * The books to show in each row: none the reader already has or turned down, and
 * none twice on the page, and one per author in a row when there are enough. `saved` keeps a book in place after it is added to a
 * shelf from the row itself.
 */
export function fillRows(
  { profile, shelf, feedback, rows }: ReaderHistory,
  found: Record<string, BookRecommendation[] | undefined>,
  saved: ReadonlySet<string> = new Set()
): FilledRow[] {
  const taken: Book[] = shelf.flatMap((i) => (i.book && !saved.has(i.bookId) ? [i.book] : []));
  const turnedDown = new Set(feedback.filter((f) => !f.fits).map((f) => f.bookId));
  return rows.map((plan) => {
    const all = found[rowKey(plan)] ?? [];
    // "Something different" is meant to leave the reader's usual taste behind.
    const ordered =
      plan.id === 'different' ? all : rankForReader(all, profile).recommendations;
    const free: BookRecommendation[] = [];
    for (const rec of ordered) {
      if (turnedDown.has(rec.book.id) || [...taken, ...free.map((r) => r.book)].some((b) => sameBook(b, rec.book))) continue;
      free.push(rec);
    }
    const firstByAuthor = free.filter(
      (rec, i) => !free.slice(0, i).some((r) => r.book.authors.some((a) => rec.book.authors.some((b) => isSameWriter(a, b))))
    );
    const books = [...firstByAuthor, ...free.filter((r) => !firstByAuthor.includes(r))].slice(0, BOOKS_PER_ROW);
    taken.push(...books.map((r) => r.book));
    return { plan, books };
  });
}
