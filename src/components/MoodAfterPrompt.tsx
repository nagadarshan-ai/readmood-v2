import React, { useEffect, useState } from 'react';
import { Check, Share, X } from 'lucide-react';
import { Helped, MoodId } from '../../shared/moodMemory/moods.ts';
import { updateSessionMood } from '../api/moodMemory';
import { MoodPicker } from './MoodPicker';
import { Button } from './Button';
import { feltBetter } from '../../shared/share.ts';
import { getMood } from '../../shared/moodMemory/moods.ts';
import { openShare, toShareBook } from '../share/openShare';
import type { Book } from '../api/types';

interface MoodAfterPromptProps {
  /** The session that was just saved; null hides the prompt. */
  sessionId: string | null;
  book?: Book;
  /** The mood the reader started with, to offer a card when it got better. */
  moodBefore?: MoodId;
  onClose: () => void;
}

const helpedLabel = (h: Helped) => (h < 0 ? 'Worse' : h > 0 ? 'Better' : 'Same');

/**
 * Shown after a session is saved. The session is already stored, so every
 * choice here is optional and saved in the background — nothing blocks.
 */
export const MoodAfterPrompt: React.FC<MoodAfterPromptProps> = ({ sessionId, book, moodBefore, onClose }) => {
  const [moodAfter, setMoodAfter] = useState<MoodId | null>(null);
  const [helped, setHelped] = useState<Helped | null>(null);

  useEffect(() => {
    setMoodAfter(null);
    setHelped(null);
  }, [sessionId]);

  useEffect(() => {
    if (!sessionId) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sessionId, onClose]);

  if (!sessionId) return null;

  const pickMood = (mood: MoodId) => {
    setMoodAfter(mood);
    void updateSessionMood(sessionId, { moodAfter: mood });
  };

  const pickHelped = (value: Helped) => {
    if (value === helped) return;
    setHelped(value);
    void updateSessionMood(sessionId, { helped: value });
  };

  const better = book && moodBefore && moodAfter && feltBetter(moodBefore, moodAfter) && helped !== -1;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="mood-after-title"
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-4 bg-black/40 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-5 space-y-4 text-[var(--color-ink)] shadow-[0_16px_32px_rgba(0,0,0,0.12)]"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-mono uppercase tracking-wider text-[#2F6B4F] flex items-center gap-1">
              <Check className="w-3 h-3" /> Session saved
            </p>
            <h3 id="mood-after-title" className="font-serif text-lg font-bold mt-0.5">
              How do you feel now?
            </h3>
            {book && <p className="text-xs text-[var(--color-muted)] truncate max-w-[280px]">After {book.title}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-[var(--color-muted)] hover:text-[var(--color-ink)] cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>

        <MoodPicker label="Tap one" value={moodAfter} onChange={pickMood} onSkip={onClose} />

        <div className="space-y-1.5">
          <label
            htmlFor="mood-helped"
            className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-[var(--color-muted)]"
          >
            <span>Did this session help? (optional)</span>
            <span className="font-mono normal-case tracking-normal text-[var(--color-ink)]">
              {helped === null ? '—' : helpedLabel(helped)}
            </span>
          </label>
          <input
            id="mood-helped"
            type="range"
            min={-1}
            max={1}
            step={1}
            value={helped ?? 0}
            onChange={(e) => pickHelped(Number(e.target.value) as Helped)}
            onClick={(e) => pickHelped(Number((e.target as HTMLInputElement).value) as Helped)}
            aria-valuetext={helped === null ? 'Not answered' : helpedLabel(helped)}
            className={`w-full accent-[#2F6B4F] cursor-pointer ${helped === null ? 'opacity-50' : ''}`}
          />
          <div className="flex justify-between text-[10px] text-[var(--color-muted)] font-mono">
            <span>Worse</span>
            <span>Same</span>
            <span>Better</span>
          </div>
        </div>

        {better && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[#2F6B4F]/10 p-3">
            <p className="text-sm">
              You went from <strong>{getMood(moodBefore).label.toLowerCase()}</strong> to <strong>{getMood(moodAfter).label.toLowerCase()}</strong>.
            </p>
            <Button
              size="sm"
              onClick={() => {
                onClose();
                openShare({ kind: 'change', book: toShareBook(book), before: moodBefore, after: moodAfter });
              }}
              icon={<Share className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />}
              className="!bg-[#B8472C] !text-[#FFFDF8]"
            >
              Share this change
            </Button>
          </div>
        )}

        <div className="flex items-center justify-between pt-2 border-t border-[var(--color-line)]">
          <p className="text-[11px] text-[var(--color-muted)]">Private to you. Turn off in Settings.</p>
          <Button variant={moodAfter || helped !== null ? 'primary' : 'ghost'} size="sm" onClick={onClose}>
            {moodAfter || helped !== null ? 'Done' : 'Skip'}
          </Button>
        </div>
      </div>
    </div>
  );
};
