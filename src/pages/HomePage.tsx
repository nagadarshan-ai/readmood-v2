import React, { useState, useEffect, useRef } from 'react';
import { ArrowRight, RotateCcw, Sparkles, WifiOff, RefreshCw, BookOpen, UserPlus, History, X, Gift, Mic, Square } from 'lucide-react';
import { openGiftComposer } from '../gift/openGift';
import {
  Book,
  BookRecommendation,
  DiscoveryPreferences,
  UserPreferences,
} from '../api/types';
import {
  runRecommendationPipeline,
  clearShownBookIds,
  markBooksAsShown,
} from '../api';
import { getAvoidListFromFeedback } from '../api/moodFeedback';
import { clearRecentMoods, getRecentMoods, RecentMood, saveRecentMood } from '../api/recentMoods';
import { rememberDiscoverMood } from '../api/moodMemory';
import { loadDiscoverFilters, saveDiscoverFilters } from '../api/discoverSettings';
import { readCache, removeCache, writeCache } from '../api/readerCache';
import { DISCOVER_SETTINGS_EVENT } from '../api/readerSync';
import { chipSearch, DISCOVER_CHIPS, moodFromDiscoverQuery } from '../../shared/moodMemory/moods.ts';
import { readHistory } from '../api/homeRows';
import { canShowEarly, keepInPlace, rankForReader } from '../../shared/taste.ts';
import { trackMoodSearch, trackResults } from '../api/analytics';
import {
  DEFAULT_FILTERS,
  DiscoverFilters,
  hasActiveFilters,
  KIND_OPTIONS,
  LANGUAGE_OPTIONS,
  LENGTH_OPTIONS,
  sanitizeFilters,
} from '../../shared/filters.ts';
import { Button } from '../components/Button';
import { BookCard } from '../components/BookCard';
import { UnfinishedReminder } from '../components/UnfinishedReminder';
import { PersonalRows } from '../components/PersonalRows';
import { QuoteCarousel } from '../components/QuoteCarousel';
import { HomeVideo, WatchVideoButton } from '../components/HomeVideo';
import { WelcomeGuide } from '../components/WelcomeGuide';
import { useVoiceInput } from '../components/useVoiceInput';
import { clipText, MOOD_REQUEST_MAX } from '../../shared/limits.ts';

interface HomePageProps {
  userPreferences: UserPreferences;
  onSelectBook?: (book: Book) => void;
  onAddToShelf?: (book: Book) => void | Promise<void>;
  savedBookIds?: Set<string>;
  initialPreferences?: DiscoveryPreferences;
  onNavigateToResults?: (queryPrefs: DiscoveryPreferences) => void;
  /** Signed-out visitors see results plus a soft prompt to create an account. */
  isSignedIn?: boolean;
  onCreateAccount?: () => void;
  /** Opens the progress form for a book in Library. */
  onLogReading?: (bookId: string) => void;
}

const SOFT_MOOD_CHIPS = DISCOVER_CHIPS.map((c) => c.label);

/** Fewer results than this in an Indian language get a note saying why. */
const FEW_BOOKS = 5;

/** Books shown at first, and added by each "Show me more". */
const PAGE = 5;

const DEFAULT_MOOD = 'Happy and curious';

interface DiscoverSessionState {
  prompt: string;
  lastQuery: string;
  recommendations: BookRecommendation[];
  visibleCount: number;
  /** The list was ordered with the reader's taste profile. */
  sortedForReader?: boolean;
  /** The last search for more brought nothing new. */
  noMoreBooks?: boolean;
}

/** The newest search. Outside the page, because a search goes on while the reader looks at a book. */
let latestSearch = 0;
let isSearchRunning = false;
/** Fired on window when a search that outlived its page has saved its books. */
const SEARCH_FINISHED = 'readmood:search-finished';

// The current Discover results, for this tab and this account only (sessionStorage,
// readmood:<uid>:discoverSession), so switching accounts never shows the last one's.
function loadSessionDiscover(): DiscoverSessionState | null {
  const parsed = readCache<DiscoverSessionState | null>('discoverSession', null, { session: true });
  if (parsed && Array.isArray(parsed.recommendations) && parsed.recommendations.length > 0) {
    return parsed;
  }
  return null;
}

function saveSessionDiscover(data: DiscoverSessionState | null) {
  if (!data) removeCache('discoverSession', { session: true });
  else writeCache('discoverSession', data, { session: true });
}

