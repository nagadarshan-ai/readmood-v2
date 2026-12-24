import React, { useState } from 'react';
import { Brain, Trash2 } from 'lucide-react';
import { Button } from './Button';
import { MoodMemoryExplainer } from './MoodMemoryExplainer';
import { useMoodPromptsEnabled } from './MoodPicker';
import { deleteAllMoodData, setMoodPromptsEnabled } from '../api/moodMemory';

/** Settings → Mood Memory: prompts on/off, explainer, delete all mood data. */
export const MoodMemorySettingsCard: React.FC = () => {
  const enabled = useMoodPromptsEnabled();
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const toggle = async () => {
    setSaving(true);
    setMessage(null);
    try {
      await setMoodPromptsEnabled(!enabled);
    } catch {
      setMessage({ kind: 'error', text: 'Could not save this setting. Please try again.' });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (
      !window.confirm(
        'Delete all your mood data? This removes before/after moods from every session, your Mood Memory insights and your recent Discover moods. Your sessions and pages stay. This cannot be undone.'
      )
    )
      return;
    setDeleting(true);
    setMessage(null);
    try {
      await deleteAllMoodData();
      setMessage({ kind: 'ok', text: 'All your mood data has been deleted.' });
    } catch (err) {
      console.warn('Delete mood data failed:', err);
      setMessage({ kind: 'error', text: 'Some mood data could not be deleted. Please try again.' });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-6 space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-[8px] bg-[#3B5BDB]/10 text-[#3B5BDB] flex items-center justify-center shrink-0">
            <Brain className="w-4 h-4" strokeWidth={1.75} />
          </div>
          <div>
            <h4 className="font-serif text-base font-bold text-[var(--color-ink)]">Mood Memory</h4>
            <p className="text-xs text-[var(--color-muted)]">
              Ask how I feel before and after reading sessions, and learn what lifts my mood.
            </p>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="Mood prompts"
          disabled={saving}
          onClick={toggle}
          className={`relative shrink-0 w-11 h-6 rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
            enabled ? 'bg-[#2F6B4F]' : 'bg-[var(--color-line)]'
          }`}
        >
          <span
            className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
              enabled ? 'translate-x-5' : ''
            }`}
          />
        </button>
      </div>

      <MoodMemoryExplainer />

      {message && (
        <p
          role="status"
          className={`text-xs ${message.kind === 'ok' ? 'text-[#2F6B4F]' : 'text-[#D9593D]'}`}
        >
          {message.text}
        </p>
      )}

      <div className="flex items-center justify-between gap-3 pt-3 border-t border-[var(--color-line)]">
        <p className="text-[11px] text-[var(--color-muted)]">Removes moods only. Sessions, pages and shelves stay.</p>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={handleDelete}
          isLoading={deleting}
          icon={<Trash2 className="w-3.5 h-3.5" />}
        >
          Delete all my mood data
        </Button>
      </div>
    </div>
  );
};
