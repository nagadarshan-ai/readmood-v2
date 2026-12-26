import { describe, expect, it } from 'vitest';
import type { ReadingSession, ShelfItem } from '../api/types';
import { checkFinish, countsAsFinished, isReadAgain, pageReached, pagesCounted } from './readingLog';

const item = (extra: Partial<ShelfItem> = {}): ShelfItem => ({ id: 's', bookId: 'gita', shelf: 'finished', pagesRead: 0, totalPages: 409, minutesRead: 0, lastUpdated: '', ...extra });
const session = (extra: Partial<ReadingSession> = {}): ReadingSession => ({ id: 'a', bookId: 'gita', pagesRead: 0, durationMinutes: 30, date: '2026-12-26', createdAt: '2026-12-26T10:00:00Z', ...extra });

describe('pageReached', () => {
  it('puts a finished book on its last page, even when 0 was stored', () => {
    expect(pageReached(item())).toBe(409);
    expect(pageReached(item({ shelf: 'currently_reading', pagesRead: 40 }))).toBe(40);
  });
});

describe('isReadAgain', () => {
  it('is a session without pages on a finished book', () => {
    expect(isReadAgain(session(), item(), [session()])).toBe(true);
    expect(isReadAgain(session(), item({ completedAt: '2026-12-26' }), [session()])).toBe(true);
  });
  it('is not a session with pages, on an unfinished book, or from before it was finished', () => {
    expect(isReadAgain(session({ pagesRead: 5 }), item(), [])).toBe(false);
    expect(isReadAgain(session(), item({ shelf: 'currently_reading' }), [])).toBe(false);
    expect(isReadAgain(session(), undefined, [])).toBe(false);
    expect(isReadAgain(session({ date: '2026-12-01' }), item({ completedAt: '2026-12-26' }), [])).toBe(false);
    const finishing = session({ id: 'b', pagesRead: 100, createdAt: '2026-12-26T20:00:00Z' });
    expect(isReadAgain(session(), item({ completedAt: '2026-12-26' }), [finishing, session()])).toBe(false);
  });
});

describe('checkFinish', () => {
  const noon = Date.parse('2026-12-26T12:00:00Z');
  const reading = (extra: Partial<ShelfItem> = {}) => item({ shelf: 'currently_reading', totalPages: 500, ...extra });

  it('needs a minute for every two pages', () => {
    const c = checkFinish(reading({ startedTime: '2026-12-20T08:00:00Z', minutesRead: 249 }), [], noon);
    expect(c).toMatchObject({ ok: false, neededMinutes: 250, loggedMinutes: 249, readyAt: null });
    expect(checkFinish(reading({ startedTime: '2026-12-20T08:00:00Z', minutesRead: 250 }), [], noon).ok).toBe(true);
  });
  it('does not accept more time than has passed since the book was started', () => {
    const c = checkFinish(reading({ startedTime: '2026-12-26T11:59:00Z', minutesRead: 300 }), [session({ durationMinutes: 300 })], noon);
    expect(c.ok).toBe(false);
    expect(c.readyAt?.toISOString()).toBe('2026-12-26T16:09:00.000Z');
  });
  it('a session on an earlier day moves the start back', () => {
    const sessions = [session({ durationMinutes: 300, date: '2026-12-24' })];
    expect(checkFinish(reading({ startedTime: '2026-12-26T11:59:00Z', minutesRead: 300 }), sessions, noon).ok).toBe(true);
  });
  it('ignores an absurd logged time', () => {
    expect(checkFinish(reading({ startedAt: '2026-12-01', minutesRead: 7.6e26 }), [], noon).ok).toBe(false);
  });
});

describe('books read earlier', () => {
  it('stay out of the goal and add only the pages logged here', () => {
    const earlier = item({ pagesRead: 409, pagesBeforeFinished: 40, finishedHow: 'read_earlier' });
    expect(countsAsFinished(earlier)).toBe(false);
    expect(pagesCounted(earlier)).toBe(40);
  });
  it('finished books with no answer still count', () => {
    expect(countsAsFinished(item())).toBe(true);
    expect(pagesCounted(item())).toBe(409);
  });
});
