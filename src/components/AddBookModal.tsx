import React, { useState, useMemo } from 'react';
import { LANGUAGES, languageLabel } from '../../shared/languages.ts';
import { Book, BookLanguage, ShelfItem, ShelfType } from '../api/types';
import { BookCover } from './BookCover';
import { NumberField } from './NumberField';
import { AUTHOR_MAX, BOOK_TITLE_MAX, CATEGORY_MAX, MAX_CUSTOM_BOOK_PAGES, SEARCH_MAX } from '../../shared/limits.ts';
import { Button } from './Button';
import {
  X,
  Search,
  Plus,
  Check,
  ArrowRight,
} from 'lucide-react';

interface AddBookModalProps {
  isOpen: boolean;
  onClose: () => void;
  catalog: Book[];
  shelves: ShelfItem[];
  onAddExistingBook: (bookId: string, shelf: ShelfType) => Promise<void>;
  onAddCustomBook: (customData: {
    title: string;
    authors: string[];
    pages: number;
    language: BookLanguage;
    categories: string[];
    fiction: boolean;
    shelf: ShelfType;
  }) => Promise<void>;
  onGoToDiscover?: () => void;
}

export const AddBookModal: React.FC<AddBookModalProps> = ({
  isOpen,
  onClose,
  catalog,
  shelves,
  onAddExistingBook,
  onAddCustomBook,
  onGoToDiscover,
}) => {
  const [activeTab, setActiveTab] = useState<'catalog' | 'custom'>('catalog');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedShelf, setSelectedShelf] = useState<ShelfType>('want_to_read');
  const [addingBookId, setAddingBookId] = useState<string | null>(null);
  const [addedSuccessMap, setAddedSuccessMap] = useState<Record<string, boolean>>({});

  // Custom Book Form State
  const [customTitle, setCustomTitle] = useState('');
  const [customAuthor, setCustomAuthor] = useState('');
  const [customPages, setCustomPages] = useState(250);
  const [customLanguage, setCustomLanguage] = useState<BookLanguage>('English');
  const [customCategory, setCustomCategory] = useState('Fiction');
  const [customShelf, setCustomShelf] = useState<ShelfType>('want_to_read');
  const [isSavingCustom, setIsSavingCustom] = useState(false);
  const [customError, setCustomError] = useState<string | null>(null);

  // Map of existing book IDs on shelves
  const shelfMap = useMemo(() => {
    const map: Record<string, ShelfType> = {};
    shelves.forEach((s) => {
      map[s.bookId] = s.shelf;
    });
    return map;
  }, [shelves]);

  // Filter catalog based on search
  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return catalog.slice(0, 8); // show initial 8
    return catalog.filter(
      (b) =>
        b.title.toLowerCase().includes(q) ||
        b.authors.some((a) => a.toLowerCase().includes(q)) ||
        b.language.toLowerCase().includes(q) ||
        b.categories.some((c) => c.toLowerCase().includes(q))
    );
  }, [catalog, searchQuery]);

  if (!isOpen) return null;

  const handleAddCatalogBook = async (bookId: string) => {
    setAddingBookId(bookId);
    try {
      await onAddExistingBook(bookId, selectedShelf);
      setAddedSuccessMap((prev) => ({ ...prev, [bookId]: true }));
      setTimeout(() => {
        setAddedSuccessMap((prev) => ({ ...prev, [bookId]: false }));
      }, 3000);
    } catch (err) {
      console.error('Failed to add book:', err);
    } finally {
      setAddingBookId(null);
    }
  };

  const handleSaveCustomBook = async (e: React.FormEvent) => {
    e.preventDefault();
    setCustomError(null);

    const cleanTitle = customTitle.trim();
    const cleanAuthor = customAuthor.trim();

    if (!cleanTitle) {
      setCustomError('Please enter a book title.');
      return;
    }
    if (!cleanAuthor) {
      setCustomError('Please enter an author name.');
      return;
    }

    setIsSavingCustom(true);
    try {
      await onAddCustomBook({
        title: cleanTitle,
        authors: [cleanAuthor],
        pages: customPages,
        language: customLanguage,
        categories: [customCategory.trim() || 'General'],
        fiction: true,
        shelf: customShelf,
      });

      // Reset form and close
      setCustomTitle('');
      setCustomAuthor('');
      setCustomPages(250);
      onClose();
    } catch (err) {
      setCustomError((err as Error).message || 'Failed to save book.');
    } finally {
      setIsSavingCustom(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 overflow-y-auto bg-black/50 backdrop-blur-xs animate-in fade-in duration-150"
    >
      <div className="relative w-full max-w-2xl bg-[var(--color-card)] border border-[var(--color-line)] rounded-[14px] shadow-2xl p-6 sm:p-8 space-y-6 my-8 max-h-[90vh] flex flex-col">
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-[var(--color-line)] shrink-0">
          <div>
            <div className="flex items-center gap-2">
              <span className="p-1.5 rounded-[6px] bg-[#2F6B4F]/10 text-[#2F6B4F]">
                <Plus className="w-4 h-4" strokeWidth={2} />
              </span>
              <h2 className="font-serif text-xl sm:text-2xl font-bold text-[var(--color-ink)]">
                Add Books to Library
              </h2>
            </div>
            <p className="text-xs text-[var(--color-muted)] mt-1">
              Select any curated title from the catalog or add a custom book to your shelves.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-[6px] text-[var(--color-muted)] hover:text-[var(--color-ink)] hover:bg-[var(--color-paper)] transition-colors cursor-pointer"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Switcher */}
        <div className="flex items-center gap-2 border-b border-[var(--color-line)] pb-3 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('catalog')}
            className={`px-3.5 py-1.5 rounded-[8px] text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'catalog'
                ? 'bg-[#2F6B4F] text-white shadow-xs'
                : 'bg-[var(--color-paper)] text-[var(--color-muted)] hover:text-[var(--color-ink)]'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
            Pick from Catalog
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('custom')}
            className={`px-3.5 py-1.5 rounded-[8px] text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'custom'
                ? 'bg-[#2F6B4F] text-white shadow-xs'
                : 'bg-[var(--color-paper)] text-[var(--color-muted)] hover:text-[var(--color-ink)]'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            Add Custom Book
          </button>
        </div>

        {/* Tab 1: Catalog Search */}
        {activeTab === 'catalog' ? (
          <div className="space-y-4 flex-1 overflow-hidden flex flex-col min-h-0">
            {/* Search Input & Shelf Destination */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 shrink-0">
              <div className="relative sm:col-span-2 flex items-center">
                <Search className="absolute left-3 w-4 h-4 text-[var(--color-muted)] pointer-events-none" />
                <input
                  type="text"
                  maxLength={SEARCH_MAX}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by title, author, or genre..."
                  className="w-full rounded-[8px] border border-[var(--color-line)] bg-[var(--color-paper)] pl-9 pr-3 py-2 text-sm text-[var(--color-ink)] placeholder-[var(--color-muted)]/60 focus:outline-none focus:border-[var(--color-ink)]"
                />
              </div>

              <div>
                <select
                  value={selectedShelf}
                  onChange={(e) => setSelectedShelf(e.target.value as ShelfType)}
                  className="w-full rounded-[8px] border border-[var(--color-line)] bg-[var(--color-paper)] px-3 py-2 text-xs font-medium text-[var(--color-ink)] focus:outline-none focus:border-[var(--color-ink)] cursor-pointer"
                  title="Target shelf"
                >
                  <option value="currently_reading">Add to Currently Reading</option>
                  <option value="want_to_read">Add to Want to Read</option>
                  <option value="finished">Add to Finished</option>
                </select>
              </div>
            </div>

            {/* Scrollable Book List */}
            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
              {filteredCatalog.length === 0 ? (
                <div className="p-8 text-center text-xs text-[var(--color-muted)]">
                  {searchQuery.trim()
                    ? `No books found matching “${searchQuery}”. You can add it as a custom book!`
                    : 'There are no books in the catalog yet. You can add your own with “Add Custom Book”.'}
                </div>
              ) : (
                filteredCatalog.map((b) => {
                  const currentShelfStatus = shelfMap[b.id];
                  const isJustAdded = addedSuccessMap[b.id];
                  const isAdding = addingBookId === b.id;

                  return (
                    <div
                      key={b.id}
                      className="p-3 rounded-[8px] bg-[var(--color-paper)] border border-[var(--color-line)] flex items-center justify-between gap-3 hover:border-[var(--color-ink)]/30 transition-all"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <BookCover
                          title={b.title}
                          authors={b.authors}
                          coverBgColor={b.coverBgColor}
                          coverTextColor={b.coverTextColor}
                          coverAccentColor={b.coverAccentColor}
                          coverUrl={b.coverUrl}
                          isbn={b.isbn}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <h4 className="font-serif text-sm font-bold text-[var(--color-ink)] truncate">
                            {b.title}
                          </h4>
                          <p className="text-xs text-[var(--color-muted)] truncate">
                            by {b.authors.join(', ')}
                          </p>
                          <div className="flex items-center gap-1.5 text-[11px] text-[var(--color-muted)] mt-0.5">
                            <span>{b.language}</span>
                            <span>•</span>
                            <span>{b.pages} pages</span>
                            <span>•</span>
                            <span className="capitalize">{b.categories[0]}</span>
                          </div>
                        </div>
                      </div>

                      <div className="shrink-0">
                        {currentShelfStatus || isJustAdded ? (
                          <span className="inline-flex items-center gap-1 text-xs text-[#2F6B4F] bg-[#2F6B4F]/10 font-medium px-2.5 py-1 rounded-full">
                            <Check className="w-3 h-3" />
                            {isJustAdded
                              ? 'Added'
                              : currentShelfStatus === 'currently_reading'
                              ? 'Reading'
                              : currentShelfStatus === 'finished'
                              ? 'Finished'
                              : 'Want to read'}
                          </span>
                        ) : (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            isLoading={isAdding}
                            onClick={() => handleAddCatalogBook(b.id)}
                            icon={<Plus className="w-3.5 h-3.5" />}
                          >
                            Add
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        ) : (
          /* Tab 2: Custom Book Form */
          <form
            onSubmit={handleSaveCustomBook}
            className="space-y-4 flex-1 overflow-y-auto pr-1"
          >
            {customError && (
              <div className="p-3 rounded-[8px] bg-[#D9593D]/10 border border-[#D9593D]/25 text-xs text-[#D9593D]">
                {customError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Title */}
              <div className="sm:col-span-2 space-y-1">
                <label className="block text-xs uppercase tracking-wider font-semibold text-[var(--color-muted)]">
                  Book Title *
                </label>
                <input
                  type="text"
                  maxLength={BOOK_TITLE_MAX}
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  placeholder="e.g. The God of Small Things"
                  className="w-full rounded-[8px] border border-[var(--color-line)] bg-[var(--color-paper)] px-3 py-2 text-sm text-[var(--color-ink)] focus:outline-none focus:border-[var(--color-ink)]"
                  required
                />
              </div>

              {/* Author */}
              <div className="space-y-1">
                <label className="block text-xs uppercase tracking-wider font-semibold text-[var(--color-muted)]">
                  Author *
                </label>
                <input
                  type="text"
                  maxLength={AUTHOR_MAX}
                  value={customAuthor}
                  onChange={(e) => setCustomAuthor(e.target.value)}
                  placeholder="e.g. Arundhati Roy"
                  className="w-full rounded-[8px] border border-[var(--color-line)] bg-[var(--color-paper)] px-3 py-2 text-sm text-[var(--color-ink)] focus:outline-none focus:border-[var(--color-ink)]"
                  required
                />
              </div>

              {/* Total Pages */}
              <div className="space-y-1">
                <label className="block text-xs uppercase tracking-wider font-semibold text-[var(--color-muted)]">
                  Total Pages *
                </label>
                <NumberField
                  aria-label="Total pages"
                  min={1}
                  max={MAX_CUSTOM_BOOK_PAGES}
                  value={customPages}
                  onChange={setCustomPages}
                  limitMessage={`A book can have up to ${MAX_CUSTOM_BOOK_PAGES} pages.`}
                  placeholder="e.g. 340"
                  className="w-full rounded-[8px] border border-[var(--color-line)] bg-[var(--color-paper)] px-3 py-2 text-sm text-[var(--color-ink)] focus:outline-none focus:border-[var(--color-ink)]"
                  required
                />
              </div>

              {/* Language */}
              <div className="space-y-1">
                <label className="block text-xs uppercase tracking-wider font-semibold text-[var(--color-muted)]">
                  Language
                </label>
                <select
                  value={customLanguage}
                  onChange={(e) => setCustomLanguage(e.target.value as BookLanguage)}
                  className="w-full rounded-[8px] border border-[var(--color-line)] bg-[var(--color-paper)] px-3 py-2 text-sm text-[var(--color-ink)] focus:outline-none focus:border-[var(--color-ink)] cursor-pointer"
                >
                  {LANGUAGES.map((l) => (
                    <option key={l.name} value={l.name}>
                      {languageLabel(l)}
                    </option>
                  ))}
                </select>
              </div>

              {/* Category / Genre */}
              <div className="space-y-1">
                <label className="block text-xs uppercase tracking-wider font-semibold text-[var(--color-muted)]">
                  Genre / Category
                </label>
                <input
                  type="text"
                  maxLength={CATEGORY_MAX}
                  value={customCategory}
                  onChange={(e) => setCustomCategory(e.target.value)}
                  placeholder="e.g. Literary Fiction"
                  className="w-full rounded-[8px] border border-[var(--color-line)] bg-[var(--color-paper)] px-3 py-2 text-sm text-[var(--color-ink)] focus:outline-none focus:border-[var(--color-ink)]"
                />
              </div>

              {/* Target Shelf */}
              <div className="sm:col-span-2 space-y-1">
                <label className="block text-xs uppercase tracking-wider font-semibold text-[var(--color-muted)]">
                  Add to Shelf
                </label>
                <select
                  value={customShelf}
                  onChange={(e) => setCustomShelf(e.target.value as ShelfType)}
                  className="w-full rounded-[8px] border border-[var(--color-line)] bg-[var(--color-paper)] px-3 py-2 text-sm text-[var(--color-ink)] focus:outline-none focus:border-[var(--color-ink)] cursor-pointer"
                >
                  <option value="want_to_read">Want to Read</option>
                  <option value="currently_reading">Currently Reading</option>
                  <option value="finished">Finished</option>
                </select>
              </div>
            </div>

            <div className="pt-2">
              <Button
                type="submit"
                variant="primary"
                size="md"
                isLoading={isSavingCustom}
                className="w-full justify-center"
                icon={<Check className="w-4 h-4" />}
              >
                {isSavingCustom ? 'Adding to library…' : 'Add to library'}
              </Button>
            </div>
          </form>
        )}

        {/* Footer with Discover Link */}
        <div className="pt-3 border-t border-[var(--color-line)] flex items-center justify-between text-xs text-[var(--color-muted)] shrink-0">
          <span>Organize and track your personal reading journey.</span>
          {onGoToDiscover && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onGoToDiscover();
              }}
              className="text-[#2F6B4F] hover:underline font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              Browse with Discover
              <ArrowRight className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
