/**
 * Seeds 30 days of FAKE anonymous events (random anonIds, no real readers), then
 * runs the rollup for each day so /admin has something to show.
 *
 *   # Local emulators (default, recommended):
 *   firebase emulators:start --only firestore,auth --project demo-readmood
 *   npm run seed:analytics
 *   npm run seed:analytics -- --remove        # delete the seeded data again
 *
 *   # The real project (adds fake numbers to production stats!):
 *   npm run seed:analytics -- --production --readers 120
 *   npm run seed:analytics -- --production --remove
 *
 * Every seeded document carries seed: true. --remove deletes them and re-runs the
 * rollup for those days, so stats_daily goes back to real events only.
 */
import dotenv from 'dotenv';
import { randomBytes } from 'node:crypto';

dotenv.config({ path: '.env.local' });
dotenv.config();

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(`--${n}`);
const value = (n: string, d: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : d;
};
const production = flag('production');
const DAYS = Number(value('days', '30'));
const READERS = Number(value('readers', production ? '120' : '450'));

if (!production) {
  process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8181';
  process.env.FIREBASE_AUTH_EMULATOR_HOST ||= '127.0.0.1:9199';
  process.env.FIREBASE_PROJECT_ID ||= 'demo-readmood';
  process.env.FIRESTORE_DATABASE_ID ||= '(default)';
}

const { getAdminFirestore } = await import('../server/firebaseAdmin.ts');
const { runRollup } = await import('../server/analytics/rollupJob.ts');
const { addDays, dayOf, dayRange, MISS_MIN_READERS } = await import('../shared/analytics/events.ts');
const { timeKey } = await import('../server/analytics/metrics.ts');
type AnalyticsEvent = import('../shared/analytics/events.ts').AnalyticsEvent;

const db = await getAdminFirestore();
if (!db) {
  console.error(production ? 'FIREBASE_SERVICE_ACCOUNT is missing or invalid.' : 'Could not reach the Firestore emulator.');
  process.exit(1);
}
console.log(`Target: ${production ? 'PRODUCTION project' : `emulator ${process.env.FIRESTORE_EMULATOR_HOST}`}`);

const yesterday = addDays(dayOf(), -1);
const first = addDays(yesterday, -(DAYS - 1));
const days = dayRange(first, yesterday);

async function commitAll(writes: ((b: FirebaseFirestore.WriteBatch) => void)[]) {
  for (let i = 0; i < writes.length; i += 400) {
    const batch = db!.batch();
    writes.slice(i, i + 400).forEach((w) => w(batch));
    await batch.commit();
  }
}

async function deleteWhere(q: FirebaseFirestore.Query): Promise<number> {
  const snap = await q.get();
  await commitAll(snap.docs.map((d) => (b) => b.delete(d.ref)));
  return snap.size;
}

if (flag('remove')) {
  const events = await deleteWhere(db.collection('events').where('seed', '==', true));
  const misses = await deleteWhere(db.collection('search_misses').where('seed', '==', true));
  const metrics = await deleteWhere(db.collection('api_metrics').where('seed', '==', true));
  const users = production ? 0 : await deleteWhere(db.collection('users').where('seed', '==', true));
  console.log(`Removed ${events} events, ${misses} misses, ${metrics} metric docs, ${users} placeholder users.`);
  for (const d of days) await runRollup(db, { day: d, purge: false });
  console.log(`Re-ran the rollup for ${days.length} days (real events only).`);
  process.exit(0);
}

// ---------------------------------------------------------------------------

const rand = Math.random;
const pick = <T,>(items: [T, number][]): T => {
  let r = rand() * items.reduce((a, [, w]) => a + w, 0);
  for (const [v, w] of items) if ((r -= w) <= 0) return v;
  return items[0][0];
};
const MOODS: [string, number][] = [['stressed', 22], ['sad', 12], ['tired', 14], ['bored', 10], ['calm', 9], ['anxious', 11], ['inspired', 12], ['content', 5], ['other', 9]];
const LANGS: [string, number][] = [['any', 40], ['English', 30], ['Kannada', 12], ['Hindi', 11], ['Tamil', 7]];
const MISSES = ['books like the alchemist', 'kannada poetry for monsoon', 'something for exam stress', 'short tamil stories', 'hindi detective novel', 'cozy mystery with cats', 'grief after losing a pet', 'books like ikigai'];

const events: AnalyticsEvent[] = [];
const missHits: { query: string; anonId: string; day: string }[] = [];
const ev = (type: AnalyticsEvent['type'], day: string, anonId: string | null, props: Record<string, string> = {}) =>
  events.push({ type, day, anonId, props, seed: true });

