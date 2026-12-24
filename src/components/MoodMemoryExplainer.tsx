import React from 'react';
import { ShieldCheck } from 'lucide-react';

/** "How Mood Memory works" — shared by the Insights card and Settings. */
export const MoodMemoryExplainer: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div
    className={`rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)] p-4 space-y-2 text-xs text-[var(--color-ink)]/90 leading-relaxed ${className}`}
  >
    <p className="font-semibold text-[var(--color-ink)] flex items-center gap-1.5">
      <ShieldCheck className="w-3.5 h-3.5 text-[#2F6B4F]" /> How Mood Memory works
    </p>
    <ul className="list-disc pl-4 space-y-1">
      <li>When you log a reading session, you can tap how you feel before and after. Every question is optional.</li>
      <li>
        ReadMood compares your before and after moods by book language, length, genre and fiction/nonfiction, and
        shows a pattern only after at least 3 sessions.
      </li>
      <li>
        When you search Discover, those patterns can nudge books up the list and show up under “Why this matches you”.
      </li>
      <li>
        Your mood data is private to your account. It isn't shared with anyone or used in public or combined stats.
      </li>
      <li>
        You can turn the prompts off or delete all your mood data at any time in Settings. Your sessions and pages stay.
      </li>
    </ul>
    <p className="text-[11px] text-[var(--color-muted)]">
      These are reading patterns, not advice. If you're struggling, please reach out to someone you trust or a
      professional.
    </p>
  </div>
);
