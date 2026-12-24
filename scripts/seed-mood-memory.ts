/**
 * Seeds ~20 Mood Memory sessions for one test reader so the Insights card,
 * session-history emoji and Discover boost have something to show.
 *
 *   # Against the local emulator (no credentials needed):
 *   npm run seed:mood -- --uid <uid> --emulator
 *
 *   # Against the real project (needs FIREBASE_SERVICE_ACCOUNT in .env):
 *   npm run seed:mood -- --uid <uid>
 *
 *   Add --clear to remove previously seeded sessions (ids starting "seed-mm-") first.
 *
 * Writes with the Admin SDK (bypasses rules) — use a TEST account only.
 *
 * Pattern baked in:
 *   stressed → short Kannada fiction lifts a lot (5×), long history doesn't (3×)
 *   sad      → humour lifts (3×), rural tragedy doesn't (3×)
 *   tired    → only 2 sessions per kind: below the 3-session threshold, so no insight
 *   2 sessions with a before-mood but no after-mood (skipped) — ignored by insights
 */
import 'dotenv/config';
import { CATALOG_BOOKS } from '../src/api/catalog.ts';
import { snapshotBookAttrs } from '../shared/moodMemory/attributes.ts';
import { Helped, MoodId } from '../shared/moodMemory/moods.ts';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const value = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const uid = value('uid');
if (!uid) {
  console.error('Usage: npm run seed:mood -- --uid <uid> [--emulator] [--clear]');
  process.exit(1);
}

if (flag('emulator')) {
  process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8181';
  process.env.FIREBASE_PROJECT_ID ||= 'demo-readmood';
  process.env.FIRESTORE_DATABASE_ID ||= '(default)';
}

const { getAdminFirestore } = await import('../server/firebaseAdmin.ts');

type Plan = [bookId: string, before: MoodId, after: MoodId | null, helped: Helped | null];

const PLAN: Plan[] = [
  // stressed × short Kannada fiction → clearly better
  ['book-7', 'stressed', 'calm', 1],
  ['book-13', 'stressed', 'content', 1],
  ['book-7', 'stressed', 'calm', 1],
  ['book-13', 'stressed', 'calm', 1],
  ['book-7', 'stressed', 'content', 1],
  // stressed × long history → not much change
  ['book-10', 'stressed', 'stressed', 0],
  ['book-10', 'stressed', 'tired', 0],
  ['book-10', 'stressed', 'stressed', -1],
  // sad × humour (Raag Darbari, satire) → lifts
  ['book-2', 'sad', 'content', 1],
  ['book-2', 'sad', 'calm', 1],
  ['book-2', 'sad', 'content', 1],
  // sad × rural tragedy → stays low
  ['book-3', 'sad', 'sad', 0],
  ['book-3', 'sad', 'tired', -1],
  ['book-3', 'sad', 'sad', 0],
  // tired: under the threshold on purpose
  ['book-14', 'tired', 'calm', 1],
  ['book-14', 'tired', 'content', 1],
  ['book-15', 'tired', 'tired', 0],
  ['book-15', 'tired', 'bored', -1],
  // before-mood only (after prompt skipped)
  ['book-11', 'calm', null, null],
  ['book-8', 'bored', null, null],
];

const db = await getAdminFirestore();
if (!db) {
  console.error('No Firestore credentials. Set FIREBASE_SERVICE_ACCOUNT, or pass --emulator.');
  process.exit(1);
}

const sessionsRef = db.collection('users').doc(uid).collection('sessions');

if (flag('clear')) {
  const old = await sessionsRef.where('id', '>=', 'seed-mm-').where('id', '<', 'seed-mm.').get();
  await Promise.all(old.docs.map((d) => d.ref.delete()));
  console.log(`Removed ${old.size} previously seeded sessions.`);
}

const now = Date.now();
const DAY = 24 * 60 * 60 * 1000;
const batch = db.batch();

PLAN.forEach(([bookId, before, after, helped], i) => {
  const book = CATALOG_BOOKS.find((b) => b.id === bookId);
  if (!book) throw new Error(`Unknown mock book ${bookId}`);
  // Spread over the last ~28 days, newest last, some days with two sessions.
  const at = new Date(now - (28 - Math.floor(i * 1.4)) * DAY + (i % 2) * 3 * 60 * 60 * 1000);
  const id = `seed-mm-${String(i + 1).padStart(2, '0')}`;
  const session: Record<string, unknown> = {
    id,
    bookId,
    pagesRead: 15 + ((i * 7) % 30),
    durationMinutes: 20 + ((i * 5) % 40),
    date: at.toISOString().slice(0, 10),
    createdAt: at.toISOString(),
    moodBefore: before,
    moodSource: i % 3 === 0 ? 'discover' : 'manual',
    attrs: snapshotBookAttrs(book),
  };
  if (after) session.moodAfter = after;
  if (helped !== null) session.helped = helped;
  batch.set(sessionsRef.doc(id), session);
});

await batch.commit();
console.log(`Seeded ${PLAN.length} Mood Memory sessions for users/${uid}/sessions.`);
console.log('Open Insights → Mood Memory, or Library → History, signed in as that user.');
process.exit(0);
