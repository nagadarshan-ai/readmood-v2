import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Plus } from 'lucide-react';
import { subscribeToReadingSessions, subscribeToShelves } from '../api';
import { trackFeedback } from '../api/analytics';
import { BOOKS_PER_ROW, fillRows, loadRow, readHistory, ReaderHistory, rowKey, savedRow } from '../api/homeRows';
import { saveMoodFeedback } from '../api/moodFeedback';
import { FEEDBACK_EVENT } from '../api/readerSync';
import { Book, BookRecommendation } from '../api/types';
import { bestInsight, RowPlan } from '../../shared/homeRows.ts';
import { BookCover } from './BookCover';

interface PersonalRowsProps {
  onSelectBook?: (book: Book) => void;
  onAddToShelf?: (book: Book) => void | Promise<void>;
  isSignedIn: boolean;
  /** Shown while the reader has no history to build rows from. */
  children: React.ReactNode;
}

const count = (n: number, one: string, many = `${one}s`) => (n > 0 ? [`${n} ${n === 1 ? one : many}`] : []);
const joined = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]);

/** Rows of books chosen from the reader's own history, in the space under the search box. */
export const PersonalRows: React.FC<PersonalRowsProps> = ({ onSelectBook, onAddToShelf, isSignedIn, children }) => {
  const [history, setHistory] = useState<ReaderHistory>(readHistory);
  const [found, setFound] = useState<Record<string, BookRecommendation[]>>({});
  const [saved, setSaved] = useState<ReadonlySet<string>>(new Set());

  // Shelves, sessions and answers can arrive from the account after the page opens.
  useEffect(() => {
    const refresh = () => setHistory(readHistory());
    const stops = [subscribeToShelves(refresh), subscribeToReadingSessions(refresh)];
    window.addEventListener(FEEDBACK_EVENT, refresh);
    return () => {
      stops.forEach((stop) => stop());
      window.removeEventListener(FEEDBACK_EVENT, refresh);
    };
  }, []);

  const plans = useRef(history.rows);
  plans.current = history.rows;
  const keys = history.rows.map(rowKey).join('\n');
  useEffect(() => {
    let current = true;
    const show = (plan: RowPlan, books: BookRecommendation[]) => setFound((prev) => ({ ...prev, [rowKey(plan)]: books }));
    const missing = plans.current.filter((plan) => {
      const books = savedRow(plan);
      if (books) show(plan, books);
      return !books;
    });
    // One search at a time, and none once the reader starts their own: too many
    // at once makes Sarvam refuse all of them for a while.
    void (async () => {
      for (const plan of missing) {
        if (!current) return;
        const books = await loadRow(plan);
        if (current) show(plan, books);
      }
    })();
    return () => {
      current = false;
    };
  }, [keys]);

  const addToShelf = useCallback(
    (book: Book) => {
      setSaved((prev) => new Set([...prev, book.id]));
      void onAddToShelf?.(book);
    },
    [onAddToShelf]
  );
  const notForMe = useCallback((book: Book) => {
    saveMoodFeedback(book.id, book.title, book.mood || 'reflective', false, book.authors?.[0]); // fires FEEDBACK_EVENT
    trackFeedback(false);
  }, []);

  // A row that found nothing is left out rather than shown empty.
  const rows = useMemo(
    () => fillRows(history, found, saved).filter(({ plan, books }) => !found[rowKey(plan)] || books.length > 0),
    [history, found, saved]
  );

  if (rows.length === 0) {
    return (
      <>
        {children}
        {history.rows.length === 0 && (
          <div className="rounded-[12px] border border-dashed border-[var(--color-line)] bg-[var(--color-card)]/50 p-5 flex flex-col items-center gap-4 text-center">
            <div className="flex gap-2.5" aria-hidden="true">
              {[1, 2, 3].map((i) => (
                <span key={i} className="w-[54px] h-[78px] rounded-[6px] border border-dashed border-[var(--color-line)] bg-[var(--color-card)]" />
              ))}
            </div>
            <p className="text-sm text-[var(--color-muted)] max-w-sm">
              {isSignedIn
                ? 'Finish your first book, and picks chosen for you will appear here.'
                : 'Sign in and finish your first book, and picks chosen for you will appear here.'}
            </p>
          </div>
        )}
      </>
    );
  }

  return (
    <div className="space-y-8">
      <TasteSummary history={history} />
      {rows.map(({ plan, books }) => (
        <section key={plan.id} aria-labelledby={`row-${plan.id}`} aria-busy={!found[rowKey(plan)]} className="space-y-3">
          <div className="space-y-0.5">
            <h3 id={`row-${plan.id}`} className="font-serif text-xl font-bold tracking-tight text-[var(--color-ink)] leading-snug">
              {plan.title}
            </h3>
            <p className="text-sm text-[var(--color-muted)]">{plan.subtitle}</p>
          </div>
          <ul className="flex gap-3 overflow-x-auto snap-x -mx-4 px-4 pb-1 sm:mx-0 sm:px-0 sm:pb-0 sm:grid sm:grid-cols-3 sm:overflow-visible">
            {found[rowKey(plan)]
              ? books.map((rec) => (
                  <RowCard
                    key={rec.book.id}
                    rec={rec}
                    isSaved={saved.has(rec.book.id)}
                    onSelect={onSelectBook}
                    onAdd={addToShelf}
                    onDismiss={notForMe}
                  />
                ))
              : Array.from({ length: BOOKS_PER_ROW }, (_, i) => (
                  <li
                    key={i}
                    aria-hidden="true"
                    className="w-[240px] shrink-0 sm:w-auto h-[218px] rounded-[12px] border border-[var(--color-line)] bg-[var(--color-card)] p-3 animate-pulse"
                  >
                    <div className="w-[72px] h-[104px] rounded-[6px] bg-[var(--color-line)]/40" />
                  </li>
                ))}
          </ul>
        </section>
      ))}
    </div>
  );
};

