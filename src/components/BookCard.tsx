import React, { useState, useEffect } from 'react';
import { Book, MatchStrength } from '../api/types';
import { BookCover } from './BookCover';
import { MatchLabel } from './MatchLabel';
import { Button } from './Button';
import { ListenButton } from './ListenButton';
import { Plus, Check, Bookmark, Star, ExternalLink, ThumbsDown, Sparkles, Smile, Frown, Share } from 'lucide-react';
import { getFeedbackForBook, saveMoodFeedback } from '../api/moodFeedback';
import { trackFeedback } from '../api/analytics';
import { getBookLink } from '../utils/bookLinks';
import { normalizeSynopsis, toOverview } from '../../shared/text.ts';
import { canSpeak } from '../../shared/speech.ts';

interface BookCardProps {
  book: Book;
  matchLabel?: MatchStrength;
  twoLineOverview?: string;
  whyItFits?: string[];
  reason?: string;
  /** `lang` of `reason` when it isn't English. */
  reasonLang?: string;
  /** Mood Memory line, e.g. "Short Kannada fiction has helped you unwind before." */
  moodMemoryNote?: string;
  /** Taste profile line, e.g. "You finished Malgudi Days, by the same author." */
  aboutYou?: string;
  onSelectBook?: (book: Book) => void;
  onAddToShelf?: (book: Book) => void;
  onMoreLikeThis?: (book: Book) => void;
  onNotWhatIWanted?: (book: Book) => void;
  onShare?: () => void;
  isSaved?: boolean;
  className?: string;
}

