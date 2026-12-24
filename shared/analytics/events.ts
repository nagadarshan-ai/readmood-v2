/**
 * Anonymous product events: the only data source for the admin dashboard.
 *
 * An event is { type, day, anonId, props }. anonId is an HMAC of the reader's
 * uid (server-side secret), so events can be counted per reader without saying
 * who the reader is. Props are small enums only: never email, name, IP, mood
 * text, notes, search text or gift messages. Every prop schema below is strict,
 * (eventSchemas.ts), so anything else is rejected rather than stored.
 * This file has no zod so the reader bundle can use its helpers cheaply.
 */
import { LANGUAGE_NAMES, LanguageName } from '../languages.ts';
import { MOOD_IDS } from '../moodMemory/moods.ts';
import { utcDay } from '../format.ts';

/**
 * Production default: any breakdown cell or percentage with fewer readers than this is
 * shown as "<10". Plain totals over everyone (see dashboard.ts) are exact.
 */
export const MIN_GROUP_SIZE = 10;

/**
 * The small-group threshold in force on this server. MIN_GROUP_SIZE (env) overrides
 * the default of 10, so Preview / Development can use 1 and show real numbers from
 * a couple of test accounts. Whole numbers from 1 to 100; anything else is ignored.
 * In the browser (no process.env) this is always the default: suppression happens
 * on the server, before a number leaves the API.
 */
export function minGroupSize(): number {
  const raw = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.MIN_GROUP_SIZE?.trim();
  if (!raw || !/^\d+$/.test(raw)) return MIN_GROUP_SIZE;
  const n = Number(raw);
  return n >= 1 && n <= 100 ? n : MIN_GROUP_SIZE;
}
/** A search-miss query is stored only after this many different readers typed it. */
export const MISS_MIN_READERS = 3;
/** Raw events (and the per-day digests derived from them) are deleted after this many days. */
export const RAW_RETENTION_DAYS = 90;
/** Day boundaries for reporting. ReadMood's readers are mostly in India. */
export const REPORTING_TIME_ZONE = 'Asia/Kolkata';

export const SIGNUP_SOURCES = ['gift', 'invite', 'direct', 'other'] as const;
export type SignupSource = (typeof SIGNUP_SOURCES)[number];

export const SEARCH_MOODS = [...MOOD_IDS, 'other'] as const;
export type SearchMood = (typeof SEARCH_MOODS)[number];

export type SearchLanguage = 'any' | LanguageName;
export const SEARCH_LANGUAGES: readonly SearchLanguage[] = ['any', ...LANGUAGE_NAMES];

export const MINUTE_BUCKETS = ['0', '1-15', '16-30', '31-60', '60+'] as const;
export const PAGE_BUCKETS = ['0', '1-10', '11-30', '31-60', '60+'] as const;
export const LIFTS = ['better', 'same', 'worse'] as const;
export type Lift = (typeof LIFTS)[number];
export const SHELVES = ['want_to_read', 'currently_reading', 'finished', 'other'] as const;

export const EVENT_TYPES = [
  'signup',
  'session_start',
  'mood_search',
  'results_shown',
  'fits_my_mood',
  'not_my_mood',
  'add_to_shelf',
  'reading_session_logged',
  'mood_after_logged',
  'gift_created',
  'gift_opened',
  'gift_reacted',
  'signup_from_gift',
  'search_miss',
  'onboarding_completed',
  'account_deleted',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** Types the browser may send. Gift events and signup_from_gift are logged by the server itself. */
export const CLIENT_EVENT_TYPES = [
  'signup',
  'session_start',
  'mood_search',
  'results_shown',
  'fits_my_mood',
  'not_my_mood',
  'add_to_shelf',
  'reading_session_logged',
  'mood_after_logged',
  'search_miss',
  'onboarding_completed',
  'account_deleted',
] as const satisfies readonly EventType[];
export type ClientEventType = (typeof CLIENT_EVENT_TYPES)[number];

/** Counted at most once per reader, ever (stored under a deterministic id). */
export const ONCE_PER_READER: readonly EventType[] = ['signup', 'signup_from_gift', 'onboarding_completed'];

/** Any of these in a week means the reader "got a good match" (the north star). */
export const GOOD_MATCH_TYPES: readonly EventType[] = ['fits_my_mood', 'add_to_shelf', 'reading_session_logged'];

export interface AnalyticsEvent {
  type: EventType;
  /** YYYY-MM-DD in REPORTING_TIME_ZONE. */
  day: string;
  /** HMAC(uid). null for events with no reader (e.g. a signed-out gift recipient opening a gift). */
  anonId: string | null;
  props: Record<string, string>;
  /** Set only by scripts/seed-analytics.ts so fake data can be removed again. */
  seed?: true;
}

// ---------------------------------------------------------------------------
// Buckets

export function minutesBucket(minutes: number): (typeof MINUTE_BUCKETS)[number] {
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  if (m === 0) return '0';
  if (m <= 15) return '1-15';
  if (m <= 30) return '16-30';
  if (m <= 60) return '31-60';
  return '60+';
}

export function pagesBucket(pages: number): (typeof PAGE_BUCKETS)[number] {
  const p = Math.max(0, Math.round(Number(pages) || 0));
  if (p === 0) return '0';
  if (p <= 10) return '1-10';
  if (p <= 30) return '11-30';
  if (p <= 60) return '31-60';
  return '60+';
}

export function liftFromHelped(helped: number): Lift | null {
  if (helped === 1) return 'better';
  if (helped === 0) return 'same';
  if (helped === -1) return 'worse';
  return null;
}

// ---------------------------------------------------------------------------
// Search-miss queries

/**
 * Normalises a search for the "top misses" list: lower case, letters and spaces
 * only (digits, emails, URLs and punctuation dropped), at most 6 words / 60 chars.
 * Returns null for anything that looks personal or is too short to be useful.
 */
export function normalizeMissQuery(raw: string): string | null {
  const text = (raw || '').normalize('NFKC').toLowerCase();
  if (/@|https?:|www\.|\d{3,}/.test(text)) return null;
  const words = text
    .replace(/[^\p{L}\p{M}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6);
  const out = words.join(' ').slice(0, 60).trim();
  return out.length >= 3 ? out : null;
}

// ---------------------------------------------------------------------------
// Days

/** YYYY-MM-DD for an instant in the reporting time zone. */
export function dayOf(date: Date = new Date(), timeZone = REPORTING_TIME_ZONE): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

/** Adds whole days to a YYYY-MM-DD string (calendar arithmetic, no time zone involved). */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return utcDay(d);
}

/** Inclusive list of days from `from` to `to`. */
export function dayRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** ISO week label (e.g. "2026-W45") for a YYYY-MM-DD day. */
export function isoWeek(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  const dow = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dow);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// Small-group suppression

/** A reader-based number as the admin API returns it: null + suppressed when the group is too small. */
export interface Cell {
  value: number | null;
  suppressed: boolean;
}

/**
 * `value` is shown only when `readers` (the number of distinct readers behind
 * it) is at least minGroupSize(). `value` defaults to `readers` itself.
 */
export function suppress(readers: number, value: number = readers): Cell {
  if (!Number.isFinite(readers) || readers < minGroupSize()) return { value: null, suppressed: true };
  return { value, suppressed: false };
}

/** A count of everyone (total readers, all searches, all gifts…): always shown exactly. */
export function exact(value: number): Cell {
  return { value, suppressed: false };
}

/** Nothing recorded for this day or week: shown as "—", not as a hidden small group. */
export const NO_DATA: Cell = { value: null, suppressed: false };
