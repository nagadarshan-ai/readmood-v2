/**
 * Mood Memory insights engine — pure, deterministic, no I/O.
 *
 * Runs on the client (Insights page) and on the API (recommendation boost), so
 * both always agree. Never throws on odd input: sessions are user-written data.
 *
 *   lift          = valence(after) − valence(before)
 *   energyChange  = energy(after) − energy(before)
 *
 * Sessions are grouped by before-mood × attribute (combo, genre, language,
 * length, fiction/nonfiction). A group becomes an insight only when it has at
 * least `minSessions` sessions AND its average lift beats the reader's own
 * average for that before-mood by at least `minGap`.
 */
import { getMood, isHelped, isMoodId, MoodId, MOODS } from './moods.ts';
import { Genre, isSessionAttrs, PageBucket, SessionAttrs, SessionLanguage } from './attributes.ts';
import { utcDay } from '../format.ts';

export const MIN_SESSIONS = 3;
/** Minimum gap in valence points (scale −2…+2, so lift spans −4…+4). */
export const MIN_GAP = 0.5;
export const TIMELINE_DAYS = 30;

export type AttributeKind = 'combo' | 'genre' | 'language' | 'length' | 'kind';
const KIND_ORDER: AttributeKind[] = ['combo', 'genre', 'language', 'length', 'kind'];

export interface MoodSessionInput {
  id?: string;
  date?: string;
  createdAt?: string;
  moodBefore?: unknown;
  moodAfter?: unknown;
  helped?: unknown;
  attrs?: unknown;
}

export interface LiftGroup {
  moodBefore: MoodId;
  kind: AttributeKind;
  /** Stable attribute key, e.g. "Kannada", "short", "short|Kannada|fiction". */
  value: string;
  n: number;
  avgLift: number;
  avgEnergyChange: number;
  /** Reader's average lift for this before-mood. */
  baseline: number;
  gap: number;
  /** Ranking score: gap shrunk towards 0 for small samples. */
  score: number;
}

export interface MoodInsight extends LiftGroup {
  id: string;
  text: string;
  /** Short chip label, e.g. "Short Kannada fiction". */
  label: string;
  /** Lower-case phrase, e.g. "short Kannada fiction". */
  subject: string;
  comparedTo?: { kind: AttributeKind; value: string; subject: string; avgLift: number; n: number };
}

export interface TimelinePoint {
  date: string;
  moodBefore: MoodId;
  moodAfter: MoodId;
  beforeValence: number;
  afterValence: number;
  lift: number;
}

export interface MoodSummary {
  n: number;
  avgLift: number;
  avgEnergyChange: number;
}

export interface MoodMemoryResult {
  /** Sessions with both a before and after mood. */
  pairedCount: number;
  minSessions: number;
  /** True once there are enough paired sessions to look for patterns. */
  ready: boolean;
  overallAvgLift: number;
  byMood: Partial<Record<MoodId, MoodSummary>>;
  groups: LiftGroup[];
  /** Top personal insights, best first (at most `maxInsights`). */
  insights: MoodInsight[];
  /** "What works when you're…" — qualifying insights per before-mood, best first. */
  worksWhen: Partial<Record<MoodId, MoodInsight[]>>;
  timeline: TimelinePoint[];
}

export interface ComputeOptions {
  now?: Date;
  minSessions?: number;
  minGap?: number;
  maxInsights?: number;
}

interface Paired {
  index: number;
  date: string;
  before: MoodId;
  after: MoodId;
  lift: number;
  energyChange: number;
  helped: number | null;
  attrs: SessionAttrs | null;
}

const round2 = (x: number) => Math.round(x * 100) / 100;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

function sessionDate(s: MoodSessionInput): string {
  if (typeof s.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(s.date)) return s.date.slice(0, 10);
  if (typeof s.createdAt === 'string' && /^\d{4}-\d{2}-\d{2}/.test(s.createdAt)) return s.createdAt.slice(0, 10);
  return '';
}

