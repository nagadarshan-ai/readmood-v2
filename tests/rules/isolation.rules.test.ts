/**
 * Least privilege, swept across every path the app uses:
 *  - a reader can read and write only their own users/{uid}/** data;
 *  - another reader and signed-out visitors get nothing;
 *  - server-only collections (analytics, admin, gift internals, rate limits)
 *    and any collection the rules don't name are closed to every client,
 *    whatever claims the token carries;
 *  - Cloud Storage is closed to browsers (only the server touches it).
 * Run with: npm run test:rules
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, initializeTestEnvironment, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, setDoc } from 'firebase/firestore';
import { getBytes, ref, uploadString } from 'firebase/storage';

let env: RulesTestEnvironment;
const ALICE = 'alice';
const BOB = 'bob';

/** Every per-reader path, with a document the owner may write. */
const USER_DOCS: [string, Record<string, unknown>][] = [
  ['', { name: 'Alice', createdAt: '2026-11-01' }],
  ['readerCard/main', { theme: 'paper' }],
  ['shelf/book-1', { bookId: 'book-1', shelf: 'want_to_read' }],
  ['sessions/s1', { id: 's1', bookId: 'book-1', pagesRead: 10, durationMinutes: 20, date: '2026-11-01', createdAt: '2026-11-01' }],
  ['insights/moodMemory', { version: 1, computedAt: '2026-11-01', sessionCount: 3, result: {} }],
  ['plans/2026', { annualBooks: 12 }],
  ['sharePreferences/default', { public: false }],
  ['recentMoods/m1', { text: 'calm', createdAt: '2026-11-01' }],
  ['moodFeedback/book-1', { bookId: 'book-1', bookTitle: 'Book One', mood: 'calm', fits: true, timestamp: '2026-11-01T10:00:00.000Z' }],
  ['customBooks/custom-book-1', { id: 'custom-book-1', title: 'My Own Book', authors: ['Me'], pages: 120, createdAt: '2026-11-01' }],
  ['settings/discover', { filters: { language: 'Kannada', length: 'short', kind: 'any' }, lastMood: 'calm', lastMoodAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-01' }],
  ['avatar/current', { dataUrl: 'data:image/jpeg;base64,AAAA', updatedAt: '2026-11-01' }],
];
/** Per-reader paths only the server writes. */
const USER_SERVER_DOCS = ['giftsPrivate/g1', 'notifications/n1'];

const SERVER_ONLY = [
  // analytics and admin
  'events', 'analytics_digest', 'stats_daily', 'stats_meta', 'jobs', 'search_misses', 'api_metrics', 'audit_log', 'admin_roles', 'reader_ids',
  // gift internals
  'gifts', 'giftDrafts', 'giftClaims', 'giftStats', 'reports', 'adminNotifications',
  // infrastructure
  'rateLimits', 'readingReminders', 'serverKeys',
  // anything the rules don't name
  'someFutureCollection',
];

const path = (uid: string, sub: string) => (sub ? `users/${uid}/${sub}` : `users/${uid}`);

beforeAll(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8181').split(':');
  const [sHost, sPort] = (process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9299').split(':');
  env = await initializeTestEnvironment({
    projectId: 'demo-readmood-isolation',
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8'), host, port: Number(port) },
    storage: { rules: readFileSync(resolve(__dirname, '../../storage.rules'), 'utf8'), host: sHost, port: Number(sPort) },
  });
});
afterAll(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const [sub, data] of USER_DOCS) await setDoc(doc(db, path(ALICE, sub)), data);
    for (const sub of USER_SERVER_DOCS) await setDoc(doc(db, path(ALICE, sub)), { giftId: 'g1', createdAt: '2026-11-01' });
    for (const c of SERVER_ONLY) await setDoc(doc(db, c, 'x'), { n: 1 });
  });
});

const alice = () => env.authenticatedContext(ALICE, { email_verified: true }).firestore();
const bob = () => env.authenticatedContext(BOB, { email_verified: true }).firestore();
const bobOwner = () => env.authenticatedContext(BOB, { email_verified: true, role: 'owner' }).firestore();
const anon = () => env.unauthenticatedContext().firestore();

