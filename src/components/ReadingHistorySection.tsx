import React, { useState } from 'react';
import { ReadingSession, Book, ShelfItem } from '../api/types';
import { BookCover } from './BookCover';
import { Button } from './Button';
import { MoodPair } from './MoodPicker';
import { SavedRecap } from './SavedRecap';
import { readRecap, withoutRecap } from '../../shared/recap.ts';
import { isReadAgain } from '../utils/readingLog';
import { countedMinutes, countedPages } from '../../shared/limits.ts';
import {
  Calendar,
  Clock,
  BookOpen,
  Plus,
  Trash2,
  Filter,
  History,
  FileText,
  Mic,
} from 'lucide-react';

interface ReadingHistorySectionProps {
  sessions: ReadingSession[];
  shelves: ShelfItem[];
  catalog: Book[];
  onOpenNewSession: (bookId?: string) => void;
  onDeleteSession: (sessionId: string) => Promise<void>;
  /** Opens "Tell me what you read" for a session. */
  onTellRecap: (session: ReadingSession, book?: Book) => void;
}

export const ReadingHistorySection: React.FC<ReadingHistorySectionProps> = ({
  sessions,
  shelves,
  catalog,
  onOpenNewSession,
  onDeleteSession,
  onTellRecap,
}) => {
  const [selectedBookFilter, setSelectedBookFilter] = useState<string>('all');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Filter sessions
  const filteredSessions = sessions.filter((s) => {
    if (selectedBookFilter === 'all') return true;
    return s.bookId === selectedBookFilter;
  });

  // Calculate summary metrics
  const totalSessions = sessions.length;
  const totalPagesRead = sessions.reduce((acc, s) => acc + countedPages(s), 0);
  const totalMinutes = sessions.reduce((acc, s) => acc + countedMinutes(s), 0);
  const totalHours = (totalMinutes / 60).toFixed(1);

  const handleDelete = async (sessionId: string) => {
    if (!window.confirm('Delete this reading session from history?')) return;
    setDeletingId(sessionId);
    try {
      await onDeleteSession(sessionId);
    } finally {
      setDeletingId(null);
    }
  };

  const formatDate = (dateStr: string) => {
    try {
      const [year, month, day] = dateStr.split('-');
      const d = new Date(Number(year), Number(month) - 1, Number(day));
      return d.toLocaleDateString(undefined, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
    } catch {
      return dateStr;
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Top Banner & Stats Overview */}
      <div className="rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[var(--color-line)]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-[8px] bg-[#2F6B4F]/10 text-[#2F6B4F] flex items-center justify-center shrink-0">
              <History className="w-4 h-4" strokeWidth={1.75} />
            </div>
            <div>
              <h3 className="font-serif text-lg font-bold text-[var(--color-ink)]">
                Logged Reading History
              </h3>
              <p className="text-xs text-[var(--color-muted)]">
                Chronological timeline of individual reading sessions, pages logged, and personal reflections.
              </p>
            </div>
          </div>

          <Button
            variant="primary"
            size="sm"
            onClick={() => onOpenNewSession()}
            icon={<Plus className="w-3.5 h-3.5" strokeWidth={1.5} />}
          >
            Log new session
          </Button>
        </div>

        {/* Aggregate Stats Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)]">
            <span className="text-[11px] uppercase tracking-wider text-[var(--color-muted)] font-semibold block">
              Total sessions
            </span>
            <span className="font-serif text-2xl font-bold text-[var(--color-ink)] tabular-nums mt-0.5 block">
              {totalSessions}
            </span>
          </div>

          <div className="p-3.5 rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)]">
            <span className="text-[11px] uppercase tracking-wider text-[var(--color-muted)] font-semibold block">
              Pages logged
            </span>
            <span className="font-serif text-2xl font-bold text-[var(--color-ink)] tabular-nums mt-0.5 block">
              {totalPagesRead}
            </span>
          </div>

          <div className="p-3.5 rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)]">
            <span className="text-[11px] uppercase tracking-wider text-[var(--color-muted)] font-semibold block">
              Time recorded
            </span>
            <span className="font-serif text-2xl font-bold text-[var(--color-ink)] tabular-nums mt-0.5 block">
              {totalHours} <span className="text-xs font-sans font-normal text-[var(--color-muted)]">hrs</span>
            </span>
          </div>

          <div className="p-3.5 rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)]">
            <span className="text-[11px] uppercase tracking-wider text-[var(--color-muted)] font-semibold block">
              Average pace
            </span>
            <span className="font-serif text-2xl font-bold text-[var(--color-ink)] tabular-nums mt-0.5 block">
              {totalSessions > 0 ? Math.round(totalPagesRead / totalSessions) : 0}{' '}
              <span className="text-xs font-sans font-normal text-[var(--color-muted)]">p/session</span>
            </span>
          </div>
        </div>

        {/* Filter bar */}
        {sessions.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <div className="flex items-center gap-2 text-xs text-[var(--color-muted)]">
              <Filter className="w-3.5 h-3.5" />
              <span>Filter by book:</span>
              <select
                value={selectedBookFilter}
                onChange={(e) => setSelectedBookFilter(e.target.value)}
                className="bg-[var(--color-paper)] border border-[var(--color-line)] rounded-[6px] px-2.5 py-1 text-xs text-[var(--color-ink)] cursor-pointer max-w-[220px] truncate"
              >
                <option value="all">All books ({sessions.length})</option>
                {shelves.map((item) => {
                  const b = catalog.find((c) => c.id === item.bookId);
                  const count = sessions.filter((s) => s.bookId === item.bookId).length;
                  if (count === 0) return null;
                  return (
                    <option key={item.bookId} value={item.bookId}>
                      {b ? b.title : item.bookId} ({count})
                    </option>
                  );
                })}
              </select>
            </div>

            <span className="text-xs text-[var(--color-muted)] font-mono">
              Showing {filteredSessions.length} session{filteredSessions.length === 1 ? '' : 's'}
            </span>
          </div>
        )}
      </div>

      {/* Sessions Timeline List */}
      {filteredSessions.length === 0 ? (
        <div className="rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-8 text-center space-y-3">
          <div className="w-12 h-12 rounded-full bg-[var(--color-paper)] border border-[var(--color-line)] text-[var(--color-muted)] flex items-center justify-center mx-auto">
            <BookOpen className="w-5 h-5" strokeWidth={1.5} />
          </div>
          <h4 className="font-serif text-base font-bold text-[var(--color-ink)]">
            No reading sessions found
          </h4>
          <p className="text-xs text-[var(--color-muted)] max-w-sm mx-auto">
            {selectedBookFilter === 'all'
              ? 'Start building your reading timeline by manually recording sessions for books on your shelves.'
              : 'No recorded sessions for the selected book yet.'}
          </p>
          <div className="pt-2">
            <Button
              variant="primary"
              size="sm"
              onClick={() => onOpenNewSession(selectedBookFilter !== 'all' ? selectedBookFilter : undefined)}
              icon={<Plus className="w-3.5 h-3.5" />}
            >
              Log reading session
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredSessions.map((session) => {
            const book = catalog.find((b) => b.id === session.bookId);
            const isDeleting = deletingId === session.id;
            const recap = readRecap(session.notes);
            const ownNotes = withoutRecap(session.notes);
            const shelfItem = shelves.find((s) => s.bookId === session.bookId);
            const pagesLabel =
              countedPages(session) !== session.pagesRead
                ? 'Pages not counted (too large)'
                : session.pagesRead > 0
                ? `+${session.pagesRead} pages`
                : isReadAgain(session, shelfItem, sessions)
                ? 'Read again'
                : null;

            return (
              <div
                key={session.id}
                className="rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-4 sm:p-5 flex flex-col sm:flex-row gap-4 sm:items-center justify-between transition-colors hover:border-[var(--color-ink)]/30"
              >
                {/* Book & Date info */}
                <div className="flex items-start gap-3.5 min-w-0">
                  {book && (
                    <div className="shrink-0 hidden sm:block">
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
                    </div>
                  )}

                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 text-xs text-[var(--color-muted)]">
                      <span className="flex items-center gap-1 font-mono text-[var(--color-ink)] font-semibold">
                        <Calendar className="w-3 h-3 text-[var(--color-muted)]" />
                        {formatDate(session.date)}
                      </span>
                      <span>·</span>
                      {session.durationMinutes > 0 && (
                        <span className="flex items-center gap-1 font-mono">
                          <Clock className="w-3 h-3 text-[var(--color-muted)]" />
                          {countedMinutes(session) ? `${session.durationMinutes} mins` : 'Time not counted (too large)'}
                        </span>
                      )}
                      <MoodPair before={session.moodBefore} after={session.moodAfter} />
                    </div>

                    <h4 className="font-serif text-base font-bold text-[var(--color-ink)] truncate">
                      {book ? book.title : session.bookId}
                    </h4>

                    {book && (
                      <p className="text-xs text-[var(--color-muted)] truncate">
                        by {book.authors.join(', ')}
                      </p>
                    )}

                    {ownNotes && (
                      <p className="text-xs text-[var(--color-ink)]/85 italic bg-[var(--color-paper)] p-2 rounded-[6px] mt-1.5 flex items-start gap-1.5 border border-[var(--color-line)]/50">
                        <FileText className="w-3 h-3 text-[var(--color-muted)] shrink-0 mt-0.5" />
                        <span className="min-w-0 break-words">“{ownNotes}”</span>
                      </p>
                    )}

                    {recap && <SavedRecap recap={recap} bookTitle={book?.title} heading="My recap" className="mt-1.5" />}
                    {!recap && book && (
                      <button
                        type="button"
                        onClick={() => onTellRecap(session, book)}
                        className="inline-flex items-center gap-1.5 min-h-[32px] text-xs font-semibold text-[#B8472C] hover:underline cursor-pointer"
                      >
                        <Mic className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                        Tell me what you read
                      </button>
                    )}
                  </div>
                </div>

                {/* Badges & Actions */}
                <div className="flex items-center gap-3 self-end sm:self-center shrink-0 border-t sm:border-t-0 pt-2 sm:pt-0 border-[var(--color-line)]/50 w-full sm:w-auto justify-between sm:justify-end">
                  <div className="text-right">
                    {pagesLabel && (
                      <span className="inline-flex items-center gap-1 px-3 py-1 rounded-[8px] bg-[#2F6B4F]/10 text-[#2F6B4F] text-xs font-mono font-bold">
                        {pagesLabel}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={isDeleting}
                    onClick={() => handleDelete(session.id)}
                    className="p-1.5 rounded-[6px] text-[var(--color-muted)] hover:text-[#D9593D] hover:bg-[#D9593D]/10 transition-colors cursor-pointer disabled:opacity-40"
                    title="Delete session"
                    aria-label="Delete session"
                  >
                    <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