function toPaired(sessions: MoodSessionInput[]): Paired[] {
  const out: Paired[] = [];
  sessions.forEach((s, index) => {
    if (!s || !isMoodId(s.moodBefore) || !isMoodId(s.moodAfter)) return;
    const before = getMood(s.moodBefore);
    const after = getMood(s.moodAfter);
    out.push({
      index,
      date: sessionDate(s),
      before: before.id,
      after: after.id,
      lift: after.valence - before.valence,
      energyChange: after.energy - before.energy,
      helped: isHelped(s.helped) ? s.helped : null,
      attrs: isSessionAttrs(s.attrs) ? s.attrs : null,
    });
  });
  return out;
}

export function comboKey(a: SessionAttrs): string {
  return `${a.pageBucket}|${a.language}|${a.fiction ? 'fiction' : 'nonfiction'}`;
}

/** The attribute values a session (or a recommended book) belongs to. */
export function attributeKeys(a: SessionAttrs, opts: { lengthKnown?: boolean } = {}): [AttributeKind, string][] {
  const lengthKnown = opts.lengthKnown !== false;
  const keys: [AttributeKind, string][] = [
    ['genre', a.genre],
    ['language', a.language],
    ['kind', a.fiction ? 'fiction' : 'nonfiction'],
  ];
  if (lengthKnown) {
    keys.unshift(['combo', comboKey(a)]);
    keys.push(['length', a.pageBucket]);
  }
  return keys;
}

// ---------------------------------------------------------------------------
// Wording. Hedged ("so far", "has lifted"), personal, never clinical.

const LENGTH_ADJ: Record<PageBucket, string> = { short: 'short', medium: 'mid-length', long: 'long' };
const LENGTH_SUBJECT: Record<PageBucket, string> = {
  short: 'shorter books (under 200 pages)',
  medium: 'mid-length books (200–400 pages)',
  long: 'longer books (over 400 pages)',
};
const LENGTH_LABEL: Record<PageBucket, string> = {
  short: 'Shorter books',
  medium: 'Mid-length books',
  long: 'Longer books',
};
const GENRE_SUBJECT: Record<Genre, string> = {
  'Self-help': 'self-help',
  Poetry: 'poetry',
  Mythology: 'mythology',
  Romance: 'romance',
  'Mystery & Thriller': 'mysteries and thrillers',
  'Fantasy & Sci-fi': 'fantasy and sci-fi',
  Humour: 'humour',
  'Memoir & Biography': 'memoirs and biographies',
  History: 'history',
  Philosophy: 'philosophy',
  Spirituality: 'spiritual reading',
  'Science & Nature': 'science and nature writing',
  Classics: 'classics',
  'Literary Fiction': 'literary fiction',
  'General Nonfiction': 'general nonfiction',
};

const capitalise = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

export function describeAttribute(kind: AttributeKind, value: string): { subject: string; label: string } {
  switch (kind) {
    case 'combo': {
      const [bucket, language, fk] = value.split('|') as [PageBucket, SessionLanguage, string];
      const lang = language && language !== 'Other' ? `${language} ` : '';
      const subject = `${LENGTH_ADJ[bucket] ?? ''} ${lang}${fk === 'nonfiction' ? 'nonfiction' : 'fiction'}`.trim();
      return { subject, label: capitalise(subject) };
    }
    case 'genre': {
      const subject = GENRE_SUBJECT[value as Genre] ?? value.toLowerCase();
      return { subject, label: capitalise(subject) };
    }
    case 'language':
      return value === 'Other'
        ? { subject: 'books in other languages', label: 'Other languages' }
        : { subject: `reading in ${value}`, label: `In ${value}` };
    case 'length':
      return {
        subject: LENGTH_SUBJECT[value as PageBucket] ?? 'books of this length',
        label: LENGTH_LABEL[value as PageBucket] ?? 'This length',
      };
    case 'kind':
      return value === 'nonfiction'
        ? { subject: 'nonfiction', label: 'Nonfiction' }
        : { subject: 'fiction', label: 'Fiction' };
  }
}

const sessionsWord = (n: number) => `${n} session${n === 1 ? '' : 's'}`;