type Status = 'idle' | 'loading' | 'ready' | 'empty' | 'no-books' | 'error';

// Filters follow the reader (users/{uid}/settings/discover); see discoverSettings.ts.
const loadSavedFilters = loadDiscoverFilters;
const saveFilters = saveDiscoverFilters;

const PlaceholderCard = () => (
  <div className="rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-5 animate-pulse flex flex-col sm:flex-row gap-5">
    <div className="w-[105px] h-[155px] bg-[var(--color-line)]/40 rounded-[6px] shrink-0" />
    <div className="flex-1 space-y-3 py-1.5">
      <div className="w-1/4 h-3.5 bg-[var(--color-line)]/40 rounded" />
      <div className="w-1/2 h-5 bg-[var(--color-line)]/50 rounded" />
      <div className="w-full h-10 bg-[var(--color-line)]/25 rounded" />
      <div className="w-3/4 h-7 bg-[var(--color-line)]/30 rounded" />
    </div>
  </div>
);

export const HomePage: React.FC<HomePageProps> = ({
  onSelectBook,
  onAddToShelf,
  savedBookIds,
  initialPreferences,
  isSignedIn = true,
  onCreateAccount,
  onLogReading,
}) => {
  const savedSession = useRef(loadSessionDiscover()).current;
  const initialQuery = initialPreferences?.query?.trim() || '';
  const [prompt, setPrompt] = useState(initialQuery || savedSession?.prompt || '');
  const [recommendations, setRecommendations] = useState<BookRecommendation[]>(
    initialQuery ? [] : savedSession?.recommendations || []
  );
  const [visibleCount, setVisibleCount] = useState<number>(
    initialQuery ? PAGE : savedSession?.visibleCount || PAGE
  );
  const [status, setStatus] = useState<Status>(
    initialQuery ? 'loading' : savedSession ? 'ready' : 'idle'
  );
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  /** Some books are on the page and others are still being found. */
  const [isStreaming, setIsStreaming] = useState(() => !initialQuery && Boolean(savedSession) && isSearchRunning);
  const [noMoreBooks, setNoMoreBooks] = useState(!initialQuery && Boolean(savedSession?.noMoreBooks));
  const [moreFailed, setMoreFailed] = useState(false);
  const [isOfflinePicks, setIsOfflinePicks] = useState(false);
  const [fallbackReason, setFallbackReason] = useState<'error' | 'timeout' | 'empty' | undefined>();
  const [lastQuery, setLastQuery] = useState<string>(
    initialQuery || savedSession?.lastQuery || ''
  );
  /** Indian language the last search was limited to, by the filter or by what the reader typed. */
  const [languageAsked, setLanguageAsked] = useState<string | undefined>();
  const [sortedForReader, setSortedForReader] = useState(!initialQuery && Boolean(savedSession?.sortedForReader));
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [filters, setFilters] = useState<DiscoverFilters>(loadSavedFilters);

  // Filters saved on another device (or restored after sign-in) arrive here.
  useEffect(() => {
    const onRemote = () => setFilters(loadSavedFilters());
    window.addEventListener(DISCOVER_SETTINGS_EVENT, onRemote);
    return () => window.removeEventListener(DISCOVER_SETTINGS_EVENT, onRemote);
  }, []);

  // Back from a book while the search was still running: show the rest once it is done.
  useEffect(() => {
    if (!isStreaming) return;
    const onFinished = () => {
      const saved = loadSessionDiscover();
      if (saved) {
        setRecommendations(saved.recommendations);
        setVisibleCount(saved.visibleCount);
        setSortedForReader(Boolean(saved.sortedForReader));
        setNoMoreBooks(Boolean(saved.noMoreBooks));
      }
      setIsStreaming(false);
    };
    window.addEventListener(SEARCH_FINISHED, onFinished);
    return () => window.removeEventListener(SEARCH_FINISHED, onFinished);
  }, []);
  const [recentMoods, setRecentMoods] = useState<RecentMood[]>([]);
  const resultsRef = useRef<HTMLElement>(null);
  // Spoken moods land in the box, after anything already typed, for the reader to check before searching.
  const voice = useVoiceInput((text) => setPrompt((prev) => clipText(`${prev.trim()} ${text}`, MOOD_REQUEST_MAX)));
  const isVoiceActive = voice.status !== 'idle';
  const filtersRef = useRef(filters);
  filtersRef.current = filters;

  // Signed-in readers get their recent moods from Firestore.
  useEffect(() => {
    if (!isSignedIn) {
      setRecentMoods([]);
      return;
    }
    getRecentMoods(5).then(setRecentMoods);
  }, [isSignedIn]);

  /**
   * @param record  Save to recent moods (only for searches the reader started).
   */
  const fetchRecommendations = async (targetMood: string, isNextBatch = false, record = false) => {
    voice.cancel(); // a mood chip or filter picked while speaking wins
    const cleanMood = targetMood.trim() || DEFAULT_MOOD;
    const requestId = ++latestSearch;
    isSearchRunning = true;
    const activeFilters = filtersRef.current;
    setLastQuery(cleanMood);

    if (record && isSignedIn) {
      saveRecentMood(cleanMood).then(() => getRecentMoods(5).then(setRecentMoods));
    }
    // Mood Memory: remember the mapped before-mood (3-hour pre-fill for "Log session").
    if (record) rememberDiscoverMood(cleanMood);
    const moodBefore = isSignedIn ? moodFromDiscoverQuery(cleanMood) : null;
    // Anonymous usage: the mapped mood and the language filter only, never the text.
    const tracked = record && !isNextBatch && isSignedIn;
    if (tracked) trackMoodSearch(moodFromDiscoverQuery(cleanMood), activeFilters.language);

    setIsLoadingMore(isNextBatch);
    if (!isNextBatch) {
      clearShownBookIds();
      setStatus('loading');
      setNoMoreBooks(false);
      // On a phone the results start below the screen, so a tapped mood would seem to do nothing.
      if (record) {
        const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        requestAnimationFrame(() => resultsRef.current?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' }));
      }
    } else {
      markBooksAsShown(recommendations.map((r) => r.book.id)); // all of them, also after a reload
    }
    setIsStreaming(false);
    setMoreFailed(false);

    const { profile } = readHistory();
    const before = isNextBatch ? recommendations : [];
    const pageEnd = before.length + PAGE;
    const save = (list: BookRecommendation[], extra: Partial<DiscoverSessionState> = {}) =>
      saveSessionDiscover({ prompt: cleanMood, lastQuery: cleanMood, recommendations: list, visibleCount: Math.min(pageEnd, list.length), ...extra });

    // Books go on the page as they are found and then stay where they are. The rest are ordered once all are in.
    let onPage = before;
    const showEarly = (books: BookRecommendation[]) => {
      if (requestId !== latestSearch) return;
      const next = keepInPlace(onPage, [...onPage, ...rankForReader(books, profile).recommendations.filter((r) => canShowEarly(r.book, profile))]).slice(0, pageEnd);
      if (next.length === onPage.length) return;
      onPage = next;
      setRecommendations(next);
      setVisibleCount(pageEnd);
      setSortedForReader(false);
      setIsOfflinePicks(false);
      setIsStreaming(true);
      setStatus('ready');
      save(next);
    };

    try {
      const avoids = getAvoidListFromFeedback();
      const res = await runRecommendationPipeline(cleanMood, avoids, showEarly, activeFilters, isNextBatch, moodBefore);
      // Ignore responses for searches the user has already replaced.
      if (requestId !== latestSearch) return;

      const { recommendations: recs, personal } = rankForReader(res?.recommendations || [], profile);
      // A "miss": nothing live matched and we fell back to (or had nothing but) catalogue picks.
      if (tracked) trackResults(recs.length > 0 && res?.fallbackReason !== 'empty', cleanMood);
      if (!isNextBatch) {
        setIsOfflinePicks(Boolean(res?.isFallback));
        setFallbackReason(res?.fallbackReason);
        setLanguageAsked(res?.language);
      }

      const list = keepInPlace(onPage, recs);
      const foundNew = list.length > before.length;
      if (foundNew) {
        // Too few live books to fill a page, or a short list in one language: another search would find the same.
        const isLast = res?.fallbackReason === 'empty' || Boolean(res?.language && list.length < FEW_BOOKS);
        setRecommendations(list);
        setVisibleCount(pageEnd);
        setSortedForReader(personal);
        setNoMoreBooks(isLast);
        markBooksAsShown(list.slice(0, pageEnd).map((r) => r.book.id));
        save(list, { sortedForReader: personal, noMoreBooks: isLast });
        setStatus('ready');
      } else if (isNextBatch) {
        if (res?.fallbackReason === 'error' || res?.fallbackReason === 'timeout') {
          setMoreFailed(true);
        } else {
          setNoMoreBooks(true);
          save(before, { visibleCount: before.length, sortedForReader, noMoreBooks: true });
        }
      } else {
        setRecommendations([]);
        saveSessionDiscover(null);
        const failed = res?.fallbackReason === 'error' || res?.fallbackReason === 'timeout';
        setStatus(res?.noBooksYet ? 'no-books' : failed ? 'error' : 'empty');
      }
    } catch (err) {
      console.error('Discover failed to load recommendations:', err);
      if (requestId === latestSearch) {
        if (isNextBatch) setMoreFailed(true);
        else setStatus('error');
      }
    } finally {
      if (requestId === latestSearch) {
        isSearchRunning = false;
        setIsLoadingMore(false);
        setIsStreaming(false);
        window.dispatchEvent(new Event(SEARCH_FINISHED));
      }
    }
  };

  // Initial load only if an explicit query was provided via props
  useEffect(() => {
    if (initialQuery) {
      fetchRecommendations(initialQuery, false);
    }
  }, []);

  const handleSearchSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isVoiceActive) return;
    const queryToUse = prompt.trim() || DEFAULT_MOOD;
    if (!prompt.trim()) {
      setPrompt(DEFAULT_MOOD);
    }
    fetchRecommendations(queryToUse, false, true);
  };

  const handleChipClick = (chip: string) => {
    const search = chipSearch(chip);
    setPrompt(search);
    fetchRecommendations(search, false, true);
  };

  const updateFilters = (next: DiscoverFilters) => {
    setFilters(next);
    filtersRef.current = next;
    saveFilters(next);
    clearShownBookIds();
    if (status !== 'idle' && lastQuery.trim()) {
      fetchRecommendations(lastQuery, false);
    }
  };

  const handleClearRecent = async () => {
    setRecentMoods([]);
    await clearRecentMoods();
  };

  const handleRetry = () => {
    if (lastQuery.trim()) {
      fetchRecommendations(lastQuery, false);
    } else {
      fetchRecommendations(DEFAULT_MOOD, false);
    }
  };

  const handleClear = () => {
    voice.cancel();
    setPrompt('');
    latestSearch++; // a search still running must not bring its books back
    isSearchRunning = false;
    setIsLoadingMore(false);
    setIsStreaming(false);
    clearShownBookIds();
    setRecommendations([]);
    saveSessionDiscover(null);
    setStatus('idle');
  };

  const handleShowMeMore = () => {
    if (visibleCount < recommendations.length) {
      const nextCount = Math.min(visibleCount + PAGE, recommendations.length);
      setVisibleCount(nextCount);
      markBooksAsShown(recommendations.slice(0, nextCount).map((r) => r.book.id));
    } else {
      fetchRecommendations(lastQuery, true);
    }
  };

  const handleQuoteSelectMood = (selectedMood: string) => {
    const moodQueryMap: Record<string, string> = {
      calm: 'Stressed and tired',
      reflective: 'Deep and philosophical',
      energize: 'Happy and curious',
      motivated: 'Bored, fast-paced',
      romantic: 'Romantic and cozy',
      curious: 'Happy and curious',
    };
    const targetQuery = (moodQueryMap[selectedMood] && chipSearch(moodQueryMap[selectedMood])) || `${selectedMood.charAt(0).toUpperCase() + selectedMood.slice(1)} mood`;
    setPrompt(targetQuery);
    fetchRecommendations(targetQuery, false, true);
  };

  const filtersActive = hasActiveFilters(filters);
  const offlineNote =
    fallbackReason === 'empty'
      ? filtersActive
        ? 'Few live matches for these filters, so we added picks from our catalogue.'
        : 'Few live matches, so we added picks from our catalogue.'
      : 'Offline picks from our catalogue. Live recommendations are unavailable right now.';

  // Say so when a language gives a short list, rather than padding it with books in another one.
  const shortListNote =
    languageAsked && !isOfflinePicks && !isStreaming && recommendations.length < FEW_BOOKS
      ? `We found only ${recommendations.length} ${languageAsked} ${recommendations.length === 1 ? 'book' : 'books'} for this mood. We show a book only when a real book catalogue lists it, and catalogues list fewer books in some languages.`
      : null;

  const visibleRecommendations = recommendations.slice(0, visibleCount);
  const isLoading = status === 'loading';
  const isAllShown = visibleCount >= recommendations.length;
  const canShowMore = isLoadingMore || (!isStreaming && (!isAllShown || (!noMoreBooks && !isOfflinePicks)));

  const statusMessage =
    status === 'idle'
      ? 'Describe what you are in the mood for and click Discover.'
      : status === 'loading'
      ? `Finding books for “${lastQuery}”…`
      : isStreaming || isLoadingMore
      ? `Finding more books for “${lastQuery}”…`
      : status === 'ready'
      ? `Showing ${visibleRecommendations.length} ${visibleRecommendations.length === 1 ? 'book' : 'books'} for “${lastQuery}”${isOfflinePicks ? ' (offline picks)' : ''}.`
      : status === 'empty'
      ? `No books matched “${lastQuery}”${filtersActive ? ' with these filters' : ''}.`
      : status === 'no-books'
      ? 'There are no books in ReadMood yet.'
      : 'Recommendations could not be loaded.';

  const chipSuggestions = (
    <div className="flex flex-wrap items-center justify-center gap-2" role="group" aria-label="Try one of these moods">
      {SOFT_MOOD_CHIPS.filter((c) => chipSearch(c).toLowerCase() !== lastQuery.toLowerCase()).slice(0, 4).map((chip) => (
        <button
          key={chip}
          type="button"
          onClick={() => handleChipClick(chip)}
          className="text-xs px-3 py-1.5 rounded-full border border-[var(--color-line)] bg-[var(--color-card)] text-[var(--color-ink)] hover:border-[var(--color-ink)]/40 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)]"
        >
          {chip}
        </button>
      ))}
    </div>
  );

  // Visitors only, and out of the way once they have searched.
  const showVideo = !isSignedIn && status === 'idle';

  const quoteCarousel = <QuoteCarousel recentMood={prompt || 'reflective'} onSelectMood={handleQuoteSelectMood} />;

  return (
    <div className="max-w-3xl mx-auto space-y-10 sm:space-y-12 py-4 sm:py-8 animate-in fade-in duration-200">
      {isSignedIn && status === 'idle' && onLogReading && (
        <UnfinishedReminder onSelectBook={onSelectBook} onLogReading={onLogReading} />
      )}

      {/* Calm Literary Quote Carousel. Visitors get it lower down, so the first screen says what ReadMood is. */}
      {isSignedIn && quoteCarousel}

      {/* 1. Clean Editorial Heading */}
      <section className="space-y-3 text-center">
        <h1 className="font-serif text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-[var(--color-ink)] text-balance">
          What are you in the mood to read?
        </h1>
        <p className="text-base text-[var(--color-muted)] max-w-xl mx-auto leading-relaxed">
          {isSignedIn
            ? 'Describe the atmosphere, feeling, or style you want to get lost in.'
            : 'ReadMood finds books that suit how you feel and keeps track of what you read. You can try it without an account.'}
        </p>
        {showVideo && <WatchVideoButton />}
      </section>

      {/* 2. Mood Input Box & Soft Chips */}
      <section className="space-y-4">
        <form
          onSubmit={handleSearchSubmit}
          role="search"
          aria-label="Discover books by mood"
          className="rounded-[14px] bg-[var(--color-card)] border border-[var(--color-line)] p-4 sm:p-5 shadow-[0_2px_12px_rgba(0,0,0,0.03)] focus-within:border-[var(--color-ink)]/40 transition-all"
        >
          <label
            htmlFor="mood-input"
            className="flex items-center gap-2 mb-2 text-xs font-medium text-[var(--color-muted)]"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#D9593D]" aria-hidden="true" />
            <span>Reading Mood</span>
          </label>

          <textarea
            id="mood-input"
            rows={2}
            maxLength={MOOD_REQUEST_MAX}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSearchSubmit();
              }
            }}
            placeholder="e.g. Something gentle and uplifting to cheer me up, or a fast-paced thriller..."
            className="w-full bg-transparent resize-none border-0 p-0 text-base sm:text-lg text-[var(--color-ink)] placeholder-[var(--color-muted)]/50 focus:outline-none focus:ring-0 leading-relaxed font-sans"
          />

          <div className="mt-3 pt-3 border-t border-[var(--color-line)]/60 flex items-center justify-between gap-3">
            <div>
              {isVoiceActive ? (
                <button
                  type="button"
                  onClick={voice.cancel}
                  className="inline-flex items-center gap-1 text-xs text-[var(--color-muted)] hover:text-[var(--color-ink)] cursor-pointer py-1 px-1.5 rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)]"
                >
                  <X className="w-3 h-3" aria-hidden="true" />
                  <span>Cancel</span>
                </button>
              ) : prompt && (
                <button
                  type="button"
                  onClick={handleClear}
                  className="inline-flex items-center gap-1 text-xs text-[var(--color-muted)] hover:text-[var(--color-ink)] cursor-pointer py-1 px-1.5 rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)]"
                >
                  <RotateCcw className="w-3 h-3" aria-hidden="true" />
                  <span>Clear</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              {voice.isSupported && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  isLoading={voice.status === 'starting' || voice.status === 'transcribing'}
                  onClick={voice.status === 'listening' ? voice.stop : voice.start}
                  aria-label={voice.status === 'listening' ? 'Stop and turn my words into text' : 'Speak your mood'}
                  icon={
                    voice.status === 'listening' ? (
                      <Square className="w-3.5 h-3.5 fill-[#B8472C] text-[#B8472C]" aria-hidden="true" />
                    ) : (
                      <Mic className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
                    )
                  }
                >
                  {voice.status === 'listening' ? (
                    <span className="tabular-nums">Stop 0:{String(voice.secondsLeft).padStart(2, '0')}</span>
                  ) : (
                    'Speak'
                  )}
                </Button>
              )}
              <Button
                type="submit"
                variant="primary"
                size="sm"
                isLoading={isLoading}
                disabled={isVoiceActive}
                onClick={(e) => handleSearchSubmit(e)}
                aria-label="Discover books for this mood"
                icon={<ArrowRight className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />}
                iconPosition="right"
              >
                Discover
              </Button>
            </div>
          </div>

          {/* What the microphone is doing, and where the recording goes */}
          <p role="status" className="text-xs text-[var(--color-muted)] leading-relaxed not-empty:mt-3">
            {voice.status === 'starting'
              ? 'Allow the microphone to speak your mood.'
              : voice.status === 'listening'
              ? 'Listening. Speak in English or any of 22 Indian languages. When you pause or press Stop, your voice goes to Sarvam AI, which turns it into text.'
              : voice.status === 'transcribing'
              ? 'Turning your words into text…'
              : ''}
          </p>
          {voice.error && (
            <p role="alert" className="mt-3 text-xs text-[#B8472C] leading-relaxed">
              {voice.error}
            </p>
          )}
        </form>

        {/* Soft Mood Chips */}
        <div
          className="flex flex-wrap items-center justify-center gap-2 pt-1"
          role="group"
          aria-label="Quick moods"
        >
          {SOFT_MOOD_CHIPS.map((chip) => {
            const isActive = prompt.trim().toLowerCase() === chipSearch(chip).toLowerCase();
            return (
              <button
                key={chip}
                type="button"
                onClick={() => handleChipClick(chip)}
                aria-pressed={isActive}
                className={`text-xs px-3.5 py-1.5 rounded-full border transition-all cursor-pointer font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)] focus-visible:ring-offset-2 ${
                  isActive
                    ? 'bg-[var(--color-ink)] text-[var(--color-paper)] border-[var(--color-ink)] shadow-xs'
                    : 'bg-[var(--color-card)] text-[var(--color-ink)]/75 border-[var(--color-line)] hover:border-[var(--color-ink)]/30 hover:text-[var(--color-ink)]'
                }`}
              >
                {chip}
              </button>
            );
          })}
        </div>

        {/* Gift a Mood entry point */}
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => openGiftComposer()}
            className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-full text-sm font-medium text-[#B8472C] hover:bg-[#B8472C]/10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)]"
          >
            <Gift className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
            Choosing for a friend? Gift a mood
          </button>
        </div>

        {/* Recent moods (signed-in readers, stored in Firestore) */}
        {isSignedIn && recentMoods.length > 0 && (
          <div className="flex flex-wrap items-center justify-center gap-2" role="group" aria-label="Your recent moods">
            <span className="inline-flex items-center gap-1 text-xs text-[var(--color-muted)]">
              <History className="w-3.5 h-3.5" aria-hidden="true" />
              Recent:
            </span>
            {recentMoods.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => handleChipClick(m.text)}
                className="text-xs px-3 py-1 rounded-full border border-dashed border-[var(--color-line)] text-[var(--color-ink)] hover:border-[var(--color-ink)]/40 cursor-pointer max-w-[220px] truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)]"
                title={m.text}
              >
                {m.text}
              </button>
            ))}
            <button
              type="button"
              onClick={handleClearRecent}
              className="inline-flex items-center gap-0.5 text-xs text-[var(--color-muted)] hover:text-[var(--color-ink)] underline underline-offset-2 cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)]"
            >
              <X className="w-3 h-3" aria-hidden="true" />
              Clear history
            </button>
          </div>
        )}

        {/* Filters */}
        <fieldset className="flex flex-wrap items-end justify-center gap-2 pt-1 border-0 p-0 m-0 min-w-0">
          <legend className="sr-only">Refine results</legend>
          {(
            [
              { key: 'language', label: 'Language', options: LANGUAGE_OPTIONS },
              { key: 'length', label: 'Time available', options: LENGTH_OPTIONS },
              { key: 'kind', label: 'Fiction or nonfiction', options: KIND_OPTIONS },
            ] as const
          ).map(({ key, label, options }) => {
            const active = filters[key] !== 'any';
            return (
              <label key={key} className="flex flex-col gap-1 text-[11px] font-medium text-[var(--color-muted)] min-w-0 max-w-full">
                <span className="px-1">{label}</span>
                <select
                  value={filters[key]}
                  onChange={(e) => updateFilters({ ...filters, [key]: e.target.value } as DiscoverFilters)}
                  className={`text-xs rounded-[8px] border px-2.5 py-1.5 max-w-full bg-[var(--color-card)] text-[var(--color-ink)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)] ${
                    active ? 'border-[var(--color-ink)] font-semibold' : 'border-[var(--color-line)]'
                  }`}
                >
                  {options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
          {filtersActive && (
            <button
              type="button"
              onClick={() => updateFilters(DEFAULT_FILTERS)}
              className="text-xs text-[var(--color-ink)] underline underline-offset-2 px-1 py-1.5 cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)]"
            >
              Clear filters
            </button>
          )}
        </fieldset>
      </section>

      {showVideo && <HomeVideo />}

      {/* Screen-reader status for loading / results / errors */}
      <p className="sr-only" role="status" aria-live="polite">
        {statusMessage}
      </p>

      {/* 3. Soft account prompt for visitors: results first, never a forced redirect */}
      {!isSignedIn && !bannerDismissed && status === 'ready' && (
        <aside
          aria-label="Create an account"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-[10px] bg-[var(--color-card)] border border-[var(--color-line)] text-sm"
        >
          <p className="text-[var(--color-ink)] flex items-start gap-2">
            <UserPlus className="w-4 h-4 mt-0.5 text-[#2F6B4F] shrink-0" aria-hidden="true" />
            <span>
              <strong className="font-semibold">Create an account to save and personalize.</strong>{' '}
              <span className="text-[var(--color-muted)]">Keep your shelves, track reading and get picks tuned to your taste.</span>
            </span>
          </p>
          <div className="flex items-center gap-2 shrink-0">
            {onCreateAccount && (
              <Button variant="primary" size="sm" onClick={onCreateAccount}>
                Create account
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => setBannerDismissed(true)}>
              Not now
            </Button>
          </div>
        </aside>
      )}

      {/* 4. Results area: idle, loading, error, empty or book cards */}
      <section ref={resultsRef} className="space-y-6 pt-2 scroll-mt-20" aria-label="Recommendations" aria-busy={isLoading || isStreaming}>
        {status === 'idle' ? (
          <PersonalRows onSelectBook={onSelectBook} onAddToShelf={onAddToShelf} isSignedIn={isSignedIn}>
            <WelcomeGuide isSignedIn={isSignedIn} onCreateAccount={onCreateAccount} />
          </PersonalRows>
        ) : isLoading ? (
          <div className="space-y-4" aria-hidden="true">
            <p className="text-center text-sm text-[var(--color-muted)]">
              Finding books for “{lastQuery}”… The first ones usually appear within a few seconds.
            </p>
            {[1, 2, 3].map((i) => (
              <PlaceholderCard key={i} />
            ))}
          </div>
        ) : status === 'error' ? (
          <div
            role="alert"
            className="p-6 rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] text-center space-y-4"
          >
            <p className="font-serif text-lg font-semibold text-[var(--color-ink)]">
              We couldn’t load recommendations
            </p>
            <p className="text-sm text-[var(--color-muted)]">
              Something went wrong while loading books. Please try again.
            </p>
            <Button
              variant="primary"
              size="md"
              onClick={handleRetry}
              icon={<RefreshCw className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />}
            >
              Retry
            </Button>
          </div>
        ) : status === 'no-books' ? (
          <div className="p-6 sm:p-8 rounded-[12px] border border-dashed border-[var(--color-line)] bg-[var(--color-card)]/50 text-center space-y-4">
            <BookOpen className="w-6 h-6 mx-auto text-[var(--color-muted)]" strokeWidth={1.5} aria-hidden="true" />
            <p className="font-serif text-lg font-semibold text-[var(--color-ink)]">No books yet</p>
            <p className="text-sm text-[var(--color-muted)] max-w-md mx-auto">
              We’re building a new collection of books for ReadMood. Please check back soon.
            </p>
          </div>
        ) : status === 'empty' ? (
          <div className="p-6 sm:p-8 rounded-[12px] border border-dashed border-[var(--color-line)] bg-[var(--color-card)]/50 text-center space-y-4">
            <BookOpen className="w-6 h-6 mx-auto text-[var(--color-muted)]" strokeWidth={1.5} aria-hidden="true" />
            <p className="font-serif text-lg font-semibold text-[var(--color-ink)]">
              Nothing matched “{lastQuery}”
            </p>
            <p className="text-sm text-[var(--color-muted)] max-w-md mx-auto">
              {languageAsked
                ? `We couldn’t find a ${languageAsked} book for this mood in a real book catalogue, so we’re not showing a guess. Try another mood or fewer filters.`
                : filtersActive
                ? 'Your filters may be too narrow. Clear them, or start from one of these moods:'
                : 'Try describing the feeling a different way, or start from one of these moods:'}
            </p>
            {filtersActive && (
              <Button variant="secondary" size="sm" onClick={() => updateFilters(DEFAULT_FILTERS)}>
                Clear filters
              </Button>
            )}
            {chipSuggestions}
          </div>
        ) : (
          <div className="space-y-5">
            {isOfflinePicks && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-muted)] px-1">
                <p className="inline-flex items-center gap-1.5">
                  <WifiOff className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{offlineNote}</span>
                </p>
                {fallbackReason !== 'empty' && (
                  <button
                    type="button"
                    onClick={handleRetry}
                    className="inline-flex items-center gap-1 font-medium text-[var(--color-ink)] underline underline-offset-2 hover:opacity-80 cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)]"
                  >
                    <RefreshCw className="w-3 h-3" aria-hidden="true" />
                    Retry live results
                  </button>
                )}
              </div>
            )}

            {sortedForReader && <p className="text-xs text-[var(--color-muted)] px-1">Picked with your mood, your taste and a little variety in mind.</p>}

            {shortListNote && <p className="text-xs text-[var(--color-muted)] px-1">{shortListNote}</p>}

            {visibleRecommendations.map((rec) => (
              <BookCard
                key={rec.book.id}
                book={rec.book}
                matchLabel={rec.matchLabel}
                twoLineOverview={rec.twoLineOverview}
                whyItFits={rec.whyItFits}
                reason={rec.reason}
                reasonLang={rec.reasonLang}
                moodMemoryNote={rec.moodMemoryNote}
                aboutYou={rec.aboutYou}
                onSelectBook={onSelectBook}
                onAddToShelf={onAddToShelf}
                isSaved={savedBookIds?.has(rec.book.id)}
              />
            ))}

            {isStreaming && !isLoadingMore && (
              <div className="space-y-4" aria-hidden="true">
                {visibleRecommendations.length < PAGE && <PlaceholderCard />}
                <p className="text-center text-sm text-[var(--color-muted)]">Finding more books…</p>
              </div>
            )}

            {moreFailed && (
              <p role="alert" className="text-center text-sm text-[var(--color-muted)]">
                We couldn’t look for more books just now. Please try again.
              </p>
            )}

            {noMoreBooks && isAllShown && !shortListNote && !isStreaming && !isLoadingMore && (
              <p className="pt-4 text-center text-sm text-[var(--color-muted)]">
                That’s every book we found for this mood. Describe it another way to see others.
              </p>
            )}

            {/* 5. One "Show me more" button, while there may be more */}
            {recommendations.length > 0 && canShowMore && (
              <div className="pt-6 pb-2 flex justify-center">
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  isLoading={isLoadingMore}
                  onClick={handleShowMeMore}
                >
                  Show me more
                </Button>
              </div>
            )}
          </div>
        )}
      </section>

      {!isSignedIn && quoteCarousel}
    </div>
  );
};
