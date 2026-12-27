import { describe, expect, it } from 'vitest';
import { computeMoodMemory, MoodSessionInput, topLiftsForMood } from './insights.ts';
import { SessionAttrs, snapshotBookAttrs, pageBucketFor, primaryGenreFor } from './attributes.ts';
import { chipSearch, DISCOVER_CHIPS, moodFromDiscoverQuery, MoodId, MOODS } from './moods.ts';
import { applyMoodMemoryBoost } from './boost.ts';

const NOW = new Date('2026-11-06T12:00:00Z');

const KANNADA_SHORT: SessionAttrs = { language: 'Kannada', fiction: true, pageBucket: 'short', genre: 'Literary Fiction' };
const SELF_HELP: SessionAttrs = { language: 'English', fiction: false, pageBucket: 'medium', genre: 'Self-help' };
const HISTORY_LONG: SessionAttrs = { language: 'English', fiction: false, pageBucket: 'long', genre: 'History' };

let seq = 0;
function s(before: MoodId | null, after: MoodId | null, attrs?: SessionAttrs, date = '2026-11-01'): MoodSessionInput {
  seq += 1;
  return { id: `s${seq}`, date, moodBefore: before ?? undefined, moodAfter: after ?? undefined, attrs };
}
const times = (n: number, make: () => MoodSessionInput) => Array.from({ length: n }, make);

const CLINICAL = /\b(treat\w*|cure\w*|therap\w*|heal\w*|diagnos\w*|symptom\w*|disorder\w*|depress\w*|medic\w*)\b/i;

describe('computeMoodMemory — no data', () => {
  it('returns an empty, not-ready result for no sessions', () => {
    const r = computeMoodMemory([], { now: NOW });
    expect(r.pairedCount).toBe(0);
    expect(r.ready).toBe(false);
    expect(r.insights).toEqual([]);
    expect(r.groups).toEqual([]);
    expect(r.timeline).toEqual([]);
    expect(r.overallAvgLift).toBe(0);
  });

  it('ignores sessions without both moods, and invalid mood ids', () => {
    const r = computeMoodMemory(
      [
        s('stressed', null, KANNADA_SHORT),
        s(null, 'calm', KANNADA_SHORT),
        { id: 'x', date: '2026-11-01', moodBefore: 'furious', moodAfter: 'calm', attrs: KANNADA_SHORT },
        { id: 'y', date: '2026-11-01', moodBefore: 'stressed', moodAfter: 42 as unknown as string },
        null as unknown as MoodSessionInput,
      ],
      { now: NOW }
    );
    expect(r.pairedCount).toBe(0);
    expect(r.insights).toEqual([]);
  });

  it('tolerates non-array input', () => {
    expect(computeMoodMemory(undefined as unknown as MoodSessionInput[]).pairedCount).toBe(0);
  });
});

describe('computeMoodMemory — thresholds', () => {
  it('needs at least 3 sessions in a group before showing an insight', () => {
    const sessions = [
      ...times(2, () => s('stressed', 'content', KANNADA_SHORT)), // lift +4
      ...times(3, () => s('stressed', 'stressed', SELF_HELP)), //   lift 0
    ];
    const r = computeMoodMemory(sessions, { now: NOW });
    expect(r.ready).toBe(true);
    expect(r.insights.find((i) => i.value.includes('Kannada'))).toBeUndefined();
  });

  it('shows the insight at exactly 3 sessions with a meaningful gap', () => {
    const sessions = [
      ...times(3, () => s('stressed', 'content', KANNADA_SHORT)),
      ...times(3, () => s('stressed', 'stressed', SELF_HELP)),
    ];
    const r = computeMoodMemory(sessions, { now: NOW });
    const top = r.insights[0];
    expect(top).toBeDefined();
    expect(top.moodBefore).toBe('stressed');
    expect(top.kind).toBe('combo');
    expect(top.value).toBe('short|Kannada|fiction');
    expect(top.n).toBe(3);
    expect(top.avgLift).toBe(4);
    expect(top.baseline).toBe(2);
    expect(top.gap).toBe(2);
  });

  it('does not show a group whose gap vs. the reader average is below the minimum', () => {
    // Kannada: lifts 1,1,1 (stressed→tired); others: 1,1,0 → baseline ≈ 0.83, gap ≈ 0.17
    const sessions = [
      ...times(3, () => s('stressed', 'tired', KANNADA_SHORT)),
      s('stressed', 'tired', SELF_HELP),
      s('stressed', 'tired', SELF_HELP),
      s('stressed', 'stressed', SELF_HELP),
    ];
    const r = computeMoodMemory(sessions, { now: NOW });
    expect(r.insights).toEqual([]);
  });

  it('is not ready with fewer than 3 paired sessions overall, even with a huge gap', () => {
    const r = computeMoodMemory([s('sad', 'inspired', KANNADA_SHORT), s('sad', 'sad', SELF_HELP)], { now: NOW });
    expect(r.ready).toBe(false);
    expect(r.pairedCount).toBe(2);
    expect(r.insights).toEqual([]);
    expect(r.worksWhen).toEqual({});
  });

  it('respects custom thresholds', () => {
    const sessions = [...times(2, () => s('sad', 'content', KANNADA_SHORT)), ...times(2, () => s('sad', 'sad', SELF_HELP))];
    expect(computeMoodMemory(sessions, { now: NOW }).insights).toEqual([]);
    expect(computeMoodMemory(sessions, { now: NOW, minSessions: 2 }).insights.length).toBeGreaterThan(0);
  });
});