for (let r = 0; r < READERS; r += 1) {
  const anonId = `seed_${randomBytes(8).toString('hex')}`;
  const signupOffset = Math.floor(rand() * (DAYS + 20)) - 20; // some readers joined before the window
  const source = pick<string>([['direct', 60], ['gift', 20], ['other', 15], ['invite', 5]]);
  const engagement = 0.4 + rand() * 0.9;
  days.forEach((day, i) => {
    const age = i - signupOffset;
    if (age < 0) return;
    if (age === 0) {
      ev('signup', day, anonId, { source });
      if (source === 'gift') ev('signup_from_gift', day, anonId);
      if (rand() < 0.74) ev('onboarding_completed', day, anonId);
    }
    const pActive = age === 0 ? 1 : Math.min(0.95, engagement * (0.1 + 0.45 * Math.exp(-age / 6)));
    if (rand() > pActive) return;
    ev('session_start', day, anonId);
    const searches = 1 + Math.floor(rand() * 2.5);
    for (let s = 0; s < searches; s += 1) {
      const mood = pick(MOODS);
      const language = pick(LANGS);
      ev('mood_search', day, anonId, { mood, language });
      if (rand() < 0.86) ev('results_shown', day, anonId, { mood, language });
      else {
        ev('search_miss', day, anonId, { mood, language });
        missHits.push({ query: MISSES[Math.floor(rand() * rand() * MISSES.length)], anonId, day });
      }
      if (rand() < 0.5) ev(rand() < (mood === 'stressed' ? 0.78 : 0.66) ? 'fits_my_mood' : 'not_my_mood', day, anonId, { mood, language });
    }
    if (rand() < (age === 0 ? 0.55 : 0.32)) ev('add_to_shelf', day, anonId, { shelf: pick([['want_to_read', 70], ['currently_reading', 25], ['finished', 5]]) });
    if (rand() < 0.42 * engagement) {
      ev('reading_session_logged', day, anonId, {
        minutes: pick([['1-15', 25], ['16-30', 40], ['31-60', 25], ['60+', 10]]),
        pages: pick([['1-10', 25], ['11-30', 45], ['31-60', 22], ['60+', 8]]),
      });
      if (rand() < 0.6) ev('mood_after_logged', day, anonId, { lift: pick([['better', 56], ['same', 34], ['worse', 10]]) });
    }
    if (rand() < 0.04) {
      ev('gift_created', day, anonId);
      if (rand() < 0.7) ev('gift_opened', day, null);
      if (rand() < 0.35) ev('gift_reacted', day, null);
    }
  });
}

console.log(`Writing ${events.length} fake events for ${READERS} fake readers over ${DAYS} days…`);
await commitAll(events.map((e) => (b) => b.set(db.collection('events').doc(), e)));

// Search misses: same shape the API writes, text only for queries with >= 3 readers.
const byQuery = new Map<string, { readers: Set<string>; firstDay: string; lastDay: string }>();
for (const h of missHits) {
  const m = byQuery.get(h.query) || { readers: new Set<string>(), firstDay: h.day, lastDay: h.day };
  m.readers.add(h.anonId);
  if (h.day < m.firstDay) m.firstDay = h.day;
  if (h.day > m.lastDay) m.lastDay = h.day;
  byQuery.set(h.query, m);
}
await commitAll(
  [...byQuery].map(([query, m], i) => (b) =>
    b.set(db.collection('search_misses').doc(`seed_${i}`), {
      query: m.readers.size >= MISS_MIN_READERS ? query : null,
      readers: m.readers.size,
      readerKeys: [],
      firstDay: m.firstDay,
      lastDay: m.lastDay,
      seed: true,
    })
  )
);

// API metrics for System health (last 7 days).
const metricWrites: ((b: FirebaseFirestore.WriteBatch) => void)[] = [];
for (const day of days.slice(-7)) {
  for (const [route, base, typical] of [['pipeline', 900, 1400], ['gifts', 120, 180], ['events', 2500, 70], ['admin', 40, 160], ['quotes', 300, 90]] as const) {
    const count = Math.round(base * (0.8 + rand() * 0.4));
    const ms: Record<string, number> = {};
    for (let i = 0; i < count; i += 1) {
      const k = timeKey(typical * Math.exp((rand() - 0.5) * 1.6) * (rand() < 0.06 ? 4 : 1));
      ms[k] = (ms[k] || 0) + 1;
    }
    metricWrites.push((b) => b.set(db.collection('api_metrics').doc(`${day}__${route}__seed`), { day, route, count, errors: Math.round(count * rand() * 0.01), ms, seed: true }));
  }
}
await commitAll(metricWrites);

// Emulator only: placeholder user docs so "Total readers" isn't empty.
if (!production) {
  await commitAll(Array.from({ length: READERS }, (_, i) => (b: FirebaseFirestore.WriteBatch) => b.set(db.collection('users').doc(`seed-reader-${i}`), { seed: true })));
}

console.log('Rolling up each day…');
for (const d of days) await runRollup(db, { day: d, purge: false });
console.log(`✓ Done. ${days[0]} → ${days[days.length - 1]} are in stats_daily. Open /admin.`);
process.exit(0);
