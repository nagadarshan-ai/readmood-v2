import React, { useEffect, useState } from 'react';
import { CalendarPlus } from 'lucide-react';
import { CalendarTime, saveCalendar } from '../api/reminders';
import { prepareGoogle, putReadingTime, removeReadingTime } from '../api/googleCalendar';
import { MIN_TARGET_MINUTES } from '../../shared/reminders.ts';
import { READING_CALENDAR } from '../utils/readingEvent';
import { Button } from './Button';

interface CalendarReminderProps {
  /** What is in the reader's calendar now. */
  calendar: CalendarTime | null;
  /** The daily target on screen: how long the event lasts. */
  minutes: number;
  onSaved: (calendar: CalendarTime | null, minutes: number) => void;
}

const DEFAULT_TIME = '21:00';
const clock = (time: string) =>
  new Date(`2000-01-01T${time}`).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** Daily reading time in the reader's own Google Calendar, which sends the notification. */
export const CalendarReminder: React.FC<CalendarReminderProps> = ({ calendar, minutes, onSaved }) => {
  const [open, setOpen] = useState(Boolean(calendar));
  const [time, setTime] = useState(calendar?.time ?? DEFAULT_TIME);
  const [busy, setBusy] = useState<'put' | 'remove' | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (open) prepareGoogle().catch(() => {}); // the tap tries again and says what went wrong
  }, [open]);

  const run = async (what: 'put' | 'remove', work: () => Promise<string>) => {
    setBusy(what);
    setMessage(null);
    try {
      setMessage({ ok: true, text: await work() });
    } catch (err) {
      setMessage({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const put = () =>
    run('put', async () => {
      await putReadingTime(calendar?.id ?? null, time, minutes, async (id) => {
        const next = { id, time, minutes };
        await saveCalendar(next, minutes);
        onSaved(next, minutes);
      });
      return `Done. Google Calendar will notify you every day at ${clock(time)}.`;
    });

  const remove = (id: string) =>
    run('remove', async () => {
      const found = await removeReadingTime(id);
      await saveCalendar(null);
      onSaved(null, minutes);
      setOpen(false);
      return found
        ? 'Removed from your Google Calendar.'
        : `It wasn’t in that Google account. If you added it with another one, delete the “${READING_CALENDAR}” calendar there.`;
    });

  const changed = !calendar || calendar.time !== time || calendar.minutes !== minutes;

  return (
    <div className="border-t border-[var(--color-line)] pt-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-56">
          <h5 className="text-sm font-semibold text-[var(--color-ink)]">Reading time in Google Calendar</h5>
          <p className="text-xs text-[var(--color-muted)] leading-relaxed">
            {calendar
              ? `Every day at ${clock(calendar.time)}, for ${calendar.minutes} minutes.`
              : 'Pick a time, and Google Calendar notifies you every day when it starts.'}
          </p>
        </div>
        {!open && (
          <Button size="sm" variant="secondary" icon={<CalendarPlus className="w-3.5 h-3.5" />} onClick={() => setOpen(true)}>
            Add to calendar
          </Button>
        )}
      </div>

      {open && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm text-[var(--color-ink)]">
            <label htmlFor="calendar-time">Every day at</label>
            <input
              id="calendar-time"
              type="time"
              required
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="px-3 py-2 text-sm rounded-[10px] bg-[var(--color-paper)] border border-[var(--color-line)] focus:outline-none focus:ring-2 focus:ring-[var(--color-ink)]"
            />
            <span>for {minutes} minutes</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {changed && (
              <Button size="sm" isLoading={busy === 'put'} disabled={Boolean(busy) || !time || minutes < MIN_TARGET_MINUTES} onClick={put}>
                {calendar ? 'Update calendar' : 'Allow and add'}
              </Button>
            )}
            {calendar ? (
              <Button size="sm" variant="secondary" isLoading={busy === 'remove'} disabled={Boolean(busy)} onClick={() => remove(calendar.id)}>
                Remove from calendar
              </Button>
            ) : (
              <Button size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => setOpen(false)}>
                Cancel
              </Button>
            )}
          </div>
          <p className="text-[11px] text-[var(--color-muted)] leading-relaxed">
            Google will ask your permission. ReadMood gets a calendar of its own and can’t see your other events.
          </p>
        </>
      )}

      <p role="status" className={`text-xs leading-relaxed empty:hidden ${message?.ok ? 'text-[#2F6B4F]' : 'text-[#B8472C]'}`}>
        {message?.text}
      </p>
    </div>
  );
};
