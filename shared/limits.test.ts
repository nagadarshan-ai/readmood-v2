import { describe, expect, it } from 'vitest';
import {
  addBookMinutes,
  clampInt,
  clipNotes,
  clipText,
  countedBookMinutes,
  countedMinutes,
  countedPages,
  MAX_BOOK_MINUTES,
  minutesLeftOn,
  NOTES_MAX,
  sessionDate,
} from './limits.ts';

const ABSURD = 7.6464447676767644e26;

describe('values being saved', () => {
  it('clampInt keeps whole numbers in range and survives non-numbers', () => {
    expect(clampInt(ABSURD, 0, 720)).toBe(720);
    expect(clampInt(Infinity, 0, 720)).toBe(720);
    expect(clampInt(-3, 0, 720)).toBe(0);
    expect(clampInt(12.4, 0, 720)).toBe(12);
    expect(clampInt('45', 0, 720)).toBe(45);
    expect(clampInt(NaN, 1, 5000, 250)).toBe(250);
    expect(clampInt(undefined, 1, 5000, 250)).toBe(250);
    expect(clampInt('', 1, 5000, 250)).toBe(250);
  });

  it('clipText trims, cuts, and never leaves half an emoji', () => {
    expect(clipText('  hello  ', 10)).toBe('hello');
    expect(clipText('abc😀', 4)).toBe('abc');
  });

  it('clipNotes keeps notes that were already longer than the limit', () => {
    const old = 'x'.repeat(NOTES_MAX + 500);
    expect(clipNotes(old, old)).toBe(old);
    expect(clipNotes(`${old}more`, old)).toHaveLength(old.length);
    expect(clipNotes('y'.repeat(NOTES_MAX + 1))).toHaveLength(NOTES_MAX);
  });

  it('sessionDate falls back to today for future, ancient and malformed dates', () => {
    const today = '2026-12-26';
    expect(sessionDate('2026-12-01', today)).toBe('2026-12-01');
    for (const bad of ['2026-12-27', '0001-01-01', '275760-01-01', 'soon', '', undefined]) expect(sessionDate(bad, today)).toBe(today);
  });

  it('addBookMinutes caps the total and leaves an absurd stored total untouched', () => {
    expect(addBookMinutes(30, 20)).toBe(50);
    expect(addBookMinutes(undefined, 20)).toBe(20);
    expect(addBookMinutes(MAX_BOOK_MINUTES - 5, 20)).toBe(MAX_BOOK_MINUTES);
    expect(addBookMinutes(ABSURD, 20)).toBe(ABSURD);
  });
});

describe('a day', () => {
  it('has room for 24 hours, and impossible sessions take none of it', () => {
    const on = (date: string, durationMinutes: number) => ({ date, durationMinutes });
    expect(minutesLeftOn('2026-12-26', [on('2026-12-26', 720), on('2026-12-26', 700), on('2026-12-25', 60)])).toBe(20);
    expect(minutesLeftOn('2026-12-26', [on('2026-12-26', 1000), on('2026-12-26', 1000)])).toBe(0);
    expect(minutesLeftOn('2026-12-26', [on('2026-12-26', ABSURD)])).toBe(1440);
  });
});

describe('totals over numbers saved before the limits', () => {
  it('leaves impossible sessions out', () => {
    expect(countedMinutes({ durationMinutes: ABSURD })).toBe(0);
    expect(countedMinutes({ durationMinutes: 900 })).toBe(900);
    expect(countedMinutes({})).toBe(0);
    expect(countedPages({ pagesRead: ABSURD })).toBe(0);
    expect(countedPages({ pagesRead: 40 })).toBe(40);
  });

  it('recounts a book from its good sessions when its stored total is spoiled', () => {
    const s = (bookId: string, durationMinutes: number) => ({ bookId, durationMinutes });
    expect(countedBookMinutes({ bookId: 'a', minutesRead: 90 }, [s('a', 30)])).toBe(90); // e.g. a deleted session
    expect(countedBookMinutes({ bookId: 'a', minutesRead: ABSURD }, [s('a', ABSURD), s('a', 30), s('b', 60)])).toBe(30);
    // 50,000 is under the book cap, but one of its sessions shows it is wrong.
    expect(countedBookMinutes({ bookId: 'a', minutesRead: 50_030 }, [s('a', 50_000), s('a', 30)])).toBe(30);
    // The bad session was deleted; the stored total still holds it.
    expect(countedBookMinutes({ bookId: 'a', minutesRead: ABSURD }, [s('a', 30)])).toBe(30);
  });
});
