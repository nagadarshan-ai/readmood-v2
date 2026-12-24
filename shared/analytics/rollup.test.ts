import { describe, expect, it } from 'vitest';
import { addDays, AnalyticsEvent, EventType } from './events.ts';
import { buildDigest, computeDailyStats, Digest, retentionUpdates, windowReaders } from './rollup.ts';

const D = '2026-11-10';
const e = (type: EventType, anonId: string | null, props: Record<string, string> = {}, day = D): AnalyticsEvent => ({ type, day, anonId, props });

describe('buildDigest', () => {
  it('records what each reader did, keyed by anonId only', () => {
    const digest = buildDigest([
      e('mood_search', 'a', { mood: 'stressed', language: 'Kannada' }),
      e('fits_my_mood', 'a', { mood: 'stressed', language: 'Kannada' }),
      e('signup', 'b', { source: 'gift' }),
      e('gift_opened', null),
    ]);
    expect(Object.keys(digest).sort()).toEqual(['a', 'b']);
    expect(digest.a).toEqual(['act', 'fb:any', 'fl:Kannada', 'fm:stressed', 'good', 'l:Kannada', 'm:stressed', 'srch'].sort());
    expect(digest.b).toEqual(['act', 'su:gift']);
  });

  it('ignores account_deleted (it is counted, never tied to a reader)', () => {
    expect(buildDigest([e('account_deleted', 'x')])).toEqual({});
  });
});

describe('computeDailyStats from seeded events', () => {
  // 12 readers: r0..r11. Hand-countable totals.
  const events: AnalyticsEvent[] = [];
  for (let i = 0; i < 12; i += 1) {
    const id = `r${i}`;
    events.push(e('session_start', id));
    events.push(e('mood_search', id, { mood: i < 8 ? 'stressed' : 'sad', language: i % 2 ? 'English' : 'any' }));
    if (i < 9) events.push(e(i < 6 ? 'fits_my_mood' : 'not_my_mood', id, { mood: i < 8 ? 'stressed' : 'sad', language: 'any' }));
    if (i < 5) events.push(e('add_to_shelf', id, { shelf: 'want_to_read' }));
    if (i < 4) events.push(e('reading_session_logged', id, { minutes: '16-30', pages: '11-30' }));
    if (i < 3) events.push(e('mood_after_logged', id, { lift: i === 0 ? 'worse' : 'better' }));
  }
  events.push(e('signup', 'r0', { source: 'gift' }), e('signup', 'r1', { source: 'direct' }), e('onboarding_completed', 'r0'));
  events.push(e('gift_created', 'r2'), e('gift_opened', null), e('gift_reacted', null));
  const { stats } = computeDailyStats({ day: D, events, previousDigests: {}, totalReaders: 40 });

  it('counts events per type', () => {
    expect(stats.counts.mood_search).toBe(12);
    expect(stats.counts.fits_my_mood).toBe(6);
    expect(stats.counts.not_my_mood).toBe(3);
    expect(stats.counts.add_to_shelf).toBe(5);
    expect(stats.counts.reading_session_logged).toBe(4);
    expect(stats.counts.gift_opened).toBe(1);
    expect(stats.counts.signup).toBe(2);
  });

  it('breaks counts down by mood, language, lift and bucket', () => {
    expect(stats.searchByMood.stressed).toBe(8);
    expect(stats.searchByMood.sad).toBe(4);
    expect(stats.searchByLang.English).toBe(6);
    expect(stats.searchByLang.any).toBe(6);
    expect(stats.feedbackByMood.stressed).toEqual({ fits: 6, not: 2 });
    expect(stats.feedbackByMood.sad).toEqual({ fits: 0, not: 1 });
    expect(stats.lift).toEqual({ better: 2, same: 0, worse: 1 });
    expect(stats.minutes['16-30']).toBe(4);
    expect(stats.signupsBySource).toEqual({ gift: 1, invite: 0, direct: 1, other: 0 });
  });

  it('counts distinct readers, including the north star', () => {
    const w = stats.windows['1'];
    expect(w.act).toBe(12);
    expect(w.srch).toBe(12);
    // fits (r0-r5) ∪ shelf (r0-r4) ∪ session (r0-r3) = r0..r5; not_my_mood does not count.
    expect(w.good).toBe(6);
    expect(w.cells['m:stressed']).toBe(8);
    expect(w.cells['fb:any']).toBe(9);
  });

  it('stores the signup cohort', () => {
    expect(stats.cohort).toEqual({ signups: 2, firstDaySuccess: 2, onboarded: 1 });
  });

  it('contains no anonIds anywhere in the stats document', () => {
    const json = JSON.stringify(stats);
    for (let i = 0; i < 12; i += 1) expect(json).not.toMatch(new RegExp(`"r${i}"`));
  });
});

describe('windows across days', () => {
  it('counts a reader once across a 7-day window, and finds 3-day streaks', () => {
    const days: Digest[] = [
      { a: ['act', 'ses'], b: ['act', 'ses'] },
      { a: ['act', 'ses'], b: ['act'] },
      { a: ['act', 'ses'], b: ['act', 'ses'] },
      { b: ['act', 'ses'] },
    ];
    const w = windowReaders(days);
    expect(w.act).toBe(2);
    expect(w.ses).toBe(2);
    expect(w.streak3).toBe(1); // a: days 1-3. b broke the run on day 2.
  });

  it('7/30/90-day windows use earlier digests', () => {
    const previous: Record<string, Digest> = {
      [addDays(D, -3)]: { old: ['act'] },
      [addDays(D, -20)]: { older: ['act'] },
      [addDays(D, -60)]: { oldest: ['act'] },
    };
    const { stats } = computeDailyStats({ day: D, events: [e('session_start', 'today')], previousDigests: previous, totalReaders: 0 });
    expect(stats.windows['1'].act).toBe(1);
    expect(stats.windows['7'].act).toBe(2);
    expect(stats.windows['30'].act).toBe(3);
    expect(stats.windows['90'].act).toBe(4);
  });
});

describe('retentionUpdates', () => {
  it('computes day-1, day-7 (7–13) and day-30 (30–36) retention for the right cohorts', () => {
    const digests: Record<string, Digest> = {};
    const s1 = addDays(D, -1);
    const s7 = addDays(D, -13);
    const s30 = addDays(D, -36);
    digests[s1] = { a: ['act', 'su:direct'], b: ['act', 'su:gift'] };
    digests[s7] = { c: ['act', 'su:direct'], d: ['act', 'su:direct'], e: ['act', 'su:direct'] };
    digests[s30] = { f: ['act', 'su:other'] };
    digests[D] = { a: ['act'], f: ['act'] };
    digests[addDays(D, -4)] = { c: ['act'], d: ['act'] }; // day 9 for the s7 cohort
    digests[addDays(D, -7)] = { e: ['act'] }; // day 6: too early for day-7 retention
    const updates = retentionUpdates(D, (d) => digests[d]);
    expect(updates).toEqual([
      { cohortDay: s1, key: 'd1', value: 1 },
      { cohortDay: s7, key: 'd7', value: 2 },
      { cohortDay: s30, key: 'd30', value: 1 },
    ]);
  });
});
