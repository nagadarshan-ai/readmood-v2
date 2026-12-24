import { afterEach, describe, expect, it } from 'vitest';
import { addDays, AnalyticsEvent, EventType, MIN_GROUP_SIZE, minGroupSize, suppress } from './events.ts';
import { computeDailyStats, DailyStats, Digest } from './rollup.ts';
import { buildDashboard, dashboardCsv, rateCell } from './dashboard.ts';

const LATEST = '2026-11-10';

/** n readers per day for `days` days, all searching "stressed", with `fitsReaders` of them saying it fits. */
function seed(days: number, readersPerDay: number, extra: (day: string, i: number) => AnalyticsEvent[] = () => []) {
  const byDay: Record<string, DailyStats> = {};
  const digests: Record<string, Digest> = {};
  for (let k = days - 1; k >= 0; k -= 1) {
    const day = addDays(LATEST, -k);
    const events: AnalyticsEvent[] = [];
    const ev = (type: EventType, anonId: string | null, props: Record<string, string> = {}) => events.push({ type, day, anonId, props });
    for (let i = 0; i < readersPerDay; i += 1) {
      ev('mood_search', `r${i}`, { mood: 'stressed', language: 'Kannada' });
      ev('fits_my_mood', `r${i}`, { mood: 'stressed', language: 'Kannada' });
    }
    // A tiny group: 3 readers searching "sad" in Tamil.
    for (let i = 0; i < 3; i += 1) ev('mood_search', `s${i}`, { mood: 'sad', language: 'Tamil' });
    events.push(...extra(day, days - 1 - k));
    const { stats, digest } = computeDailyStats({ day, events, previousDigests: digests, totalReaders: 500 });
    digests[day] = digest;
    byDay[day] = stats;
  }
  return byDay;
}

describe('MIN_GROUP_SIZE env override', () => {
  afterEach(() => {
    delete process.env.MIN_GROUP_SIZE;
  });

  it('defaults to 10 when unset or invalid', () => {
    expect(minGroupSize()).toBe(10);
    for (const bad of ['', '0', '-1', 'abc', '2.5', '101', ' ']) {
      process.env.MIN_GROUP_SIZE = bad;
      expect(minGroupSize()).toBe(MIN_GROUP_SIZE);
    }
  });

  it('MIN_GROUP_SIZE=1 shows real numbers for a couple of test readers', () => {
    process.env.MIN_GROUP_SIZE = '1';
    expect(minGroupSize()).toBe(1);
    expect(suppress(2)).toEqual({ value: 2, suppressed: false });
    expect(suppress(0)).toEqual({ value: null, suppressed: true });
    expect(rateCell(1, 2, 1, 2)).toEqual({ value: 0.5, suppressed: false });
    const d = buildDashboard({ byDay: seed(7, 2), latestDay: LATEST, period: 7, misses: [] });
    expect(d.minGroupSize).toBe(1);
    expect(d.usage.searches.value.suppressed).toBe(false);
  });

  it('the dashboard and CSV report the threshold in force', () => {
    process.env.MIN_GROUP_SIZE = '5';
    const d = buildDashboard({ byDay: seed(7, 2), latestDay: LATEST, period: 7, misses: [] });
    expect(d.minGroupSize).toBe(5);
    expect(dashboardCsv(d)).toContain('Breakdown groups and percentages under 5 readers are shown as <5.');
  });
});

