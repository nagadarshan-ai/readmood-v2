import React, { useState, useEffect } from 'react';
import {
  Book,
  BookLanguage,
  ReadingSession,
  ShelfItem,
  ShelfType,
} from '../api/types';
import {
  subscribeToShelves,
  getAllBooks,
  addToShelf,
  addCustomBook,
  logProgressSession,
  updateShelf,
  removeFromShelf,
  subscribeToReadingSessions,
  recordReadingSession,
  deleteReadingSession,
  getBook,
  getDiscoveredBooks,
  openShareBook,
} from '../api';
import { ShelfTabs, LibraryTabType } from '../components/ShelfTabs';
import { BookCover } from '../components/BookCover';
import { ProgressBar } from '../components/ProgressBar';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { SectionHeader } from '../components/SectionHeader';
import { ManualSessionModal } from '../components/ManualSessionModal';
import { ReadingHistorySection } from '../components/ReadingHistorySection';
import { AddBookModal } from '../components/AddBookModal';
import { MoodAfterPrompt } from '../components/MoodAfterPrompt';
import { RecapDialog } from '../components/RecapDialog';
import { SavedRecap } from '../components/SavedRecap';
import { readRecap } from '../../shared/recap.ts';
import { BeforeMoodField, useBeforeMood } from '../components/MoodPicker';
import type { SessionMoodInput } from '../api';
import { NumberField } from '../components/NumberField';
import { pageReached } from '../utils/readingLog';
import { clampInt, countedBookMinutes, MAX_BOOK_PAGES, MAX_SESSION_MINUTES, minutesLeftOn, minutesLimitMessage, NOTES_MAX } from '../../shared/limits.ts';
import { utcDay } from '../../shared/format.ts';
import {
  Clock,
  BookOpen,
  Star,
  Edit3,
  Check,
  X,
  Plus,
  History,
  Trash2,
  Gift,
  Share,
} from 'lucide-react';

function getFallbackBook(bookId: string, totalPages: number = 300): Book {
  const clean = bookId
    .replace(/^(gb_|ol_|custom-book-|shelf-)/, '')
    .replace(/[-_]/g, ' ')
    .trim();
  const title = clean
    ? clean.charAt(0).toUpperCase() + clean.slice(1)
    : 'Reading List Title';
  return {
    id: bookId,
    title,
    authors: ['Saved to Reading List'],
    summary: 'A selected title in your personal reading collection.',
    categories: ['Reading List'],
    pages: totalPages || 300,
    language: 'English',
    fiction: true,
    isbn: `SAVED-${bookId}`,
    themes: ['Reading List'],
    previewUrl: '',
    prices: [],
    mood: 'reflective',
    coverBgColor: '#2F4858',
    coverTextColor: '#FFFFFF',
    coverAccentColor: '#D9593D',
  };
}

interface LibraryPageProps {
  onSelectBook: (book: Book) => void;
  onGoToDiscover: () => void;
}

