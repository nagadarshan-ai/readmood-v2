import { describe, expect, it } from 'vitest';
import { reminderFor, streakEnding } from './reminders.ts';
import { addDays } from './analytics/events.ts';

const TODAY = '2026-12-28';
const on = (daysAgo: number, durationMinutes = 20) => ({ date: addDays(TODAY, -daysAgo), durationMinutes });

describe('streakEnding', () => {
  it('counts days in a row, once each, and stops at a gap', () => {
    expect(streakEnding(TODAY, [on(0), on(0), on(1), on(2), on(4)])).toBe(3);
    expect(streakEnding(TODAY, [on(1)])).toBe(0);
  });
});

describe('reminderFor', () => {
  it('says nothing once the target is met, over any number of sessions', () => {
    expect(reminderFor([on(0, 15)], 15, TODAY)).toBeNull();
    expect(reminderFor([on(0, 10), on(0, 5)], 15, TODAY)).toBeNull();
  });
  it('says how much is left after a short read', () => {
    expect(reminderFor([on(0, 10)], 15, TODAY)).toEqual({ title: '5 minutes to go today', body: 'You’ve logged 10 of your 15 minutes.' });
    expect(reminderFor([on(0, 14)], 15, TODAY)?.title).toBe('1 minute to go today');
  });
  it('names a streak at risk', () => {
    expect(reminderFor([on(1), on(2), on(3)], 15, TODAY)?.title).toBe('Keep your 3-day streak');
    const long = Array.from({ length: 90 }, (_, i) => on(i + 1));
    expect(reminderFor(long, 15, TODAY)?.title).toBe('Keep your long streak going');
  });
  it('is a plain nudge without a streak, and ignores an absurd saved time', () => {
    const plain = { title: 'Time for a little reading?', body: 'You haven’t logged any reading today. Your target is 15 minutes.' };
    expect(reminderFor([], 15, TODAY)).toEqual(plain);
    expect(reminderFor([on(1), on(3)], 15, TODAY)).toEqual(plain);
    expect(reminderFor([on(0, 7e26)], 15, TODAY)?.body).toBe('You’ve logged 0 of your 15 minutes.');
  });
});
