import { describe, expect, it } from 'vitest';
import type { ReadingSession, ShelfItem } from '../api/types';
import { isReadAgain, pageReached } from './readingLog';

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
