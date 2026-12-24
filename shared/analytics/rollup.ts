/**
 * Daily rollup: raw events → totals. Pure functions so they can be tested with
 * seeded events and no database.
 *
 *   1. buildDigest(events of day D)   per-anonId set of short keys ("what this reader did on D").
 *                                     Kept server-side for RAW_RETENTION_DAYS so distinct-reader
 *                                     counts over 7/30/90 days stay exact. Never shown anywhere.
 *   2. computeDailyStats(...)         the stats_daily/{D} document: totals only, no anonIds.
 *   3. retentionUpdates(...)          day-1/7/30 numbers written back into earlier cohorts.
 */
import {
  AnalyticsEvent,
  addDays,
  EVENT_TYPES,
  EventType,
  GOOD_MATCH_TYPES,
  LIFTS,
  MINUTE_BUCKETS,
  PAGE_BUCKETS,
  SEARCH_LANGUAGES,
  SEARCH_MOODS,
  SIGNUP_SOURCES,
} from './events.ts';

/** anonId → keys. */
export type Digest = Record<string, string[]>;

export const WINDOWS = [1, 7, 30, 90] as const;
export type WindowSize = (typeof WINDOWS)[number];

/** Day-N retention: active on any day of [start, end] after signup. */
export const RETENTION = {
  d1: { start: 1, end: 1 },
  d7: { start: 7, end: 13 },
  d30: { start: 30, end: 36 },
} as const;
export type RetentionKey = keyof typeof RETENTION;

export interface WindowReaders {
  /** Active readers (any event). */
  act: number;
  /** North star: readers with fits_my_mood, add_to_shelf or reading_session_logged. */
  good: number;
  ses: number;
  shelf: number;
  srch: number;
  /** Readers who logged sessions on 3+ consecutive days inside the window. */
  streak3: number;
  /** Distinct readers per breakdown key: m:<mood>, l:<lang>, fm:<mood>, fl:<lang>, lift:<x>, su:<source>. */
  cells: Record<string, number>;
}

export interface Cohort {
  signups: number;
  /** Signed up, ran a mood search AND shelved a book on the signup day. */
  firstDaySuccess: number;
  /** Signed up and completed onboarding on the signup day. */
  onboarded: number;
  d1?: number;
  d7?: number;
  d30?: number;
}

export interface DailyStats {
  day: string;
  generatedAt: string;
  totalReaders: number;
  counts: Record<EventType, number>;
  searchByMood: Record<string, number>;
  searchByLang: Record<string, number>;
  feedbackByMood: Record<string, { fits: number; not: number }>;
  feedbackByLang: Record<string, { fits: number; not: number }>;
  lift: Record<string, number>;
  minutes: Record<string, number>;
  pages: Record<string, number>;
  signupsBySource: Record<string, number>;
  windows: Record<`${WindowSize}`, WindowReaders>;
  cohort: Cohort;
  /** Number of days of digests available behind the 90-day window (less right after launch). */
  coverageDays: number;
}

const zeroes = (keys: readonly string[]) => Object.fromEntries(keys.map((k) => [k, 0])) as Record<string, number>;

/** What one reader did on one day, as short keys. */
export function buildDigest(events: AnalyticsEvent[]): Digest {
  const sets = new Map<string, Set<string>>();
  for (const e of events) {
    if (!e.anonId || e.type === 'account_deleted') continue;
    let s = sets.get(e.anonId);
    if (!s) sets.set(e.anonId, (s = new Set()));
    s.add('act');
    if (GOOD_MATCH_TYPES.includes(e.type)) s.add('good');
    switch (e.type) {
      case 'reading_session_logged':
        s.add('ses');
        break;
      case 'add_to_shelf':
        s.add('shelf');
        break;
      case 'mood_search':
        s.add('srch').add(`m:${e.props.mood}`).add(`l:${e.props.language}`);
        break;
      case 'fits_my_mood':
      case 'not_my_mood':
        s.add('fb:any').add(`fm:${e.props.mood}`).add(`fl:${e.props.language}`);
        break;
      case 'mood_after_logged':
        s.add(`lift:${e.props.lift}`);
        break;
      case 'signup':
        s.add(`su:${e.props.source}`);
        break;
      case 'onboarding_completed':
        s.add('onb');
        break;
    }
  }
  return Object.fromEntries([...sets].map(([id, keys]) => [id, [...keys].sort()]));
}

const isSignup = (keys: string[] | undefined) => Boolean(keys?.some((k) => k.startsWith('su:')));

/** Distinct readers over the given digests (oldest first, consecutive days). */
export function windowReaders(digests: Digest[]): WindowReaders {
  const byKey = new Map<string, Set<string>>();
  const add = (key: string, id: string) => {
    let s = byKey.get(key);
    if (!s) byKey.set(key, (s = new Set()));
    s.add(id);
  };
  const run = new Map<string, number>();
  const streak = new Set<string>();
  for (const digest of digests) {
    const today = new Set<string>();
    for (const [id, keys] of Object.entries(digest)) {
      for (const k of keys) add(k, id);
      if (keys.includes('ses')) {
        today.add(id);
        const n = (run.get(id) || 0) + 1;
        run.set(id, n);
        if (n >= 3) streak.add(id);
      }
    }
    for (const id of [...run.keys()]) if (!today.has(id)) run.delete(id);
  }
  const size = (k: string) => byKey.get(k)?.size || 0;
  const cells: Record<string, number> = {};
  for (const [k, s] of byKey) if (k.includes(':')) cells[k] = s.size;
  return {
    act: size('act'),
    good: size('good'),
    ses: size('ses'),
    shelf: size('shelf'),
    srch: size('srch'),
    streak3: streak.size,
    cells,
  };
}

