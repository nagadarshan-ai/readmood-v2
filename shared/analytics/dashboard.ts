/**
 * Builds the admin dashboard payload from stats_daily documents. Pure and
 * shared by the API (JSON) and the CSV export, so the download always holds
 * exactly the numbers on screen.
 *
 * Privacy: plain totals over everyone (total / new / active readers, searches, books
 * shelved, sessions, gifts created / opened / reacted) are exact: they say nothing
 * about one person. Everything else (breakdowns by mood, language, source or sign-up
 * week, the north star, streaks, and every percentage, "change" included) is
 * small-group-suppressed HERE, on the server, so a hidden number never leaves the API.
 */
import { LANGUAGE_NAMES } from '../languages.ts';
import { addDays, Cell, dayRange, exact, isoWeek, LIFTS, minGroupSize, NO_DATA, SEARCH_LANGUAGES, SEARCH_MOODS, SIGNUP_SOURCES, suppress } from './events.ts';
import type { DailyStats } from './rollup.ts';
import { MOODS } from '../moodMemory/moods.ts';

export const PERIODS = [7, 30, 90] as const;
export type Period = (typeof PERIODS)[number];

export interface Metric {
  value: Cell;
  /** Same metric for the previous period; null when there is no data that far back. */
  previous: Cell | null;
  /** counts: relative change (0.12 = +12%); rates: change in share (0.03 = +3 points). */
  change: number | null;
  kind: 'count' | 'rate';
}

export interface Breakdown {
  key: string;
  label: string;
  /** Events (e.g. searches) or readers, depending on the table. */
  value: Cell;
  share?: Cell;
}

export interface CohortRow {
  week: string;
  signups: Cell;
  d1: Cell | 'pending';
  d7: Cell | 'pending';
  d30: Cell | 'pending';
}

export interface MissRow {
  query: string;
  readers: Cell;
}

export interface DashboardData {
  period: Period;
  from: string;
  to: string;
  /** false when stats_daily has nothing yet (no rollup has run). */
  hasData: boolean;
  /** true when the whole previous period was recorded, so "vs previous" means something. */
  hasComparison: boolean;
  /** Breakdown groups smaller than this show as "<n" (MIN_GROUP_SIZE; 10 in production). */
  minGroupSize: number;
  northStar: { weekly: Metric; trend: { weekEnding: string; value: Cell }[] };
  readers: {
    total: Metric;
    signups: Metric;
    dau: Metric;
    wau: Metric;
    mau: Metric;
    activeTrend: { day: string; value: Cell }[];
    cohorts: CohortRow[];
    bySource: Breakdown[];
    firstDaySuccess: Metric;
    onboarding: Metric;
  };
  usage: {
    searches: Metric;
    topMoods: Breakdown[];
    languages: Breakdown[];
    fitRate: Metric;
    fitByMood: Breakdown[];
    fitByLanguage: Breakdown[];
    shelved: Metric;
    sessions: Metric;
    streak3: Metric;
    lift: Breakdown[];
    misses: MissRow[];
  };
  gifts: { created: Metric; opened: Metric; reacted: Metric; openRate: Metric; signupsFromGift: Metric };
}

type StatsByDay = Record<string, DailyStats | undefined>;

const MOOD_LABELS: Record<string, string> = {
  ...Object.fromEntries(MOODS.map((m) => [m.id, m.label])),
  other: 'Other / not mapped',
};
const LANGUAGE_LABELS: Record<string, string> = {
  any: 'Any language',
  ...Object.fromEntries(LANGUAGE_NAMES.map((name) => [name, name])),
};
const SOURCE_LABELS: Record<string, string> = { gift: 'Gift', invite: 'Invite', direct: 'Direct', other: 'Other' };
const LIFT_LABELS: Record<string, string> = { better: 'Better', same: 'Same', worse: 'Worse' };

const visible = (c: Cell | null): c is Cell & { value: number } => Boolean(c && !c.suppressed && c.value !== null);

