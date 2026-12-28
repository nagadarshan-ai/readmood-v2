import React, { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { loadReminder, reminderSupport, ReminderState, saveTarget, turnOffReminder, turnOnReminder } from '../api/reminders';
import { MAX_TARGET_MINUTES, MIN_TARGET_MINUTES } from '../../shared/reminders.ts';
import { Button } from './Button';
import { CalendarReminder } from './CalendarReminder';
import { NumberField } from './NumberField';

/** Daily reading target in minutes, the evening notification for days it isn't met, and reading time in the reader's calendar. */
export const ReminderCard: React.FC = () => {
  const [state, setState] = useState<ReminderState | null>(null);
  const [minutes, setMinutes] = useState(0);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const support = reminderSupport();

  useEffect(() => {
    loadReminder().then(
      (s) => {
        setState(s);
        setMinutes(s.minutes);
      },
      () => setMessage({ ok: false, text: 'Your reminder settings couldn’t be loaded. Please reload the page.' })
    );
  }, []);

  const save = async (work: () => Promise<void>, next: Partial<ReminderState>, done: string) => {
    setSaving(true);
    setMessage(null);
    try {
      await work();
      setState((prev) => prev && { ...prev, ...next });
      setMessage({ ok: true, text: done });
    } catch (err) {
      setMessage({ ok: false, text: (err as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const toggle = () => {
    if (!state) return;
    if (state.on) void save(turnOffReminder, { on: false }, 'Reminders are off on this device.');
    else
      void save(
        () => turnOnReminder(minutes, state.publicKey),
        { on: true, minutes },
        'Reminders are on. We’ve just sent a first notification to this device.'
      );
  };

  return (
    <section
      aria-labelledby="reminder-title"
      className="rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-6 space-y-4"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-[8px] bg-[#D9593D]/10 text-[#B8472C] flex items-center justify-center shrink-0">
            <Bell className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
          </div>
          <div>
            <h4 id="reminder-title" className="font-serif text-base font-bold text-[var(--color-ink)]">
              Daily reading reminder
            </h4>
            <p className="text-xs text-[var(--color-muted)] leading-relaxed">
              One notification around 8 pm India time, only on days you haven’t reached your target.
            </p>
          </div>
        </div>
        {support === 'ok' && (
          <button
            type="button"
            role="switch"
            aria-checked={Boolean(state?.on)}
            aria-label="Daily reading reminder"
            disabled={!state || saving}
            onClick={toggle}
            className={`relative shrink-0 w-11 h-6 rounded-full transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)] focus-visible:ring-offset-2 ${
              state?.on ? 'bg-[#2F6B4F]' : 'bg-[var(--color-line)]'
            }`}
          >
            <span
              className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${state?.on ? 'translate-x-5' : ''}`}
            />
          </button>
        )}
      </div>

      {support !== 'ok' && (
        <p className="text-xs text-[var(--color-ink)] leading-relaxed">
          {support === 'add-to-home-screen'
            ? 'On an iPhone or iPad, first add ReadMood to your Home Screen: open it in Safari, tap Share, then “Add to Home Screen”. Open ReadMood from there and turn the reminder on.'
            : 'This browser can’t show notifications. Try Chrome, Edge, Firefox or Safari.'}
        </p>
      )}

      {state && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-[var(--color-ink)]">
          <label htmlFor="target-minutes">My target is</label>
          <div className="w-20">
            <NumberField
              id="target-minutes"
              min={MIN_TARGET_MINUTES}
              max={MAX_TARGET_MINUTES}
              step={5}
              value={minutes}
              onChange={setMinutes}
              limitMessage={`Up to ${MAX_TARGET_MINUTES}`}
              className="w-full px-3 py-2 text-sm text-center rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)] focus:outline-none focus:ring-2 focus:ring-[var(--color-ink)]"
            />
          </div>
          <span>minutes a day</span>
          {minutes !== state.minutes && (
            <Button
              size="sm"
              variant="secondary"
              isLoading={saving}
              disabled={minutes < MIN_TARGET_MINUTES}
              onClick={() => save(() => saveTarget(minutes), { minutes }, 'Target saved.')}
            >
              Save
            </Button>
          )}
        </div>
      )}

      <p role="status" className={`text-xs leading-relaxed empty:hidden ${message?.ok ? 'text-[#2F6B4F]' : 'text-[#B8472C]'}`}>
        {message?.text}
      </p>

      {state && (
        <CalendarReminder
          calendar={state.calendar}
          minutes={minutes}
          onSaved={(calendar, target) => setState((prev) => prev && { ...prev, calendar, minutes: target })}
        />
      )}
    </section>
  );
};
