import { describe, expect, it } from 'vitest';
import type { ShelfItem } from '../api/types';
import { bookToResume, NEVER, snoozeUntil, timeAgo } from './unfinished';

const NOW = Date.parse('2026-12-28T12:00:00Z');
const item = (bookId: string, extra: Partial<ShelfItem> = {}): ShelfItem => ({
  id: bookId, bookId, shelf: 'currently_reading', pagesRead: 40, totalPages: 100, minutesRead: 30, lastUpdated: '',
  startedAt: '2026-12-01', updatedAt: '2026-12-10T10:00:00Z', ...extra,
});
const pick = (shelf: ShelfItem[], sessions: { bookId: string; date: string }[] = []) => bookToResume(shelf, sessions, NOW)?.item.bookId;

describe('bookToResume', () => {
  it('picks a book left for a week, and says when it was last read', () => {
    expect(bookToResume([item('a')], [{ bookId: 'a', date: '2026-12-10' }], NOW)?.daysAgo).toBe(18);
  });
  it('leaves out books read or changed this week, and other shelves', () => {
    expect(pick([item('a')], [{ bookId: 'a', date: '2026-12-25' }])).toBeUndefined();
    expect(pick([item('a', { updatedAt: '2026-12-27T10:00:00Z' })])).toBeUndefined();
    expect(pick([item('a', { shelf: 'finished' }), item('b', { shelf: 'want_to_read' })])).toBeUndefined();
  });
  it('picks the book left most recently', () => {
    expect(pick([item('old'), item('recent')], [{ bookId: 'recent', date: '2026-12-15' }])).toBe('recent');
  });
  it('shows nothing until a "Not now" is over, then asks about another book first', () => {
    expect(pick([item('a', { remindFrom: snoozeUntil(NOW) }), item('b')])).toBeUndefined();
    expect(pick([item('a', { remindFrom: '2026-12-28', startedAt: '2026-12-09' }), item('b')])).toBe('b');
    expect(pick([item('a', { remindFrom: '2026-12-28' })])).toBe('a');
  });
  it('never brings back a book the reader turned off, and still allows others', () => {
    expect(pick([item('a', { remindFrom: NEVER })])).toBeUndefined();
    expect(pick([item('a', { remindFrom: NEVER }), item('b')])).toBe('b');
  });
  it('copes with a book without dates', () => {
    expect(pick([item('a', { startedAt: '', updatedAt: undefined })])).toBeUndefined();
  });
});

it('timeAgo', () => {
  expect([7, 13, 14, 59, 60, 364, 400].map(timeAgo)).toEqual([
    '7 days ago', '13 days ago', '2 weeks ago', '8 weeks ago', '2 months ago', '12 months ago', 'over a year ago',
  ]);
});
