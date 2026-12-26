import type { ReadingSession, ShelfItem } from '../api/types';
import { countedBookMinutes, countedMinutes } from '../../shared/limits.ts';
import { isMoodId, type MoodId } from '../../shared/moodMemory/moods.ts';
import { countsAsFinished } from '../utils/readingLog';

/** Fewer sessions than this don't say how someone "mostly" feels. */
const MIN_MOOD_SESSIONS = 3;

function mostCommon<T>(values: T[]): [value: T, times: number][] {
  const times = new Map<T, number>();
  for (const v of values) times.set(v, (times.get(v) ?? 0) + 1);
  return [...times].sort((a, b) => b[1] - a[1]);
}

/** The reader's own numbers: the same books and time as Insights shows. */
export function readerFacts(shelves: ShelfItem[], sessions: ReadingSession[]) {
  const onShelves = shelves.reduce((sum, item) => sum + countedBookMinutes(item, sessions), 0);
  const inSessions = sessions.reduce((sum, s) => sum + countedMinutes(s), 0);
  const after = sessions.map((s) => s.moodAfter).filter(isMoodId);
  const [top] = mostCommon<MoodId>(after);
  return {
    books: shelves.filter(countsAsFinished).length,
    minutes: Math.max(onShelves, inSessions),
    // "Mostly" means more than half of them.
    mood: after.length >= MIN_MOOD_SESSIONS && top[1] * 2 > after.length ? top[0] : null,
    languages: mostCommon(shelves.filter((s) => s.shelf !== 'want_to_read').flatMap((s) => (s.book?.language && s.book.language !== 'Other' ? [String(s.book.language)] : [])))
      .slice(0, 2)
      .map(([language]) => language),
  };
}