describe('small-group suppression (<10)', () => {
  it('suppress() hides anything under 10 readers', () => {
    expect(suppress(9)).toEqual({ value: null, suppressed: true });
    expect(suppress(0)).toEqual({ value: null, suppressed: true });
    expect(suppress(10)).toEqual({ value: 10, suppressed: false });
    expect(suppress(12, 99)).toEqual({ value: 99, suppressed: false });
  });

  it('rateCell needs 10+ readers on both sides', () => {
    expect(rateCell(5, 100, 5, 100).suppressed).toBe(true);
    expect(rateCell(50, 100, 50, 9).suppressed).toBe(true);
    expect(rateCell(50, 100, 50, 100)).toEqual({ value: 0.5, suppressed: false });
  });

  const data = buildDashboard({ byDay: seed(14, 20), latestDay: LATEST, period: 7, misses: [] });

  it('shows big groups and hides small ones in every breakdown', () => {
    const stressed = data.usage.topMoods.find((b) => b.key === 'stressed')!;
    const sad = data.usage.topMoods.find((b) => b.key === 'sad')!;
    expect(stressed.value).toEqual({ value: 140, suppressed: false }); // 20 readers × 7 days
    expect(sad.value).toEqual({ value: null, suppressed: true }); // 3 readers
    expect(data.usage.languages.find((b) => b.key === 'Tamil')!.value.suppressed).toBe(true);
    expect(data.usage.languages.find((b) => b.key === 'Kannada')!.value.suppressed).toBe(false);
    expect(data.usage.fitByMood.find((b) => b.key === 'stressed')!.value).toEqual({ value: 1, suppressed: false });
    expect(data.usage.fitByMood.find((b) => b.key === 'sad')!.value.suppressed).toBe(true);
  });

  it('counts distinct readers over the period, not reader-days', () => {
    expect(data.readers.wau.value).toEqual({ value: 23, suppressed: false });
    expect(data.northStar.weekly.value).toEqual({ value: 20, suppressed: false });
  });

  it('shows plain totals exactly, however small, but hides percentages about them', () => {
    const small = buildDashboard({
      byDay: seed(14, 4, (day, i): AnalyticsEvent[] =>
        i === 13
          ? [
              { type: 'signup', day, anonId: 'n1', props: { source: 'gift' } },
              { type: 'signup_from_gift', day, anonId: 'n1', props: {} },
              { type: 'add_to_shelf', day, anonId: 'n1', props: { shelf: 'finished' } },
              { type: 'reading_session_logged', day, anonId: 'n1', props: { minutes: '0', pages: '0' } },
              { type: 'gift_created', day, anonId: 'n1', props: {} },
              { type: 'gift_opened', day, anonId: null, props: {} },
            ]
          : []
      ),
      latestDay: LATEST,
      period: 7,
      misses: [],
    });
    const shown = (value: number) => ({ value, suppressed: false });
    expect(small.readers.total.value).toEqual(shown(500));
    expect(small.readers.signups.value).toEqual(shown(1));
    expect(small.readers.dau.value).toEqual(shown(7.1)); // (6 × 7 + 8) / 7
    expect(small.readers.wau.value).toEqual(shown(8));
    expect(small.readers.mau.value).toEqual(shown(8));
    expect(small.readers.activeTrend.at(-1)!.value).toEqual(shown(8));
    expect(small.usage.searches.value).toEqual(shown(49));
    expect(small.usage.shelved.value).toEqual(shown(1));
    expect(small.usage.sessions.value).toEqual(shown(1));
    expect(small.gifts.created.value).toEqual(shown(1));
    expect(small.gifts.opened.value).toEqual(shown(1));
    expect(small.gifts.reacted.value).toEqual(shown(0));

    const hidden = { value: null, suppressed: true };
    expect(small.usage.searches.previous).toEqual(shown(49));
    expect(small.usage.searches.change).toBeNull(); // 49 searches, but only 7 readers
    expect(small.northStar.weekly.value).toEqual(hidden);
    expect(small.usage.streak3.value).toEqual(hidden);
    expect(small.usage.fitRate.value).toEqual(hidden);
    expect(small.readers.firstDaySuccess.value).toEqual(hidden);
    expect(small.readers.onboarding.value).toEqual(hidden);
    expect(small.gifts.openRate.value).toEqual(hidden);
    expect(small.gifts.signupsFromGift.value).toEqual(hidden);
    for (const rows of [small.readers.bySource, small.usage.topMoods, small.usage.languages, small.usage.fitByMood, small.usage.fitByLanguage, small.usage.lift]) {
      for (const row of rows) {
        expect(row.value).toEqual(hidden);
        if (row.share) expect(row.share).toEqual(hidden);
      }
    }
    for (const c of small.readers.cohorts) expect(c.signups).toEqual(hidden);
  });

  it('days and weeks that were never recorded are "no data", not a hidden group', () => {
    const d = buildDashboard({ byDay: seed(3, 20), latestDay: LATEST, period: 7, misses: [] });
    expect(d.readers.activeTrend[0].value).toEqual({ value: null, suppressed: false });
    expect(d.northStar.trend[0].value).toEqual({ value: null, suppressed: false });
    expect(d.northStar.trend[11].value).toEqual({ value: 20, suppressed: false });
  });

  it('compares only with a full earlier period', () => {
    const full = buildDashboard({ byDay: seed(14, 20), latestDay: LATEST, period: 7, misses: [] });
    expect(full.hasComparison).toBe(true);
    expect(full.readers.mau.previous).toBeNull(); // only 7 of the 30 days before were recorded
    const partial = buildDashboard({ byDay: seed(13, 20), latestDay: LATEST, period: 7, misses: [] });
    expect(partial.hasComparison).toBe(false);
    expect(partial.usage.searches.previous).toBeNull();
    expect(partial.usage.searches.change).toBeNull();
    expect(partial.northStar.weekly.previous).toBeNull();
  });

  it('compares with the previous period', () => {
    expect(data.usage.searches.previous).toEqual({ value: 161, suppressed: false });
    expect(data.usage.searches.change).toBe(0);
  });

  it('shows search misses only from the period, and readers as <10 when few', () => {
    const d = buildDashboard({
      byDay: seed(14, 20),
      latestDay: LATEST,
      period: 7,
      misses: [
        { query: 'kannada poetry', readers: 14, lastDay: LATEST },
        { query: 'old miss', readers: 30, lastDay: '2026-01-01' },
        { query: 'books like ikigai', readers: 3, lastDay: LATEST },
      ],
    });
    expect(d.usage.misses).toEqual([
      { query: 'kannada poetry', readers: { value: 14, suppressed: false } },
      { query: 'books like ikigai', readers: { value: null, suppressed: true } },
    ]);
  });
});

describe('CSV export', () => {
  const data = buildDashboard({ byDay: seed(14, 20), latestDay: LATEST, period: 7, misses: [] });
  const csv = dashboardCsv(data);

  it('holds the same totals as the screen, with <10 for small groups', () => {
    expect(csv).toContain('Usage,Top moods (searches),Stressed,140,,');
    expect(csv).toContain(`Usage,Top moods (searches),Sad,<${MIN_GROUP_SIZE},,`);
  });

  it('has nothing per reader', () => {
    expect(csv).not.toMatch(/\br\d+\b|\bs\d\b|anonId|uid|@/);
  });

  it('the dashboard payload never contains ids or personal fields', () => {
    const json = JSON.stringify(data);
    expect(json).not.toMatch(/"r\d+"|"s\d"|anonId|"uid"|email|"name"|note|shelfItems/i);
  });
});
