/**
 * Firestore rules tests for Mood Memory. Run with:  npm run test:rules
 * (starts the Firestore emulator via firebase-tools; needs Java 11+).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, deleteField, doc, getDoc, getDocs, collection, setDoc, updateDoc } from 'firebase/firestore';

let env: RulesTestEnvironment;

const ALICE = 'alice';
const BOB = 'bob';

const baseSession = {
  id: 'sess-1',
  bookId: 'book-7',
  pagesRead: 20,
  durationMinutes: 30,
  date: '2026-11-01',
  createdAt: '2026-11-01T10:00:00.000Z',
};

const moodSession = {
  ...baseSession,
  moodBefore: 'stressed',
  moodAfter: 'calm',
  moodSource: 'discover',
  helped: 1,
  attrs: { language: 'Kannada', fiction: true, pageBucket: 'short', genre: 'Literary Fiction' },
};

const aliceDb = () => env.authenticatedContext(ALICE).firestore();
const bobDb = () => env.authenticatedContext(BOB).firestore();
const anonDb = () => env.unauthenticatedContext().firestore();

beforeAll(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8181').split(':');
  env = await initializeTestEnvironment({
    projectId: 'demo-readmood',
    firestore: {
      rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8'),
      host,
      port: Number(port),
    },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users', ALICE, 'sessions', 'sess-1'), moodSession);
    await setDoc(doc(db, 'users', ALICE, 'insights', 'moodMemory'), {
      version: 1,
      computedAt: '2026-11-01T10:00:00.000Z',
      sessionCount: 1,
      result: { pairedCount: 1 },
    });
    await setDoc(doc(db, 'users', ALICE, 'settings', 'moodMemory'), { promptsEnabled: true });
  });
});

describe('owner-only access to mood data', () => {
  it('lets Alice read her own sessions, insights and settings', async () => {
    await assertSucceeds(getDoc(doc(aliceDb(), 'users', ALICE, 'sessions', 'sess-1')));
    await assertSucceeds(getDocs(collection(aliceDb(), 'users', ALICE, 'sessions')));
    await assertSucceeds(getDoc(doc(aliceDb(), 'users', ALICE, 'insights', 'moodMemory')));
    await assertSucceeds(getDoc(doc(aliceDb(), 'users', ALICE, 'settings', 'moodMemory')));
  });

  it("does not let Bob read Alice's moods", async () => {
    await assertFails(getDoc(doc(bobDb(), 'users', ALICE, 'sessions', 'sess-1')));
    await assertFails(getDocs(collection(bobDb(), 'users', ALICE, 'sessions')));
    await assertFails(getDoc(doc(bobDb(), 'users', ALICE, 'insights', 'moodMemory')));
    await assertFails(getDocs(collection(bobDb(), 'users', ALICE, 'insights')));
    await assertFails(getDoc(doc(bobDb(), 'users', ALICE, 'settings', 'moodMemory')));
  });

  it("does not let Bob write or delete Alice's moods", async () => {
    await assertFails(updateDoc(doc(bobDb(), 'users', ALICE, 'sessions', 'sess-1'), { moodAfter: 'sad' }));
    await assertFails(setDoc(doc(bobDb(), 'users', ALICE, 'sessions', 'sess-2'), { ...moodSession, id: 'sess-2' }));
    await assertFails(deleteDoc(doc(bobDb(), 'users', ALICE, 'sessions', 'sess-1')));
    await assertFails(
      setDoc(doc(bobDb(), 'users', ALICE, 'insights', 'moodMemory'), { version: 1, computedAt: 'x', result: {} })
    );
  });

  it('does not let signed-out visitors read moods', async () => {
    await assertFails(getDoc(doc(anonDb(), 'users', ALICE, 'sessions', 'sess-1')));
    await assertFails(getDoc(doc(anonDb(), 'users', ALICE, 'insights', 'moodMemory')));
  });
});

describe('session validation', () => {
  const ref = (id = 'sess-2') => doc(aliceDb(), 'users', ALICE, 'sessions', id);

  it('accepts a plain session without any mood fields (prompts skipped)', async () => {
    await assertSucceeds(setDoc(ref(), { ...baseSession, id: 'sess-2' }));
  });

  it('accepts a full Mood Memory session', async () => {
    await assertSucceeds(setDoc(ref(), { ...moodSession, id: 'sess-2' }));
  });

  it('rejects moods outside the allowed set', async () => {
    await assertFails(setDoc(ref(), { ...moodSession, moodBefore: 'furious' }));
    await assertFails(setDoc(ref(), { ...moodSession, moodAfter: 'Calm' }));
    await assertFails(setDoc(ref(), { ...moodSession, moodAfter: null }));
    await assertFails(updateDoc(doc(aliceDb(), 'users', ALICE, 'sessions', 'sess-1'), { moodAfter: 'ecstatic' }));
  });

  it('rejects helped values outside [-1, 0, 1]', async () => {
    await assertFails(setDoc(ref(), { ...moodSession, helped: 2 }));
    await assertFails(setDoc(ref(), { ...moodSession, helped: 0.5 }));
    await assertFails(setDoc(ref(), { ...moodSession, helped: '1' }));
    await assertSucceeds(setDoc(ref('sess-3'), { ...moodSession, helped: -1 }));
    await assertSucceeds(setDoc(ref('sess-4'), { ...moodSession, helped: 0 }));
  });

  it('rejects unknown moodSource values, bad attrs and unexpected fields', async () => {
    await assertFails(setDoc(ref(), { ...moodSession, moodSource: 'friend' }));
    await assertFails(setDoc(ref(), { ...moodSession, attrs: { ...moodSession.attrs, pageBucket: 'huge' } }));
    await assertFails(setDoc(ref(), { ...moodSession, attrs: { ...moodSession.attrs, extra: 1 } }));
    await assertFails(setDoc(ref(), { ...moodSession, diagnosis: 'x' }));
  });

  it('rejects impossible numbers and very long notes', async () => {
    await assertFails(setDoc(ref(), { ...baseSession, durationMinutes: 7.6e26 }));
    await assertFails(setDoc(ref(), { ...baseSession, durationMinutes: -5 }));
    await assertFails(setDoc(ref(), { ...baseSession, durationMinutes: '30' }));
    await assertFails(setDoc(ref(), { ...baseSession, pagesRead: 1e9 }));
    await assertFails(setDoc(ref(), { ...baseSession, notes: 'x'.repeat(10001) }));
    await assertSucceeds(setDoc(ref(), { ...baseSession, durationMinutes: 720, notes: 'x'.repeat(2000) }));
  });

  it('still lets Alice update documents saved before the limits', async () => {
    const session = ref('sess-old');
    const book = doc(aliceDb(), 'users', ALICE, 'shelf', 'book-old');
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), session.path), { ...baseSession, id: 'sess-old', durationMinutes: 7.6e26 });
      await setDoc(doc(ctx.firestore(), book.path), { bookId: 'book-old', shelf: 'currently_reading', pagesRead: 5, totalPages: 100, minutesRead: 7.6e26 });
    });
    await assertSucceeds(updateDoc(session, { moodAfter: 'calm' }));
    await assertSucceeds(updateDoc(book, { pagesRead: 20 }));
    await assertFails(updateDoc(book, { minutesRead: 8.6e26 }));
    await assertFails(updateDoc(book, { totalPages: 1e9 }));
    await assertSucceeds(updateDoc(book, { minutesRead: 40 }));
    await assertSucceeds(deleteDoc(session));
  });

  it('limits goals and custom book pages', async () => {
    const plan = doc(aliceDb(), 'users', ALICE, 'plans', '2026');
    await assertSucceeds(setDoc(plan, { year: '2026', booksGoal: 365, pagesPerDayGoal: 500 }));
    await assertFails(setDoc(plan, { year: '2026', booksGoal: 366, pagesPerDayGoal: 9 }));
    const custom = doc(aliceDb(), 'users', ALICE, 'customBooks', 'c1');
    await assertSucceeds(setDoc(custom, { id: 'c1', title: 'Mine', pages: 5000 }));
    await assertFails(setDoc(custom, { id: 'c1', title: 'Mine', pages: 1e9 }));
  });

  it('lets Alice add an after-mood later and clear her mood fields', async () => {
    const r = doc(aliceDb(), 'users', ALICE, 'sessions', 'sess-1');
    await assertSucceeds(updateDoc(r, { moodAfter: 'content', helped: 0 }));
    await assertSucceeds(
      updateDoc(r, { moodBefore: deleteField(), moodAfter: deleteField(), moodSource: deleteField(), helped: deleteField() })
    );
  });
});

describe('insights and settings', () => {
  it('lets Alice write and delete her insights cache', async () => {
    const r = doc(aliceDb(), 'users', ALICE, 'insights', 'moodMemory');
    await assertSucceeds(setDoc(r, { version: 1, computedAt: '2026-11-02T00:00:00Z', sessionCount: 3, result: {} }));
    await assertFails(setDoc(r, { version: 1, computedAt: '2026-11-02T00:00:00Z', result: {}, sharedWith: 'everyone' }));
    await assertSucceeds(deleteDoc(r));
  });

  it('validates the mood prompts setting', async () => {
    const r = doc(aliceDb(), 'users', ALICE, 'settings', 'moodMemory');
    await assertSucceeds(setDoc(r, { promptsEnabled: false, updatedAt: '2026-11-02T00:00:00Z' }));
    await assertFails(setDoc(r, { promptsEnabled: 'no' }));
    await assertFails(setDoc(doc(aliceDb(), 'users', ALICE, 'settings', 'other'), { promptsEnabled: true }));
  });
});
