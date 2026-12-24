/**
 * Analytics and admin collections are server-only: no client can read or write
 * them, signed in or not, whatever claims the token carries. Run with
 * npm run test:rules (or test:emulator).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, initializeTestEnvironment, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, setDoc, updateDoc } from 'firebase/firestore';

let env: RulesTestEnvironment;
const READER = 'reader1';
const SERVER_ONLY = ['events', 'stats_daily', 'audit_log', 'stats_meta', 'jobs', 'analytics_digest', 'search_misses', 'api_metrics', 'admin_roles', 'reader_ids'];

beforeAll(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8181').split(':');
  env = await initializeTestEnvironment({
    projectId: 'demo-readmood-analytics',
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8'), host, port: Number(port) },
  });
});
afterAll(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const c of SERVER_ONLY) await setDoc(doc(db, c, 'x'), { day: '2026-11-10', n: 1 });
  });
});

const clients = () => ({
  'signed out': env.unauthenticatedContext().firestore(),
  'a reader': env.authenticatedContext(READER, { email_verified: true }).firestore(),
  // A role claim must not open the raw data either: admins read totals through /api/admin.
  'an owner': env.authenticatedContext('owner1', { role: 'owner', email_verified: true }).firestore(),
});

describe.each(SERVER_ONLY)('%s', (name) => {
  it('no client can read a document or list the collection', async () => {
    for (const db of Object.values(clients())) {
      await assertFails(getDoc(doc(db, name, 'x')));
      await assertFails(getDocs(collection(db, name)));
    }
  });

  it('no client can create, update or delete', async () => {
    for (const db of Object.values(clients())) {
      await assertFails(setDoc(doc(db, name, 'new'), { n: 1 }));
      await assertFails(addDoc(collection(db, name), { n: 1 }));
      await assertFails(updateDoc(doc(db, name, 'x'), { n: 2 }));
      await assertFails(deleteDoc(doc(db, name, 'x')));
    }
  });
});

describe('settings/privacy (usage analytics opt-out)', () => {
  it('the reader can turn usage analytics off and on', async () => {
    const db = env.authenticatedContext(READER).firestore();
    await assertSucceeds(setDoc(doc(db, 'users', READER, 'settings', 'privacy'), { usageAnalytics: false, updatedAt: '2026-11-11' }));
    await assertSucceeds(getDoc(doc(db, 'users', READER, 'settings', 'privacy')));
    await assertSucceeds(setDoc(doc(db, 'users', READER, 'settings', 'privacy'), { usageAnalytics: true }));
  });

  it('only a boolean, only by the owner', async () => {
    const mine = env.authenticatedContext(READER).firestore();
    const other = env.authenticatedContext('someone-else').firestore();
    await assertFails(setDoc(doc(mine, 'users', READER, 'settings', 'privacy'), { usageAnalytics: 'no' }));
    await assertFails(setDoc(doc(mine, 'users', READER, 'settings', 'privacy'), { usageAnalytics: false, role: 'admin' }));
    await assertFails(setDoc(doc(other, 'users', READER, 'settings', 'privacy'), { usageAnalytics: true }));
  });

  it('Mood Memory settings still work as before', async () => {
    const db = env.authenticatedContext(READER).firestore();
    await assertSucceeds(setDoc(doc(db, 'users', READER, 'settings', 'moodMemory'), { promptsEnabled: false }));
    await assertFails(setDoc(doc(db, 'users', READER, 'settings', 'other'), { usageAnalytics: false }));
  });
});
