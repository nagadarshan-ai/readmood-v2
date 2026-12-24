import React, { useEffect, useState } from 'react';
import { MOODS, MoodId, getMood, isMoodId } from '../../shared/moodMemory/moods.ts';
import { getDiscoverPrefillMood, getMoodPromptsEnabled, getMoodPromptsEnabledLocal } from '../api/moodMemory';
import type { MoodSource } from '../../shared/moodMemory/moods.ts';

interface MoodPickerProps {
  /** Question shown above the row, e.g. "How are you feeling?" */
  label: string;
  value: MoodId | null;
  onChange: (mood: MoodId) => void;
  onSkip?: () => void;
  /** Small note under the label, e.g. "Pre-filled from your Discover search". */
  hint?: string;
  skipLabel?: string;
  disabled?: boolean;
}

/** One-tap row of the 8 Mood Memory moods, with a Skip option. */
export const MoodPicker: React.FC<MoodPickerProps> = ({
  label,
  value,
  onChange,
  onSkip,
  hint,
  skipLabel = 'Skip',
  disabled = false,
}) => {
  const groupId = React.useId();
  return (
    <div className="space-y-2" role="radiogroup" aria-labelledby={`${groupId}-label`}>
      <div className="flex items-baseline justify-between gap-2">
        <span
          id={`${groupId}-label`}
          className="text-xs font-semibold uppercase tracking-wider text-[var(--color-muted)]"
        >
          {label}
        </span>
        {onSkip && (
          <button
            type="button"
            onClick={onSkip}
            disabled={disabled}
            className="text-[11px] text-[var(--color-muted)] hover:text-[var(--color-ink)] hover:underline cursor-pointer disabled:opacity-40"
          >
            {skipLabel}
          </button>
        )}
      </div>
      {hint && <p className="text-[11px] text-[var(--color-muted)] -mt-1">{hint}</p>}
      <div className="grid grid-cols-4 gap-1.5">
        {MOODS.map((m) => {
          const selected = value === m.id;
          return (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              onClick={() => onChange(m.id)}
              className={`flex flex-col items-center justify-center gap-0.5 py-2 px-1 rounded-[10px] border text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)] ${
                selected
                  ? 'bg-[var(--color-ink)] text-[var(--color-paper)] border-[var(--color-ink)]'
                  : 'bg-[var(--color-paper)] text-[var(--color-ink)] border-[var(--color-line)] hover:border-[var(--color-ink)]/40'
              }`}
            >
              <span className="text-lg leading-none" aria-hidden="true">
                {m.emoji}
              </span>
              <span>{m.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

/** Small "😣 → 😌" pair for session history. Renders nothing without a before or after mood. */
export const MoodPair: React.FC<{ before?: unknown; after?: unknown; className?: string }> = ({
  before,
  after,
  className = '',
}) => {
  const b = isMoodId(before) ? getMood(before) : null;
  const a = isMoodId(after) ? getMood(after) : null;
  if (!b && !a) return null;
  const title = `Mood: ${b ? b.label : 'not noted'} → ${a ? a.label : 'not noted'}`;
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--color-paper)] border border-[var(--color-line)] text-xs ${className}`}
      title={title}
      aria-label={title}
    >
      <span aria-hidden="true">{b ? b.emoji : '·'}</span>
      <span aria-hidden="true" className="text-[var(--color-muted)] text-[10px]">
        →
      </span>
      <span aria-hidden="true">{a ? a.emoji : '·'}</span>
    </span>
  );
};

/** Whether mood prompts are on (Settings → Mood Memory). Starts from the local value, then syncs. */
export function useMoodPromptsEnabled(): boolean {
  const [enabled, setEnabled] = useState<boolean>(() => getMoodPromptsEnabledLocal());
  useEffect(() => {
    let alive = true;
    getMoodPromptsEnabled().then((v) => alive && setEnabled(v));
    const onUpdate = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.type === 'mood-settings' && typeof detail.promptsEnabled === 'boolean') {
        setEnabled(detail.promptsEnabled);
      }
    };
    window.addEventListener('readmood:data-updated', onUpdate);
    return () => {
      alive = false;
      window.removeEventListener('readmood:data-updated', onUpdate);
    };
  }, []);
  return enabled;
}

export interface BeforeMoodState {
  promptsEnabled: boolean;
  moodBefore: MoodId | null;
  prefilledMood: MoodId | null;
  skipped: boolean;
  setMoodBefore: (mood: MoodId) => void;
  skip: () => void;
  /** What to save with the session (undefined when skipped / off / not chosen). */
  toInput: () => { moodBefore: MoodId; moodSource: MoodSource } | undefined;
}

/**
 * Before-mood state for a "log session" form. Resets whenever `open` becomes
 * true and pre-fills from a Discover search in the last 3 hours.
 */
export function useBeforeMood(open: boolean): BeforeMoodState {
  const promptsEnabled = useMoodPromptsEnabled();
  const [moodBefore, setMoodBefore] = useState<MoodId | null>(null);
  const [prefilledMood, setPrefilledMood] = useState<MoodId | null>(null);
  const [skipped, setSkipped] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMoodBefore(null);
    setPrefilledMood(null);
    setSkipped(false);
    if (!promptsEnabled) return;
    let alive = true;
    getDiscoverPrefillMood()
      .then((mood) => {
        if (alive && mood) {
          setPrefilledMood(mood);
          setMoodBefore((current) => current ?? mood);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open, promptsEnabled]);

  return {
    promptsEnabled,
    moodBefore,
    prefilledMood,
    skipped,
    setMoodBefore,
    skip: () => {
      setSkipped(true);
      setMoodBefore(null);
    },
    toInput: () =>
      promptsEnabled && !skipped && moodBefore
        ? { moodBefore, moodSource: moodBefore === prefilledMood ? 'discover' : 'manual' }
        : undefined,
  };
}

/** The "How are you feeling?" block for a log-session form. */
export const BeforeMoodField: React.FC<{ state: BeforeMoodState }> = ({ state }) => {
  if (!state.promptsEnabled || state.skipped) return null;
  return (
    <MoodPicker
      label="How are you feeling?"
      value={state.moodBefore}
      onChange={state.setMoodBefore}
      onSkip={state.skip}
      hint={
        state.prefilledMood && state.moodBefore === state.prefilledMood
          ? 'Pre-filled from your recent Discover search. Tap to change.'
          : undefined
      }
    />
  );
};