describe('computeMoodMemory — a single mood', () => {
  it('finds no insight when every session for the mood shares the same attributes', () => {
    const r = computeMoodMemory(times(6, () => s('tired', 'calm', KANNADA_SHORT)), { now: NOW });
    expect(r.ready).toBe(true);
    expect(r.byMood.tired).toEqual({ n: 6, avgLift: 2, avgEnergyChange: 1 });
    expect(r.insights).toEqual([]); // gap is 0 — nothing stands out
  });

  it('still contrasts attributes within one mood', () => {
    const sessions = [
      ...times(4, () => s('tired', 'calm', KANNADA_SHORT)), // +2
      ...times(4, () => s('tired', 'tired', HISTORY_LONG)), //  0
    ];
    const r = computeMoodMemory(sessions, { now: NOW });
    expect(r.insights.length).toBeGreaterThan(0);
    expect(r.insights.every((i) => i.moodBefore === 'tired')).toBe(true);
    expect(Object.keys(r.worksWhen)).toEqual(['tired']);
  });
});

describe('computeMoodMemory — ties and ordering', () => {
  it('orders equal-score groups deterministically regardless of input order', () => {
    const A: SessionAttrs = { language: 'Hindi', fiction: true, pageBucket: 'medium', genre: 'Humour' };
    const B: SessionAttrs = { language: 'Tamil', fiction: true, pageBucket: 'medium', genre: 'Romance' };
    const C: SessionAttrs = { language: 'English', fiction: false, pageBucket: 'long', genre: 'History' };
    const sessions = [
      ...times(3, () => s('bored', 'content', A)),
      ...times(3, () => s('bored', 'content', B)),
      ...times(3, () => s('bored', 'bored', C)),
    ];
    const r1 = computeMoodMemory(sessions, { now: NOW, maxInsights: 10 });
    const r2 = computeMoodMemory([...sessions].reverse(), { now: NOW, maxInsights: 10 });
    expect(r1.insights.map((i) => i.id)).toEqual(r2.insights.map((i) => i.id));
    // "Mid-length books" covers all 6 lifted sessions (bigger n → higher score); the Hindi and
    // Tamil groups are nested inside it, so they are skipped as redundant.
    expect(r1.insights.map((i) => i.id)).toEqual(['bored:length:medium']);
    // The raw groups keep every tie, in the same stable order.
    const genreGroups = r1.groups.filter((g) => g.kind === 'genre' && g.gap > 0).map((g) => g.value);
    expect(genreGroups).toEqual(['Humour', 'Romance']);
  });

  it('prefers the larger sample when gaps tie on score', () => {
    const sessions = [
      ...times(5, () => s('sad', 'content', KANNADA_SHORT)),
      ...times(5, () => s('sad', 'sad', SELF_HELP)),
    ];
    const r = computeMoodMemory(sessions, { now: NOW });
    expect(r.groups[0].n).toBe(5);
  });

  it('does not repeat attributes already implied by a combo insight', () => {
    const sessions = [...times(5, () => s('stressed', 'calm', KANNADA_SHORT)), ...times(5, () => s('stressed', 'stressed', SELF_HELP))];
    const r = computeMoodMemory(sessions, { now: NOW, maxInsights: 10 });
    const ids = r.insights.map((i) => i.id);
    expect(ids).toContain('stressed:combo:short|Kannada|fiction');
    expect(ids).not.toContain('stressed:language:Kannada');
    expect(ids).not.toContain('stressed:length:short');
    expect(ids).not.toContain('stressed:kind:fiction');
  });
});