export const LibraryPage: React.FC<LibraryPageProps> = ({
  onSelectBook,
  onGoToDiscover,
}) => {
  const [activeTab, setActiveTab] = useState<LibraryTabType>('currently_reading');
  const [shelves, setShelves] = useState<ShelfItem[]>([]);
  const [catalog, setCatalog] = useState<Book[]>([]);
  const [sessions, setSessions] = useState<ReadingSession[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Active logging modal state
  const [loggingItem, setLoggingItem] = useState<{
    shelfItem: ShelfItem;
    book: Book;
  } | null>(null);

  const [inputPages, setInputPages] = useState<number>(0);
  const [pagesNotice, setPagesNotice] = useState<string | null>(null);
  const [inputMinutes, setInputMinutes] = useState<number>(30);
  const [inputRating, setInputRating] = useState<number>(0);
  const [inputNotes, setInputNotes] = useState<string>('');
  const [isSavingLog, setIsSavingLog] = useState<boolean>(false);

  // Manual session modal
  const [isManualModalOpen, setIsManualModalOpen] = useState<boolean>(false);
  const [manualBookId, setManualBookId] = useState<string | undefined>(undefined);
  const [manualDate, setManualDate] = useState<string | undefined>(undefined);

  // Add book modal state
  const [isAddBookModalOpen, setIsAddBookModalOpen] = useState<boolean>(false);

  // Mood Memory: before-mood for the progress modal, after-mood prompt for both save paths.
  const progressBeforeMood = useBeforeMood(Boolean(loggingItem));
  const [afterPrompt, setAfterPrompt] = useState<{ session: ReadingSession; book?: Book } | null>(null);
  /** The session the reader is telling us about. */
  const [recapFor, setRecapFor] = useState<{ session: ReadingSession; book?: Book } | null>(null);

  // Real-time subscription to shelves and sessions
  useEffect(() => {
    setIsLoading(true);

    const unsubShelves = subscribeToShelves((items) => {
      setShelves(items || []);
      setIsLoading(false);
    });

    const unsubSessions = subscribeToReadingSessions((sess) => {
      setSessions(sess || []);
    });

    getAllBooks().then((books) => {
      setCatalog(books || []);
    });

    return () => {
      unsubShelves();
      unsubSessions();
    };
  }, []);

  // Fetch full details for any shelf book not yet populated in catalog
  useEffect(() => {
    if (shelves.length === 0) return;
    const missingIds = shelves
      .map((s) => s.bookId)
      .filter((id) => !catalog.some((b) => b.id === id));

    if (missingIds.length === 0) return;

    let isMounted = true;
    Promise.all(missingIds.map((id) => getBook(id))).then((fetched) => {
      if (!isMounted) return;
      const valid = fetched.filter(Boolean) as Book[];
      if (valid.length > 0) {
        setCatalog((prev) => {
          const map = new Map<string, Book>();
          prev.forEach((b) => map.set(b.id, b));
          valid.forEach((b) => map.set(b.id, b));
          return Array.from(map.values());
        });
      }
    });

    return () => {
      isMounted = false;
    };
  }, [shelves, catalog.length]);

  const handleSaveManualSession = async (data: {
    bookId: string;
    date: string;
    pagesRead: number;
    durationMinutes: number;
    notes?: string;
    mood?: SessionMoodInput;
    book?: Book;
  }) => {
    const session = await recordReadingSession(data);
    // Only ask "how do you feel now?" if the reader didn't turn prompts off.
    if (progressBeforeMood.promptsEnabled) {
      setAfterPrompt({ session, book: data.book });
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    await deleteReadingSession(sessionId);
  };

  const openManualModal = (bookId?: string, date?: string) => {
    setManualBookId(bookId);
    setManualDate(date);
    setIsManualModalOpen(true);
  };

  const openLoggingModal = (item: ShelfItem, book: Book) => {
    setLoggingItem({ shelfItem: item, book });
    setInputPages(clampInt(item.pagesRead, 0, clampInt(book.pages, 1, MAX_BOOK_PAGES, 300)));
    setPagesNotice(null);
    setInputMinutes(30);
    setInputRating(item.rating || 0);
    setInputNotes(item.notes || '');
  };

  const handleSaveProgress = async () => {
    if (!loggingItem) return;
    setIsSavingLog(true);

    const { session } = await logProgressSession(
      loggingItem.book.id,
      inputPages,
      inputMinutes,
      inputNotes,
      progressBeforeMood.toInput(),
      loggingItem.book
    );

    if (inputRating > 0) {
      await updateShelf(loggingItem.book.id, { rating: inputRating });
    }

    setIsSavingLog(false);
    setLoggingItem(null);
    if (session && progressBeforeMood.promptsEnabled) {
      setAfterPrompt({ session, book: loggingItem.book });
    }
  };

  const handleChangeShelf = async (bookId: string, newShelf: ShelfType) => {
    await updateShelf(bookId, { shelf: newShelf });
  };

  const handleRemoveBook = async (bookId: string) => {
    await removeFromShelf(bookId);
  };

  const handleAddCatalogBook = async (bookId: string, shelf: ShelfType) => {
    await addToShelf(bookId, shelf);
  };

  const handleAddCustomBook = async (data: {
    title: string;
    authors: string[];
    pages: number;
    language: BookLanguage;
    categories: string[];
    fiction: boolean;
    shelf: ShelfType;
  }) => {
    const { book } = await addCustomBook(data);
    setCatalog((prev) => [book, ...prev.filter((b) => b.id !== book.id)]);
  };

  const minutesLeftToday = Math.min(MAX_SESSION_MINUTES, minutesLeftOn(utcDay(), sessions));
  const isLoggingFinished = loggingItem?.shelfItem.shelf === 'finished';
  const pagesBefore = loggingItem ? pageReached(loggingItem.shelfItem) : 0;
  const loggingPages = clampInt(loggingItem?.book.pages, 1, MAX_BOOK_PAGES, 300);

  // Compute shelf counts for all 4 tabs
  const counts: Partial<Record<LibraryTabType, number>> = {
    currently_reading: shelves.filter((s) => s.shelf === 'currently_reading').length,
    want_to_read: shelves.filter((s) => s.shelf === 'want_to_read').length,
    finished: shelves.filter((s) => s.shelf === 'finished').length,
    history: sessions.length,
  };

  // Filter books for the current shelf tab
  const activeItems = activeTab !== 'history' ? shelves.filter((item) => item.shelf === activeTab) : [];

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Header */}
      <SectionHeader
        title="My Library"
        subtitle="Manage your personal shelves and review your logged reading history."
        action={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => openManualModal()}
              icon={<History className="w-3.5 h-3.5" strokeWidth={1.5} />}
            >
              Log session
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => setIsAddBookModalOpen(true)}
              icon={<Plus className="w-3.5 h-3.5" strokeWidth={1.5} />}
            >
              Add books
            </Button>
          </div>
        }
      />

      {/* Primary Shelf Tabs: Currently Reading, Want to Read, Finished, History */}
      <ShelfTabs
        activeTab={activeTab}
        onChange={(tab) => setActiveTab(tab)}
        counts={counts}
      />

      {/* Tab View: History */}
      {activeTab === 'history' ? (
        <ReadingHistorySection
          sessions={sessions}
          shelves={shelves}
          catalog={catalog}
          onOpenNewSession={(bookId) => openManualModal(bookId)}
          onDeleteSession={handleDeleteSession}
          onTellRecap={(session, book) => setRecapFor({ session, book })}
        />
      ) : (
        /* Tab View: Shelves (Currently Reading, Want to Read, Finished) */
        <div>
          {isLoading ? (
            <div className="space-y-4">
              {[1, 2].map((i) => (
                <div
                  key={i}
                  className="rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-5 animate-pulse h-36"
                />
              ))}
            </div>
          ) : activeItems.length === 0 ? (
            <EmptyState
              title={`No books in "${activeTab.replace(/_/g, ' ')}"`}
              description="Choose a title from the catalog or add your own custom books to build your shelf."
              actionLabel="Add books"
              onAction={() => setIsAddBookModalOpen(true)}
              icon={<BookOpen className="w-6 h-6" strokeWidth={1.5} />}
            />
          ) : (
            <div className="space-y-4">
              {activeItems.map((item) => {
                const book: Book =
                  catalog.find((b) => b.id === item.bookId) ||
                  item.book ||
                  getDiscoveredBooks().find((b) => b.id === item.bookId) ||
                  getFallbackBook(item.bookId, item.totalPages);

                const percentage = Math.round((pageReached(item) / (item.totalPages || 300)) * 100);
                const minutesLogged = countedBookMinutes(item, sessions);
                // Sessions come newest first.
                const lastRecap = sessions.map((s) => (s.bookId === item.bookId ? readRecap(s.notes) : null)).find(Boolean);

                return (
                  <div
                    key={item.id}
                    className="rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-5 flex flex-col sm:flex-row gap-5 transition-all hover:border-[var(--color-ink)]/30"
                  >
                    {/* Book Cover */}
                    <div
                      onClick={() => onSelectBook(book)}
                      className="cursor-pointer shrink-0 self-start"
                    >
                      <BookCover
                        title={book.title}
                        authors={book.authors}
                        coverBgColor={book.coverBgColor}
                        coverTextColor={book.coverTextColor}
                        coverAccentColor={book.coverAccentColor}
                        coverUrl={book.coverUrl}
                        isbn={book.isbn}
                        size="md"
                      />
                    </div>

                    {/* Progress Details & Notes */}
                    <div className="flex-1 min-w-0 flex flex-col justify-between">
                      <div>
                        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1.5">
                          <div className="flex items-center gap-1.5 text-xs text-[var(--color-muted)] font-medium">
                            <span>{book.language}</span>
                            <span>·</span>
                            <span>{book.categories[0]}</span>
                          </div>

                          {/* Shelf Switcher Dropdown */}
                          <div className="flex items-center gap-1.5">
                            <select
                              value={item.shelf}
                              onChange={(e) => handleChangeShelf(book.id, e.target.value as ShelfType)}
                              className="text-xs bg-transparent border border-[var(--color-line)] rounded-[6px] px-2.5 py-1 text-[var(--color-ink)] hover:border-[var(--color-ink)] cursor-pointer"
                              aria-label="Change shelf"
                            >
                              <option value="currently_reading">Currently Reading</option>
                              <option value="want_to_read">Want to Read</option>
                              <option value="finished">Finished</option>
                            </select>

                            <button
                              type="button"
                              onClick={() => handleRemoveBook(book.id)}
                              title="Remove from library"
                              className="p-1 rounded text-[var(--color-muted)] hover:text-[#D9593D] transition-colors cursor-pointer"
                              aria-label="Remove book"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <h3
                          onClick={() => onSelectBook(book)}
                          className="font-serif text-lg font-bold text-[var(--color-ink)] hover:text-[#D9593D] transition-colors cursor-pointer"
                        >
                          {book.title}
                        </h3>
                        <p className="text-xs text-[var(--color-muted)]">
                          by {book.authors.join(', ')}
                        </p>
                        {item.shelf === 'finished' && item.finishedHow === 'read_earlier' && (
                          <span className="inline-flex items-center gap-1 mt-1.5 mr-1.5 text-[11px] font-medium px-2 py-0.5 rounded-full bg-[var(--color-line)]/50 text-[var(--color-muted)]">
                            <History className="w-3 h-3" strokeWidth={1.75} aria-hidden="true" />
                            Read earlier
                          </span>
                        )}
                        {item.shelf === 'finished' && !item.finishedHow && (
                          <button
                            type="button"
                            onClick={() => updateShelf(book.id, { finishedHow: 'read_earlier' })}
                            className="block mt-1.5 text-[11px] text-[var(--color-muted)] underline hover:text-[var(--color-ink)] cursor-pointer"
                          >
                            Read this before ReadMood? Mark as read earlier
                          </button>
                        )}
                        {item.giftedBy && (
                          <span className="inline-flex items-center gap-1 mt-1.5 text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#B8472C]/10 text-[#B8472C]">
                            <Gift className="w-3 h-3" strokeWidth={1.75} aria-hidden="true" />
                            Gifted by {item.giftedBy}
                          </span>
                        )}

                        {/* Progress Bar (for currently reading & finished) */}
                        {item.shelf !== 'want_to_read' && (
                          <div className="mt-4 max-w-lg">
                            <ProgressBar
                              value={pageReached(item)}
                              max={item.totalPages}
                              label="Progress"
                              subtext={`${pageReached(item)} of ${item.totalPages} pages (${percentage}%)`}
                              color={percentage >= 100 ? 'forest' : 'terracotta'}
                            />
                          </div>
                        )}

                        {/* Rating & Logged Minutes */}
                        <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-[var(--color-muted)]">
                          {item.rating ? (
                            <div className="flex items-center gap-1 text-[#E8B431]">
                              {[1, 2, 3, 4, 5].map((star) => (
                                <Star
                                  key={star}
                                  className={`w-3.5 h-3.5 ${
                                    star <= (item.rating || 0)
                                      ? 'fill-current'
                                      : 'opacity-30'
                                  }`}
                                  strokeWidth={1.5}
                                />
                              ))}
                              <span className="font-mono tabular-nums text-[var(--color-ink)] ml-1">
                                {item.rating}/5
                              </span>
                            </div>
                          ) : item.shelf === 'finished' ? (
                            <span className="italic">Unrated</span>
                          ) : null}

                          {minutesLogged > 0 && (
                            <span className="flex items-center gap-1 font-mono tabular-nums">
                              <Clock className="w-3.5 h-3.5" strokeWidth={1.5} />
                              {minutesLogged} mins logged
                            </span>
                          )}
                        </div>

                        {/* The last recap, to hear before reading on */}
                        {lastRecap && item.shelf !== 'want_to_read' && (
                          <SavedRecap
                            recap={lastRecap}
                            bookTitle={book.title}
                            heading={item.shelf === 'finished' ? 'What you remembered' : 'Where you left off'}
                            className="mt-3"
                          />
                        )}

                        {/* Personal Reflection Note */}
                        {item.notes && (
                          <p className="mt-2.5 text-xs text-[var(--color-ink)]/85 italic break-words bg-[var(--color-line)]/30 p-2.5 rounded-[8px]">
                            &ldquo;{item.notes}&rdquo;
                          </p>
                        )}
                      </div>

                      {/* Actions Footer on Book Card */}
                      <div className="mt-4 pt-3 border-t border-[var(--color-line)]/60 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] text-[var(--color-muted)] font-mono">
                          {item.shelf === 'want_to_read'
                            ? `Total ${item.totalPages} pages`
                            : `Updated ${item.lastUpdated}`}
                        </span>

                        <div className="flex flex-wrap items-center gap-2">
                          {item.shelf === 'want_to_read' ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => handleChangeShelf(book.id, 'currently_reading')}
                              icon={<BookOpen className="w-3.5 h-3.5" strokeWidth={1.5} />}
                            >
                              Start reading
                            </Button>
                          ) : (
                            <>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => openManualModal(book.id)}
                                icon={<History className="w-3.5 h-3.5" strokeWidth={1.5} />}
                              >
                                Log session
                              </Button>
                              {item.shelf === 'finished' && (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => openShareBook({ ...item, book })}
                                  icon={<Share className="w-3.5 h-3.5" strokeWidth={1.5} />}
                                >
                                  Share
                                </Button>
                              )}
                              <Button
                                variant="primary"
                                size="sm"
                                onClick={() => openLoggingModal(item, book)}
                                icon={<Edit3 className="w-3.5 h-3.5" strokeWidth={1.5} />}
                              >
                                Update progress
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Interactive Log Progress Modal */}
      {loggingItem && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] flex flex-col max-h-[calc(100dvh-2rem)] overflow-hidden text-[var(--color-ink)] shadow-[0_16px_32px_rgba(0,0,0,0.12)]"
          >
            <div className="shrink-0 flex items-center justify-between border-b border-[var(--color-line)] px-6 pt-6 pb-3">
              <div>
                <h3 className="font-serif text-lg font-bold text-[var(--color-ink)]">
                  Log reading progress
                </h3>
                <p className="text-xs text-[var(--color-muted)] truncate max-w-[280px]">
                  {loggingItem.book.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLoggingItem(null)}
                className="p-1 rounded-md text-[var(--color-muted)] hover:text-[var(--color-ink)] cursor-pointer"
                aria-label="Close progress log"
              >
                <X className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>

            {/* Only the fields scroll, so Save stays visible on short screens */}
            <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-5">
              <BeforeMoodField state={progressBeforeMood} />

              {/* Page reached. A finished book has no page to reach: this is reading it again. */}
              {isLoggingFinished ? (
                <p className="text-xs text-[var(--color-muted)] leading-relaxed p-3 rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)]">
                  <span className="font-semibold text-[#2F6B4F]">You&rsquo;ve finished this book.</span> This session will be saved as reading it
                  again. Not finished yet? Move it back to Currently Reading first.
                </p>
              ) : (
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--color-muted)]">
                  Page you've reached (of {loggingPages})
                </label>
                <div className="flex items-center gap-2">
                  <NumberField
                    aria-label="Page you've reached"
                    max={loggingPages}
                    value={inputPages}
                    onChange={setInputPages}
                    limitMessage={`This book has ${loggingPages} pages.`}
                    onLimit={setPagesNotice}
                    className="w-full px-3 py-2 text-sm rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)] text-[var(--color-ink)] focus:outline-none focus:ring-2 focus:ring-[var(--color-ink)]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setInputPages(loggingPages);
                      setPagesNotice(null);
                    }}
                    className="text-xs text-[#2F6B4F] font-medium whitespace-nowrap px-2 py-1 rounded bg-[#2F6B4F]/10 cursor-pointer"
                  >
                    Mark as finished
                  </button>
                </div>
                <p role="status" className={`text-[11px] ${pagesNotice ? 'text-[#B8472C]' : 'text-[var(--color-muted)]'}`}>
                  {pagesNotice ||
                    (inputPages > pagesBefore
                      ? `${inputPages - pagesBefore} new ${inputPages - pagesBefore === 1 ? 'page' : 'pages'} in this session.`
                      : inputPages < pagesBefore
                      ? `You were on page ${pagesBefore}. Saving moves you back to page ${inputPages}.`
                      : 'No new pages: only your time and mood will be logged.')}
                </p>
              </div>
              )}

              {/* Minutes Logged */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--color-muted)]">
                  Minutes in this session (up to {minutesLeftToday})
                </label>
                <NumberField
                  aria-label="Minutes in this session"
                  max={minutesLeftToday}
                  step={5}
                  value={inputMinutes}
                  onChange={setInputMinutes}
                  limitMessage={minutesLimitMessage(minutesLeftToday)}
                  className="w-full px-3 py-2 text-sm rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)] text-[var(--color-ink)] focus:outline-none focus:ring-2 focus:ring-[var(--color-ink)]"
                />
              </div>

              {/* Star Rating */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--color-muted)]">
                  Rating
                </label>
                <div className="flex items-center gap-1.5">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      onClick={() => setInputRating(star)}
                      className="p-1 rounded hover:bg-[var(--color-line)]/50 cursor-pointer text-[#E8B431]"
                      aria-label={`Rate ${star} star`}
                    >
                      <Star
                        className={`w-5 h-5 ${
                          star <= inputRating ? 'fill-current' : 'opacity-30'
                        }`}
                        strokeWidth={1.5}
                      />
                    </button>
                  ))}
                  {inputRating > 0 && (
                    <button
                      type="button"
                      onClick={() => setInputRating(0)}
                      className="text-[11px] text-[var(--color-muted)] ml-2 hover:underline cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              {/* Personal Notes */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-[var(--color-muted)]">
                  <label htmlFor="progress-notes" className="font-semibold uppercase tracking-wider">
                    Notes & takeaways
                  </label>
                  <span className="text-[11px] font-mono">
                    {inputNotes.length}/{NOTES_MAX}
                  </span>
                </div>
                <textarea
                  id="progress-notes"
                  rows={3}
                  maxLength={NOTES_MAX}
                  value={inputNotes}
                  onChange={(e) => setInputNotes(e.target.value)}
                  placeholder="Memorable quotes, thoughts, or reflections..."
                  className="w-full px-3 py-2 text-sm rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)] text-[var(--color-ink)] placeholder-[var(--color-muted)]/60 focus:outline-none focus:ring-2 focus:ring-[var(--color-ink)] resize-none"
                />
              </div>
            </div>

            <div className="shrink-0 flex items-center justify-end gap-3 px-6 py-3 border-t border-[var(--color-line)]">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setLoggingItem(null)}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="md"
                isLoading={isSavingLog}
                onClick={handleSaveProgress}
                icon={<Check className="w-4 h-4" strokeWidth={1.5} />}
              >
                Save progress
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Manual Reading Session Modal */}
      <ManualSessionModal
        isOpen={isManualModalOpen}
        onClose={() => setIsManualModalOpen(false)}
        shelves={shelves}
        catalog={catalog}
        sessions={sessions}
        preselectedBookId={manualBookId}
        preselectedDate={manualDate}
        onSaveSession={handleSaveManualSession}
      />

      {/* Mood Memory: "How do you feel now?" after a session is saved */}
      <MoodAfterPrompt
        sessionId={afterPrompt?.session.id ?? null}
        bookTitle={afterPrompt?.book?.title}
        onClose={() => setAfterPrompt(null)}
        onTellRecap={() => {
          setRecapFor(afterPrompt);
          setAfterPrompt(null);
        }}
      />

      {recapFor && <RecapDialog key={recapFor.session.id} {...recapFor} onClose={() => setRecapFor(null)} />}

      {/* Add Book to Library Modal */}
      <AddBookModal
        isOpen={isAddBookModalOpen}
        onClose={() => setIsAddBookModalOpen(false)}
        catalog={catalog}
        shelves={shelves}
        onAddExistingBook={handleAddCatalogBook}
        onAddCustomBook={handleAddCustomBook}
        onGoToDiscover={onGoToDiscover}
      />
    </div>
  );
};
