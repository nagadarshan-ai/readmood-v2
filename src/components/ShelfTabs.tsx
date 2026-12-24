import React from 'react';

export type LibraryTabType = 'currently_reading' | 'want_to_read' | 'finished' | 'history';

export interface ShelfTabOption {
  id: LibraryTabType;
  label: string;
  count?: number;
}

interface ShelfTabsProps {
  activeTab: LibraryTabType;
  onChange: (tab: LibraryTabType) => void;
  counts?: Partial<Record<LibraryTabType, number>>;
  className?: string;
}

export const SHELF_OPTIONS: { id: LibraryTabType; label: string }[] = [
  { id: 'currently_reading', label: 'Currently Reading' },
  { id: 'want_to_read', label: 'Want to Read' },
  { id: 'finished', label: 'Finished' },
  { id: 'history', label: 'History' },
];

export const ShelfTabs: React.FC<ShelfTabsProps> = ({
  activeTab,
  onChange,
  counts,
  className = '',
}) => {
  return (
    <div
      role="tablist"
      aria-label="Reading Shelves"
      className={`flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none border-b border-[var(--color-line)] ${className}`}
    >
      {SHELF_OPTIONS.map((tab) => {
        const isActive = activeTab === tab.id;
        const count = counts?.[tab.id];

        return (
          <button
            key={tab.id}
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(tab.id)}
            className={`flex items-center gap-2 px-3.5 py-2.5 text-sm font-medium transition-colors border-b-2 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--color-ink)] ${
              isActive
                ? 'border-[var(--color-ink)] text-[var(--color-ink)] font-semibold'
                : 'border-transparent text-[var(--color-muted)] hover:text-[var(--color-ink)] hover:border-[var(--color-line)]'
            }`}
          >
            <span>{tab.label}</span>
            {count !== undefined && (
              <span className="text-xs font-mono tabular-nums opacity-60">({count})</span>
            )}
          </button>
        );
      })}
    </div>
  );
};
