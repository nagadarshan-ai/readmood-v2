import { ReadingSession, ShelfItem } from '../api/types';
import { clampInt, countedPages, MAX_BOOK_PAGES } from '../../shared/limits.ts';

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
