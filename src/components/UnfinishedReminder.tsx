import React, { useEffect, useState } from 'react';
import { BookOpen } from 'lucide-react';
import { getLocalSessions, getLocalShelves, subscribeToReadingSessions, subscribeToShelves, updateShelf } from '../api';
import { Book, ReadingSession, ShelfItem } from '../api/types';
import { pageReached } from '../utils/readingLog';
import { bookToResume, NEVER, snoozeUntil, timeAgo } from '../utils/unfinished';
import { BookCover } from './BookCover';
import { Button } from './Button';

interface UnfinishedReminderProps {
  onSelectBook?: (book: Book) => void;
  onLogReading: (bookId: string) => void;
}

/** A gentle note about one book the reader started and left (src/utils/unfinished.ts picks it). */
export const UnfinishedReminder: React.FC<UnfinishedReminderProps> = ({ onSelectBook, onLogReading }) => {
  const [shelf, setShelf] = useState<ShelfItem[]>(getLocalShelves);
  const [sessions, setSessions] = useState<ReadingSession[]>(getLocalSessions);

  useEffect(() => {
    const stops = [subscribeToShelves(setShelf), subscribeToReadingSessions(setSessions)];
    return () => stops.forEach((stop) => stop());
  }, []);

  const left = bookToResume(shelf.filter((i) => i.book), sessions);
  if (!left?.item.book) return null;
  const { item, daysAgo } = left;
  const book = left.item.book;
  const page = pageReached(item);

  const remindFrom = (day: string) => {
    setShelf((prev) => prev.map((i) => (i.bookId === item.bookId ? { ...i, remindFrom: day } : i)));
    void updateShelf(item.bookId, { remindFrom: day });
  };

  return (
    <section
      aria-labelledby="unfinished-title"
      className="rounded-[12px] border border-[var(--color-line)] bg-[var(--color-card)] p-4 sm:p-5 flex gap-4"
    >
      <button
        type="button"
        onClick={() => onSelectBook?.(book)}
        aria-label={`About ${book.title}`}
        className="shrink-0 self-start cursor-pointer rounded-[6px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)]"
      >
        <BookCover
          title={book.title}
          authors={book.authors}
          coverBgColor={book.coverBgColor}
          coverTextColor={book.coverTextColor}
          coverAccentColor={book.coverAccentColor}
          coverUrl={book.coverUrl}
          isbn={book.isbn}
          size="sm"
        />
      </button>
      <div className="min-w-0 flex-1 space-y-2">
        <h2 id="unfinished-title" className="font-serif text-lg font-bold leading-snug text-[var(--color-ink)] break-words line-clamp-3">
          Pick up {book.title} again?
        </h2>
        <p className="text-sm text-[var(--color-muted)] leading-relaxed">
          {page > 0
            ? `You stopped at page ${page} of ${item.totalPages}, ${timeAgo(daysAgo)}. Even a few pages count.`
            : `You started it ${timeAgo(daysAgo)}. Even a few pages count.`}
        </p>
        {item.notes && <p className="text-sm italic text-[var(--color-ink)] break-words line-clamp-2">Your note: “{item.notes}”</p>}
        <div className="flex flex-wrap items-center gap-x-1 gap-y-1 pt-1">
          <Button size="sm" onClick={() => onLogReading(item.bookId)} icon={<BookOpen className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />}>
            Log reading
          </Button>
          <Button variant="ghost" size="sm" onClick={() => remindFrom(snoozeUntil())}>
            Not now
          </Button>
          <Button variant="ghost" size="sm" onClick={() => remindFrom(NEVER)} className="text-[var(--color-muted)]">
            Stop reminding me
          </Button>
        </div>
      </div>
    </section>
  );
};
