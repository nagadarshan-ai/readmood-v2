import React, { useState, useEffect } from 'react';
import { Book, ReadingSession, ShelfItem } from '../api/types';
import { BookCover } from './BookCover';
import { Button } from './Button';
import { X, Calendar, BookOpen, Clock, Check, FileText } from 'lucide-react';
import { BeforeMoodField, useBeforeMood } from './MoodPicker';
import type { SessionMoodInput } from '../api';
import { utcDay } from '../../shared/format.ts';
import { NumberField } from './NumberField';
import { pageReached } from '../utils/readingLog';
import { MAX_BOOK_PAGES, MAX_SESSION_MINUTES, MIN_SESSION_DATE, minutesLeftOn, minutesLimitMessage, NOTES_MAX } from '../../shared/limits.ts';

interface ManualSessionModalProps {
  isOpen: boolean;
  onClose: () => void;
  shelves: ShelfItem[];
  catalog: Book[];
  sessions: ReadingSession[];
  preselectedBookId?: string;
  preselectedDate?: string;
  onSaveSession: (data: {
    bookId: string;
    date: string;
    pagesRead: number;
    durationMinutes: number;
    notes?: string;
    mood?: SessionMoodInput;
    book?: Book;
  }) => Promise<void>;
}

export const ManualSessionModal: React.FC<ManualSessionModalProps> = ({
  isOpen,
  onClose,
  shelves,
  catalog,
  sessions,
  preselectedBookId,
  preselectedDate,
  onSaveSession,
}) => {
  const [selectedBookId, setSelectedBookId] = useState<string>('');
  const [sessionDate, setSessionDate] = useState<string>(
    preselectedDate || utcDay()
  );
  const [pagesRead, setPagesRead] = useState<number>(20);
  const [durationMinutes, setDurationMinutes] = useState<number>(30);
  const [notes, setNotes] = useState<string>('');
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Mood Memory: optional before-mood, pre-filled from a recent Discover search.
  const beforeMood = useBeforeMood(isOpen);

  useEffect(() => {
    if (isOpen) {
      setErrorMessage(null);
      if (preselectedDate) {
        setSessionDate(preselectedDate);
      } else {
        setSessionDate(utcDay());
      }

      if (preselectedBookId && shelves.some((s) => s.bookId === preselectedBookId)) {
        setSelectedBookId(preselectedBookId);
      } else if (shelves.length > 0 && !selectedBookId) {
        setSelectedBookId(shelves[0].bookId);
      }
    }
  }, [isOpen, preselectedBookId, preselectedDate, shelves, selectedBookId]);

  if (!isOpen) return null;

  const currentShelfItem = shelves.find((s) => s.bookId === selectedBookId);
  const currentBook = catalog.find((b) => b.id === selectedBookId);

  const minutesLeft = Math.min(MAX_SESSION_MINUTES, minutesLeftOn(sessionDate, sessions));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBookId) {
      setErrorMessage('Please select a book from your shelves.');
      return;
    }
    if (pagesRead <= 0) {
      setErrorMessage('Pages read must be at least 1.');
      return;
    }

    if (minutesLeft === 0) {
      setErrorMessage('You have already logged 24 hours of reading on this day.');
      return;
    }

    setIsSaving(true);
    setErrorMessage(null);
    try {
      await onSaveSession({
        bookId: selectedBookId,
        date: sessionDate,
        pagesRead,
        durationMinutes,
        notes: notes.trim() || undefined,
        mood: beforeMood.toInput(),
        book: currentBook,
      });
      onClose();
    } catch (err) {
      setErrorMessage((err as Error).message || 'Failed to save session');
    } finally {
      setIsSaving(false);
    }
  };

  const maxPages = Math.min(MAX_BOOK_PAGES, currentShelfItem?.totalPages || 300);
  const calculatedNewPage = currentShelfItem
    ? Math.min(
        currentShelfItem.totalPages,
        pageReached(currentShelfItem) + pagesRead
      )
    : pagesRead;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs animate-in fade-in duration-150"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] flex flex-col max-h-[calc(100dvh-2rem)] overflow-hidden text-[var(--color-ink)] shadow-[0_16px_32px_rgba(0,0,0,0.12)]"
      >
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between border-b border-[var(--color-line)] px-6 pt-6 pb-3">
          <div>
            <h3 className="font-serif text-lg font-bold text-[var(--color-ink)]">
              Log reading session
            </h3>
            <p className="text-xs text-[var(--color-muted)]">
              Record pages read and build your historical reading timeline
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-[var(--color-muted)] hover:text-[var(--color-ink)] cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>

        {errorMessage && (
          <div className="shrink-0 mx-6 mt-4 p-3 rounded-[8px] bg-[#D9593D]/10 border border-[#D9593D]/30 text-[#D9593D] text-xs">
            {errorMessage}
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          {/* Only the fields scroll, so Save stays visible on short screens */}
          <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-4">
            <BeforeMoodField state={beforeMood} />

            {/* Select Book from Shelves */}
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--color-muted)]">
                Book on shelf
              </label>
              {shelves.length === 0 ? (
                <p className="text-xs text-[var(--color-muted)] italic p-3 rounded-[8px] border border-[var(--color-line)] bg-[var(--color-paper)]">
                  You have no books on your shelves yet. Add a book from Discover to start logging.
                </p>
              ) : (
                <select
                  value={selectedBookId}
                  onChange={(e) => setSelectedBookId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)] text-[var(--color-ink)] focus:outline-none focus:ring-1 focus:ring-[var(--color-ink)] cursor-pointer"
                >
                  {shelves.map((item) => {
                    const b = catalog.find((c) => c.id === item.bookId);
                    const title = b ? b.title : item.bookId;
                    const authors = b ? b.authors.join(', ') : '';
                    return (
                      <option key={item.bookId} value={item.bookId}>
                        {title} {authors ? `— by ${authors}` : ''} ({pageReached(item)}/{item.totalPages}p)
                      </option>
                    );
                  })}
                </select>
              )}
            </div>

            {/* Book Preview Card */}
            {currentBook && currentShelfItem && (
              <div className="flex items-center gap-3 p-3 rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)]">
                <div className="shrink-0">
                  <BookCover
                    title={currentBook.title}
                    authors={currentBook.authors}
                    coverBgColor={currentBook.coverBgColor}
                    coverTextColor={currentBook.coverTextColor}
                    coverAccentColor={currentBook.coverAccentColor}
                    coverUrl={currentBook.coverUrl}
                    isbn={currentBook.isbn}
                    size="sm"
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold text-[var(--color-ink)] truncate">
                    {currentBook.title}
                  </p>
                  <p className="text-[11px] text-[var(--color-muted)] truncate">
                    {currentBook.authors.join(', ')}
                  </p>
                  <p className="text-[11px] text-[var(--color-muted)] font-mono mt-0.5">
                    Current: {pageReached(currentShelfItem)} of {currentShelfItem.totalPages} pages (
                    {Math.round((pageReached(currentShelfItem) / currentShelfItem.totalPages) * 100)}%)
                  </p>
                </div>
              </div>
            )}

            {/* Date & Duration Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--color-muted)] flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5" /> Date of session
                </label>
                <input
                  type="date"
                  min={MIN_SESSION_DATE}
                  max={utcDay()}
                  value={sessionDate}
                  onChange={(e) => setSessionDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)] text-[var(--color-ink)] focus:outline-none focus:ring-1 focus:ring-[var(--color-ink)] font-mono cursor-pointer"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--color-muted)] flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" /> Duration (minutes)
                </label>
                <div className="space-y-1">
                  <NumberField
                    aria-label="Duration in minutes"
                    min={1}
                    max={Math.max(1, minutesLeft)}
                    step={5}
                    value={durationMinutes}
                    onChange={setDurationMinutes}
                    limitMessage={minutesLimitMessage(minutesLeft)}
                    className="w-full px-3 py-2 text-sm rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)] text-[var(--color-ink)] focus:outline-none focus:ring-1 focus:ring-[var(--color-ink)] font-mono"
                    required
                  />
                  <div className="flex gap-1.5">
                    {[15, 30, 45, 60].map((mins) => (
                      <button
                        key={mins}
                        type="button"
                        disabled={mins > minutesLeft}
                        onClick={() => setDurationMinutes(mins)}
                        className={`text-[10px] font-mono px-2 py-0.5 rounded-[4px] border cursor-pointer ${
                          durationMinutes === mins
                            ? 'bg-[var(--color-ink)] text-[var(--color-paper)] border-[var(--color-ink)]'
                            : 'border-[var(--color-line)] text-[var(--color-muted)] hover:text-[var(--color-ink)]'
                        }`}
                      >
                        {mins}m
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Pages Read in Session */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold uppercase tracking-wider text-[var(--color-muted)] flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5" /> Pages read in this session
                </label>
                {currentShelfItem && (
                  <span className="text-[11px] text-[var(--color-muted)] font-mono">
                    {currentShelfItem.shelf === 'finished'
                      ? 'Already finished: reading it again'
                      : `Advances to p. ${calculatedNewPage} (${Math.round((calculatedNewPage / currentShelfItem.totalPages) * 100)}%)`}
                  </span>
                )}
              </div>

              <NumberField
                aria-label="Pages read in this session"
                min={1}
                max={maxPages}
                value={pagesRead}
                onChange={setPagesRead}
                limitMessage={`This book has ${maxPages} pages.`}
                className="w-full px-3 py-2 text-sm rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)] text-[var(--color-ink)] focus:outline-none focus:ring-1 focus:ring-[var(--color-ink)] font-mono text-base font-bold"
                required
              />

              <div className="flex items-center gap-2 pt-0.5">
                <span className="text-[11px] text-[var(--color-muted)]">Quick add:</span>
                {[10, 20, 30, 50].map((count) => (
                  <button
                    key={count}
                    type="button"
                    onClick={() => setPagesRead(count)}
                    className={`text-xs font-mono px-2 py-0.5 rounded-[6px] border cursor-pointer ${
                      pagesRead === count
                        ? 'bg-[var(--color-ink)] text-[var(--color-paper)] border-[var(--color-ink)]'
                        : 'border-[var(--color-line)] text-[var(--color-ink)] bg-[var(--color-paper)] hover:bg-[var(--color-line)]/50'
                    }`}
                  >
                    +{count}p
                  </button>
                ))}
              </div>
            </div>

            {/* Session Notes / Reflection */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs text-[var(--color-muted)]">
                <label htmlFor="session-notes" className="font-semibold uppercase tracking-wider flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5" /> Session notes & memorable passages (optional)
                </label>
                <span className="text-[11px] font-mono">
                  {notes.length}/{NOTES_MAX}
                </span>
              </div>
              <textarea
                id="session-notes"
                rows={2}
                maxLength={NOTES_MAX}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Key thoughts, quotes, chapter reflections..."
                className="w-full px-3 py-2 text-sm rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)] text-[var(--color-ink)] placeholder-[var(--color-muted)]/60 focus:outline-none focus:ring-1 focus:ring-[var(--color-ink)] resize-none"
              />
            </div>
          </div>

          {/* Actions */}
          <div className="shrink-0 flex items-center justify-end gap-3 px-6 py-3 border-t border-[var(--color-line)]">
            <Button variant="ghost" size="sm" onClick={onClose} type="button">
              Cancel
            </Button>
            <Button
              variant="primary"
              size="md"
              type="submit"
              disabled={isSaving || shelves.length === 0}
              isLoading={isSaving}
              icon={<Check className="w-4 h-4" strokeWidth={1.5} />}
            >
              Save reading session
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};
