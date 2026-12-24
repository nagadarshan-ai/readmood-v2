import React, { useState, useEffect } from 'react';
import { X, Clock, ExternalLink, Check, ChevronDown, Plus, Gift } from 'lucide-react';
import { openGiftComposer } from '../gift/openGift';
import { Book, ShelfType } from '../api/types';
import { BookCover } from './BookCover';
import { Button } from './Button';
import { PricePanel } from './PriceRow';
import { getBookLink } from '../utils/bookLinks';

interface BookDetailModalProps {
  book: Book | null;
  isOpen: boolean;
  onClose: () => void;
  onAddToShelf?: (bookId: string, shelf: ShelfType) => void;
  currentShelf?: ShelfType;
  isSaved?: boolean;
}

export const BookDetailModal: React.FC<BookDetailModalProps> = ({
  book,
  isOpen,
  onClose,
  onAddToShelf,
  currentShelf,
  isSaved = false,
}) => {
  const [selectedShelf, setSelectedShelf] = useState<ShelfType>(currentShelf || 'want_to_read');
  const [hasSaved, setHasSaved] = useState(isSaved);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    setSelectedShelf(currentShelf || 'want_to_read');
    setHasSaved(isSaved);
  }, [currentShelf, isSaved, book]);

  if (!isOpen || !book) return null;
  const readMore = getBookLink(book);

  const handleDirectAdd = async () => {
    setIsSubmitting(true);
    try {
      await onAddToShelf?.(book.id, selectedShelf);
      setHasSaved(true);
      setFeedback(`Added to ${shelfNames[selectedShelf]}`);
      setTimeout(() => setFeedback(null), 2500);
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
      await onAddToShelf?.(book.id, shelf);
      setHasSaved(true);
      setFeedback(`Moved to ${shelfNames[shelf]}`);
      setTimeout(() => setFeedback(null), 2500);
    } catch (err) {
      console.error(err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const shelfNames: Record<ShelfType, string> = {
    want_to_read: 'Want to read',
    currently_reading: 'Currently reading',
    finished: 'Finished',
    paused: 'Paused',
    did_not_finish: 'Did not finish',
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="book-detail-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 overflow-y-auto bg-black/50 backdrop-blur-xs animate-in fade-in duration-150"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-3xl rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-6 sm:p-8 max-h-[90vh] overflow-y-auto text-[var(--color-ink)] shadow-[0_16px_40px_rgba(0,0,0,0.12)] scrollbar-thin"
      >
        {/* Close Button */}
        <button
          type="button"
          onClick={onClose}
          className="absolute top-5 right-5 p-2 rounded-full text-[var(--color-muted)] hover:text-[var(--color-ink)] hover:bg-[var(--color-ink)]/5 transition-colors cursor-pointer"
          aria-label="Close detail modal"
        >
          <X className="w-5 h-5" strokeWidth={1.5} />
        </button>

        {/* Header Block: Cover + Meta */}
        <div className="flex flex-col sm:flex-row gap-6 border-b border-[var(--color-line)] pb-6 mb-6">
          <BookCover
            title={book.title}
            authors={book.authors}
            coverBgColor={book.coverBgColor}
            coverTextColor={book.coverTextColor}
            coverAccentColor={book.coverAccentColor}
            coverUrl={book.coverUrl}
            isbn={book.isbn}
            size="lg"
            className="self-center sm:self-start"
          />

          <div className="flex-1 flex flex-col justify-between">
            <div>
              {/* Language & Metadata */}
              <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[var(--color-muted)] mb-2">
                <span>{book.language}</span>
                <span aria-hidden="true">·</span>
                <span>{book.categories.join(', ')}</span>
                <span aria-hidden="true">·</span>
                <span>{book.fiction ? 'Fiction' : 'Nonfiction'}</span>
              </div>

              {/* Title & Author */}
              <h2
                id="book-detail-title"
                className="font-serif text-2xl sm:text-3xl font-bold tracking-tight text-[var(--color-ink)] leading-tight"
              >
                {book.title}
              </h2>
              <p className="text-base text-[var(--color-muted)] mt-1 font-medium">
                by {book.authors.join(', ')}
              </p>

              {/* Quick specs */}
              <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--color-muted)] mt-4">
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

              {/* Add to Shelf Menu */}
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
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => window.open(readMore.url, '_blank', 'noopener,noreferrer')}
                  title={`View this book on ${readMore.source}`}
                  aria-label={readMore.label}
                  icon={<ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />}
                  iconPosition="right"
                >
                  Read more on {readMore.source}
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Book Narrative & Curatorial Examination */}
        <div className="space-y-6">
          {/* Overview */}
          <div>
            <h4 className="text-xs uppercase tracking-wider font-semibold text-[var(--color-muted)] mb-2">
              Overview
            </h4>
            <p className="prose-book text-[var(--color-ink)]/90">
              {book.summary || 'Limited information available.'}
            </p>
          </div>

          {/* Why Read This Book & Why It Fits You */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
            {book.whyRead && (
              <div className="p-4 rounded-[10px] bg-[var(--color-line)]/20 border border-[var(--color-line)]">
                <h5 className="font-serif text-sm font-bold text-[var(--color-ink)] mb-1.5">
                  Why read this book
                </h5>
                <p className="text-xs sm:text-sm text-[var(--color-muted)] leading-relaxed">
                  {book.whyRead}
                </p>
              </div>
            )}

            {book.whyItFitsYou && (
              <div className="p-4 rounded-[10px] bg-[var(--color-line)]/20 border border-[var(--color-line)]">
                <h5 className="font-serif text-sm font-bold text-[var(--color-ink)] mb-1.5">
                  Why it fits your mood
                </h5>
                <p className="text-xs sm:text-sm text-[var(--color-muted)] leading-relaxed">
                  {book.whyItFitsYou}
                </p>
              </div>
            )}
          </div>

          {/* What You May Learn */}
          {book.whatYouMayLearn && (
            <div>
              <h4 className="text-xs uppercase tracking-wider font-semibold text-[var(--color-muted)] mb-2">
                What you may take away
              </h4>
              <p className="text-sm text-[var(--color-ink)]/85 leading-relaxed max-w-[65ch]">
                {book.whatYouMayLearn}
              </p>
            </div>
          )}

          {/* Key Themes */}
          {book.themes && book.themes.length > 0 && (
            <div>
              <h4 className="text-xs uppercase tracking-wider font-semibold text-[var(--color-muted)] mb-2">
                Key themes
              </h4>
              <div className="flex flex-wrap gap-2">
                {book.themes.map((theme, i) => (
                  <span
                    key={i}
                    className="text-xs font-medium text-[var(--color-ink)] bg-[var(--color-line)]/40 px-3 py-1 rounded-[6px]"
                  >
                    {theme}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* PriceRow Panel */}
          <div className="pt-4 border-t border-[var(--color-line)]">
            <div className="flex items-center justify-between mb-3">
              <h4 className="font-serif text-base font-bold text-[var(--color-ink)]">
                Where to find this book
              </h4>
              <span className="text-xs text-[var(--color-muted)]">
                Sorted by lowest available price
              </span>
            </div>

            <PricePanel prices={book.prices} />
          </div>
        </div>
      </div>
    </div>
  );
};