/** A cell, and whether enough readers are behind it for a percentage (the change) to be shown. */
interface Measured {
  cell: Cell;
  enough: boolean;
}
const everyone = (value: number, readers: number): Measured => ({ cell: exact(value), enough: readers >= minGroupSize() });
const group = (cell: Cell): Measured => ({ cell, enough: !cell.suppressed });

function metric(current: Measured | null, earlier: Measured | null, kind: 'count' | 'rate' = 'count'): Metric {
  const value = current?.cell ?? NO_DATA;
  const previous = earlier?.cell ?? null;
  let change: number | null = null;
  if (current?.enough && earlier?.enough && visible(value) && visible(previous)) {
    if (kind === 'rate') change = Math.round((value.value - previous.value) * 1000) / 1000;
    else if (previous.value > 0) change = Math.round(((value.value - previous.value) / previous.value) * 1000) / 1000;
  }
  return { value, previous, change, kind };
}

/**
 * A share shown only when BOTH the group (denominator) and the readers behind
 * the numerator reach minGroupSize().
 */
export function rateCell(numerator: number, denominator: number, numeratorReaders: number, denominatorReaders: number): Cell {
  const min = minGroupSize();
  if (numeratorReaders < min || denominatorReaders < min || denominator <= 0) {
    return { value: null, suppressed: true };
  }
  return { value: Math.round((numerator / denominator) * 1000) / 1000, suppressed: false };
}

interface PeriodView {
  days: string[];
  end: string;
  stats: DailyStats[];
  endStats: DailyStats | undefined;
  /** true when every day of the period has a stats document. */
  complete: boolean;
}

function view(byDay: StatsByDay, end: string, period: Period): PeriodView {
  const days = dayRange(addDays(end, -(period - 1)), end);
  const stats = days.map((d) => byDay[d]).filter((s): s is DailyStats => Boolean(s));
  return { days, end, stats, endStats: byDay[end], complete: stats.length === days.length };
}

const sum = (v: PeriodView, f: (s: DailyStats) => number) => v.stats.reduce((acc, s) => acc + (f(s) || 0), 0);
const win = (v: PeriodView, period: Period) => v.endStats?.windows?.[String(period) as '7'];

/** Distinct readers over the period (exact, from the rollup's window). */
const readersIn = (v: PeriodView, period: Period, f: (w: NonNullable<ReturnType<typeof win>>) => number) => {
  const w = win(v, period);
  return w ? f(w) || 0 : 0;
};

function periodMetrics(v: PeriodView, period: Period) {
  const w = (f: (w: NonNullable<ReturnType<typeof win>>) => number) => readersIn(v, period, f);
  const cell = (k: string) => w((x) => x.cells?.[k] || 0);
  const signups = sum(v, (s) => s.counts.signup);
  const fits = sum(v, (s) => s.counts.fits_my_mood);
  const nots = sum(v, (s) => s.counts.not_my_mood);
  const cohortSignups = sum(v, (s) => s.cohort?.signups);
  const firstDay = sum(v, (s) => s.cohort?.firstDaySuccess);
  const onboarded = sum(v, (s) => s.cohort?.onboarded);
  const created = sum(v, (s) => s.counts.gift_created);
  const opened = sum(v, (s) => s.counts.gift_opened);
  const reacted = sum(v, (s) => s.counts.gift_reacted);
  const dau = v.stats.length ? sum(v, (s) => s.windows?.['1']?.act) / v.stats.length : 0;
  // One decimal while small, so 0.4 readers a day doesn't read as 0.
  const dauAvg = dau < 10 ? Math.round(dau * 10) / 10 : Math.round(dau);
  const end = v.endStats;
  return {
    // Plain totals: exact.
    total: end ? everyone(end.totalReaders, end.totalReaders) : null,
    signups: everyone(signups, signups),
    dau: everyone(dauAvg, dauAvg),
    wau: end ? everyone(end.windows['7'].act, end.windows['7'].act) : null,
    mau: end ? everyone(end.windows['30'].act, end.windows['30'].act) : null,
    searches: everyone(sum(v, (s) => s.counts.mood_search), w((x) => x.srch)),
    shelved: everyone(sum(v, (s) => s.counts.add_to_shelf), w((x) => x.shelf)),
    sessions: everyone(sum(v, (s) => s.counts.reading_session_logged), w((x) => x.ses)),
    giftsCreated: everyone(created, created),
    giftsOpened: everyone(opened, opened),
    giftsReacted: everyone(reacted, reacted),
    // Groups and percentages: small groups hidden.
    streak3: group(suppress(w((x) => x.streak3))),
    signupsFromGift: group(suppress(sum(v, (s) => s.counts.signup_from_gift))),
    firstDaySuccess: group(rateCell(firstDay, cohortSignups, firstDay, cohortSignups)),
    onboarding: group(rateCell(onboarded, cohortSignups, onboarded, cohortSignups)),
    fitRate: group(rateCell(fits, fits + nots, cell('fb:any'), cell('fb:any'))),
    openRate: group(rateCell(opened, created, opened, created)),
  };
}