export interface RollupInput {
  day: string;
  events: AnalyticsEvent[];
  /** Digests by day for earlier days (up to 89 days back). Missing days count as empty. */
  previousDigests: Record<string, Digest>;
  totalReaders: number;
  now?: Date;
}

export function computeDailyStats({ day, events, previousDigests, totalReaders, now = new Date() }: RollupInput): {
  stats: DailyStats;
  digest: Digest;
} {
  const digest = buildDigest(events);
  const counts = zeroes(EVENT_TYPES) as Record<EventType, number>;
  const searchByMood = zeroes(SEARCH_MOODS);
  const searchByLang = zeroes(SEARCH_LANGUAGES);
  const fb = (keys: readonly string[]) => Object.fromEntries(keys.map((k) => [k, { fits: 0, not: 0 }]));
  const feedbackByMood = fb(SEARCH_MOODS);
  const feedbackByLang = fb(SEARCH_LANGUAGES);
  const lift = zeroes(LIFTS);
  const minutes = zeroes(MINUTE_BUCKETS);
  const pages = zeroes(PAGE_BUCKETS);
  const signupsBySource = zeroes(SIGNUP_SOURCES);

  for (const e of events) {
    counts[e.type] = (counts[e.type] || 0) + 1;
    const p = e.props;
    switch (e.type) {
      case 'mood_search':
        if (p.mood in searchByMood) searchByMood[p.mood] += 1;
        if (p.language in searchByLang) searchByLang[p.language] += 1;
        break;
      case 'fits_my_mood':
      case 'not_my_mood': {
        const k = e.type === 'fits_my_mood' ? 'fits' : 'not';
        if (feedbackByMood[p.mood]) feedbackByMood[p.mood][k] += 1;
        if (feedbackByLang[p.language]) feedbackByLang[p.language][k] += 1;
        break;
      }
      case 'mood_after_logged':
        if (p.lift in lift) lift[p.lift] += 1;
        break;
      case 'reading_session_logged':
        if (p.minutes in minutes) minutes[p.minutes] += 1;
        if (p.pages in pages) pages[p.pages] += 1;
        break;
      case 'signup':
        if (p.source in signupsBySource) signupsBySource[p.source] += 1;
        break;
    }
  }

  // Digests for the 90-day window, oldest first, ending today.
  const series: Digest[] = [];
  let coverageDays = 1;
  for (let i = 89; i >= 1; i -= 1) {
    const d = previousDigests[addDays(day, -i)];
    if (d) coverageDays += 1;
    series.push(d || {});
  }
  series.push(digest);
  const windows = Object.fromEntries(WINDOWS.map((n) => [String(n), windowReaders(series.slice(-n))])) as DailyStats['windows'];

  let signups = 0;
  let firstDaySuccess = 0;
  let onboarded = 0;
  for (const keys of Object.values(digest)) {
    if (!isSignup(keys)) continue;
    signups += 1;
    if (keys.includes('srch') && keys.includes('shelf')) firstDaySuccess += 1;
    if (keys.includes('onb')) onboarded += 1;
  }

  return {
    digest,
    stats: {
      day,
      generatedAt: now.toISOString(),
      totalReaders,
      counts,
      searchByMood,
      searchByLang,
      feedbackByMood,
      feedbackByLang,
      lift,
      minutes,
      pages,
      signupsBySource,
      windows,
      cohort: { signups, firstDaySuccess, onboarded },
      coverageDays,
    },
  };
}

/**
 * When day D is rolled up, the cohorts whose retention window ends on D can be
 * finalised: day-1 for D-1, day-7 (days 7–13) for D-13, day-30 (30–36) for D-36.
 */
export function retentionUpdates(
  day: string,
  digestFor: (day: string) => Digest | undefined
): { cohortDay: string; key: RetentionKey; value: number }[] {
  const out: { cohortDay: string; key: RetentionKey; value: number }[] = [];
  for (const [key, { start, end }] of Object.entries(RETENTION) as [RetentionKey, { start: number; end: number }][]) {
    const cohortDay = addDays(day, -end);
    const cohort = digestFor(cohortDay);
    if (!cohort) continue;
    const signedUp = Object.entries(cohort).filter(([, keys]) => isSignup(keys)).map(([id]) => id);
    if (!signedUp.length) {
      out.push({ cohortDay, key, value: 0 });
      continue;
    }
    const active = new Set<string>();
    for (let offset = start; offset <= end; offset += 1) {
      const d = digestFor(addDays(cohortDay, offset));
      if (d) for (const [id, keys] of Object.entries(d)) if (keys.includes('act')) active.add(id);
    }
    out.push({ cohortDay, key, value: signedUp.filter((id) => active.has(id)).length });
  }
  return out;
}
