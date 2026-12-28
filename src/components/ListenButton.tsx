import React, { useEffect } from 'react';
import { Square, Volume2 } from 'lucide-react';
import { playSpeech, speechKey, stopSpeech, useSpeech } from './speechPlayer';

interface ListenButtonProps {
  /** Read first; empty to read only the reason. */
  title: string;
  reason: string;
  lang?: string;
  /** What is read, for screen readers. By default, why the book fits. */
  about?: string;
}

/** Reads a book's title and reason aloud. Tapping again, while it loads or plays, stops it. */
export const ListenButton: React.FC<ListenButtonProps> = ({ title, reason, lang, about }) => {
  const key = speechKey(title, reason);
  const { status, error } = useSpeech(key);
  const isActive = status !== 'idle';

  // Don't keep talking about a book that is no longer on the page.
  useEffect(() => () => stopSpeech(key), [key]);

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation(); // the card behind opens the book
          if (isActive) stopSpeech(key);
          else void playSpeech(title, reason, lang);
        }}
        aria-label={isActive ? `Stop reading ${about ?? `about ${title}`}` : `Listen to ${about ?? `why ${title} fits`}`}
        aria-busy={status === 'loading' || undefined}
        className="ml-auto shrink-0 inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-full text-xs font-semibold text-[var(--color-ink)] bg-[var(--color-card)] border border-[var(--color-line)] hover:border-[var(--color-ink)]/40 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)]"
      >
        {status === 'loading' ? (
          <span aria-hidden="true" className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
        ) : status === 'playing' ? (
          <Square className="w-3 h-3 fill-[#B8472C] text-[#B8472C]" aria-hidden="true" />
        ) : (
          <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
        )}
        {isActive ? 'Stop' : 'Listen'}
      </button>
      {error && (
        <p role="alert" className="basis-full text-xs font-normal text-[#B8472C] leading-relaxed">
          {error}
        </p>
      )}
    </>
  );
};