function cohortRows(byDay: StatsByDay, days: string[]): CohortRow[] {
  const weeks = new Map<string, DailyStats[]>();
  for (const d of days) {
    const s = byDay[d];
    if (!s) continue;
    const w = isoWeek(d);
    weeks.set(w, [...(weeks.get(w) || []), s]);
  }
  return [...weeks].map(([week, stats]) => {
    const signups = stats.reduce((a, s) => a + (s.cohort?.signups || 0), 0);
    const ret = (k: 'd1' | 'd7' | 'd30'): Cell | 'pending' => {
      if (stats.some((s) => (s.cohort?.signups || 0) > 0 && typeof s.cohort?.[k] !== 'number')) return 'pending';
      const back = stats.reduce((a, s) => a + (s.cohort?.[k] || 0), 0);
      return rateCell(back, signups, back, signups);
    };
    return { week, signups: suppress(signups), d1: ret('d1'), d7: ret('d7'), d30: ret('d30') };
  });
}

function breakdown(
  keys: readonly string[],
  labels: Record<string, string>,
  value: (k: string) => number,
  readers: (k: string) => number,
  total: number
): Breakdown[] {
  return keys.map((k) => {
    const r = readers(k);
    const v = value(k);
    return {
      key: k,
      label: labels[k] || k,
      value: suppress(r, v),
      share: rateCell(v, total, r, r),
    };
  });
}

export interface BuildInput {
  byDay: StatsByDay;
  /** Latest rolled-up day (normally yesterday). */
  latestDay: string;
  period: Period;
  /** From search_misses: already filtered to >= MISS_MIN_READERS readers. */
  misses: { query: string; readers: number; lastDay: string }[];
}

