/**
 * The books for the mood chips under the search box, kept in Firestore
 * (moodPicks/{hash}) so that every server instance has them ready. Only the
 * chips' own fixed texts are stored, never anything a reader typed.
 *
 * Best effort: without Firestore, or when it is slow, the search just runs.
 */
import { createHash } from 'node:crypto';
import { errorSummary } from '../shared/redact.ts';
import { getAdminFirestore } from './firebaseAdmin.ts';

/** Change this when the way books are picked changes, so that old lists are left behind. */
const VERSION = 1;
/** An older list is still shown at once, and replaced in the background. */
const FRESH_MS = 24 * 60 * 60_000;
const KEEP_MS = 7 * FRESH_MS;
const READ_TIMEOUT_MS = 1_000;

const docFor = async (key: string) =>
  (await getAdminFirestore())?.collection('moodPicks').doc(createHash('sha256').update(`${VERSION}:${key}`).digest('hex').slice(0, 32));

export async function readChipCache<T>(key: string): Promise<{ data: T; isFresh: boolean } | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = async () => {
    const saved = (await (await docFor(key))?.get())?.data();
    const age = Date.now() - Number(saved?.savedAt);
    return saved && age < KEEP_MS ? { data: JSON.parse(saved.json) as T, isFresh: age < FRESH_MS } : null;
  };
  try {
    return await Promise.race([read(), new Promise<null>((done) => (timer = setTimeout(() => done(null), READ_TIMEOUT_MS)))]);
  } catch (err) {
    console.error('[chip-cache] read:', errorSummary(err));
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function writeChipCache(key: string, data: unknown): Promise<void> {
  try {
    const now = Date.now();
    // A string, because Firestore rejects the undefined fields that JSON leaves out.
    await (await docFor(key))?.set({ savedAt: now, expireAt: new Date(now + KEEP_MS), json: JSON.stringify(data) });
  } catch (err) {
    console.error('[chip-cache] write:', errorSummary(err));
  }
}
