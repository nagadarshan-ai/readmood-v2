import { ReadingSession, ShelfItem } from '../api/types';
import { clampInt, countedBookMinutes, countedPages, FASTEST_PAGES_PER_MINUTE, MAX_BOOK_PAGES } from '../../shared/limits.ts';

/**
 * The page a shelf book is at. A finished book is at its last page, including books
 * moved to Finished before that filled in the pages, which are still stored with 0.
 */
export function pageReached(item: Pick<ShelfItem, 'shelf' | 'pagesRead' | 'totalPages'>): number {
  return item.shelf === 'finished' ? clampInt(item.totalPages, 0, MAX_BOOK_PAGES) : countedPages(item);
}

/**
 * True for a session with no new pages, logged once the book was already finished.
 * Worked out rather than stored: `completedAt` is only a day, so on that day a later
 * session with pages shows the book was still being read.
 */
export function isReadAgain(session: ReadingSession, item: ShelfItem | undefined, sessions: ReadingSession[]): boolean {
  if (session.pagesRead !== 0 || item?.shelf !== 'finished') return false;
  if (item.completedAt && session.date < item.completedAt) return false;
  return !sessions.some((s) => s.bookId === session.bookId && s.pagesRead > 0 && s.createdAt > session.createdAt);
}

/** Finished with ReadMood, so it counts towards the yearly goal. */
export function countsAsFinished(item: Pick<ShelfItem, 'shelf' | 'finishedHow'>): boolean {
  return item.shelf === 'finished' && item.finishedHow !== 'read_earlier';
}

/** Pages of a shelf book that count in totals. A book read earlier adds only the pages logged here. */
export function pagesCounted(item: ShelfItem): number {
  if (item.shelf === 'finished' && item.finishedHow === 'read_earlier') return countedPages({ pagesRead: item.pagesBeforeFinished ?? 0 });
  return pageReached(item);
}

export interface FinishCheck {
  /** The book can count as finished now. */
  ok: boolean;
  neededMinutes: number;
  loggedMinutes: number;
  /** Set when enough time is logged, but less than that has passed since the reader started. */
  readyAt: Date | null;
}

/**
 * Whether a book could really have been finished by now: enough time logged, and at
 * least that much time passed since it was started. An earlier session moves the start
 * back to its day, for a reader who began before adding the book.
 */
export function checkFinish(
  item: Pick<ShelfItem, 'bookId' | 'totalPages' | 'minutesRead' | 'startedAt' | 'startedTime'>,
  sessions: Pick<ReadingSession, 'bookId' | 'date' | 'durationMinutes'>[],
  now: number = Date.now()
): FinishCheck {
  const neededMinutes = Math.ceil(clampInt(item.totalPages, 1, MAX_BOOK_PAGES, 300) / FASTEST_PAGES_PER_MINUTE);
  const loggedMinutes = countedBookMinutes(item, sessions);
  const started = Date.parse(item.startedTime || item.startedAt || '');
  const startedDay = Number.isNaN(started) ? null : new Date(started).toISOString().slice(0, 10);
  const earlierDays = sessions
    .filter((s) => s.bookId === item.bookId && (!startedDay || s.date < startedDay))
    .map((s) => Date.parse(s.date))
    .filter((t) => !Number.isNaN(t));
  const start = Math.min(Number.isNaN(started) ? now : started, ...earlierDays);
  const readyAt = start + neededMinutes * 60_000;
  const enough = loggedMinutes >= neededMinutes;
  return { ok: enough && now >= readyAt, neededMinutes, loggedMinutes, readyAt: enough && now < readyAt ? new Date(readyAt) : null };
}