export function buildDashboard({ byDay, latestDay, period, misses }: BuildInput): DashboardData {
  const cur = view(byDay, latestDay, period);
  const prevEnd = addDays(latestDay, -period);
  const prev = view(byDay, prevEnd, period);
  const c = periodMetrics(cur, period);
  // Compare only with a full earlier period; a half-recorded one would make every change look like growth.
  const p = prev.complete ? periodMetrics(prev, period) : null;
  // The 7- and 30-day windows behind "active this week / month" must be fully recorded too.
  if (p && (prev.endStats!.coverageDays ?? 0) < 7) p.wau = null;
  if (p && (prev.endStats!.coverageDays ?? 0) < 30) p.mau = null;
  const m = (k: keyof typeof c, kind: 'count' | 'rate' = 'count') => metric(c[k], p ? p[k] : null, kind);

  const sumOf = (f: (s: DailyStats) => number) => sum(cur, f);
  const cell = (k: string) => readersIn(cur, period, (w) => w.cells?.[k] || 0);
  const totalSearches = sumOf((s) => s.counts.mood_search);

  const topMoods = breakdown(SEARCH_MOODS, MOOD_LABELS, (k) => sumOf((s) => s.searchByMood?.[k]), (k) => cell(`m:${k}`), totalSearches)
    .sort((a, b) => sumOf((s) => s.searchByMood?.[b.key]) - sumOf((s) => s.searchByMood?.[a.key]))
    .slice(0, 5);
  const languages = breakdown(SEARCH_LANGUAGES, LANGUAGE_LABELS, (k) => sumOf((s) => s.searchByLang?.[k]), (k) => cell(`l:${k}`), totalSearches);

  const fitRows = (keys: readonly string[], labels: Record<string, string>, pick: (s: DailyStats) => Record<string, { fits: number; not: number }>, prefix: string) =>
    keys.map((k) => {
      const fits = sumOf((s) => pick(s)?.[k]?.fits);
      const nots = sumOf((s) => pick(s)?.[k]?.not);
      const r = cell(`${prefix}:${k}`);
      return { key: k, label: labels[k] || k, value: rateCell(fits, fits + nots, r, r) };
    });

  const totalLift = LIFTS.reduce((a, k) => a + sumOf((s) => s.lift?.[k]), 0);
  const bySource = breakdown(SIGNUP_SOURCES, SOURCE_LABELS, (k) => sumOf((s) => s.signupsBySource?.[k]), (k) => sumOf((s) => s.signupsBySource?.[k]), sumOf((s) => s.counts.signup));

  // North star: always weekly. Trend = the 7-day window ending on each of the last 12 weeks.
  const weekly = (end: string) => {
    const s = byDay[end];
    return s ? suppress(s.windows['7'].good) : null;
  };
  const trend = Array.from({ length: 12 }, (_, i) => addDays(latestDay, -7 * (11 - i))).map((weekEnding) => ({
    weekEnding,
    value: weekly(weekEnding) ?? NO_DATA,
  }));

  const weekNow = weekly(latestDay);
  const before = byDay[addDays(latestDay, -7)];
  const weekBefore = before && (before.coverageDays ?? 0) >= 7 ? weekly(before.day) : null;

  const periodStart = cur.days[0];
  return {
    period,
    from: periodStart,
    to: latestDay,
    hasData: cur.stats.length > 0,
    hasComparison: Boolean(p),
    minGroupSize: minGroupSize(),
    northStar: { weekly: metric(weekNow && group(weekNow), weekBefore && group(weekBefore)), trend },
    readers: {
      total: m('total'),
      signups: m('signups'),
      dau: m('dau'),
      wau: m('wau'),
      mau: m('mau'),
      activeTrend: cur.days.map((day) => ({ day, value: byDay[day] ? exact(byDay[day]!.windows['1'].act) : NO_DATA })),
      cohorts: cohortRows(byDay, cur.days),
      bySource,
      firstDaySuccess: m('firstDaySuccess', 'rate'),
      onboarding: m('onboarding', 'rate'),
    },
    usage: {
      searches: m('searches'),
      topMoods,
      languages,
      fitRate: m('fitRate', 'rate'),
      fitByMood: fitRows(SEARCH_MOODS, MOOD_LABELS, (s) => s.feedbackByMood, 'fm'),
      fitByLanguage: fitRows(SEARCH_LANGUAGES, LANGUAGE_LABELS, (s) => s.feedbackByLang, 'fl'),
      shelved: m('shelved'),
      sessions: m('sessions'),
      streak3: m('streak3'),
      lift: breakdown(LIFTS, LIFT_LABELS, (k) => sumOf((s) => s.lift?.[k]), (k) => cell(`lift:${k}`), totalLift),
      misses: misses
        .filter((x) => x.lastDay >= periodStart)
        .sort((a, b) => b.readers - a.readers || a.query.localeCompare(b.query))
        .slice(0, 20)
        .map((x) => ({ query: x.query, readers: suppress(x.readers) })),
    },
    gifts: {
      created: m('giftsCreated'),
      opened: m('giftsOpened'),
      reacted: m('giftsReacted'),
      openRate: m('openRate', 'rate'),
      signupsFromGift: m('signupsFromGift'),
    },
  };
}

