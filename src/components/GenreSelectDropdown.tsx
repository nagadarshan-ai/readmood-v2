import React, { useState, useRef, useEffect, useMemo } from 'react';
import { BookOpen, Check, ChevronDown, Search, X, AlertCircle } from 'lucide-react';
import { SEARCH_MAX } from '../../shared/limits.ts';

export interface GenreCategory {
  category: string;
  genres: string[];
}

export const LITERARY_GENRE_GROUPS: GenreCategory[] = [
  {
    category: 'Fiction & Literature',
    genres: [
      'Literary Fiction',
      'Contemporary Fiction',
      'Classic Literature',
      'Historical Fiction',
      'Indian Literature',
      'Translated Literature',
      'Short Stories',
      'Drama & Plays',
      'Poetry',
    ],
  },
  {
    category: 'Mystery & Suspense',
    genres: [
      'Mystery & Detective',
      'Psychological Thriller',
      'Crime & Noir',
      'Cozy Mystery',
      'Suspense & Noir',
    ],
  },
  {
    category: 'Speculative & Sci-Fi',
    genres: [
      'Science Fiction',
      'Fantasy & Myth',
      'Dystopian Fiction',
      'Speculative Fiction',
      'Magical Realism',
      'Gothic & Horror',
    ],
  },
  {
    category: 'Non-Fiction & Ideas',
    genres: [
      'Philosophy & Ethics',
      'Essays & Criticism',
      'Biography & Memoir',
      'History & Civilizations',
      'Nature & Environment',
      'Science & Technology',
      'Psychology & Mind',
      'Politics & Society',
      'Art & Culture',
    ],
  },
  {
    category: 'Life & Personal Perspective',
    genres: [
      'Travel & Place Writing',
      'Spirituality & Mindfulness',
      'Self-Development',
      'Humor & Satire',
      'Food & Culture',
    ],
  },
];

interface GenreSelectDropdownProps {
  value: string; // Comma-separated or single string
  onChange: (value: string) => void;
  label?: string;
  maxSelected?: number;
}

