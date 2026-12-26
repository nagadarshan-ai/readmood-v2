import React, { useEffect, useState } from 'react';
import { BookOpen, Check, Clock, History, Share, Undo2, X } from 'lucide-react';
import {
  FINISH_CHECK_EVENT,
  FINISHED_EVENT,
  recordReadingSession,
  subscribeToReadingSessions,
  subscribeToShelves,
  updateShelf,
} from '../api';
import { ReadingSession, ShelfItem } from '../api/types';
import { checkFinish } from '../utils/readingLog';
import { MAX_SESSION_MINUTES, MIN_SESSION_DATE, minutesLeftOn, minutesLimitMessage } from '../../shared/limits.ts';
import { utcDay } from '../../shared/format.ts';
import { Button } from './Button';
import { NumberField } from './NumberField';
import { shareFinished } from '../share/openShare';

function duration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h} hr` : '', m || !h ? `${m} min` : ''].filter(Boolean).join(' ');
}

const fieldClass =
  'w-full px-3 py-2 text-sm rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)] text-[var(--color-ink)] focus:outline-none focus:ring-2 focus:ring-[var(--color-ink)]';

/**
 * "When did you read this book?" Shown when a book is marked finished sooner than it
 * could have been read, whichever page that happened on. Until the reader answers, the
 * book is not finished; closing the prompt leaves it that way. Also shown as "Finished!",
 * with a card to share, whenever a book is finished.
 */
export const FinishPrompt: React.FC = () => {
  const [asked, setAsked] = useState<{ bookId: string; title?: string } | null>(null);
  const [step, setStep] = useState<'when' | 'time'>('when');
  const [shelves, setShelves] = useState<ShelfItem[]>([]);
  const [sessions, setSessions] = useState<ReadingSession[]>([]);
  const [date, setDate] = useState(utcDay());
  const [minutes, setMinutes] = useState(30);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const bookId = asked?.bookId;

  useEffect(() => {
    const onAsk = (e: Event) => {
      const next = (e as CustomEvent<{ bookId: string; title?: string }>).detail;
      setAsked((current) => {
        // Asked again about the same book after adding time: stay on that step.
        if (current?.bookId !== next.bookId) {
          setStep('when');
          setDate(utcDay());
          setMinutes(30);
          setError(null);
        }
        return next;
      });
    };
    window.addEventListener(FINISH_CHECK_EVENT, onAsk);
    window.addEventListener(FINISHED_EVENT, onAsk);
    return () => {
      window.removeEventListener(FINISH_CHECK_EVENT, onAsk);
      window.removeEventListener(FINISHED_EVENT, onAsk);
    };
  }, []);

  useEffect(() => {
    if (!bookId) return;
    const offShelves = subscribeToShelves(setShelves);
    const offSessions = subscribeToReadingSessions(setSessions);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setAsked(null);
    window.addEventListener('keydown', onKey);
    return () => {
      offShelves();
      offSessions();
      window.removeEventListener('keydown', onKey);
    };
  }, [bookId]);

  const item = shelves.find((s) => s.bookId === bookId);
  if (!asked || !bookId || !item) return null;

  const close = () => setAsked(null);
  const finished = item.shelf === 'finished';
  const check = checkFinish(item, sessions);
  const minutesLeft = Math.min(MAX_SESSION_MINUTES, minutesLeftOn(date, sessions));

  const run = async (action: () => Promise<unknown>, then?: () => void) => {
    setIsSaving(true);
    setError(null);
    try {
      await action();
      then?.();
    } catch (err) {
      setError((err as Error).message || 'That could not be saved. Please try again.');
    } finally {
      setIsSaving(false);
    }
  };

  const addTime = (e: React.FormEvent) => {
    e.preventDefault();
    if (minutesLeft === 0) {
      setError('You have already logged 24 hours of reading on this day.');
      return;
    }
    // Asks for the rest of the book: it is finished once the time adds up.
    void run(() =>
      recordReadingSession({ bookId, date, pagesRead: item.totalPages - (item.pagesRead || 0), durationMinutes: minutes, book: item.book })
    );
  };

  const choices = [
    {
      icon: History,
      title: 'I read it before',
      detail: 'Goes on your Finished shelf as “Read earlier”. It isn’t part of this year’s goal or stats.',
      pick: () => run(() => updateShelf(bookId, { shelf: 'finished', finishedHow: 'read_earlier' }), close),
    },
    {
      icon: BookOpen,
      title: 'I read it just now',
      detail: 'Add your reading time. The book counts once the time is realistic.',
      pick: () => setStep('time'),
    },
    {
      icon: Undo2,
      title: 'I pressed it by mistake',
      detail: 'Goes back to Currently Reading.',
      pick: () => run(() => updateShelf(bookId, { shelf: 'currently_reading' }), close),
    },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="finish-title"
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-4 bg-black/50 backdrop-blur-xs animate-in fade-in duration-150"
    >
      <div className="w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-5 space-y-4 text-[var(--color-ink)] shadow-[0_16px_32px_rgba(0,0,0,0.12)]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 id="finish-title" className="font-serif text-lg font-bold">
              {finished ? 'Finished!' : step === 'when' ? 'That was quick! When did you read this book?' : 'Add your reading time'}
            </h3>
            {(asked.title || item.book?.title) && (
              <p className="text-xs text-[var(--color-muted)] truncate">
                {asked.title || item.book?.title} · {item.totalPages} pages
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={close}
            className="p-1 rounded-md text-[var(--color-muted)] hover:text-[var(--color-ink)] cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>

        {error && (
          <p role="alert" className="p-3 rounded-[8px] bg-[#D9593D]/10 border border-[#D9593D]/30 text-[#B8472C] text-xs">
            {error}
          </p>
        )}

        {finished ? (
          <>
            <p className="text-sm text-[var(--color-muted)] flex items-center gap-2">
              <Check className="w-4 h-4 text-[#2F6B4F] shrink-0" /> It now counts towards your goal and stats.
            </p>
            <div className="flex justify-end gap-2">
              {item.book && (
                <Button
                  size="sm"
                  onClick={() => {
                    close();
                    shareFinished(item, item.book!, sessions);
                  }}
                  icon={<Share className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />}
                  className="!bg-[#B8472C] !text-[#FFFDF8]"
                >
                  Share that I finished
                </Button>
              )}
              <Button variant="secondary" size="sm" onClick={close}>
                Done
              </Button>
            </div>
          </>
        ) : step === 'when' ? (
          <div className="space-y-2">
            {choices.map(({ icon: Icon, title, detail, pick }) => (
              <button
                key={title}
                type="button"
                disabled={isSaving}
                onClick={pick}
                className="w-full flex items-start gap-3 p-3 text-left rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)] hover:border-[var(--color-ink)]/40 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Icon className="w-4 h-4 mt-0.5 shrink-0 text-[#2F6B4F]" strokeWidth={1.75} aria-hidden="true" />
                <span>
                  <span className="block text-sm font-semibold">{title}</span>
                  <span className="block text-xs text-[var(--color-muted)] leading-relaxed">{detail}</span>
                </span>
              </button>
            ))}
          </div>
        ) : (
          <>
            <p role="status" className="p-3 rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)] text-xs leading-relaxed flex items-start gap-2">
              <Clock className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[var(--color-muted)]" aria-hidden="true" />
              <span>
                {item.totalPages} pages take at least <strong>{duration(check.neededMinutes)}</strong>. You have logged{' '}
                <strong>{duration(check.loggedMinutes)}</strong>.{' '}
                {check.readyAt
                  ? `That is more time than has passed since you started this book, so you can mark it finished from ${check.readyAt.toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}. If you started on an earlier day, add that day too.`
                  : 'Add your sessions here, one day at a time.'}
              </span>
            </p>
            <form onSubmit={addTime} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="finish-date" className="block text-xs font-semibold uppercase tracking-wider text-[var(--color-muted)]">
                    Day
                  </label>
                  <input
                    id="finish-date"
                    type="date"
                    required
                    min={MIN_SESSION_DATE}
                    max={utcDay()}
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className={fieldClass}
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="finish-minutes" className="block text-xs font-semibold uppercase tracking-wider text-[var(--color-muted)]">
                    Minutes
                  </label>
                  <NumberField
                    id="finish-minutes"
                    required
                    min={1}
                    max={Math.max(1, minutesLeft)}
                    step={5}
                    value={minutes}
                    onChange={setMinutes}
                    limitMessage={minutesLimitMessage(minutesLeft)}
                    className={fieldClass}
                  />
                </div>
              </div>
              <div className="flex items-center justify-between gap-3">
                <Button type="button" variant="ghost" size="sm" onClick={() => setStep('when')}>
                  Back
                </Button>
                <Button type="submit" size="sm" isLoading={isSaving}>
                  Add time
                </Button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  );
};