// ---------------------------------------------------------------------------
// CSV: the same numbers, flattened. Nothing per reader.

const fmt = (c: Cell | null | 'pending', kind: 'count' | 'rate' = 'count') => {
  if (c === 'pending') return 'pending';
  if (!c) return '';
  if (c.suppressed) return `<${minGroupSize()}`;
  if (c.value === null) return '';
  return kind === 'rate' ? (c.value * 100).toFixed(1) + '%' : String(c.value);
};
const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export function dashboardCsv(d: DashboardData): string {
  const rows: string[][] = [['section', 'metric', 'breakdown', 'value', 'previous_period', 'change']];
  const add = (section: string, name: string, x: Metric, part = '') =>
    rows.push([section, name, part, fmt(x.value, x.kind), fmt(x.previous, x.kind), x.change === null ? '' : String(x.change)]);
  const addCell = (section: string, name: string, part: string, c: Cell | 'pending', kind: 'count' | 'rate' = 'count') =>
    rows.push([section, name, part, fmt(c, kind), '', '']);

  add('North star', 'Weekly readers with a good match', d.northStar.weekly);
  d.northStar.trend.forEach((t) => addCell('North star', 'Weekly readers with a good match', `week ending ${t.weekEnding}`, t.value));
  const r = d.readers;
  add('Readers', 'Total readers', r.total);
  add('Readers', 'New sign-ups', r.signups);
  add('Readers', 'Daily active readers (average)', r.dau);
  add('Readers', 'Weekly active readers', r.wau);
  add('Readers', 'Monthly active readers', r.mau);
  r.activeTrend.forEach((t) => addCell('Readers', 'Daily active readers', t.day, t.value));
  r.cohorts.forEach((row) => {
    addCell('Readers', 'Cohort sign-ups', row.week, row.signups);
    addCell('Readers', 'Retention day 1', row.week, row.d1, 'rate');
    addCell('Readers', 'Retention day 7', row.week, row.d7, 'rate');
    addCell('Readers', 'Retention day 30', row.week, row.d30, 'rate');
  });
  r.bySource.forEach((b) => addCell('Readers', 'Sign-ups by source', b.label, b.value));
  add('Readers', 'First-day success', r.firstDaySuccess);
  add('Readers', 'Onboarding completion', r.onboarding);
  const u = d.usage;
  add('Usage', 'Mood searches', u.searches);
  u.topMoods.forEach((b) => addCell('Usage', 'Top moods (searches)', b.label, b.value));
  u.languages.forEach((b) => addCell('Usage', 'Language split (share of searches)', b.label, b.share!, 'rate'));
  add('Usage', 'Fits my mood rate', u.fitRate);
  u.fitByMood.forEach((b) => addCell('Usage', 'Fits my mood rate by mood', b.label, b.value, 'rate'));
  u.fitByLanguage.forEach((b) => addCell('Usage', 'Fits my mood rate by language', b.label, b.value, 'rate'));
  add('Usage', 'Books added to shelves', u.shelved);
  add('Usage', 'Reading sessions logged', u.sessions);
  add('Usage', 'Readers with a 3+ day streak', u.streak3);
  u.lift.forEach((b) => addCell('Usage', 'Mood lift (share of sessions)', b.label, b.share!, 'rate'));
  u.misses.forEach((x) => addCell('Usage', 'Search misses (readers)', x.query, x.readers));
  const g = d.gifts;
  add('Gifts', 'Gifts created', g.created);
  add('Gifts', 'Gifts opened', g.opened);
  add('Gifts', 'Gifts reacted', g.reacted);
  add('Gifts', 'Open rate', g.openRate);
  add('Gifts', 'Sign-ups from gifts', g.signupsFromGift);
  return `# ReadMood totals ${d.from} to ${d.to} (${d.period} days). Breakdown groups and percentages under ${minGroupSize()} readers are shown as <${minGroupSize()}.\n` + rows.map((row) => row.map(esc).join(',')).join('\n') + '\n';
}