describe('computeMoodMemory — redundancy', () => {
  it('skips a group whose sessions are already covered by a chosen insight', () => {
    const NATURE: SessionAttrs = { ...KANNADA_SHORT, genre: 'Science & Nature' };
    const PHILO: SessionAttrs = { ...KANNADA_SHORT, genre: 'Philosophy' };
    const sessions = [
      ...times(3, () => s('stressed', 'calm', NATURE)),
      ...times(2, () => s('stressed', 'calm', PHILO)),
      ...times(3, () => s('stressed', 'stressed', HISTORY_LONG)),
    ];
    const r = computeMoodMemory(sessions, { now: NOW, maxInsights: 10 });
    const ids = r.insights.map((i) => i.id);
    expect(ids).toContain('stressed:combo:short|Kannada|fiction');
    expect(ids).not.toContain('stressed:genre:Science & Nature'); // subset of the combo
  });
});

describe('computeMoodMemory — wording', () => {
  const sessions = [
    ...times(5, () => s('stressed', 'calm', KANNADA_SHORT)),
    ...times(3, () => s('stressed', 'stressed', SELF_HELP)),
  ];
  const r = computeMoodMemory(sessions, { now: NOW });

  it('uses hedged, personal wording with the sample size', () => {
    expect(r.insights[0].text).toBe(
      "So far, short Kannada fiction has lifted your mood more than self-help when you're stressed (5 sessions)."
    );
  });

  it('never uses clinical language', () => {
    const all = Object.values(r.worksWhen).flat().map((i) => i!.text);
    for (const text of [...r.insights.map((i) => i.text), ...all]) {
      expect(text).not.toMatch(CLINICAL);
      expect(text.startsWith('So far,')).toBe(true);
    }
    for (const m of MOODS) {
      expect(`${m.whenPhrase} ${m.helpPhrase}`).not.toMatch(CLINICAL);
    }
  });

  it('only compares against groups that do not share sessions', () => {
    for (const i of r.insights) {
      if (i.comparedTo) expect(i.comparedTo.value).not.toBe(i.value);
    }
    // "literary fiction" contains the Kannada sessions, so it must not be the comparison.
    expect(r.insights[0].comparedTo?.value).toBe('Self-help');
  });
});

describe('computeMoodMemory — data handling', () => {
  it('counts sessions without attrs towards the baseline only', () => {
    const sessions = [...times(3, () => s('sad', 'content', KANNADA_SHORT)), ...times(3, () => s('sad', 'sad'))];
    const r = computeMoodMemory(sessions, { now: NOW });
    expect(r.byMood.sad?.n).toBe(6);
    expect(r.groups.every((g) => g.n === 3)).toBe(true);
    expect(r.insights[0].baseline).toBe(2);
  });

  it('builds a 30-day before→after timeline in date order', () => {
    const r = computeMoodMemory(
      [
        s('stressed', 'calm', KANNADA_SHORT, '2026-11-05'),
        s('sad', 'content', KANNADA_SHORT, '2026-09-01'), // too old
        s('tired', 'tired', SELF_HELP, '2026-10-20'),
      ],
      { now: NOW }
    );
    expect(r.timeline.map((t) => t.date)).toEqual(['2026-10-20', '2026-11-05']);
    expect(r.timeline[1]).toMatchObject({ beforeValence: -2, afterValence: 1, lift: 3 });
  });

  it('computes energy change alongside lift', () => {
    const r = computeMoodMemory(times(3, () => s('anxious', 'calm', KANNADA_SHORT)), { now: NOW });
    expect(r.byMood.anxious).toEqual({ n: 3, avgLift: 3, avgEnergyChange: -3 });
  });

  it('topLiftsForMood returns only qualifying positive lifts for that mood', () => {
    const sessions = [...times(4, () => s('stressed', 'calm', KANNADA_SHORT)), ...times(4, () => s('stressed', 'stressed', SELF_HELP))];
    const r = computeMoodMemory(sessions, { now: NOW });
    const lifts = topLiftsForMood(r, 'stressed');
    expect(lifts.length).toBeGreaterThan(0);
    expect(lifts.every((l) => l.gap >= 0.5 && l.n >= 3 && l.moodBefore === 'stressed')).toBe(true);
    expect(topLiftsForMood(r, 'sad')).toEqual([]);
  });
});

