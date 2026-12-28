import React, { useEffect, useState } from 'react';
import { Check, ChevronRight, Mic, X } from 'lucide-react';
import { Helped, MoodId } from '../../shared/moodMemory/moods.ts';
import { updateSessionMood } from '../api/moodMemory';
import { MoodPicker } from './MoodPicker';
import { Button } from './Button';

interface MoodAfterPromptProps {
  /** The session that was just saved; null hides the prompt. */
  sessionId: string | null;
  bookTitle?: string;
  onClose: () => void;
  /** Opens "Tell me what you read" for this session. */
  onTellRecap: () => void;
}

const helpedLabel = (h: Helped) => (h < 0 ? 'Worse' : h > 0 ? 'Better' : 'Same');

/**
 * Shown after a session is saved. The session is already stored, so every
 * choice here is optional and saved in the background — nothing blocks.
 */
export const MoodAfterPrompt: React.FC<MoodAfterPromptProps> = ({ sessionId, bookTitle, onClose, onTellRecap }) => {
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
            {bookTitle && <p className="text-xs text-[var(--color-muted)] truncate max-w-[280px]">After {bookTitle}</p>}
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

        <button
          type="button"
          onClick={onTellRecap}
          className="w-full flex items-center gap-3 p-3 text-left rounded-[10px] bg-[var(--color-ink)] text-[var(--color-paper)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)] focus-visible:ring-offset-2"
        >
          <Mic className="w-5 h-5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
          <span className="flex-1 min-w-0">
            <span className="block text-sm font-semibold">Tell me what you read</span>
            <span className="block text-xs opacity-80">Three short questions, so it stays with you.</span>
          </span>
          <ChevronRight className="w-4 h-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
        </button>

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
