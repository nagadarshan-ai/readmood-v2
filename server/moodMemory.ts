/**
 * Server-side Mood Memory: re-reads the verified reader's own sessions and
 * recomputes their lifts. The client never supplies lift data — it only says
 * which before-mood the Discover query maps to.
 */
import { computeMoodMemory, LiftGroup, MoodSessionInput, topLiftsForMood } from '../shared/moodMemory/insights.ts';
import { isMoodId, MoodId } from '../shared/moodMemory/moods.ts';
import { getAdminFirestore } from './firebaseAdmin.ts';

/** Cap on how many recent sessions we read per request. */
const MAX_SESSIONS = 300;
const READ_TIMEOUT_MS = 3000;

export interface MoodContext {
  moodBefore: MoodId;
}

/** Validates the untrusted `moodContext` from the request body. Extra fields are ignored. */
export function parseMoodContext(input: unknown): MoodContext | null {
  if (!input || typeof input !== 'object') return null;
  const moodBefore = (input as Record<string, unknown>).moodBefore;
  return isMoodId(moodBefore) ? { moodBefore } : null;
}

const SESSION_FIELDS = ['date', 'createdAt', 'moodBefore', 'moodAfter', 'helped', 'attrs'] as const;

export async function loadServerMoodLifts(uid: string, mood: MoodId): Promise<LiftGroup[]> {
  const db = await getAdminFirestore();
  if (!db) return [];
  const read = db
    .collection('users')
    .doc(uid)
    .collection('sessions')
    .orderBy('createdAt', 'desc')
    .limit(MAX_SESSIONS)
    .select(...SESSION_FIELDS)
    .get();
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), READ_TIMEOUT_MS));
  const snap = await Promise.race([read, timeout]);
  if (!snap) {
    console.warn('Mood Memory: session read timed out; ranking without personalisation.');
    return [];
  }
  const sessions: MoodSessionInput[] = snap.docs.map((d) => d.data() as MoodSessionInput);
  return topLiftsForMood(computeMoodMemory(sessions), mood);
}
