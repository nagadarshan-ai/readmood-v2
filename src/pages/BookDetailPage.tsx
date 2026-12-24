import React, { useState } from 'react';
import {
  ArrowLeft,
  Clock,
  ExternalLink,
  Check,
  ChevronDown,
  Plus,
  Gift,
} from 'lucide-react';
import { openGiftComposer } from '../gift/openGift';
import { Book, ShelfType } from '../api/types';
import { BookCover } from '../components/BookCover';
import { getBookLink } from '../utils/bookLinks';
import { Button } from '../components/Button';
import { PricePanel } from '../components/PriceRow';
import { SectionHeader } from '../components/SectionHeader';

interface BookDetailPageProps {
  book: Book;
  onBack: () => void;
  onAddToShelf: (bookId: string, shelf: ShelfType) => void;
  currentShelf?: ShelfType;
  isSaved?: boolean;
}

export const BookDetailPage: React.FC<BookDetailPageProps> = ({
  book,
  onBack,
  onAddToShelf,
  currentShelf = 'want_to_read',
  isSaved = false,
}) => {
  const [selectedShelf, setSelectedShelf] = useState<ShelfType>(currentShelf);
  const [hasSaved, setHasSaved] = useState(isSaved);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const readMore = getBookLink(book);

  const shelfLabels: Record<ShelfType, string> = {
    want_to_read: 'Want to read',
    currently_reading: 'Currently reading',
    finished: 'Finished',
    paused: 'Paused',
    did_not_finish: 'Did not finish',
  };

  const handleDirectAdd = async () => {
    setIsSubmitting(true);
    try {
      await onAddToShelf(book.id, selectedShelf);
      setHasSaved(true);
      setFeedback(`Saved to "${shelfLabels[selectedShelf]}"`);
      setTimeout(() => setFeedback(null), 3000);
    } catch (err) {
      console.error(err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleShelfChange = async (shelf: ShelfType) => {
    setSelectedShelf(shelf);
    setIsSubmitting(true);
    try {
      await onAddToShelf(book.id, shelf);
      setHasSaved(true);
      setFeedback(`Moved to "${shelfLabels[shelf]}"`);
      setTimeout(() => setFeedback(null), 3000);
    } catch (err) {
      console.error(err);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-8 animate-in fade-in duration-200">
      {/* Back button */}
      <div>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-[var(--color-muted)] hover:text-[var(--color-ink)] transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.5} />
          <span>Back to results</span>
        </button>
      </div>

      {/* Book Presentation Card */}
      <div className="rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-6 sm:p-8">
        <div className="flex flex-col md:flex-row gap-6 lg:gap-8 items-start">
          <BookCover
            title={book.title}
            authors={book.authors}
            coverBgColor={book.coverBgColor}
            coverTextColor={book.coverTextColor}
            coverAccentColor={book.coverAccentColor}
            coverUrl={book.coverUrl}
            isbn={book.isbn}
            size="lg"
            className="self-center md:self-start"
          />

          <div className="flex-1 min-w-0 flex flex-col justify-between">
            <div>
              {/* Unboxed Metadata */}
              <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[var(--color-muted)] mb-2.5">
                <span>{book.language}</span>
                <span aria-hidden="true">·</span>
                <span>{book.categories.join(', ')}</span>
                <span aria-hidden="true">·</span>
                <span>{book.fiction ? 'Fiction' : 'Nonfiction'}</span>
              </div>

              {/* Title & Author */}
              <h1 className="font-serif text-3xl sm:text-4xl font-bold tracking-tight text-[var(--color-ink)] leading-tight">
                {book.title}
              </h1>
              <p className="text-base sm:text-lg text-[var(--color-muted)] mt-1 font-medium">
                by {book.authors.join(', ')}
              </p>

              {/* Specs & Hours */}
              <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--color-muted)] mt-4 pt-3 border-t border-[var(--color-line)]/60">
                {/* Page count and reading time only when we know the real length. */}
                {(book.readingTimeHours || !book.pagesEstimated) && (
                  <span className="flex items-center gap-1.5 font-mono tabular-nums">
                    <Clock className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                    {book.readingTimeHours || Math.max(1, Math.round(book.pages / 35))} hours reading time
                  </span>
                )}
                {!book.pagesEstimated && <span className="font-mono tabular-nums">{book.pages} pages</span>}
                {book.isbn && <span className="font-mono text-[11px]">ISBN {book.isbn}</span>}
              </div>
            </div>

            {/* Shelf & Preview Actions */}
            <div className="mt-6 pt-4 border-t border-[var(--color-line)] flex flex-wrap items-center gap-3">
              <Button
                variant={hasSaved ? 'secondary' : 'primary'}
                size="md"
                isLoading={isSubmitting}
                onClick={handleDirectAdd}
                icon={
                  hasSaved ? (
                    <Check className="w-4 h-4 text-[#2F6B4F]" strokeWidth={2} />
                  ) : (
                    <Plus className="w-4 h-4" strokeWidth={1.5} />
                  )
                }
              >
                {hasSaved ? 'On shelf' : 'Add to shelf'}
              </Button>

              <Button
                variant="secondary"
                size="md"
                onClick={() => openGiftComposer(book.id)}
                icon={<Gift className="w-4 h-4" strokeWidth={1.5} />}
              >
                Gift a mood
              </Button>

              <div className="relative inline-block">
                <select
                  value={selectedShelf}
                  onChange={(e) => handleShelfChange(e.target.value as ShelfType)}
                  aria-label="Select shelf"
                  className="appearance-none font-medium text-xs sm:text-sm bg-[var(--color-card)] border border-[var(--color-line)] text-[var(--color-ink)] pl-3.5 pr-8 py-2.5 rounded-[10px] cursor-pointer hover:border-[var(--color-ink)]/50 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--color-ink)]"
                >
                  <option value="want_to_read">Want to read</option>
                  <option value="currently_reading">Currently reading</option>
                  <option value="finished">Finished</option>
                  <option value="paused">Paused</option>
                  <option value="did_not_finish">Did not finish</option>
                </select>
                <ChevronDown
                  className="w-4 h-4 text-[var(--color-muted)] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  strokeWidth={1.5}
                />
              </div>

              {feedback && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#2F6B4F] dark:text-[#3D8463]">
                  <Check className="w-3.5 h-3.5" strokeWidth={2} />
                  {feedback}
                </span>
              )}

              {readMore && (
                <a
                  href={readMore.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={`View this book on ${readMore.source}`}
                  aria-label={readMore.label}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-[8px] bg-[var(--color-paper)] border border-[var(--color-line)] text-[var(--color-ink)] hover:bg-[var(--color-line)]/50 transition-colors"
                >
                  <span>Read more on {readMore.source}</span>
                  <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Narrative & Takeaway Sections */}
      <div className="space-y-6">
        {/* Overview */}
        <div className="rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-6 space-y-3">
          <h3 className="font-serif text-xl font-bold text-[var(--color-ink)]">
            Overview
          </h3>
          <p className="prose-book text-[var(--color-ink)]/90">
            {book.summary || 'Limited information available.'}
          </p>
        </div>

        {/* Why read this book & Why it fits you */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {book.whyRead && (
            <div className="rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-5 space-y-2">
              <h4 className="font-serif text-base font-bold text-[var(--color-ink)]">
                Why read this book
              </h4>
              <p className="text-sm text-[var(--color-muted)] leading-relaxed">
                {book.whyRead}
              </p>
            </div>
          )}

          {book.whyItFitsYou && (
            <div className="rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-5 space-y-2">
              <h4 className="font-serif text-base font-bold text-[var(--color-ink)]">
                Why it fits your mood
              </h4>
              <p className="text-sm text-[var(--color-muted)] leading-relaxed">
                {book.whyItFitsYou}
              </p>
            </div>
          )}
        </div>

        {/* What you may learn */}
        {book.whatYouMayLearn && (
          <div className="rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-6 space-y-2">
            <h4 className="font-serif text-lg font-bold text-[var(--color-ink)]">
              What you may take away
            </h4>
            <p className="text-sm sm:text-base text-[var(--color-ink)]/85 leading-relaxed max-w-[65ch]">
              {book.whatYouMayLearn}
            </p>
          </div>
        )}

        {/* Key Themes */}
        {book.themes && book.themes.length > 0 && (
          <div className="rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-6 space-y-3">
            <h4 className="text-xs uppercase tracking-wider font-semibold text-[var(--color-muted)]">
              Key themes explored
            </h4>
            <div className="flex flex-wrap gap-2">
              {book.themes.map((theme, idx) => (
                <span
                  key={idx}
                  className="text-xs font-medium text-[var(--color-ink)] bg-[var(--color-line)]/40 px-3 py-1.5 rounded-[8px]"
                >
                  {theme}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Official Price Panel */}
        <div className="rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-6 space-y-4">
          <SectionHeader
            title="Where to find this book"
            subtitle="Sorted by lowest available price across print, eBook, and audiobook formats."
          />
          <PricePanel prices={book.prices} />
        </div>
      </div>
    </div>
  );
};
