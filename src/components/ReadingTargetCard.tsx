import React, { useState, useEffect } from 'react';
import { ReadingPlan } from '../api/types';
import { Button } from './Button';
import {
  Target,
  Edit3,
  Check,
  X,
  Calendar,
  Zap,
  TrendingUp,
  Sliders,
  Plus,
  Minus,
  Sparkles,
  AlertCircle,
} from 'lucide-react';

interface ReadingTargetCardProps {
  readingPlan: ReadingPlan;
  booksFinished: number;
  totalPagesRead: number;
  onSavePlan: (updatedPlan: Partial<ReadingPlan>) => Promise<void>;
}

// Strict reader boundaries to prevent infinity / overflow
export const MIN_ANNUAL_BOOKS = 1;
export const MAX_ANNUAL_BOOKS = 365; // 1 book every day of the year

export const MIN_DAILY_PAGES = 1;
export const MAX_DAILY_PAGES = 500; // ~12 hours of non-stop reading

const PRESET_GOALS = [
  { count: 6, label: 'Bi-monthly', description: 'Gentle pace' },
  { count: 12, label: '1/month', description: 'Consistent reader' },
  { count: 24, label: '2/month', description: 'Avid reader' },
  { count: 52, label: '1/week', description: 'Intensive reader' },
];