export function insightSentence(
  mood: MoodId,
  subject: string,
  n: number,
  comparedToSubject?: string
): string {
  const versus = comparedToSubject ?? 'your usual reads';
  return `So far, ${subject} has lifted your mood more than ${versus} when you're ${getMood(mood).whenPhrase} (${sessionsWord(n)}).`;
}

/** Short line for "Why this matches you", e.g. "Short Kannada fiction has helped you unwind before." */
export function recommendationNote(mood: MoodId, kind: AttributeKind, value: string): string {
  const { subject } = describeAttribute(kind, value);
  return `${capitalise(subject)} has helped you ${getMood(mood).helpPhrase} before.`;
}

// ---------------------------------------------------------------------------

function compareGroups(a: LiftGroup, b: LiftGroup): number {
  return (
    b.score - a.score ||
    b.n - a.n ||
    KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
    a.moodBefore.localeCompare(b.moodBefore) ||
    a.value.localeCompare(b.value)
  );
}

/** A combo already implies its language, length and fiction/nonfiction — don't repeat them. */
function overlaps(a: LiftGroup, b: LiftGroup): boolean {
  if (a.moodBefore !== b.moodBefore) return false;
  if (a.kind === b.kind) return a.value === b.value;
  const [combo, other] = a.kind === 'combo' ? [a, b] : b.kind === 'combo' ? [b, a] : [null, null];
  if (!combo || !other) return false;
  const [bucket, language, fk] = combo.value.split('|');
  return (
    (other.kind === 'length' && other.value === bucket) ||
    (other.kind === 'language' && other.value === language) ||
    (other.kind === 'kind' && other.value === fk)
  );
}