describe('moodFromDiscoverQuery', () => {
  it('maps the Discover chips', () => {
    expect(moodFromDiscoverQuery('Stressed and tired')).toBe('stressed');
    expect(moodFromDiscoverQuery('Sad, cheer me up')).toBe('sad');
    expect(moodFromDiscoverQuery('Bored, fast-paced')).toBe('bored');
    expect(moodFromDiscoverQuery('Romantic and cozy')).toBe('calm');
    expect(moodFromDiscoverQuery('Deep and philosophical')).toBe('calm');
    expect(moodFromDiscoverQuery('Happy and curious')).toBe('content');
  });

  it('maps what a chip searches for to the same mood as its label', () => {
    for (const { label, mood } of DISCOVER_CHIPS) expect(moodFromDiscoverQuery(chipSearch(label))).toBe(mood);
  });

  it('maps typed text and returns null when nothing matches', () => {
    expect(moodFromDiscoverQuery('so anxious about exams')).toBe('anxious');
    expect(moodFromDiscoverQuery('feeling exhausted after work')).toBe('tired');
    expect(moodFromDiscoverQuery('a book about trains')).toBeNull();
    expect(moodFromDiscoverQuery('')).toBeNull();
  });
});

describe('snapshotBookAttrs', () => {
  it('buckets page counts at <200, 200–400, >400', () => {
    expect(pageBucketFor(199)).toBe('short');
    expect(pageBucketFor(200)).toBe('medium');
    expect(pageBucketFor(400)).toBe('medium');
    expect(pageBucketFor(401)).toBe('long');
    expect(pageBucketFor(undefined)).toBe('medium');
  });

  it('picks a primary genre from the first recognised category', () => {
    expect(primaryGenreFor({ categories: ['Nature Novella', 'Modern Classic', 'Science & Humor'] })).toBe('Science & Nature');
    expect(primaryGenreFor({ categories: ['Self-Help / Personal Growth'] })).toBe('Self-help');
    expect(primaryGenreFor({ categories: ['Unknowable'], fiction: false })).toBe('General Nonfiction');
  });

  it('normalises unknown languages', () => {
    expect(snapshotBookAttrs({ language: 'French', pages: 120, fiction: true, categories: [] })).toEqual({
      language: 'Other',
      fiction: true,
      pageBucket: 'short',
      genre: 'Literary Fiction',
    });
  });
});

describe('applyMoodMemoryBoost', () => {
  const sessions = [...times(5, () => s('stressed', 'calm', KANNADA_SHORT)), ...times(3, () => s('stressed', 'stressed', SELF_HELP))];
  const lifts = topLiftsForMood(computeMoodMemory(sessions, { now: NOW }), 'stressed');
  const book = (
    id: string,
    language: string,
    pages: number,
    fiction: boolean,
    categories: string[]
  ): { book: { id: string; language: string; pages: number; fiction: boolean; categories: string[] }; moodMemoryNote?: string } => ({
    book: { id, language, pages, fiction, categories },
  });
  const recs = [
    book('a', 'English', 300, false, ['Self-Help']),
    book('b', 'English', 350, true, ['Thriller']),
    book('c', 'Hindi', 380, true, ['Satire']),
    book('d', 'Kannada', 150, true, ['Novel']),
  ];

  it('moves matching books up and explains why', () => {
    const { recommendations, applied } = applyMoodMemoryBoost(recs, 'stressed', lifts);
    expect(applied).toBe(true);
    expect(recommendations[0].book.id).toBe('d');
    expect(recommendations[0].moodMemoryNote).toBe('Short Kannada fiction has helped you unwind before.');
    expect(recommendations.filter((r) => r.moodMemoryNote).map((r) => r.book.id)).toEqual(['d']);
  });

  it('is a no-op with no lifts or a different mood', () => {
    expect(applyMoodMemoryBoost(recs, 'stressed', []).applied).toBe(false);
    const other = applyMoodMemoryBoost(recs, 'sad', lifts);
    expect(other.applied).toBe(false);
    expect(other.recommendations.map((r) => r.book.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('does not use length-based lifts when the page count is a placeholder', () => {
    const estimated = [{ book: { id: 'e', language: 'English', pages: 150, pagesEstimated: true, fiction: true, categories: ['Novel'] } }];
    const lengthOnly = lifts.filter((l) => l.kind === 'combo' || l.kind === 'length');
    expect(applyMoodMemoryBoost(estimated, 'stressed', lengthOnly).applied).toBe(false);
  });
});
