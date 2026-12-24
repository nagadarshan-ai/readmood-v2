/**
 * Reader-facing analytics endpoints (api/events.ts).
 *
 *   POST /api/events                 signed-in reader → one anonymous event (204)
 *   GET  /api/events?route=reader-id signed-in reader → { readerId } for support requests
 *
 * Signed-out visitors are not tracked. The server recomputes everything that
 * matters (anonId, day, opt-out); the client only names the event and its enums.
 *
 * Answers: 204 recorded / duplicate / opted out / not signed in;
 *          503 analytics_unconfigured when ANALYTICS_HMAC_SECRET is missing on Vercel;
 *          400 invalid_props when props are not the event's fixed enums (nothing stored);
 *          500 event_not_recorded when the write failed.
 * The reader app never shows these; in development and preview it logs a console warning.
 */
import { ClientEventSchema } from '../../shared/analytics/eventSchemas.ts';
import { apiRoute, HttpError, queryParam, readJsonBody } from '../http.ts';
import { checkRequestToken, getAdminAuthClient, getAdminFirestore } from '../firebaseAdmin.ts';
import { analyticsSecret, readerIdFor } from './ids.ts';
import { rateLimit } from '../security.ts';
import { purgeReaderAnalytics } from './purge.ts';
import { clearOptOutCache, trackEvent, TrackResult } from './track.ts';

// Per-instance flood guard (no Firestore write per event just for rate limiting).
const recent = new Map<string, { count: number; resetAt: number }>();
function flooded(uid: string, limit = 300, windowMs = 60 * 60 * 1000): boolean {
  const now = Date.now();
  const e = recent.get(uid);
  if (!e || e.resetAt <= now) {
    if (recent.size > 10_000) recent.clear();
    recent.set(uid, { count: 1, resetAt: now + windowMs });
    return false;
  }
  e.count += 1;
  return e.count > limit;
}

/** Saves reader_ids/{readerId} → uid so admins can look the reader up by that id. */
export async function registerReaderId(uid: string): Promise<string | null> {
  const readerId = readerIdFor(uid);
  const db = await getAdminFirestore();
  if (!readerId || !db) return readerId;
  await db.collection('reader_ids').doc(readerId).set({ uid }, { merge: true });
  return readerId;
}

const SIGNUP_MAX_AGE_MS = 2 * 24 * 60 * 60 * 1000;

const unconfigured = () => new HttpError(503, 'Usage analytics is not configured on this server.', 'analytics_unconfigured');

/** Turns a tracking result into the HTTP answer (see the header comment). */
function answer(result: TrackResult): void {
  if (result === 'disabled') throw unconfigured();
  if (result === 'invalid') throw new HttpError(400, 'Unknown event properties.', 'invalid_props');
  if (result === 'failed') throw new HttpError(500, 'The event was not recorded.', 'event_not_recorded');
}

export const eventsHandler = apiRoute({
  POST: async (req, res) => {
    const token = await checkRequestToken(req.headers);
    // Not signed in (or a stale token): nothing to record, and nothing for the client to fix.
    if (token.status !== 'ok') return res.status(204).send('');
    const uid = token.user.uid;
    const body = ClientEventSchema.parse(readJsonBody(req));
    if (!analyticsSecret()) throw unconfigured();
    if (flooded(uid)) throw new HttpError(429, 'Too many events.', 'rate_limited', { retryAfter: 600 });

    switch (body.type) {
      case 'signup': {
        // Only for accounts that really are new.
        const user = await (await getAdminAuthClient()).getUser(uid);
        const created = Date.parse(user.metadata.creationTime || '');
        if (!Number.isFinite(created) || Date.now() - created > SIGNUP_MAX_AGE_MS) return res.status(204).send('');
        answer(await trackEvent({ uid, type: 'signup', props: body.props }));
        if (body.props.source === 'gift') await trackEvent({ uid, type: 'signup_from_gift' });
        await registerReaderId(uid).catch(() => null);
        break;
      }
      case 'account_deleted': {
        // The reader is deleting their account: drop their pseudonymous analytics,
        // then count the deletion with no reader attached.
        const db = await getAdminFirestore();
        if (db) await purgeReaderAnalytics(db, uid);
        await trackEvent({ uid: null, type: 'account_deleted' });
        clearOptOutCache(uid);
        break;
      }
      default:
        answer(await trackEvent({ uid, type: body.type, props: body.props, query: body.type === 'search_miss' ? body.query : undefined }));
    }
    return res.status(204).send('');
  },
  GET: async (req, res) => {
    if (queryParam(req, 'route') !== 'reader-id') throw new HttpError(404, 'Not found.', 'not_found');
    const token = await checkRequestToken(req.headers);
    if (token.status !== 'ok') throw new HttpError(401, 'Please sign in again.', 'unauthenticated');
    await rateLimit({ key: `reader-id:${token.user.uid}`, limit: 30, windowSeconds: 3600, local: true });
    clearOptOutCache(token.user.uid);
    const readerId = await registerReaderId(token.user.uid);
    if (!readerId) throw new HttpError(503, 'Not available right now.', 'analytics_unconfigured');
    return res.status(200).json({ readerId });
  },
});
