import type { ReadingSession, ShelfItem } from '../api/types';
import { utcDay } from '../../shared/format.ts';

/** A book on Currently Reading counts as left after this many days without reading. */
export const QUIET_DAYS = 7;
/** "Not now" stops reminders for this many days. */
export const SNOOZE_DAYS = 7;
/** `remindFrom` of a book the reader doesn't want to be reminded about. */
export const NEVER = 'never';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The day a reminder may show again after "Not now". */
export const snoozeUntil = (now = Date.now()): string => utcDay(new Date(now + SNOOZE_DAYS * DAY_MS));

export interface UnfinishedBook {
  item: ShelfItem;
  daysAgo: number;
}

const latest = (times: (string | undefined)[]): number =>
  Math.max(...times.map((t) => Date.parse(t || '')).filter((t) => !Number.isNaN(t)));

/**
 * The one book to remind the reader about, or null. "Not now" on any book quiets them
 * all until its day comes, and then a book not asked about yet goes first. Otherwise it
 * is the book left most recently, the easiest to pick up again.
 */
export function bookToResume(
  shelf: ShelfItem[],
  sessions: Pick<ReadingSession, 'bookId' | 'date'>[],
  now = Date.now()
): UnfinishedBook | null {
  const reading = shelf.filter((i) => i.shelf === 'currently_reading' && i.remindFrom !== NEVER);
  if (reading.some((i) => i.remindFrom && i.remindFrom > utcDay(new Date(now)))) return null;

  const left = reading.flatMap((item) => {
    const read = latest([...sessions.filter((s) => s.bookId === item.bookId).map((s) => s.date), item.startedTime, item.startedAt]);
    // The shelf can arrive before its sessions, so a book changed lately is never "left".
    const changed = latest([item.updatedAt]);
    const lastRead = Number.isFinite(read) ? read : changed;
    const quietSince = Math.max(lastRead, changed);
    if (!Number.isFinite(quietSince) || now - quietSince < QUIET_DAYS * DAY_MS) return [];
    return [{ item, daysAgo: Math.floor((now - lastRead) / DAY_MS) }];
  });
  left.sort((a, b) => (a.item.remindFrom ?? '').localeCompare(b.item.remindFrom ?? '') || a.daysAgo - b.daysAgo);
  return left[0] ?? null;
}

/** "9 days ago", "3 weeks ago", "4 months ago". */
export function timeAgo(days: number): string {
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  if (days < 365) return `${Math.floor(days / 30)} months ago`;
  return 'over a year ago';
}
