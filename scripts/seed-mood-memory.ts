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
import { BookLike, snapshotBookAttrs } from '../shared/moodMemory/attributes.ts';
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

/** Stand-ins for real books: Mood Memory reads only these attributes. */
const BOOKS = {
  'seed-kannada-novella': { language: 'Kannada', fiction: true, pages: 112, categories: ['Nature'] },
  'seed-kannada-novel': { language: 'Kannada', fiction: true, pages: 172, categories: ['Philosophy'] },
  'seed-long-history': { language: 'English', fiction: false, pages: 650, categories: ['History'] },
  'seed-satire': { language: 'Hindi', fiction: true, pages: 350, categories: ['Satire'] },
  'seed-rural-tragedy': { language: 'Hindi', fiction: true, pages: 368, categories: ['Social Realism'] },
  'seed-tamil-novel': { language: 'Tamil', fiction: true, pages: 192, categories: ['Literary Fiction'] },
  'seed-essays': { language: 'English', fiction: false, pages: 432, categories: ['Essays'] },
  'seed-poetry': { language: 'English', fiction: false, pages: 128, categories: ['Poetry'] },
  'seed-myth-retelling': { language: 'English', fiction: true, pages: 360, categories: ['Mythology'] },
} satisfies Record<string, BookLike>;

type Plan = [bookId: keyof typeof BOOKS, before: MoodId, after: MoodId | null, helped: Helped | null];

const PLAN: Plan[] = [
  // stressed × short Kannada fiction → clearly better
  ['seed-kannada-novella', 'stressed', 'calm', 1],
  ['seed-kannada-novel', 'stressed', 'content', 1],
  ['seed-kannada-novella', 'stressed', 'calm', 1],
  ['seed-kannada-novel', 'stressed', 'calm', 1],
  ['seed-kannada-novella', 'stressed', 'content', 1],
  // stressed × long history → not much change
  ['seed-long-history', 'stressed', 'stressed', 0],
  ['seed-long-history', 'stressed', 'tired', 0],
  ['seed-long-history', 'stressed', 'stressed', -1],
  // sad × humour (satire) → lifts
  ['seed-satire', 'sad', 'content', 1],
  ['seed-satire', 'sad', 'calm', 1],
  ['seed-satire', 'sad', 'content', 1],
  // sad × rural tragedy → stays low
  ['seed-rural-tragedy', 'sad', 'sad', 0],
  ['seed-rural-tragedy', 'sad', 'tired', -1],
  ['seed-rural-tragedy', 'sad', 'sad', 0],
  // tired: under the threshold on purpose
  ['seed-tamil-novel', 'tired', 'calm', 1],
  ['seed-tamil-novel', 'tired', 'content', 1],
  ['seed-essays', 'tired', 'tired', 0],
  ['seed-essays', 'tired', 'bored', -1],
  // before-mood only (after prompt skipped)
  ['seed-poetry', 'calm', null, null],
  ['seed-myth-retelling', 'bored', null, null],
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
    attrs: snapshotBookAttrs(BOOKS[bookId]),
  };
  if (after) session.moodAfter = after;
  if (helped !== null) session.helped = helped;
  batch.set(sessionsRef.doc(id), session);
});

await batch.commit();
console.log(`Seeded ${PLAN.length} Mood Memory sessions for users/${uid}/sessions.`);
console.log('Open Insights → Mood Memory, or Library → History, signed in as that user.');
process.exit(0);
