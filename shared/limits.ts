/**
 * How much each field accepts, in one place: the forms, the code that saves, the
 * totals and the tests all read these. The session, shelf, custom book and plan
 * limits are repeated in firestore.rules, so change both together.
 * Gift fields have their own limits in shared/gifts/config.ts.
 */

// ---- Reading log
/** One reading session: 12 hours. */
export const MAX_SESSION_MINUTES = 720;
/** Pages of a book the reader adds by hand. */
export const MAX_CUSTOM_BOOK_PAGES = 5000;
/** Pages of any book, including page counts that come from Google Books and Open Library. */
export const MAX_BOOK_PAGES = 20_000;
/** Total time on one book. */
export const MAX_BOOK_MINUTES = 100_000;
/** A saved session longer than a day can only be a typing slip, so totals leave it out. */
export const MAX_COUNTED_SESSION_MINUTES = 1440;
export const MIN_SESSION_DATE = '2000-01-01';

/** Generous even for a fast reader. A book finished faster than this needs an explanation. */
export const FASTEST_PAGES_PER_MINUTE = 2;
export const MINUTES_IN_A_DAY = 1440;

// ---- Goals
export const MAX_ANNUAL_BOOKS = 365;
export const MAX_DAILY_PAGES = 500;

// ---- Text (characters)
export const NOTES_MAX = 2000;
/** What the database accepts, so longer notes from before the limit can still be saved again. */
export const STORED_NOTES_MAX = 10_000;
export const BOOK_TITLE_MAX = 200;
export const AUTHOR_MAX = 120;
export const CATEGORY_MAX = 60;
export const PROFILE_NAME_MAX = 60;
export const LOCATION_MAX = 80;
export const BIO_MAX = 200;
export const FAVORITE_BOOK_MAX = 150;
export const AVOID_TOPIC_MAX = 80;
export const SEARCH_MAX = 100;
/** The recommendations API reads this much of a mood request and ignores the rest. */
export const MOOD_REQUEST_MAX = 500;
/** Longest address the email standards allow. */
export const EMAIL_MAX = 254;
/** Firebase's own limit. Anything lower could silently cut a pasted password. */
export const PASSWORD_MAX = 4096;

/** A whole number inside min–max; `fallback` when the value is not a number at all. */
export function clampInt(value: unknown, min: number, max: number, fallback = min): number {
  const n = typeof value === 'string' && !value.trim() ? NaN : Number(value);
  if (Number.isNaN(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** Trimmed text of at most `max` characters, never ending in half an emoji. */
export function clipText(value: string, max: number): string {
  return value.trim().slice(0, max).replace(/[\uD800-\uDBFF]$/, '').trim();
}

/**
 * Notes to save. Notes written before there was a limit may be longer: they can be
 * kept or shortened, never cut just because the reader logged more progress.
 */
export function clipNotes(notes: string, previous = ''): string {
  return notes === previous ? notes : clipText(notes, Math.max(NOTES_MAX, previous.length));
}

/** The date of a session, or `today` when it is missing, malformed, in the future or before 2000. */
export function sessionDate(value: unknown, today: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) return today;
  return value > today || value < MIN_SESSION_DATE ? today : value;
}

// ---------------------------------------------------------------------------
// Reading saved numbers. Before these limits any number could be saved, so what is
// stored may be absurd. It is never changed; it is only left out of what is shown.

const within = (n: unknown, max: number): n is number => typeof n === 'number' && n >= 0 && n <= max;

/** Minutes of a saved session that count: 0 when the stored number can't be right. */
export function countedMinutes(session: { durationMinutes?: number }): number {
  return within(session.durationMinutes, MAX_COUNTED_SESSION_MINUTES) ? session.durationMinutes : 0;
}

/** Pages of a saved session that count: 0 when the stored number can't be right. */
export function countedPages(session: { pagesRead?: number }): number {
  return within(session.pagesRead, MAX_BOOK_PAGES) ? session.pagesRead : 0;
}

/** Minutes that can still be logged on a day: 24 hours, less what is already there. */
export function minutesLeftOn(date: string, sessions: { date: string; durationMinutes?: number }[]): number {
  const logged = sessions.filter((s) => s.date === date).reduce((sum, s) => sum + countedMinutes(s), 0);
  return Math.max(0, MINUTES_IN_A_DAY - logged);
}

/** What a minutes box says at its limit: the length of a session, or a day that is nearly full. */
export function minutesLimitMessage(limit: number): string {
  if (limit >= MAX_SESSION_MINUTES) return `One session can be up to ${MAX_SESSION_MINUTES} minutes (12 hours).`;
  return `A day has 24 hours, and you have already logged most of this one. You can add up to ${limit} more minutes.`;
}

/**
 * Minutes on one shelf book. The stored total is used unless it, or one of the
 * sessions added into it, can't be right; then the book's good sessions are summed.
 */
export function countedBookMinutes(
  item: { bookId: string; minutesRead?: number },
  sessions: { bookId: string; durationMinutes?: number }[]
): number {
  const own = sessions.filter((s) => s.bookId === item.bookId);
  const sound = own.every((s) => within(s.durationMinutes ?? 0, MAX_COUNTED_SESSION_MINUTES));
  if (sound && within(item.minutesRead ?? 0, MAX_BOOK_MINUTES)) return item.minutesRead ?? 0;
  return own.reduce((sum, s) => sum + countedMinutes(s), 0);
}

/** The stored total after a new session. A total that is already absurd is left as it is. */
export function addBookMinutes(current: number | undefined, added: number): number {
  const total = current ?? 0;
  return within(total, MAX_BOOK_MINUTES) ? Math.min(MAX_BOOK_MINUTES, total + added) : total;
}