export function computeMoodMemory(sessions: MoodSessionInput[], options: ComputeOptions = {}): MoodMemoryResult {
  const minSessions = options.minSessions ?? MIN_SESSIONS;
  const minGap = options.minGap ?? MIN_GAP;
  const maxInsights = options.maxInsights ?? 3;
  const now = options.now ?? new Date();

  const paired = toPaired(Array.isArray(sessions) ? sessions : []);

  // Per before-mood baseline.
  const byMoodLists = new Map<MoodId, Paired[]>();
  for (const p of paired) {
    const list = byMoodLists.get(p.before) ?? [];
    list.push(p);
    byMoodLists.set(p.before, list);
  }
  const byMood: Partial<Record<MoodId, MoodSummary>> = {};
  for (const [mood, list] of byMoodLists) {
    byMood[mood] = {
      n: list.length,
      avgLift: round2(mean(list.map((p) => p.lift))),
      avgEnergyChange: round2(mean(list.map((p) => p.energyChange))),
    };
  }

  // Groups: before-mood × attribute.
  const buckets = new Map<string, { mood: MoodId; kind: AttributeKind; value: string; members: Paired[] }>();
  for (const p of paired) {
    if (!p.attrs) continue;
    for (const [kind, value] of attributeKeys(p.attrs)) {
      const key = `${p.before}::${kind}::${value}`;
      const bucket = buckets.get(key) ?? { mood: p.before, kind, value, members: [] };
      bucket.members.push(p);
      buckets.set(key, bucket);
    }
  }

  const memberSets = new Map<LiftGroup, Set<number>>();
  const groups: LiftGroup[] = [];
  for (const b of buckets.values()) {
    const avgLift = mean(b.members.map((m) => m.lift));
    const baseline = mean(byMoodLists.get(b.mood)!.map((m) => m.lift));
    const n = b.members.length;
    const gap = avgLift - baseline;
    const group: LiftGroup = {
      moodBefore: b.mood,
      kind: b.kind,
      value: b.value,
      n,
      avgLift: round2(avgLift),
      avgEnergyChange: round2(mean(b.members.map((m) => m.energyChange))),
      baseline: round2(baseline),
      gap: round2(gap),
      score: round2((gap * n) / (n + 2)),
    };
    groups.push(group);
    memberSets.set(group, new Set(b.members.map((m) => m.index)));
  }
  groups.sort(compareGroups);

  const qualifies = (g: LiftGroup) => g.n >= minSessions && g.gap >= minGap;

  const toInsight = (g: LiftGroup): MoodInsight => {
    const { subject, label } = describeAttribute(g.kind, g.value);
    const mine = memberSets.get(g)!;
    // Contrast with a clearly weaker, non-overlapping group for the same mood.
    const comparable = groups
      .filter(
        (o) =>
          o !== g &&
          o.moodBefore === g.moodBefore &&
          (o.kind === g.kind || (g.kind === 'combo' && o.kind === 'genre')) &&
          o.n >= minSessions &&
          o.avgLift <= g.avgLift - minGap &&
          [...memberSets.get(o)!].every((i) => !mine.has(i))
      )
      // Lowest lift first; on a tie prefer a genre ("self-help") over a combo label.
      .sort(
        (a, b) =>
          a.avgLift - b.avgLift ||
          Number(b.kind === 'genre') - Number(a.kind === 'genre') ||
          b.n - a.n ||
          a.value.localeCompare(b.value)
      )[0];
    const comparedTo = comparable
      ? {
          kind: comparable.kind,
          value: comparable.value,
          subject: describeAttribute(comparable.kind, comparable.value).subject,
          avgLift: comparable.avgLift,
          n: comparable.n,
        }
      : undefined;
    return {
      ...g,
      id: `${g.moodBefore}:${g.kind}:${g.value}`,
      subject,
      label,
      comparedTo,
      text: insightSentence(g.moodBefore, subject, g.n, comparedTo?.subject),
    };
  };

  // Same mood and one group's sessions contain the other's: it would say the same thing twice.
  const nested = (a: LiftGroup, b: LiftGroup) => {
    if (a.moodBefore !== b.moodBefore) return false;
    const A = memberSets.get(a)!;
    const B = memberSets.get(b)!;
    const [small, big] = A.size <= B.size ? [A, B] : [B, A];
    return [...small].every((i) => big.has(i));
  };

  const pick = (candidates: LiftGroup[], max: number): MoodInsight[] => {
    const chosen: LiftGroup[] = [];
    for (const g of candidates) {
      if (chosen.length >= max) break;
      if (chosen.some((c) => overlaps(c, g) || nested(c, g))) continue;
      chosen.push(g);
    }
    return chosen.map(toInsight);
  };

  const qualifying = groups.filter(qualifies);
  const insights = paired.length >= minSessions ? pick(qualifying, maxInsights) : [];

  const worksWhen: Partial<Record<MoodId, MoodInsight[]>> = {};
  if (paired.length >= minSessions) {
    for (const mood of MOODS) {
      const list = pick(
        qualifying.filter((g) => g.moodBefore === mood.id),
        3
      );
      if (list.length) worksWhen[mood.id] = list;
    }
  }

  const cutoff = utcDay(new Date(now.getTime() - TIMELINE_DAYS * 24 * 60 * 60 * 1000));
  const today = utcDay(now);
  const timeline: TimelinePoint[] = paired
    .filter((p) => p.date && p.date >= cutoff && p.date <= today)
    .sort((a, b) => a.date.localeCompare(b.date) || a.index - b.index)
    .map((p) => ({
      date: p.date,
      moodBefore: p.before,
      moodAfter: p.after,
      beforeValence: getMood(p.before).valence,
      afterValence: getMood(p.after).valence,
      lift: p.lift,
    }));

  return {
    pairedCount: paired.length,
    minSessions,
    ready: paired.length >= minSessions,
    overallAvgLift: round2(mean(paired.map((p) => p.lift))),
    byMood,
    groups,
    insights,
    worksWhen,
    timeline,
  };
}

/** Lifts worth boosting for a before-mood, best first. */
export function topLiftsForMood(
  result: MoodMemoryResult,
  mood: MoodId,
  options: { max?: number; minSessions?: number; minGap?: number } = {}
): LiftGroup[] {
  const minSessions = options.minSessions ?? result.minSessions;
  const minGap = options.minGap ?? MIN_GAP;
  return result.groups
    .filter((g) => g.moodBefore === mood && g.n >= minSessions && g.gap >= minGap)
    .slice(0, options.max ?? 5);
}
