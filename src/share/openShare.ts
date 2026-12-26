import type { Book, ReadingSession, ShelfItem } from '../api/types';
import { countedBookMinutes } from '../../shared/limits.ts';
import type { ShareBook, ShareCard } from '../../shared/share.ts';

/** Opens the share screen (App listens for this event). */
export const OPEN_SHARE_EVENT = 'readmood:share-open';

export function openShare(card: ShareCard): void {
  window.dispatchEvent(new CustomEvent(OPEN_SHARE_EVENT, { detail: card }));
}

export function toShareBook({ title, authors, coverUrl, isbn, coverBgColor, coverTextColor }: Book): ShareBook {
  return { title, authors, coverUrl, isbn, coverBgColor, coverTextColor };
}

/** A book read before ReadMood has no reading time here; a guessed page count is left out. */
export function shareFinished(item: ShelfItem, book: Book, sessions: ReadingSession[]): void {
  openShare({
    kind: 'finished',
    book: toShareBook(book),
    pages: book.pagesEstimated ? null : item.totalPages || null,
    minutes: item.finishedHow === 'read_earlier' ? null : countedBookMinutes(item, sessions) || null,
  });
}
