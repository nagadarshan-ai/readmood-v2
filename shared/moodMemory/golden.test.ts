/**
 * Characterization ("golden") tests for Mood Memory, added before refactoring.
 *
 * insights.test.ts checks each rule on small hand-made inputs. These tests lock
 * the WHOLE output for a realistic, seeded set of ~200 sessions, so any change in
 * numbers, ordering or wording shows up as a snapshot diff. If a change is
 * intended, review the diff and run `npx vitest run -u`.
 */
import { describe, expect, it } from 'vitest';
import { computeMoodMemory, MoodSessionInput, topLiftsForMood } from './insights.ts';
import { GENRES, PAGE_BUCKETS, SessionAttrs } from './attributes.ts';
import { MOOD_IDS, MoodId } from './moods.ts';
import { applyMoodMemoryBoost, BoostableRec } from './boost.ts';

const NOW = new Date('2026-11-06T12:00:00Z');

/** Small deterministic PRNG (mulberry32), so the dataset is identical on every run. */
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function dataset(seed: number, n: number): MoodSessionInput[] {
  const r = rng(seed);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  // A reader with real tendencies: short Kannada fiction lifts stress; self-help does little.
  return Array.from({ length: n }, (_, i) => {
    const before: MoodId = pick(['stressed', 'stressed', 'anxious', 'sad', 'tired', 'bored'] as const);
    const attrs: SessionAttrs = {
      language: pick(['English', 'Hindi', 'Kannada', 'Tamil', 'Other'] as const),
      fiction: r() < 0.6,
      pageBucket: pick(PAGE_BUCKETS),
      genre: pick(GENRES),
    };
    let after: MoodId = pick(MOOD_IDS);
    if (before === 'stressed' && attrs.language === 'Kannada' && attrs.pageBucket === 'short') after = pick(['calm', 'content'] as const);
    if (attrs.genre === 'Self-help') after = before;
    const day = new Date(NOW.getTime() - Math.floor(r() * 90) * 86400000).toISOString().slice(0, 10);
    const s: MoodSessionInput = { id: `s${i}`, date: day, moodBefore: before, moodAfter: after };
    if (r() < 0.85) s.attrs = attrs; // some older sessions have no book attributes
    if (r() < 0.03) s.moodAfter = undefined; // unfinished check-ins
    return s;
  });
}

const SESSIONS = dataset(20261106, 220);

describe('Mood Memory golden output', () => {
  it('computeMoodMemory output is unchanged', () => {
    expect(computeMoodMemory(SESSIONS, { now: NOW })).toMatchSnapshot();
  });

  it('does not depend on the order sessions arrive in', () => {
    const shuffled = [...SESSIONS].sort(() => 0).reverse();
    const a = computeMoodMemory(SESSIONS, { now: NOW });
    const b = computeMoodMemory(shuffled, { now: NOW });
    expect(b.insights).toEqual(a.insights);
    expect(b.groups).toEqual(a.groups);
    expect(b.byMood).toEqual(a.byMood);
  });

  it('topLiftsForMood is unchanged for every mood', () => {
    const result = computeMoodMemory(SESSIONS, { now: NOW });
    const lifts = Object.fromEntries(MOOD_IDS.map((m) => [m, topLiftsForMood(result, m).map((g) => `${g.kind}:${g.value} n=${g.n} gap=${g.gap}`)]));
    expect(lifts).toMatchSnapshot();
  });

  it('applyMoodMemoryBoost reorders and annotates recommendations the same way', () => {
    const result = computeMoodMemory(SESSIONS, { now: NOW });
    const books: (BoostableRec & { id: string })[] = [
      { book: { language: 'English', fiction: false, pages: 220, categories: ['Self-Help'] } },
      { book: { language: 'Kannada', fiction: true, pages: 160, categories: ['Fiction'] } },
      { book: { language: 'Hindi', fiction: true, pages: 420, categories: ['Romance'] } },
      { book: { language: 'Kannada', fiction: true, pages: 500, pagesEstimated: true, categories: ['Fiction'] } },
      { book: { language: 'Tamil', fiction: false, pages: 300, categories: ['History'] } },
    ].map((r, i) => ({ ...r, id: `b${i}` }));
    const out = applyMoodMemoryBoost(books, 'stressed', topLiftsForMood(result, 'stressed'));
    expect({ applied: out.applied, order: out.recommendations.map((r) => r.id), notes: out.recommendations.map((r) => r.moodMemoryNote ?? null) }).toMatchSnapshot();
  });

  it('a reader with no usable sessions gets an empty, not-ready result', () => {
    const empty = computeMoodMemory(SESSIONS.map((s) => ({ ...s, moodAfter: undefined })), { now: NOW });
    expect(empty.insights).toEqual([]);
    expect(empty.ready).toBe(false);
  });
});
