import { describe, expect, it } from 'vitest';
import { READING_EVENT_ID, readingEvent } from './readingEvent';

const at = (time: string, minutes: number, now: Date) => {
  const { start, end } = readingEvent(time, minutes, 'Asia/Kolkata', 'https://readmood.test', now);
  return [start.dateTime, end.dateTime];
};

describe('readingEvent', () => {
  it('starts today, or tomorrow once the time has passed', () => {
    expect(at('21:00', 20, new Date(2026, 11, 28, 20, 0))).toEqual(['2026-12-28T21:00:00', '2026-12-28T21:20:00']);
    expect(at('21:00', 20, new Date(2026, 11, 31, 21, 0))).toEqual(['2027-01-01T21:00:00', '2027-01-01T21:20:00']);
  });

  it('can run past midnight', () => {
    expect(at('23:50', 30, new Date(2026, 11, 31, 9, 0))).toEqual(['2026-12-31T23:50:00', '2027-01-01T00:20:00']);
  });

  it('repeats daily in the reader’s time zone and notifies when it starts', () => {
    expect(readingEvent('07:05', 15, 'Asia/Kolkata', 'https://readmood.test')).toMatchObject({
      start: { timeZone: 'Asia/Kolkata' },
      recurrence: ['RRULE:FREQ=DAILY'],
      reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 0 }] },
    });
  });

  it('has an id Google accepts', () => expect(READING_EVENT_ID).toMatch(/^[a-v0-9]{5,1024}$/));
});
