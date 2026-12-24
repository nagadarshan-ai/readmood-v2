import React, { useState, useEffect } from 'react';
import { postJson } from '../api/http';

export interface QuoteItem {
  quote: string;
  author: string;
  book: string;
  mood: string;
}

interface QuoteCarouselProps {
  recentMood?: string;
  onSelectMood: (mood: string) => void;
}

const CACHE_KEY = 'readmood_quotes_24h_v2';
const CACHE_DURATION_MS = 24 * 60 * 60 * 1000; // 24 hours

export const QuoteCarousel: React.FC<QuoteCarouselProps> = ({ recentMood, onSelectMood }) => {
  const [quotes, setQuotes] = useState<QuoteItem[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isFading, setIsFading] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [hasFailed, setHasFailed] = useState(false);

  // Determine time of day for context
  const getTimeOfDay = (): 'morning' | 'afternoon' | 'evening' | 'night' => {
    const hour = new Date().getHours();
    if (hour >= 5 && hour < 12) return 'morning';
    if (hour >= 12 && hour < 17) return 'afternoon';
    if (hour >= 17 && hour < 22) return 'evening';
    return 'night';
  };

  // Fetch or retrieve quotes from 24h cache
  useEffect(() => {
    let isMounted = true;

    const loadQuotes = async () => {
      // 1. Check 24-hour cache in localStorage
      try {
        const cachedRaw = localStorage.getItem(CACHE_KEY);
        if (cachedRaw) {
          const parsed = JSON.parse(cachedRaw);
          if (
            parsed &&
            typeof parsed.timestamp === 'number' &&
            Date.now() - parsed.timestamp < CACHE_DURATION_MS &&
            Array.isArray(parsed.quotes) &&
            parsed.quotes.length > 0
          ) {
            if (isMounted) {
              setQuotes(parsed.quotes);
              setIsLoading(false);
            }
            return;
          }
        }
      } catch {
        // localStorage unavailable, continue to fetch
      }

      // 2. Fetch fresh quotes from the server
      try {
        const timeOfDay = getTimeOfDay();
        const res = await postJson('/api/quotes', { mood: recentMood || '', timeOfDay });

        if (!res.ok) {
          throw new Error('Failed to fetch quotes');
        }

        const data = await res.json();
        if (Array.isArray(data.quotes) && data.quotes.length > 0) {
          if (isMounted) {
            setQuotes(data.quotes);
            setIsLoading(false);
          }

          try {
            localStorage.setItem(
              CACHE_KEY,
              JSON.stringify({
                timestamp: Date.now(),
                quotes: data.quotes,
              })
            );
          } catch {
            // Ignore quota errors
          }
        } else {
          if (isMounted) {
            setHasFailed(true);
            setIsLoading(false);
          }
        }
      } catch {
        if (isMounted) {
          setHasFailed(true);
          setIsLoading(false);
        }
      }
    };

    loadQuotes();

    return () => {
      isMounted = false;
    };
  }, []);

  // Cross-fade every 7 seconds (no sliding), paused on hover or touch
  useEffect(() => {
    if (isPaused || quotes.length <= 1 || isLoading || hasFailed) {
      return;
    }

    const timer = setInterval(() => {
      // Begin fade out
      setIsFading(true);
      setTimeout(() => {
        setCurrentIndex((prev) => (prev + 1) % quotes.length);
        // Fade back in
        setIsFading(false);
      }, 350);
    }, 7000);

    return () => clearInterval(timer);
  }, [isPaused, quotes.length, isLoading, hasFailed]);

  // Jump to specific quote via dot
  const handleDotClick = (e: React.MouseEvent, index: number) => {
    e.stopPropagation();
    if (index === currentIndex) return;
    setIsFading(true);
    setTimeout(() => {
      setCurrentIndex(index);
      setIsFading(false);
    }, 250);
  };

  // If loading, show soft calm skeleton
  if (isLoading) {
    return (
      <div
        aria-hidden="true"
        className="w-full max-w-2xl mx-auto rounded-[14px] bg-[var(--color-card)]/50 border border-[var(--color-line)]/50 py-6 px-6 animate-pulse space-y-3 text-center my-2"
      >
        <div className="h-4 bg-[var(--color-line)]/40 rounded w-2/3 mx-auto" />
        <div className="h-3 bg-[var(--color-line)]/25 rounded w-1/4 mx-auto" />
      </div>
    );
  }

  // If failed, show nothing rather than an error
  if (hasFailed || quotes.length === 0) {
    return null;
  }

  const current = quotes[currentIndex] || quotes[0];

  // Soft palette background tints matching existing palette:
  // forest (#2F6B4F), cobalt (#3B5BDB), terracotta (#D9593D), rose (#E58AA6), mustard (#E8B431)
  const moodTintStyles: Record<string, string> = {
    calm: 'bg-[#2F6B4F]/[0.04] border-[#2F6B4F]/15 hover:border-[#2F6B4F]/30',
    reflective: 'bg-[#3B5BDB]/[0.04] border-[#3B5BDB]/15 hover:border-[#3B5BDB]/30',
    energize: 'bg-[#D9593D]/[0.04] border-[#D9593D]/15 hover:border-[#D9593D]/30',
    motivated: 'bg-[#D9593D]/[0.04] border-[#D9593D]/15 hover:border-[#D9593D]/30',
    romantic: 'bg-[#E58AA6]/[0.07] border-[#E58AA6]/20 hover:border-[#E58AA6]/35',
    curious: 'bg-[#E8B431]/[0.06] border-[#E8B431]/20 hover:border-[#E8B431]/35',
  };

  const containerTint = moodTintStyles[current.mood] || 'bg-[var(--color-card)] border-[var(--color-line)]';

  const handleCardClick = () => {
    if (current && current.mood) {
      onSelectMood(current.mood);
    }
  };

  return (
    <div
      role="region"
      aria-label="Daily Literary Reflection"
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      onTouchStart={() => setIsPaused(true)}
      onTouchEnd={() => setIsPaused(false)}
      onFocus={() => setIsPaused(true)}
      onBlur={() => setIsPaused(false)}
      className={`group relative w-full max-w-2xl mx-auto rounded-[14px] border ${containerTint} p-5 sm:p-6 transition-all duration-700 ease-in-out select-none text-center shadow-[0_1px_3px_rgba(0,0,0,0.02)]`}
    >
      {/* Centered Quote text and author — the whole quote is a button that searches this mood */}
      <button
        type="button"
        onClick={handleCardClick}
        title={`Discover books for a ${current.mood} mood`}
        aria-label={`“${current.quote}” — ${current.author}. Discover books for a ${current.mood} mood`}
        className={`block w-full space-y-2 cursor-pointer rounded-[10px] transition-opacity duration-500 ease-in-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)] focus-visible:ring-offset-2 ${
          isFading ? 'opacity-0' : 'opacity-100'
        }`}
      >
        <span className="block font-serif text-base sm:text-lg text-[var(--color-ink)] leading-relaxed italic text-balance px-2 sm:px-6">
          “{current.quote}”
        </span>

        <span className="block text-xs text-[var(--color-muted)] font-medium tracking-wide">
          {current.author}
          {current.book ? (
            <>
              <span className="mx-1 opacity-60">·</span>
              <span className="italic">{current.book}</span>
            </>
          ) : null}
        </span>
      </button>

      {/* Small, quiet dots for position */}
      {quotes.length > 1 && (
        <div
          className="flex items-center justify-center gap-1.5 pt-3 mt-1"
          aria-label="Quote position"
        >
          {quotes.map((_, idx) => {
            const isSelected = idx === currentIndex;
            return (
              <button
                key={idx}
                type="button"
                aria-label={`Go to quote ${idx + 1}`}
                onClick={(e) => handleDotClick(e, idx)}
                className={`h-1.5 rounded-full transition-all duration-300 cursor-pointer ${
                  isSelected
                    ? 'w-3.5 bg-[var(--color-ink)] opacity-60'
                    : 'w-1.5 bg-[var(--color-ink)] opacity-20 hover:opacity-40'
                }`}
              />
            );
          })}
        </div>
      )}
    </div>
  );
};