/** "Picked for you", and exactly what the picks are based on. */
const TasteSummary: React.FC<{ history: ReaderHistory }> = ({ history }) => {
  const [isOpen, setIsOpen] = useState(false);
  const { profile, feedback, sessions } = history;
  const fits = feedback.filter((f) => f.fits).length;
  const moodSessions = sessions.filter((s) => s.moodBefore && s.moodAfter).length;
  const insight = bestInsight(sessions);
  const basis = [
    ...count(profile.finished.length, 'finished book'),
    ...count(feedback.length, 'mood answer'),
    ...count(moodSessions, 'reading session'),
  ];

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <h2 className="font-serif text-2xl sm:text-[26px] font-bold tracking-tight text-[var(--color-ink)]">Picked for you</h2>
        <p className="text-sm text-[var(--color-muted)]">
          From {joined(basis)}.{' '}
          <button
            type="button"
            onClick={() => setIsOpen((v) => !v)}
            aria-expanded={isOpen}
            aria-controls="taste-details"
            className="text-[var(--color-ink)] underline underline-offset-[3px] cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)]"
          >
            {isOpen ? 'Hide what we use' : 'See what we use'}
          </button>
        </p>
      </div>
      <div
        id="taste-details"
        hidden={!isOpen}
        className="rounded-[12px] border border-[var(--color-line)] bg-[var(--color-card)] p-4 text-sm text-[var(--color-ink)] leading-relaxed space-y-2"
      >
        {profile.finished.length > 0 && (
          <p>
            <strong className="font-semibold">Books you finished:</strong>{' '}
            {profile.finished.slice(0, 5).map((b) => b.title).join(', ')}
            {profile.finished.length > 5 ? ` and ${profile.finished.length - 5} more` : ''}.
          </p>
        )}
        {feedback.length > 0 && (
          <p>
            <strong className="font-semibold">Your answers:</strong> {fits} “Fits my mood”, {feedback.length - fits} “Not my mood”.
          </p>
        )}
        {insight && (
          <p>
            <strong className="font-semibold">Mood Memory:</strong> {insight.text}
          </p>
        )}
        <p className="text-[var(--color-muted)]">
          To find these books, we send Sarvam AI the title of the last book you enjoyed, books you marked “Not my mood”, and the kind of
          book that helped you with a mood. We don’t send your name, email or account.
        </p>
      </div>
    </div>
  );
};

interface RowCardProps {
  rec: BookRecommendation;
  isSaved: boolean;
  onSelect?: (book: Book) => void;
  onAdd: (book: Book) => void;
  onDismiss: (book: Book) => void;
}

const rowButton =
  'inline-flex items-center gap-1 min-h-[44px] text-[13px] cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)]';

const RowCard: React.FC<RowCardProps> = ({ rec, isSaved, onSelect, onAdd, onDismiss }) => {
  const { book } = rec;
  return (
    <li className="w-[240px] shrink-0 snap-start scroll-ml-4 sm:w-auto sm:min-w-0 flex flex-col gap-2.5 rounded-[12px] border border-[var(--color-line)] bg-[var(--color-card)] p-3 pb-0">
      <button
        type="button"
        onClick={() => onSelect?.(book)}
        className="group flex gap-3 text-left cursor-pointer rounded-[6px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)]"
      >
        <span aria-hidden="true" className="shrink-0">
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
        </span>
        <span className="min-w-0 space-y-1">
          <span className="block font-serif text-base font-bold leading-tight text-[var(--color-ink)] group-hover:text-[#B8472C] line-clamp-4 break-words">
            {book.title}
          </span>
          <span className="block text-[13px] leading-snug text-[var(--color-muted)] line-clamp-2">{book.authors.join(', ')}</span>
        </span>
      </button>
      {rec.aboutYou ? (
        <p className="text-[13px] leading-snug text-[var(--color-ink)] grow line-clamp-4">{rec.aboutYou}</p>
      ) : (
        <p lang={rec.reasonLang} dir="auto" className="text-[13px] leading-snug text-[var(--color-ink)] grow line-clamp-4">
          {rec.reason}
        </p>
      )}
      <div className="flex items-center justify-between border-t border-[var(--color-line)]/60">
        <button
          type="button"
          disabled={isSaved}
          onClick={() => onAdd(book)}
          aria-label={isSaved ? `${book.title} is on your shelf` : `Add ${book.title} to shelf`}
          className={`${rowButton} font-semibold text-[var(--color-ink)] disabled:cursor-default`}
        >
          {isSaved ? (
            <Check className="w-3.5 h-3.5 text-[#2F6B4F]" strokeWidth={2} aria-hidden="true" />
          ) : (
            <Plus className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
          )}
          {isSaved ? 'On shelf' : 'Shelf'}
        </button>
        {!isSaved && (
          <button
            type="button"
            onClick={() => onDismiss(book)}
            aria-label={`${book.title} is not for me`}
            className={`${rowButton} text-[var(--color-muted)] hover:text-[var(--color-ink)]`}
          >
            Not for me
          </button>
        )}
      </div>
    </li>
  );
};
