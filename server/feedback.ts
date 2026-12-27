/**
 * POST /api/feedback saves one answer from the form at /feedback. No sign-in: people
 * who are only trying the app can answer too. Stored in Firestore `feedback`, which
 * only the server can read; admins read it at /admin.
 *
 * Nothing that identifies the sender is stored. The rate limiter keeps a hashed IP for an hour.
 */
import type { Firestore } from 'firebase-admin/firestore';
import { FeedbackSchema, type FeedbackEntry } from '../shared/feedback.ts';
import { getAdminFirestore } from './firebaseAdmin.ts';
import { apiRoute, HttpError, readJsonBody } from './http.ts';
import { clientIp, rateLimit } from './security.ts';

const COLLECTION = 'feedback';

export const feedbackHandler = apiRoute({
  POST: async (req, res) => {
    const feedback = FeedbackSchema.parse(readJsonBody(req));
    const db = await getAdminFirestore();
    if (!db) throw new HttpError(503, 'Feedback can’t be saved right now. Please try again later.', 'feedback_unavailable');
    // Generous, because a college or office often shares one address.
    await rateLimit({
      key: `feedback:${clientIp(req)}`,
      limit: 20,
      windowSeconds: 3600,
      message: 'A lot of feedback has come from your network. Please try again in an hour.',
    });
    await db.collection(COLLECTION).doc().set({ ...feedback, at: new Date().toISOString() });
    return res.status(201).json({ ok: true });
  },
});

/** Newest first. */
export async function listFeedback(db: Firestore, limit = 500): Promise<FeedbackEntry[]> {
  const snap = await db.collection(COLLECTION).orderBy('at', 'desc').limit(limit).get();
  return snap.docs.map((d) => ({ ...(d.data() as Omit<FeedbackEntry, 'id'>), id: d.id }));
}
