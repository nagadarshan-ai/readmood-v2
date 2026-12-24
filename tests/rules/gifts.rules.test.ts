/**
 * Firestore rules for Gift a Mood. Run with: npm run test:rules (or test:emulator).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, initializeTestEnvironment, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, setDoc, updateDoc } from 'firebase/firestore';

let env: RulesTestEnvironment;
const ALICE = 'alice';
const BOB = 'bob';
const GIFT = 'g'.repeat(24);

beforeAll(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8181').split(':');
  env = await initializeTestEnvironment({
    projectId: 'demo-readmood-gifts',
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8'), host, port: Number(port) },
  });
});
afterAll(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'gifts', GIFT), { giftId: GIFT, senderUid: ALICE, status: 'active', note: 'hi' });
    await setDoc(doc(db, 'users', ALICE, 'giftsPrivate', GIFT), { giftId: GIFT, situation: 'going through a breakup' });
    await setDoc(doc(db, 'users', ALICE, 'notifications', 'n1'), { type: 'opened', giftId: GIFT, read: false });
    await setDoc(doc(db, 'reports', 'r1'), { giftId: GIFT });
    await setDoc(doc(db, 'giftStats', 'totals'), { created: 1 });
  });
});

const as = (uid: string | null) => (uid ? env.authenticatedContext(uid).firestore() : env.unauthenticatedContext().firestore());

describe('giftsPrivate (the situation text)', () => {
  it('a signed-out user cannot read giftsPrivate', async () => {
    await assertFails(getDoc(doc(as(null), 'users', ALICE, 'giftsPrivate', GIFT)));
    await assertFails(getDocs(collection(as(null), 'users', ALICE, 'giftsPrivate')));
  });

  it('the sender can list and read only their own', async () => {
    await assertSucceeds(getDoc(doc(as(ALICE), 'users', ALICE, 'giftsPrivate', GIFT)));
    await assertSucceeds(getDocs(collection(as(ALICE), 'users', ALICE, 'giftsPrivate')));
    await assertFails(getDoc(doc(as(BOB), 'users', ALICE, 'giftsPrivate', GIFT)));
    await assertFails(getDocs(collection(as(BOB), 'users', ALICE, 'giftsPrivate')));
  });

  it('nobody can write it from a client, not even the sender', async () => {
    await assertFails(setDoc(doc(as(ALICE), 'users', ALICE, 'giftsPrivate', 'new'), { situation: 'x' }));
    await assertFails(updateDoc(doc(as(ALICE), 'users', ALICE, 'giftsPrivate', GIFT), { situation: 'y' }));
    await assertFails(deleteDoc(doc(as(ALICE), 'users', ALICE, 'giftsPrivate', GIFT)));
  });
});

describe('gifts/* (served only via the API)', () => {
  it('no client can read gifts, including the sender', async () => {
    await assertFails(getDoc(doc(as(null), 'gifts', GIFT)));
    await assertFails(getDoc(doc(as(ALICE), 'gifts', GIFT)));
    await assertFails(getDocs(collection(as(ALICE), 'gifts')));
  });

  it("user B cannot revoke (or otherwise change) user A's gift", async () => {
    await assertFails(updateDoc(doc(as(BOB), 'gifts', GIFT), { status: 'revoked' }));
    await assertFails(deleteDoc(doc(as(BOB), 'gifts', GIFT)));
    // Writes go through /api even for the owner.
    await assertFails(updateDoc(doc(as(ALICE), 'gifts', GIFT), { status: 'revoked' }));
    await assertFails(setDoc(doc(as(ALICE), 'gifts', 'forged'), { senderUid: ALICE }));
  });

  it('reports, stats and other server collections are closed', async () => {
    for (const path of [['reports', 'r1'], ['giftStats', 'totals'], ['giftDrafts', 'd'], ['giftClaims', 'c'], ['rateLimits', 'x'], ['adminNotifications', 'a']] as const) {
      await assertFails(getDoc(doc(as(ALICE), path[0], path[1])));
      await assertFails(setDoc(doc(as(ALICE), path[0], path[1]), { x: 1 }));
    }
  });
});

describe('notifications', () => {
  it('the owner can read them and mark them read — nothing else', async () => {
    const ref = doc(as(ALICE), 'users', ALICE, 'notifications', 'n1');
    await assertSucceeds(getDoc(ref));
    await assertSucceeds(updateDoc(ref, { read: true }));
    await assertFails(updateDoc(ref, { type: 'thanked' }));
    await assertFails(setDoc(doc(as(ALICE), 'users', ALICE, 'notifications', 'fake'), { type: 'opened', read: false }));
    await assertSucceeds(deleteDoc(ref));
  });

  it('other users cannot see them', async () => {
    await assertFails(getDoc(doc(as(BOB), 'users', ALICE, 'notifications', 'n1')));
    await assertFails(getDocs(collection(as(BOB), 'users', ALICE, 'notifications')));
  });
});