describe('a reader’s own data', () => {
  it.each(USER_DOCS)('Alice can read and write her own %s', async (sub, data) => {
    await assertSucceeds(getDoc(doc(alice(), path(ALICE, sub))));
    await assertSucceeds(setDoc(doc(alice(), path(ALICE, sub)), data));
  });

  it.each(USER_DOCS)('Bob (even with an owner role claim) and signed-out visitors cannot read or write Alice’s %s', async (sub, data) => {
    for (const db of [bob(), bobOwner(), anon()]) {
      await assertFails(getDoc(doc(db, path(ALICE, sub))));
      await assertFails(setDoc(doc(db, path(ALICE, sub)), data));
      await assertFails(deleteDoc(doc(db, path(ALICE, sub))));
    }
  });

  it.each(USER_DOCS.filter(([sub]) => sub.includes('/')))('nobody else can list Alice’s %s collection', async (sub) => {
    const col = `users/${ALICE}/${sub.split('/')[0]}`;
    for (const db of [bob(), anon()]) await assertFails(getDocs(collection(db, col)));
    await assertSucceeds(getDocs(collection(alice(), col)));
  });

  it.each(USER_SERVER_DOCS)('%s is written only by the server, even for its owner', async (sub) => {
    await assertFails(setDoc(doc(alice(), path(ALICE, sub.split('/')[0] + '/new')), { giftId: 'g2' }));
    for (const db of [bob(), anon()]) await assertFails(getDoc(doc(db, path(ALICE, sub))));
  });

  it('nobody can list the users collection', async () => {
    for (const db of [alice(), bob(), bobOwner(), anon()]) await assertFails(getDocs(collection(db, 'users')));
  });
});

describe('shapes of data that used to be device-only', () => {
  const own = (sub: string, data: Record<string, unknown>) => setDoc(doc(alice(), path(ALICE, sub)), data);
  const fb = { bookId: 'b1', bookTitle: 'T', mood: 'calm', fits: false, timestamp: '2026-11-01' };

  it('mood feedback: only the fixed fields, fits is a bool, bounded text', async () => {
    await assertSucceeds(own('moodFeedback/b1', fb));
    await assertSucceeds(own('moodFeedback/b1', { ...fb, bookAuthor: 'A' }));
    await assertFails(own('moodFeedback/b1', { ...fb, note: 'free text' }));
    await assertFails(own('moodFeedback/b1', { ...fb, fits: 'yes' }));
    await assertFails(own('moodFeedback/b1', { ...fb, bookTitle: 'x'.repeat(301) }));
    const { timestamp: _t, ...noTime } = fb;
    await assertFails(own('moodFeedback/b1', noTime));
  });

  it('custom books: the id must match and a title is required', async () => {
    await assertSucceeds(own('customBooks/c1', { id: 'c1', title: 'Mine' }));
    await assertFails(own('customBooks/c1', { id: 'other', title: 'Mine' }));
    await assertFails(own('customBooks/c1', { id: 'c1', title: '' }));
  });

  it('Discover settings: known filter values and mood ids only', async () => {
    await assertSucceeds(own('settings/discover', { filters: { language: 'any', length: 'long', kind: 'fiction' }, updatedAt: 'x' }));
    await assertSucceeds(own('settings/discover', { lastMood: null, lastMoodAt: null, updatedAt: 'x' }));
    await assertFails(own('settings/discover', { filters: { language: 'Klingon' } }));
    await assertFails(own('settings/discover', { lastMood: 'furious', lastMoodAt: 'x' }));
    await assertFails(own('settings/discover', { query: 'my boss is awful' }));
  });

  it('profile photo: one image data URL under ~900 KB, nothing else', async () => {
    await assertSucceeds(own('avatar/current', { dataUrl: 'data:image/png;base64,AAAA', updatedAt: 'x' }));
    await assertFails(own('avatar/other', { dataUrl: 'data:image/png;base64,AAAA', updatedAt: 'x' }));
    await assertFails(own('avatar/current', { dataUrl: 'https://evil.example/x.png', updatedAt: 'x' }));
    await assertFails(own('avatar/current', { dataUrl: 'data:text/html;base64,AAAA', updatedAt: 'x' }));
    await assertFails(own('avatar/current', { dataUrl: 'data:image/jpeg;base64,' + 'A'.repeat(900_000), updatedAt: 'x' }));
  });
});

describe.each(SERVER_ONLY)('server-only collection %s', (name) => {
  it('no client can read, list, create, update or delete — role claims don’t help', async () => {
    for (const db of [alice(), bobOwner(), anon()]) {
      await assertFails(getDoc(doc(db, name, 'x')));
      await assertFails(getDocs(collection(db, name)));
      await assertFails(setDoc(doc(db, name, 'new'), { n: 1 }));
      await assertFails(setDoc(doc(db, name, 'x'), { n: 2 }, { merge: true }));
      await assertFails(deleteDoc(doc(db, name, 'x')));
    }
  });
});

describe('Cloud Storage', () => {
  it('browsers can neither upload nor read, even their own folder', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await uploadString(ref(ctx.storage(), `users/${ALICE}/photo.txt`), 'x');
    });
    for (const ctx of [env.authenticatedContext(ALICE), env.authenticatedContext(BOB), env.unauthenticatedContext()]) {
      await assertFails(uploadString(ref(ctx.storage(), `users/${ALICE}/new.txt`), 'x'));
      await assertFails(getBytes(ref(ctx.storage(), `users/${ALICE}/photo.txt`)));
    }
    expect(true).toBe(true);
  });
});
