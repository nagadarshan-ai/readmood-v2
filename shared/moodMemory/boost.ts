/**
 * Recommendation ranking boost from Mood Memory lifts. Pure; used by the API
 * after it has re-computed the lifts from the reader's own Firestore sessions.
 *
 * Each book keeps a base score from its original position (1.0 → 0.5), then
 * gains up to BOOST_WEIGHT × boost. Specific matches ("short Kannada fiction")
 * count far more than broad ones ("fiction"), so a strong personal pattern can
 * lift a book to the top while the original order still breaks ties.
 */
import { snapshotBookAttrs, BookLike } from './attributes.ts';
import { AttributeKind, attributeKeys, LiftGroup, recommendationNote } from './insights.ts';
import { MoodId } from './moods.ts';

const BOOST_WEIGHT = 0.5;
const MAX_BOOST = 1.5;
/** Extra matches beyond the best one add this fraction of their weight. */
const EXTRA_MATCH_FACTOR = 0.25;

const SPECIFICITY: Record<AttributeKind, number> = {
  combo: 1,
  genre: 0.9,
  language: 0.8,
  length: 0.6,
  kind: 0.4,
};

/** Too broad to be worth a "why this matches you" line on its own. */
const NO_NOTE_KINDS = new Set<AttributeKind>(['kind']);

export interface BoostableRec {
  book: BookLike & { pagesEstimated?: boolean };
  moodMemoryNote?: string;
}

export interface BoostResult<T> {
  recommendations: T[];
  /** True when at least one book matched a lift. */
  applied: boolean;
}

export function applyMoodMemoryBoost<T extends BoostableRec>(
  recs: T[],
  mood: MoodId,
  lifts: LiftGroup[]
): BoostResult<T> {
  const relevant = lifts.filter((l) => l.moodBefore === mood && l.score > 0);
  if (!relevant.length || !recs.length) return { recommendations: recs, applied: false };

  let applied = false;
  const scored = recs.map((rec, idx) => {
    const attrs = snapshotBookAttrs(rec.book || {});
    const keys = attributeKeys(attrs, { lengthKnown: Boolean(rec.book?.pages) && !rec.book?.pagesEstimated });
    const weighted = relevant
      .filter((l) => keys.some(([k, v]) => k === l.kind && v === l.value))
      .map((l) => ({ lift: l, weight: l.score * SPECIFICITY[l.kind] }))
      .sort((a, b) => b.weight - a.weight);

    const base = 1 - (0.5 * idx) / recs.length;
    if (!weighted.length) return { rec, idx, total: base };

    applied = true;
    const boost = Math.min(
      MAX_BOOST,
      weighted[0].weight + EXTRA_MATCH_FACTOR * weighted.slice(1).reduce((sum, w) => sum + w.weight, 0)
    );
    const noteLift = weighted.find((w) => !NO_NOTE_KINDS.has(w.lift.kind))?.lift;
    const out: T = noteLift
      ? { ...rec, moodMemoryNote: recommendationNote(mood, noteLift.kind, noteLift.value) }
      : rec;
    return { rec: out, idx, total: base + BOOST_WEIGHT * boost };
  });

  scored.sort((a, b) => b.total - a.total || a.idx - b.idx);
  return { recommendations: scored.map((s) => s.rec), applied };
}
