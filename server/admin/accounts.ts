/**
 * Minimal account tools for abuse and deletion requests. A reader is found only
 * by exact readerId or exact email: there is no list of readers. The summary
 * never contains the uid, the full email, a name, or any shelf, note, mood or
 * gift content: only counts.
 */
import type { Auth, UserRecord } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { HttpError } from '../http.ts';
import { maskEmail, READER_ID_PATTERN, readerIdFor } from '../analytics/ids.ts';
import { purgeReaderAnalytics } from '../analytics/purge.ts';
import { trackEvent } from '../analytics/track.ts';
import { registerReaderId } from '../analytics/handlers.ts';
import { isAdminRole } from './auth.ts';
import { isBrandedEmailConfigured, sendBrandedAuthEmail } from '../email/authEmail.ts';
import { utcDay } from '../../shared/format.ts';
import { reminderDocs } from '../reminders/store.ts';

export interface AccountSummary {
  readerId: string;
  maskedEmail: string | null;
  joined: string | null;
  lastActive: string | null;
  status: 'active' | 'suspended';
  /** Staff accounts can't be changed here (use roles / the script). */
  isStaff: boolean;
  counts: { booksShelved: number; sessions: number; giftsSent: number };
}

export const NO_MATCH = () => new HttpError(404, 'No reader matches that ID or email.', 'no_match');

const dateOnly = (s: string | undefined | null) => {
  const t = Date.parse(s || '');
  return Number.isFinite(t) ? utcDay(new Date(t)) : null;
};

/** Exact readerId ("r_…") or exact email → the Firebase user. */
export async function resolveReader(auth: Auth, db: Firestore, query: string): Promise<UserRecord> {
  const q = query.trim();
  if (READER_ID_PATTERN.test(q)) {
    const snap = await db.collection('reader_ids').doc(q).get();
    const uid = snap.data()?.uid;
    if (typeof uid !== 'string' || readerIdFor(uid) !== q) throw NO_MATCH();
    try {
      return await auth.getUser(uid);
    } catch {
      throw NO_MATCH();
    }
  }
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(q)) {
    try {
      return await auth.getUserByEmail(q);
    } catch {
      throw NO_MATCH();
    }
  }
  throw new HttpError(400, 'Enter a reader ID (r_…) or an exact email address.', 'invalid_query');
}

async function count(q: FirebaseFirestore.Query): Promise<number> {
  try {
    return (await q.count().get()).data().count;
  } catch {
    return 0;
  }
}

export async function summarize(db: Firestore, user: UserRecord): Promise<AccountSummary> {
  const readerId = (await registerReaderId(user.uid)) || readerIdFor(user.uid);
  if (!readerId) throw new HttpError(503, 'Set ANALYTICS_HMAC_SECRET to use account tools.', 'analytics_unconfigured');
  const userRef = db.collection('users').doc(user.uid);
  const [booksShelved, sessions, giftsSent] = await Promise.all([
    count(userRef.collection('shelf')),
    count(userRef.collection('sessions')),
    count(db.collection('gifts').where('senderUid', '==', user.uid)),
  ]);
  return {
    readerId,
    maskedEmail: maskEmail(user.email),
    joined: dateOnly(user.metadata.creationTime),
    lastActive: dateOnly(user.metadata.lastRefreshTime || user.metadata.lastSignInTime),
    status: user.disabled ? 'suspended' : 'active',
    isStaff: isAdminRole(user.customClaims?.role),
    counts: { booksShelved, sessions, giftsSent },
  };
}

export async function setSuspended(auth: Auth, uid: string, suspended: boolean): Promise<void> {
  await auth.updateUser(uid, { disabled: suspended });
  if (suspended) await auth.revokeRefreshTokens(uid);
}

/**
 * Sends the password-reset email: ReadMood's branded one when SMTP is configured,
 * otherwise Firebase's standard one (the same one "Forgot password" falls back to).
 */
export async function sendPasswordResetEmail(email: string, siteUrl?: string): Promise<void> {
  if (siteUrl && isBrandedEmailConfigured()) {
    await sendBrandedAuthEmail('reset', email, siteUrl);
    return;
  }
  const key = process.env.FIREBASE_WEB_API_KEY?.trim();
  const emulator = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  if (!key && !emulator) {
    throw new HttpError(503, 'Reset emails are not set up: add FIREBASE_WEB_API_KEY in Vercel (Firebase Console → Project settings → General → Web API key), then redeploy.', 'reset_unconfigured');
  }
  const base = emulator ? `http://${emulator}/identitytoolkit.googleapis.com` : 'https://identitytoolkit.googleapis.com';
  const r = await fetch(`${base}/v1/accounts:sendOobCode?key=${encodeURIComponent(key || 'emulator')}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestType: 'PASSWORD_RESET', email }),
  });
  if (!r.ok) {
    const body = (await r.json().catch(() => null)) as { error?: { message?: string; status?: string } } | null;
    // Google's error code only: never the email or the key.
    const reason = String(body?.error?.message || '');
    console.error('[admin] reset email failed:', r.status, body?.error?.status || '', reason.match(/^[A-Z_]+\b/)?.[0] || '');
    if (r.status === 403 || /api key/i.test(reason)) {
      throw new HttpError(502, 'Firebase refused FIREBASE_WEB_API_KEY. Check that it matches the Web API key in Firebase and has no website restriction.', 'reset_key_rejected');
    }
    throw new HttpError(502, 'Could not send the reset email. Please try again.', 'reset_failed');
  }
}

async function deleteDocs(db: Firestore, q: FirebaseFirestore.Query): Promise<number> {
  const snap = await q.get();
  for (let i = 0; i < snap.docs.length; i += 400) {
    const batch = db.batch();
    snap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
  return snap.size;
}

/**
 * Deletes the account and ALL its data: users/{uid} with every subcollection
 * (shelf, sessions, moods, insights, settings, plans, reader card, notifications,
 * private gift situations), reading reminders, gifts sent, gift drafts, the reader's pseudonymous
 * analytics, Storage files under users/{uid}/ (when a bucket is configured),
 * and finally the Auth user.
 */
export async function deleteReaderAccount(auth: Auth, db: Firestore, uid: string): Promise<{ giftsDeleted: number }> {
  const giftsDeleted = await deleteDocs(db, db.collection('gifts').where('senderUid', '==', uid));
  await deleteDocs(db, db.collection('giftDrafts').where('uid', '==', uid));
  await db.recursiveDelete(db.collection('users').doc(uid));
  await reminderDocs(db).doc(uid).delete();
  await purgeReaderAnalytics(db, uid);

  const bucket = process.env.FIREBASE_STORAGE_BUCKET?.trim();
  if (bucket) {
    const { getStorage } = await import('firebase-admin/storage');
    const { getApps } = await import('firebase-admin/app');
    const app = getApps().find((a) => a.name === 'readmood-api');
    await getStorage(app).bucket(bucket).deleteFiles({ prefix: `users/${uid}/` });
  }

  try {
    await auth.deleteUser(uid);
  } catch (err) {
    if ((err as { code?: string })?.code !== 'auth/user-not-found') throw err;
  }
  await trackEvent({ uid: null, type: 'account_deleted' });
  return { giftsDeleted };
}
