import React, { useEffect, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { getReaderId, isUsageAnalyticsOn, loadUsageAnalyticsPreference, setUsageAnalytics } from '../api/analytics';

/**
 * Settings → Usage statistics: on/off for anonymous product events, plus the
 * reader ID to quote in a support or deletion request.
 */
export const UsageAnalyticsCard: React.FC = () => {
  const [enabled, setEnabled] = useState(isUsageAnalyticsOn());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [readerId, setReaderId] = useState<string | null>(null);

  useEffect(() => {
    loadUsageAnalyticsPreference().then(setEnabled);
    getReaderId().then(setReaderId);
  }, []);

  const toggle = async () => {
    const next = !enabled;
    setSaving(true);
    setError(null);
    setEnabled(next);
    try {
      await setUsageAnalytics(next);
    } catch {
      setEnabled(!next);
      setError('Could not save this setting. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-6 space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-[8px] bg-[#2F6B4F]/10 text-[#2F6B4F] flex items-center justify-center shrink-0">
            <BarChart3 className="w-4 h-4" strokeWidth={1.75} />
          </div>
          <div>
            <h4 className="font-serif text-base font-bold text-[var(--color-ink)]">Usage statistics</h4>
            <p className="text-xs text-[var(--color-muted)]">
              Help improve ReadMood by counting how the app is used, anonymously.
            </p>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="Usage statistics"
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
      <p className="text-xs leading-relaxed text-[var(--color-muted)]">
        We count actions such as “ran a mood search” or “logged a session” without your name or email. We never
        record what you type, your notes, your moods or your gift messages, and we only ever look at totals for
        groups of 10 or more readers. Raw counts are deleted after 90 days.
      </p>
      {readerId && (
        <p className="text-xs text-[var(--color-muted)]">
          Your reader ID for support requests: <code className="font-mono text-[var(--color-ink)]">{readerId}</code>
        </p>
      )}
      {error && <p className="text-xs text-[#B8472C]">{error}</p>}
    </div>
  );
};