export const ReadingTargetCard: React.FC<ReadingTargetCardProps> = ({
  readingPlan,
  booksFinished,
  onSavePlan,
}) => {
  const [isEditing, setIsEditing] = useState(false);
  const [booksGoal, setBooksGoal] = useState<number>(
    Math.max(MIN_ANNUAL_BOOKS, Math.min(MAX_ANNUAL_BOOKS, readingPlan.booksGoal || 12))
  );
  const [pagesPerDayGoal, setPagesPerDayGoal] = useState<number>(
    Math.max(MIN_DAILY_PAGES, Math.min(MAX_DAILY_PAGES, readingPlan.pagesPerDayGoal || 9))
  );
  const [isCustomMode, setIsCustomMode] = useState<boolean>(
    !PRESET_GOALS.some((p) => p.count === (readingPlan.booksGoal || 12))
  );
  const [isSaving, setIsSaving] = useState(false);
  const [successNotice, setSuccessNotice] = useState(false);
  const [limitNotice, setLimitNotice] = useState<string | null>(null);

  // Sync internal form when props change
  useEffect(() => {
    const currentGoal = Math.max(
      MIN_ANNUAL_BOOKS,
      Math.min(MAX_ANNUAL_BOOKS, readingPlan.booksGoal || 12)
    );
    const currentPages = Math.max(
      MIN_DAILY_PAGES,
      Math.min(MAX_DAILY_PAGES, readingPlan.pagesPerDayGoal || 9)
    );
    setBooksGoal(currentGoal);
    setPagesPerDayGoal(currentPages);
    setIsCustomMode(!PRESET_GOALS.some((p) => p.count === currentGoal));
  }, [readingPlan]);

  // Current year progress calculation
  const currentYear = readingPlan.year || '2026';
  const yearlyTarget = Math.max(
    MIN_ANNUAL_BOOKS,
    Math.min(MAX_ANNUAL_BOOKS, readingPlan.booksGoal || 12)
  );
  const safeFinished = Math.max(0, booksFinished);
  const progressPercent = Math.min(
    100,
    Math.round((safeFinished / yearlyTarget) * 100)
  );

  // Day of year calculation for reading pace estimate
  const now = new Date();
  const startOfYear = new Date(now.getFullYear(), 0, 1);
  const diff = now.getTime() - startOfYear.getTime();
  const dayOfYear = Math.max(1, Math.floor(diff / (1000 * 60 * 60 * 24)));
  const daysInYear =
    now.getFullYear() % 4 === 0 &&
    (now.getFullYear() % 100 !== 0 || now.getFullYear() % 400 === 0)
      ? 366
      : 365;
  const daysRemaining = Math.max(0, daysInYear - dayOfYear);

  // Target pace metrics
  const expectedBooksByNow = (dayOfYear / daysInYear) * yearlyTarget;
  const booksRemaining = Math.max(0, yearlyTarget - safeFinished);
  const isAheadOrOnTrack = safeFinished >= Math.floor(expectedBooksByNow);

  // Monthly page estimate assuming ~280 pages per book
  const estimatedMonthlyPages = Math.max(
    1,
    Math.round((yearlyTarget * 280) / 12)
  );

  const showTempLimitNotice = (msg: string) => {
    setLimitNotice(msg);
    setTimeout(() => {
      setLimitNotice((curr) => (curr === msg ? null : curr));
    }, 3000);
  };

  const handlePresetSelect = (presetCount: number) => {
    setIsCustomMode(false);
    setLimitNotice(null);
    const clampedBooks = Math.max(MIN_ANNUAL_BOOKS, Math.min(MAX_ANNUAL_BOOKS, presetCount));
    setBooksGoal(clampedBooks);
    // Auto-calculate realistic daily pages: (books * 280 pages) / 365 days
    const computedDaily = Math.max(
      MIN_DAILY_PAGES,
      Math.min(MAX_DAILY_PAGES, Math.round((clampedBooks * 280) / 365))
    );
    setPagesPerDayGoal(computedDaily);
  };

  const handleEnableCustom = () => {
    setIsCustomMode(true);
  };

  // Strictly bounded numeric handler for books
  const handleBooksInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setIsCustomMode(true);
    // Extract numbers only, maximum 3 digits
    const digitsOnly = e.target.value.replace(/\D/g, '').slice(0, 3);
    if (!digitsOnly) {
      setBooksGoal(1);
      const computedDaily = Math.max(MIN_DAILY_PAGES, Math.round((1 * 280) / 365));
      setPagesPerDayGoal(computedDaily);
      return;
    }
    const val = parseInt(digitsOnly, 10);
    const clampedBooks = Math.max(MIN_ANNUAL_BOOKS, Math.min(MAX_ANNUAL_BOOKS, val));
    setBooksGoal(clampedBooks);

    // Auto-sync daily pages with the new books goal so pace updates in real time
    const computedDaily = Math.max(
      MIN_DAILY_PAGES,
      Math.min(MAX_DAILY_PAGES, Math.round((clampedBooks * 280) / 365))
    );
    setPagesPerDayGoal(computedDaily);

    if (val > MAX_ANNUAL_BOOKS) {
      showTempLimitNotice(`Maximum limit reached: ${MAX_ANNUAL_BOOKS} books/year`);
    } else {
      setLimitNotice(null);
    }
  };

  const handleBooksInputBlur = () => {
    setBooksGoal((prev) =>
      Math.max(MIN_ANNUAL_BOOKS, Math.min(MAX_ANNUAL_BOOKS, prev || 1))
    );
  };

  // Strictly bounded numeric handler for pages
  const handlePagesInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setIsCustomMode(true);
    // Extract numbers only, maximum 3 digits (up to 500)
    const digitsOnly = e.target.value.replace(/\D/g, '').slice(0, 3);
    if (!digitsOnly) {
      setPagesPerDayGoal(1);
      return;
    }
    const val = parseInt(digitsOnly, 10);
    if (val > MAX_DAILY_PAGES) {
      setPagesPerDayGoal(MAX_DAILY_PAGES);
      showTempLimitNotice(`Maximum limit reached: ${MAX_DAILY_PAGES} pages/day`);
    } else if (val < MIN_DAILY_PAGES) {
      setPagesPerDayGoal(MIN_DAILY_PAGES);
    } else {
      setPagesPerDayGoal(val);
      setLimitNotice(null);
    }
  };

  const handlePagesInputBlur = () => {
    setPagesPerDayGoal((prev) =>
      Math.max(MIN_DAILY_PAGES, Math.min(MAX_DAILY_PAGES, prev || 1))
    );
  };

  const handleAdjustBooks = (delta: number) => {
    setIsCustomMode(true);
    setBooksGoal((prev) => {
      const target = (prev || 1) + delta;
      const clamped = Math.max(MIN_ANNUAL_BOOKS, Math.min(MAX_ANNUAL_BOOKS, target));
      const computedDaily = Math.max(
        MIN_DAILY_PAGES,
        Math.min(MAX_DAILY_PAGES, Math.round((clamped * 280) / 365))
      );
      setPagesPerDayGoal(computedDaily);

      if (target > MAX_ANNUAL_BOOKS) {
        showTempLimitNotice(`Maximum limit is ${MAX_ANNUAL_BOOKS} books/year`);
        return MAX_ANNUAL_BOOKS;
      }
      if (target < MIN_ANNUAL_BOOKS) {
        return MIN_ANNUAL_BOOKS;
      }
      return target;
    });
  };

  const handleAdjustPages = (delta: number) => {
    setIsCustomMode(true);
    setPagesPerDayGoal((prev) => {
      const target = (prev || 1) + delta;
      if (target > MAX_DAILY_PAGES) {
        showTempLimitNotice(`Maximum limit is ${MAX_DAILY_PAGES} pages/day`);
        return MAX_DAILY_PAGES;
      }
      if (target < MIN_DAILY_PAGES) {
        return MIN_DAILY_PAGES;
      }
      return target;
    });
  };

  const handleAutoCalculatePages = () => {
    const safeBooks = Math.max(MIN_ANNUAL_BOOKS, Math.min(MAX_ANNUAL_BOOKS, booksGoal || 12));
    const computedDaily = Math.max(
      MIN_DAILY_PAGES,
      Math.min(MAX_DAILY_PAGES, Math.round((safeBooks * 280) / 365))
    );
    setPagesPerDayGoal(computedDaily);
    showTempLimitNotice(`Recalculated: ${computedDaily} pages/day for ${safeBooks} books`);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      const cleanBooks = Math.max(
        MIN_ANNUAL_BOOKS,
        Math.min(MAX_ANNUAL_BOOKS, Math.round(Number(booksGoal) || 12))
      );
      const cleanPages = Math.max(
        MIN_DAILY_PAGES,
        Math.min(MAX_DAILY_PAGES, Math.round(Number(pagesPerDayGoal) || 9))
      );

      await onSavePlan({
        year: currentYear,
        booksGoal: cleanBooks,
        pagesPerDayGoal: cleanPages,
      });

      setSuccessNotice(true);
      setLimitNotice(null);
      setIsEditing(false);
      setTimeout(() => setSuccessNotice(false), 3000);
    } catch (err) {
      console.error('Failed to save reading target:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const handleCancel = () => {
    const currentGoal = Math.max(
      MIN_ANNUAL_BOOKS,
      Math.min(MAX_ANNUAL_BOOKS, readingPlan.booksGoal || 12)
    );
    const currentPages = Math.max(
      MIN_DAILY_PAGES,
      Math.min(MAX_DAILY_PAGES, readingPlan.pagesPerDayGoal || 9)
    );
    setBooksGoal(currentGoal);
    setPagesPerDayGoal(currentPages);
    setIsCustomMode(!PRESET_GOALS.some((p) => p.count === currentGoal));
    setLimitNotice(null);
    setIsEditing(false);
  };

  const displayBooks = Math.max(MIN_ANNUAL_BOOKS, Math.min(MAX_ANNUAL_BOOKS, booksGoal || 1));
  const displayPages = Math.max(MIN_DAILY_PAGES, Math.min(MAX_DAILY_PAGES, pagesPerDayGoal || 1));

  return (
    <div className="rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-6 space-y-6 shadow-xs">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[var(--color-line)]">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-[8px] bg-[#2F6B4F]/10 text-[#2F6B4F] flex items-center justify-center shrink-0 mt-0.5">
            <Target className="w-5 h-5" strokeWidth={1.75} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="font-serif text-lg font-bold text-[var(--color-ink)]">
                {currentYear} Reading Target & Pace
              </h3>
              {successNotice && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2F6B4F] bg-[#2F6B4F]/10 px-2 py-0.5 rounded-full">
                  <Check className="w-3 h-3" /> Target updated
                </span>
              )}
            </div>
            <p className="text-xs text-[var(--color-muted)] mt-0.5">
              Personalized target setting with pace calibration based on your completed books.
            </p>
          </div>
        </div>

        {!isEditing && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setIsEditing(true)}
            icon={<Edit3 className="w-3.5 h-3.5" />}
          >
            Edit target
          </Button>
        )}
      </div>

      {/* Editing Mode */}
      {isEditing ? (
        <form onSubmit={handleSave} className="space-y-6 animate-in fade-in duration-150">
          <div className="space-y-5">
            {/* Target Options: Predefined Presets + Customize Yourself */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="block text-xs uppercase tracking-wider font-semibold text-[var(--color-muted)]">
                  Select a Target or Customize
                </label>
                {isCustomMode && (
                  <span className="text-[11px] text-[#2F6B4F] font-medium flex items-center gap-1">
                    <Sliders className="w-3 h-3" /> Custom mode active
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {/* Predefined Presets: 6, 12, 24, 52 */}
                {PRESET_GOALS.map((preset) => {
                  const isActive = !isCustomMode && booksGoal === preset.count;
                  return (
                    <button
                      key={preset.count}
                      type="button"
                      onClick={() => handlePresetSelect(preset.count)}
                      className={`p-3 rounded-[8px] text-xs font-medium text-left border transition-all cursor-pointer ${
                        isActive
                          ? 'border-[#2F6B4F] bg-[#2F6B4F]/10 text-[#2F6B4F] shadow-xs'
                          : 'border-[var(--color-line)] bg-[var(--color-paper)] text-[var(--color-ink)] hover:border-[var(--color-ink)]/40'
                      }`}
                    >
                      <div className="font-bold text-sm">{preset.count} Books</div>
                      <div className="text-[11px] opacity-75">{preset.label}</div>
                    </button>
                  );
                })}

                {/* 5th Option: Customize Yourself */}
                <button
                  type="button"
                  onClick={handleEnableCustom}
                  className={`p-3 rounded-[8px] text-xs font-medium text-left border transition-all cursor-pointer col-span-2 sm:col-span-1 ${
                    isCustomMode
                      ? 'border-[#2F6B4F] bg-[#2F6B4F]/10 text-[#2F6B4F] shadow-xs ring-1 ring-[#2F6B4F]/30'
                      : 'border-[var(--color-line)] bg-[var(--color-paper)] text-[var(--color-ink)] hover:border-[var(--color-ink)]/40'
                  }`}
                >
                  <div className="font-bold text-sm flex items-center gap-1">
                    <Sliders className="w-3.5 h-3.5" />
                    Custom
                  </div>
                  <div className="text-[11px] opacity-75">Your own target</div>
                </button>
              </div>
            </div>

            {/* Custom Target Values Input Section */}
            <div className="p-4 rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)] space-y-4">
              <div className="flex items-center justify-between pb-2 border-b border-[var(--color-line)]/60">
                <span className="text-xs font-semibold uppercase tracking-wider text-[var(--color-ink)] flex items-center gap-1.5">
                  <Sliders className="w-3.5 h-3.5 text-[#2F6B4F]" />
                  Target Values Configuration
                </span>
                <button
                  type="button"
                  onClick={handleAutoCalculatePages}
                  className="text-[11px] text-[#2F6B4F] hover:underline cursor-pointer flex items-center gap-1"
                  title="Auto-calculate daily pages based on annual books"
                >
                  <Sparkles className="w-3 h-3" />
                  Auto-sync daily pages
                </button>
              </div>

              {/* Limit Alert Banner (if user exceeds bounds) */}
              {limitNotice && (
                <div className="p-2.5 rounded-[6px] bg-[#D9593D]/10 border border-[#D9593D]/25 text-xs text-[#D9593D] flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{limitNotice}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* 1. Custom Annual Books Goal */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="custom-books-goal"
                      className="block text-xs uppercase tracking-wider font-semibold text-[var(--color-muted)]"
                    >
                      Annual Books Target
                    </label>
                    <span className="text-[10px] font-mono font-medium text-[var(--color-muted)]">
                      1 – 365 books
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleAdjustBooks(-1)}
                      disabled={booksGoal <= MIN_ANNUAL_BOOKS}
                      className="w-9 h-9 rounded-[8px] border border-[var(--color-line)] bg-[var(--color-card)] hover:border-[var(--color-ink)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center text-[var(--color-ink)] cursor-pointer"
                      title="Decrease by 1"
                      aria-label="Decrease yearly book goal by 1"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>

                    <div className="relative flex-1">
                      <input
                        id="custom-books-goal"
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        maxLength={3}
                        value={booksGoal}
                        onChange={handleBooksInputChange}
                        onBlur={handleBooksInputBlur}
                        className="w-full rounded-[8px] border border-[var(--color-line)] bg-[var(--color-card)] px-3 py-2 text-sm text-[var(--color-ink)] text-center font-bold font-serif focus:outline-none focus:border-[var(--color-ink)]"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => handleAdjustBooks(1)}
                      disabled={booksGoal >= MAX_ANNUAL_BOOKS}
                      className="w-9 h-9 rounded-[8px] border border-[var(--color-line)] bg-[var(--color-card)] hover:border-[var(--color-ink)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center text-[var(--color-ink)] cursor-pointer"
                      title="Increase by 1"
                      aria-label="Increase yearly book goal by 1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <span className="block text-[11px] text-[var(--color-muted)] text-center">
                    {displayBooks === 1 ? '1 book' : `${displayBooks} books`} in {currentYear} (max 365)
                  </span>
                </div>

                {/* 2. Custom Daily Pages Target */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="custom-daily-pages"
                      className="block text-xs uppercase tracking-wider font-semibold text-[var(--color-muted)]"
                    >
                      Daily Reading Target
                    </label>
                    <span className="text-[10px] font-mono font-medium text-[var(--color-muted)]">
                      1 – 500 pages
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleAdjustPages(-1)}
                      disabled={pagesPerDayGoal <= MIN_DAILY_PAGES}
                      className="w-9 h-9 rounded-[8px] border border-[var(--color-line)] bg-[var(--color-card)] hover:border-[var(--color-ink)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center text-[var(--color-ink)] cursor-pointer"
                      title="Decrease by 1 page"
                      aria-label="Decrease daily page goal by 1"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>

                    <div className="relative flex-1">
                      <input
                        id="custom-daily-pages"
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        maxLength={3}
                        value={pagesPerDayGoal}
                        onChange={handlePagesInputChange}
                        onBlur={handlePagesInputBlur}
                        className="w-full rounded-[8px] border border-[var(--color-line)] bg-[var(--color-card)] px-3 py-2 text-sm text-[var(--color-ink)] text-center font-bold font-serif focus:outline-none focus:border-[var(--color-ink)]"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => handleAdjustPages(1)}
                      disabled={pagesPerDayGoal >= MAX_DAILY_PAGES}
                      className="w-9 h-9 rounded-[8px] border border-[var(--color-line)] bg-[var(--color-card)] hover:border-[var(--color-ink)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center text-[var(--color-ink)] cursor-pointer"
                      title="Increase by 1 page"
                      aria-label="Increase daily page goal by 1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <span className="block text-[11px] text-[var(--color-muted)] text-center">
                    ~{Math.round(displayPages * 1.5)} minutes daily reading (max 500)
                  </span>
                </div>
              </div>
            </div>

            <p className="text-[11px] text-[var(--color-muted)] leading-relaxed">
              Target changes synchronize seamlessly across your reading insights, pace indicators, and profile settings.
            </p>
          </div>

          {/* Form Actions Footer */}
          <div className="flex items-center justify-end gap-3 pt-3 border-t border-[var(--color-line)]">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleCancel}
              disabled={isSaving}
              icon={<X className="w-3.5 h-3.5" />}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              isLoading={isSaving}
              icon={<Check className="w-3.5 h-3.5" />}
            >
              {isSaving ? 'Saving…' : 'Save target'}
            </Button>
          </div>
        </form>
      ) : (
        /* View Mode */
        <div className="space-y-6">
          {/* Main Target Progress Bar */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[var(--color-ink)]">
                {safeFinished} of {yearlyTarget} books finished
              </span>
              <span className="font-mono text-xs font-semibold text-[var(--color-ink)]">
                {progressPercent}%
              </span>
            </div>

            <div className="w-full h-3 bg-[var(--color-line)]/50 rounded-full overflow-hidden p-0.5">
              <div
                className="h-full bg-[#2F6B4F] rounded-full transition-all duration-500 ease-out"
                style={{ width: `${Math.max(4, progressPercent)}%` }}
              />
            </div>

            <div className="flex items-center justify-between text-[11px] text-[var(--color-muted)] pt-0.5">
              <span>{booksRemaining === 0 ? 'Goal reached!' : `${booksRemaining} books remaining`}</span>
              <span>{daysRemaining} days left in {currentYear}</span>
            </div>
          </div>

          {/* Target Breakdown Grid */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
            {/* Column 1: Daily Target Pace */}
            <div className="p-4 rounded-[8px] bg-[var(--color-paper)] border border-[var(--color-line)] space-y-1">
              <div className="flex items-center gap-1.5 text-xs text-[var(--color-muted)] font-medium">
                <Zap className="w-3.5 h-3.5 text-[#E8B431]" />
                <span>Daily Target Pace</span>
              </div>
              <div className="font-serif text-xl font-bold text-[var(--color-ink)] tabular-nums">
                {readingPlan.pagesPerDayGoal || 9} <span className="text-xs font-sans font-normal text-[var(--color-muted)]">pages / day</span>
              </div>
              <p className="text-[11px] text-[var(--color-muted)]">
                ~{Math.round((readingPlan.pagesPerDayGoal || 9) * 1.5)} mins of focused reading daily
              </p>
            </div>

            {/* Column 2: Monthly Pace */}
            <div className="p-4 rounded-[8px] bg-[var(--color-paper)] border border-[var(--color-line)] space-y-1">
              <div className="flex items-center gap-1.5 text-xs text-[var(--color-muted)] font-medium">
                <Calendar className="w-3.5 h-3.5 text-[#2F6B4F]" />
                <span>Monthly Pace</span>
              </div>
              <div className="font-serif text-xl font-bold text-[var(--color-ink)] tabular-nums">
                ~{estimatedMonthlyPages} <span className="text-xs font-sans font-normal text-[var(--color-muted)]">pages / mo</span>
              </div>
              <p className="text-[11px] text-[var(--color-muted)]">
                Equivalent to ~{Math.max(1, Math.round(yearlyTarget / 12))} book(s) per month
              </p>
            </div>

            {/* Column 3: Pace Calibration */}
            <div className="p-4 rounded-[8px] bg-[var(--color-paper)] border border-[var(--color-line)] space-y-1">
              <div className="flex items-center gap-1.5 text-xs text-[var(--color-muted)] font-medium">
                <TrendingUp className="w-3.5 h-3.5 text-[#3B5BDB]" />
                <span>Pace Status</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold ${
                    isAheadOrOnTrack
                      ? 'bg-[#2F6B4F]/10 text-[#2F6B4F]'
                      : 'bg-[#D9593D]/10 text-[#D9593D]'
                  }`}
                >
                  {isAheadOrOnTrack ? 'On Track' : 'Behind Pace'}
                </span>
              </div>
              <p className="text-[11px] text-[var(--color-muted)]">
                {isAheadOrOnTrack
                  ? `Keep going at ${readingPlan.pagesPerDayGoal || 9} pages/day to hit your target by Dec 31.`
                  : `Aim for ~${(readingPlan.pagesPerDayGoal || 9) + 4} pages/day to catch up.`}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