export const BookCard: React.FC<BookCardProps> = ({
  book,
  matchLabel = 'Good match',
  twoLineOverview,
  whyItFits = [],
  reason,
  reasonLang,
  moodMemoryNote,
  aboutYou,
  onSelectBook,
  onAddToShelf,
  onMoreLikeThis,
  onNotWhatIWanted,
  onShare,
  isSaved = false,
  className = '',
}) => {
  const [isAdding, setIsAdding] = React.useState(false);
  const [justAdded, setJustAdded] = React.useState(false);
  const [feedback, setFeedback] = useState<'fits' | 'not_fits' | null>(() => getFeedbackForBook(book.id));

  useEffect(() => {
    setFeedback(getFeedbackForBook(book.id));
    // Answers given on another device (synced from the account) show up here too.
    const refresh = () => setFeedback(getFeedbackForBook(book.id));
    window.addEventListener('readmood:feedback-updated', refresh);
    return () => window.removeEventListener('readmood:feedback-updated', refresh);
  }, [book.id]);

  const handleFeedback = (fits: boolean) => {
    const nextState = fits ? 'fits' : 'not_fits';
    setFeedback(nextState);
    saveMoodFeedback(book.id, book.title, book.mood || 'reflective', fits, book.authors?.[0]);
    trackFeedback(fits);
  };

  // Mood colors for thin left edge:
  const moodEdgeColors: Record<string, string> = {
    calm: 'border-l-[#2F6B4F]',
    motivated: 'border-l-[#D9593D]',
    reflective: 'border-l-[#3B5BDB]',
    funny: 'border-l-[#E8B431]',
    emotional: 'border-l-[#E58AA6]',
  };

  const edgeClass = moodEdgeColors[book.mood] || 'border-l-[var(--color-ink)]';

  // Normalise again at render so results cached before the ingestion fix also read cleanly.
  const overviewText = twoLineOverview ? normalizeSynopsis(twoLineOverview) : toOverview(book.summary);

  const readMore = getBookLink(book);

  // Cheapest store price we actually have (live or hand-entered estimate).
  const pricedOffers = (book.prices || []).filter((p) => typeof p.price === 'number');
  const cheapest = pricedOffers.reduce<(typeof pricedOffers)[number] | null>(
    (min, p) => (!min || (p.price as number) < (min.price as number) ? p : min),
    null
  );

  const handleCardClick = () => {
    onSelectBook?.(book);
  };

  return (
    <article
      onClick={handleCardClick}
      className={`group relative rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] border-l-4 ${edgeClass} p-4 sm:p-5 transition-all duration-150 hover:border-r-[var(--color-ink)]/30 hover:shadow-[0_2px_8px_rgba(0,0,0,0.04)] cursor-pointer select-none ${className}`}
    >
      <div className="flex flex-col sm:flex-row gap-4 sm:gap-5">
        <div className="shrink-0 self-start">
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

        <div className="flex-1 min-w-0 flex flex-col justify-between">
          <div>
            {/* Metadata row with Language, Category, Pages, Fiction type, and Rating */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-muted)] mb-1.5">
              <div className="flex flex-wrap items-center gap-1.5 font-medium">
                {/* Primary Category Tag */}
                {book.categories && book.categories.length > 0 && (
                  <span className="inline-flex items-center px-1.5 py-0.5 rounded-[4px] bg-[var(--color-paper)] border border-[var(--color-line)] text-[var(--color-ink)] font-semibold text-[11px]">
                    {book.categories[0]}
                  </span>
                )}
                <span>{book.language}</span>
                <span aria-hidden="true">·</span>
                {!book.pagesEstimated && (
                  <>
                    <span className="font-mono tabular-nums">{book.pages} pages</span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <span className="capitalize">{book.fiction ? 'Fiction' : 'Nonfiction'}</span>

                {/* Rating Display */}
                {typeof book.rating === 'number' && book.rating > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span
                      className="inline-flex items-center gap-1 font-semibold text-[#8A5A00] bg-[#FFF8E7] px-1.5 py-0.5 rounded-[4px]"
                      aria-label={`Rated ${book.rating.toFixed(1)} out of 5${book.ratingsCount ? ` by ${book.ratingsCount.toLocaleString()} readers` : ''}`}
                      role="img"
                    >
                      <Star className="w-3 h-3 fill-current text-[#E8B431]" aria-hidden="true" />
                      <span className="tabular-nums">{book.rating.toFixed(1)}</span>
                      {book.ratingsCount ? (
                        <span className="text-[10px] text-[var(--color-muted)] font-normal">
                          ({book.ratingsCount.toLocaleString()})
                        </span>
                      ) : null}
                    </span>
                  </>
                )}
              </div>

              {matchLabel && <MatchLabel match={matchLabel} />}
            </div>

            <h3 className="font-serif text-lg sm:text-xl font-bold tracking-tight text-[var(--color-ink)] group-hover:text-[#D9593D] transition-colors leading-snug">
              {onSelectBook ? (
                // Keyboard/screen-reader entry point; the whole card stays clickable for pointer users.
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectBook(book);
                  }}
                  className="text-left cursor-pointer rounded-[4px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)] focus-visible:ring-offset-2"
                >
                  {book.title}
                </button>
              ) : (
                book.title
              )}
            </h3>

            <p className="text-xs sm:text-sm font-medium text-[var(--color-muted)] mt-0.5">
              by {book.authors.join(', ')}
            </p>

            <p className="text-sm text-[var(--color-ink)]/85 leading-relaxed mt-2.5 line-clamp-2 max-w-[65ch]">
              {overviewText}
            </p>

            {/* "Why this matches you" prominent reason banner */}
            {(reason || moodMemoryNote || aboutYou || (whyItFits && whyItFits.length > 0)) && (
              <div className="mt-3 p-3 rounded-[8px] bg-[var(--color-paper)] border border-[var(--color-line)]/80">
                <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-[#B8432A] mb-1">
                  <Sparkles className="w-3.5 h-3.5 text-[#B8432A] shrink-0" aria-hidden="true" />
                  <span>Why this matches you:</span>
                  {reason && canSpeak(book.title, reason, reasonLang) && (
                    <ListenButton title={book.title} reason={reason} lang={reasonLang} />
                  )}
                </div>
                {moodMemoryNote && (
                  <p className="text-xs text-[var(--color-ink)] leading-relaxed font-sans mb-1">
                    <span aria-hidden="true">🧠 </span>
                    {moodMemoryNote}
                  </p>
                )}
                {aboutYou && <p className="text-xs font-medium text-[var(--color-ink)] leading-relaxed font-sans mb-1">{aboutYou}</p>}
                {reason ? (
                  <p lang={reasonLang} dir="auto" className="text-xs text-[var(--color-ink)] leading-relaxed font-sans">
                    {reason}
                  </p>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {whyItFits.map((fitTag, idx) => (
                      <span
                        key={idx}
                        className="inline-flex items-center text-[11px] font-medium text-[var(--color-ink)]/90 bg-[var(--color-card)] px-2 py-0.5 rounded-[6px] border border-[var(--color-line)]"
                      >
                        {fitTag}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="mt-4 pt-3 flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--color-line)]/40">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant={isSaved || justAdded ? 'secondary' : 'primary'}
                size="sm"
                isLoading={isAdding}
                onClick={async (e) => {
                  e.stopPropagation();
                  if (isSaved || justAdded || isAdding) return;
                  setIsAdding(true);
                  try {
                    await onAddToShelf?.(book);
                    setJustAdded(true);
                  } catch {
                    // ignore error
                  } finally {
                    setIsAdding(false);
                  }
                }}
                icon={
                  isSaved || justAdded ? (
                    <Check className="w-3.5 h-3.5 text-[#2F6B4F]" strokeWidth={2} />
                  ) : (
                    <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                  )
                }
              >
                {isSaved || justAdded ? 'On shelf' : 'Add to shelf'}
              </Button>

              {onShare && (
                <Button
                  size="sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    onShare();
                  }}
                  icon={<Share className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />}
                  className="!bg-[#B8472C] !text-[#FFFDF8]"
                >
                  Share
                </Button>
              )}

              {/* Deep link to this specific work; hidden when we only have a homepage/search URL */}
              {readMore && (
                <a
                  href={readMore.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--color-muted)] hover:text-[var(--color-ink)] px-2.5 py-1.5 rounded-[6px] border border-[var(--color-line)] hover:bg-[var(--color-paper)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)]"
                  title={`View this book on ${readMore.source}`}
                  aria-label={readMore.label}
                >
                  <ExternalLink className="w-3 h-3 text-[var(--color-muted)]" aria-hidden="true" />
                  <span>Read more</span>
                </a>
              )}

              {/* "Not what I wanted" Button */}
              {onNotWhatIWanted && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onNotWhatIWanted(book);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--color-muted)] hover:text-[#D9593D] px-2.5 py-1.5 rounded-[6px] border border-[var(--color-line)] hover:border-[#D9593D]/40 hover:bg-[#D9593D]/5 transition-colors cursor-pointer"
                  title="Not what I wanted: tell us what was wrong and refine results"
                >
                  <ThumbsDown className="w-3 h-3 text-[var(--color-muted)]" />
                  <span>Not what I wanted</span>
                </button>
              )}

              {onMoreLikeThis && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    onMoreLikeThis(book);
                  }}
                  icon={<Bookmark className="w-3.5 h-3.5" strokeWidth={1.5} />}
                >
                  More like this
                </Button>
              )}

              {/* Mood Feedback Buttons */}
              <div className="flex items-center gap-1 bg-[var(--color-paper)] p-0.5 rounded-[8px] border border-[var(--color-line)]">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleFeedback(true);
                  }}
                  className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded-[6px] transition-all cursor-pointer ${
                    feedback === 'fits'
                      ? 'bg-[#2F6B4F] text-white shadow-xs font-semibold'
                      : 'text-[var(--color-muted)] hover:text-[#2F6B4F] hover:bg-[#2F6B4F]/10'
                  }`}
                  title="This book fits my current mood"
                >
                  <Smile className="w-3 h-3" />
                  <span>{feedback === 'fits' ? 'Fits my mood ✓' : 'Fits my mood'}</span>
                </button>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleFeedback(false);
                  }}
                  className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded-[6px] transition-all cursor-pointer ${
                    feedback === 'not_fits'
                      ? 'bg-[#D9593D] text-white shadow-xs font-semibold'
                      : 'text-[var(--color-muted)] hover:text-[#D9593D] hover:bg-[#D9593D]/10'
                  }`}
                  title="Not my mood (we'll avoid this book next time)"
                >
                  <Frown className="w-3 h-3" />
                  <span>{feedback === 'not_fits' ? 'Not my mood ✕' : 'Not my mood'}</span>
                </button>
              </div>
            </div>

            {cheapest && (
              <span
                className="text-xs text-[var(--color-muted)]"
                title={
                  cheapest.isEstimate
                    ? 'Approximate price entered by hand, not fetched live. Check the store for the current price.'
                    : `Price on ${cheapest.platform}. Check the store for the current price.`
                }
              >
                {cheapest.isEstimate ? 'Approx. from ' : 'From '}
                <strong className="font-serif font-bold text-[var(--color-ink)] tabular-nums">
                  {cheapest.isEstimate ? '~' : ''}
                  {cheapest.currency}
                  {cheapest.price}
                </strong>
              </span>
            )}
          </div>
        </div>
      </div>
    </article>
  );
};