export const GenreSelectDropdown: React.FC<GenreSelectDropdownProps> = ({
  value,
  onChange,
  label = 'Favorite Genres & Literary Interests',
  maxSelected = 6,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [limitNotice, setLimitNotice] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Parse comma-separated value into array of trimmed strings
  const selectedGenres = useMemo(() => {
    if (!value) return [];
    return value
      .split(',')
      .map((g) => g.trim())
      .filter(Boolean);
  }, [value]);

  // Handle outside click to close dropdown
  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
    }
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, [isOpen]);

  // Focus search input when dropdown opens
  useEffect(() => {
    if (isOpen) {
      setTimeout(() => {
        searchInputRef.current?.focus();
      }, 50);
    } else {
      setSearchQuery('');
      setLimitNotice(null);
    }
  }, [isOpen]);

  const toggleGenre = (genre: string) => {
    if (selectedGenres.includes(genre)) {
      setLimitNotice(null);
      const next = selectedGenres.filter((g) => g !== genre);
      onChange(next.join(', '));
    } else {
      if (selectedGenres.length >= maxSelected) {
        setLimitNotice(`Limit reached: You can select up to ${maxSelected} genres.`);
        return;
      }
      setLimitNotice(null);
      const next = [...selectedGenres, genre];
      onChange(next.join(', '));
    }
  };

  const removeGenre = (genre: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setLimitNotice(null);
    const next = selectedGenres.filter((g) => g !== genre);
    onChange(next.join(', '));
  };

  const clearAll = (e: React.MouseEvent) => {
    e.stopPropagation();
    setLimitNotice(null);
    onChange('');
  };

  // Filter groups according to search query
  const filteredGroups = useMemo(() => {
    const query = searchQuery.toLowerCase().trim();
    if (!query) return LITERARY_GENRE_GROUPS;

    return LITERARY_GENRE_GROUPS.map((group) => {
      const matched = group.genres.filter(
        (g) => g.toLowerCase().includes(query) || group.category.toLowerCase().includes(query)
      );
      return {
        ...group,
        genres: matched,
      };
    }).filter((group) => group.genres.length > 0);
  }, [searchQuery]);

  const totalMatches = useMemo(() => {
    return filteredGroups.reduce((acc, g) => acc + g.genres.length, 0);
  }, [filteredGroups]);

  const isAtLimit = selectedGenres.length >= maxSelected;

  return (
    <div className="space-y-2 relative" ref={containerRef}>
      <div className="flex items-center justify-between">
        <label
          htmlFor="genre-select-button"
          className="block text-xs uppercase tracking-wider font-semibold text-[var(--color-muted)]"
        >
          {label}
          <span className="ml-1.5 font-normal text-[var(--color-muted)]">
            ({selectedGenres.length}/{maxSelected})
          </span>
        </label>
        {selectedGenres.length > 0 && (
          <button
            type="button"
            onClick={clearAll}
            className="text-[11px] text-[var(--color-muted)] hover:text-[#D9593D] cursor-pointer"
          >
            Clear all
          </button>
        )}
      </div>

      {/* Trigger Button & Selected Chips Box */}
      <div
        id="genre-select-button"
        role="button"
        tabIndex={0}
        onClick={() => setIsOpen((prev) => !prev)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setIsOpen((prev) => !prev);
          }
        }}
        className={`w-full min-h-[44px] rounded-[8px] border bg-[var(--color-paper)] p-2 sm:px-3 sm:py-2 text-sm text-[var(--color-ink)] flex items-center justify-between gap-2 cursor-pointer transition-all ${
          isOpen
            ? 'border-[var(--color-ink)] ring-1 ring-[var(--color-ink)]/20 shadow-xs'
            : 'border-[var(--color-line)] hover:border-[var(--color-ink)]/50'
        }`}
      >
        <div className="flex items-center gap-2 flex-1 flex-wrap min-w-0">
          <BookOpen className="w-4 h-4 text-[var(--color-muted)] shrink-0" />

          {selectedGenres.length === 0 ? (
            <span className="text-[var(--color-muted)]/70 text-sm">
              Select up to {maxSelected} favorite genres…
            </span>
          ) : (
            <div className="flex flex-wrap gap-1.5 items-center">
              {selectedGenres.map((genre) => (
                <span
                  key={genre}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] bg-[var(--color-card)] border border-[var(--color-line)] text-xs text-[var(--color-ink)] font-medium"
                >
                  <span>{genre}</span>
                  <span
                    role="button"
                    tabIndex={0}
                    onClick={(e) => removeGenre(genre, e)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        removeGenre(genre, e as any);
                      }
                    }}
                    className="hover:text-[#D9593D] p-0.5 rounded cursor-pointer transition-colors"
                    aria-label={`Remove ${genre}`}
                  >
                    <X className="w-3 h-3" />
                  </span>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0 pl-1 text-[var(--color-muted)]">
          <ChevronDown
            className={`w-4 h-4 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
          />
        </div>
      </div>

      {/* Floating Dropdown Menu */}
      {isOpen && (
        <div className="absolute z-50 left-0 right-0 mt-1 rounded-[10px] bg-[var(--color-card)] border border-[var(--color-line)] shadow-lg overflow-hidden animate-in fade-in zoom-in-95 duration-150">
          {/* Search Header */}
          <div className="p-2.5 border-b border-[var(--color-line)] bg-[var(--color-paper)]/50 space-y-2">
            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 absolute left-3 text-[var(--color-muted)] pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                maxLength={SEARCH_MAX}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search genres (e.g. Fiction, Philosophy, Mystery)..."
                className="w-full pl-8 pr-3 py-1.5 rounded-[6px] bg-[var(--color-paper)] border border-[var(--color-line)] text-xs text-[var(--color-ink)] placeholder-[var(--color-muted)]/60 focus:outline-none focus:border-[var(--color-ink)]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                  aria-label="Clear genre search"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            {limitNotice && (
              <div className="flex items-center gap-1.5 text-xs text-[#D9593D] bg-[#D9593D]/10 px-2.5 py-1.5 rounded-[6px]">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{limitNotice}</span>
              </div>
            )}
          </div>

          {/* Grouped Genre Options List */}
          <div className="max-h-72 overflow-y-auto p-2 space-y-3 divide-y divide-[var(--color-line)]/40">
            {totalMatches === 0 ? (
              <div className="p-6 text-center text-xs text-[var(--color-muted)]">
                No matching literary genres found for &ldquo;{searchQuery}&rdquo;.
              </div>
            ) : (
              filteredGroups.map((group, groupIdx) => (
                <div key={group.category} className={groupIdx > 0 ? 'pt-3' : ''}>
                  <p className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--color-muted)]">
                    {group.category}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                    {group.genres.map((genre) => {
                      const isSelected = selectedGenres.includes(genre);
                      const isDisabled = !isSelected && isAtLimit;

                      return (
                        <button
                          key={genre}
                          type="button"
                          onClick={() => toggleGenre(genre)}
                          disabled={isDisabled}
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-[6px] text-xs text-left transition-colors ${
                            isSelected
                              ? 'bg-[#2F6B4F]/10 text-[#2F6B4F] font-semibold cursor-pointer'
                              : isDisabled
                              ? 'text-[var(--color-muted)]/40 cursor-not-allowed'
                              : 'text-[var(--color-ink)] hover:bg-[var(--color-paper)] cursor-pointer'
                          }`}
                        >
                          <span className="truncate mr-2">{genre}</span>
                          {isSelected ? (
                            <Check className="w-3.5 h-3.5 shrink-0 text-[#2F6B4F]" />
                          ) : isDisabled ? (
                            <span className="text-[10px] text-[var(--color-muted)]/60">Max</span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Footer Bar */}
          <div className="p-2.5 border-t border-[var(--color-line)] bg-[var(--color-paper)]/70 flex items-center justify-between text-xs text-[var(--color-muted)]">
            <span className={isAtLimit ? 'text-[#D9593D] font-medium' : ''}>
              {selectedGenres.length}/{maxSelected} selected
              {isAtLimit ? ' (Maximum reached)' : ''}
            </span>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="px-3 py-1 rounded-[6px] bg-[var(--color-ink)] text-[var(--color-paper)] text-xs font-medium hover:opacity-90 cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
