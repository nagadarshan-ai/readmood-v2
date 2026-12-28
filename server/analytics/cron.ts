/**
 * GET /api/cron/rollup — run by Vercel Cron once a day (vercel.json "crons").
 * Vercel sends `Authorization: Bearer $CRON_SECRET`; anything else gets 401.
 * ?day=YYYY-MM-DD re-runs one day (backfill), with the same secret.
 *
 * If CRON_SECRET isn't set, Vercel's own call (user agent vercel-cron/…) is still
 * refused, but it is written to jobs/ as a failed run, so "Scheduled jobs" in the
 * admin dashboard says why the numbers stopped instead of staying silent.
 */
import type { Firestore } from 'firebase-admin/firestore';
import { apiRoute, HttpError, queryParam, type HttpRequest } from '../http.ts';
import { bearerToken, getAdminFirestore } from '../firebaseAdmin.ts';
import { safeEqual } from './ids.ts';
export { isCronSecretSet } from './ids.ts';
import { recordJobRun, runRollup, type JobName } from './rollupJob.ts';
import { rateLimit } from '../security.ts';

function isVercelCron(headers: Record<string, unknown>): boolean {
  const ua = headers['user-agent'];
  return typeof ua === 'string' && ua.startsWith('vercel-cron/');
}

/** Refuses anyone but Vercel Cron (or a person with the same secret). Returns the database. */
export async function requireCron(req: HttpRequest, job: JobName): Promise<Firestore> {
  const secret = process.env.CRON_SECRET?.trim();
  const sent = bearerToken(req.headers);
  if (!secret && isVercelCron(req.headers as Record<string, unknown>)) {
    // Bounded: at most a few log entries per hour, whoever sends this user agent.
    await rateLimit({ key: 'cron-unconfigured', limit: 3, windowSeconds: 3600, local: true });
    const db = await getAdminFirestore();
    const at = new Date().toISOString();
    if (db) {
      await recordJobRun(db, {
        job,
        trigger: 'cron',
        status: 'error',
        startedAt: at,
        finishedAt: at,
        durationMs: 0,
        lastDay: null,
        error: 'CRON_SECRET is not set on this deployment',
      });
    }
  }
  if (!secret || !sent || !safeEqual(sent, secret)) {
    throw new HttpError(401, 'Unauthorized.', 'unauthorized');
  }
  const db = await getAdminFirestore();
  if (!db) throw new HttpError(500, 'Firebase Admin is not configured.', 'server_misconfigured');
  return db;
}

export const rollupCronHandler = apiRoute({
  GET: async (req, res) => {
    const db = await requireCron(req, 'rollup');
    const day = queryParam(req, 'day');
    if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new HttpError(400, 'day must be YYYY-MM-DD.', 'invalid_request');
    const result = await runRollup(db, { day: day || undefined, trigger: day ? 'backfill' : 'cron' });
    return res.status(200).json({ ok: true, days: result.days, purged: result.purged });
  },
});
