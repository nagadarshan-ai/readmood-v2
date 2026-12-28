/** The daily reading event that ReadMood puts in a reader's Google Calendar (src/api/googleCalendar.ts). */

export const READING_CALENDAR = 'ReadMood reading time';
/** Google allows only a-v and 0-9. Unique within ReadMood's own calendar, which holds just this event. */
export const READING_EVENT_ID = 'readmoodreadingtime';

const two = (n: number) => String(n).padStart(2, '0');
const localDateTime = (d: Date) =>
  `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}:00`;

/** `time` is HH:MM on the reader's clock. The first event is today, or tomorrow once that time has passed. */
export function readingEvent(time: string, minutes: number, timeZone: string, link: string, now = new Date()) {
  const [hours, mins] = time.split(':').map(Number);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hours, mins);
  if (start <= now) start.setDate(start.getDate() + 1);
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate(), hours, mins + minutes);
  return {
    summary: 'Time to read',
    description: `Your ${minutes} minutes of reading today. Log them in ReadMood: ${link}`,
    start: { dateTime: localDateTime(start), timeZone },
    end: { dateTime: localDateTime(end), timeZone },
    recurrence: ['RRULE:FREQ=DAILY'],
    reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 0 }] },
    /** Reading time shouldn't make the reader look busy to others. */
    transparency: 'transparent',
    status: 'confirmed',
  };
}
