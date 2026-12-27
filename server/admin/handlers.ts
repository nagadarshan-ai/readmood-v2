/**
 * Admin API. One Vercel function (api/admin-router.ts, Hobby plan function limit);
 * vercel.json rewrites /api/admin/:route → /api/admin-router?route=:route.
 *
 *   GET  /api/admin/me                 any admin   → { role, mfa, emailMasked }
 *   GET  /api/admin/stats?days=30      any admin   → dashboard totals (breakdowns suppressed under MIN_GROUP_SIZE)
 *                                                    + meta { dataUpTo, eventsToday, today }
 *   GET  /api/admin/stats?days=30&format=csv       → the same totals as CSV (audited)
 *   GET  /api/admin/health             any admin   → env booleans, API error rate / p50 / p95, job runs
 *   POST /api/admin/rollup             owner       → run the rollup now, today included (rate-limited, audited)
 *   POST /api/admin/lookup             any admin   → one reader's summary (audited)
 *   POST /api/admin/account            any admin   → suspend | reactivate | reset_password | delete (audited)
 *   GET  /api/admin/feedback           any admin   → answers from the /feedback form, newest first
 *   GET  /api/admin/roles              owner       → admins and owners (masked)
 *   POST /api/admin/roles              owner       → grant or remove "admin" (audited)
 *   GET  /api/admin/audit              owner       → audit log
 *
 * requireAdmin runs first in every handler: token + role claim + verified email + recent sign-in.
 */
import { z } from 'zod';
import { addDays, dayOf, minGroupSize, MISS_MIN_READERS } from '../../shared/analytics/events.ts';
import { buildDashboard, dashboardCsv, Period, PERIODS } from '../../shared/analytics/dashboard.ts';
import type { DailyStats } from '../../shared/analytics/rollup.ts';
import { apiRoute, HttpError, HttpHandler, queryParam, readJsonBody } from '../http.ts';
import { adminSelfCheck, getAdminAuthClient, getAdminFirestore, isFirebaseAdminConfigured, isFirestoreDatabaseIdSet } from '../firebaseAdmin.ts';
import { isGoogleBooksKeyConfigured } from '../core.ts';
import { isSarvamConfigured } from '../sarvam.ts';
import { isAnalyticsConfigured, isCronSecretSet, maskEmail, READER_ID_PATTERN } from '../analytics/ids.ts';
import { listJobRuns, runRollup } from '../analytics/rollupJob.ts';
import { errorSummary } from '../../shared/redact.ts';
import { percentile } from '../analytics/metrics.ts';
import { appendAudit, listAudit } from './audit.ts';
import { deleteReaderAccount, resolveReader, sendPasswordResetEmail, setSuspended, summarize } from './accounts.ts';
import { listFeedback } from '../feedback.ts';
import { NOT_FOUND, requireAdmin } from './auth.ts';
import { listRoles, setRole } from './roles.ts';
import { siteUrlFor } from '../email/authEmail.ts';
import { rateLimit } from '../security.ts';

async function store() {
  const db = await getAdminFirestore();
  if (!db) throw new HttpError(500, 'Something went wrong on our side. Please try again.', 'server_misconfigured');
  return db;
}

// ---------------------------------------------------------------------------

export const meHandler = apiRoute({
  GET: async (req, res) => {
    const admin = await requireAdmin(req);
    return res.status(200).json({ role: admin.role, mfa: admin.mfa, emailMasked: maskEmail(admin.email) });
  },
});

export async function loadDashboard(period: Period) {
  const db = await store();
  const jobs = (await db.collection('stats_meta').doc('jobs').get()).data() || {};
  // The newest rolled-up day: the cron's last day, or later if an owner ran the rollup today.
  const last = await db.collection('stats_daily').orderBy('day', 'desc').limit(1).get();
  const candidates = [jobs.rollup?.lastDay, last.docs[0]?.id].filter((d): d is string => typeof d === 'string' && d.length === 10);
  let latestDay: string | undefined = candidates.sort().pop();
  latestDay ||= addDays(dayOf(), -1);
  // Current + previous period, and 12 weeks for the north-star trend.
  const from = addDays(latestDay, -Math.max(2 * period - 1, 7 * 12 + 6));
  const snap = await db.collection('stats_daily').where('day', '>=', from).where('day', '<=', latestDay).get();
  const byDay: Record<string, DailyStats> = {};
  snap.docs.forEach((d) => (byDay[d.id] = d.data() as DailyStats));
  const missSnap = await db.collection('search_misses').where('readers', '>=', MISS_MIN_READERS).orderBy('readers', 'desc').limit(200).get();
  const misses = missSnap.docs
    .map((d) => d.data())
    .filter((m) => typeof m.query === 'string' && m.query)
    .map((m) => ({ query: m.query as string, readers: Number(m.readers) || 0, lastDay: String(m.lastDay || '') }));
  return buildDashboard({ byDay, latestDay, period, misses });
}

export const statsHandler = apiRoute({
  GET: async (req, res) => {
    const admin = await requireAdmin(req);
    const days = Number(queryParam(req, 'days') || 30);
    if (!PERIODS.includes(days as Period)) throw new HttpError(400, 'days must be 7, 30 or 90.', 'invalid_request');
    const data = await loadDashboard(days as Period);
    if (queryParam(req, 'format') !== 'csv') {
      const db = await store();
      const today = dayOf();
      // Raw events stored today (before any rollup), so a tester can see tracking works.
      const eventsToday = await db
        .collection('events')
        .where('day', '==', today)
        .count()
        .get()
        .then((a) => a.data().count)
        .catch(() => null);
      return res.status(200).json({ ...data, meta: { dataUpTo: data.hasData ? data.to : null, eventsToday, today } });
    }
    await appendAudit(await store(), admin, 'export', null, `${days}d`);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="readmood-totals-${data.from}-to-${data.to}.csv"`);
    return res.status(200).send(dashboardCsv(data));
  },
});

// ---------------------------------------------------------------------------

export const MAIN_ROUTES = ['pipeline', 'gifts', 'events', 'admin', 'quotes'] as const;

export const healthHandler = apiRoute({
  GET: async (req, res) => {
    await requireAdmin(req);
    const db = await store();
    const self = await adminSelfCheck();
    const since = addDays(dayOf(), -6);
    const metricsSnap = await db.collection('api_metrics').where('day', '>=', since).get();
    const byRoute: Record<string, { count: number; errors: number; ms: Record<string, number> }> = {};
    for (const d of metricsSnap.docs) {
      const m = d.data();
      const r = (byRoute[m.route] ||= { count: 0, errors: 0, ms: {} });
      r.count += m.count || 0;
      r.errors += m.errors || 0;
      for (const [k, v] of Object.entries(m.ms || {})) r.ms[k] = (r.ms[k] || 0) + (Number(v) || 0);
    }
    const routes = MAIN_ROUTES.map((route) => {
      const r = byRoute[route];
      return {
        route,
        requests: r?.count || 0,
        errorRate: r && r.count ? Math.round((r.errors / r.count) * 10000) / 10000 : null,
        // Older metric documents have no exact times: null until new requests are recorded.
        p50Ms: r ? percentile(r.ms, 0.5) : null,
        p95Ms: r ? percentile(r.ms, 0.95) : null,
      };
    });
    const jobs = (await db.collection('stats_meta').doc('jobs').get()).data() || {};
    const job = (j: Record<string, unknown> | undefined) => ({
      lastSuccessAt: (j?.lastSuccessAt as string) || null,
      lastRunAt: (j?.lastRunAt as string) || null,
      lastError: (j?.lastError as string) || null,
    });
    const runs = await listJobRuns(db, 15).catch(() => []);
    return res.status(200).json({
      analyticsConfigured: isAnalyticsConfigured(),
      cronSecretSet: isCronSecretSet(),
      minGroupSize: minGroupSize(),
      runs,
      env: {
        SARVAM_API_KEY: isSarvamConfigured(),
        GOOGLE_BOOKS_API_KEY: isGoogleBooksKeyConfigured(),
        FIREBASE_SERVICE_ACCOUNT: isFirebaseAdminConfigured(),
        FIRESTORE_DATABASE_ID: isFirestoreDatabaseIdSet(),
        ANALYTICS_HMAC_SECRET: isAnalyticsConfigured(),
        CRON_SECRET: isCronSecretSet(),
        FIREBASE_WEB_API_KEY: Boolean(process.env.FIREBASE_WEB_API_KEY?.trim()),
      },
      firebaseAdminInitialized: self.firebaseAdminInitialized,
      canVerifyTokens: self.canVerifyTokens,
      window: { from: since, to: dayOf() },
      routes,
      jobs: { rollup: job(jobs.rollup), purge: job(jobs.purge) },
    });
  },
});

/**
 * Owner-only "Run rollup now": rolls up today so far (and fills any missing day of
 * the last week), so test activity shows without waiting for the nightly cron.
 * Re-running is safe: every day's totals are rewritten, and the cron replaces
 * today's partial totals with the full day after midnight IST.
 */
export const rollupNowHandler = apiRoute({
  POST: async (req, res) => {
    const owner = await requireAdmin(req, { owner: true });
    await rateLimit({ key: `admin-rollup:${owner.uid}`, limit: 6, windowSeconds: 3600, message: 'The rollup was run recently. Try again in a few minutes.' });
    const db = await store();
    const today = dayOf();
    try {
      const result = await runRollup(db, { day: today, trigger: 'manual', purge: false });
      await appendAudit(db, owner, 'rollup_run', null, 'ok');
      return res.status(200).json({ ok: true, days: result.days, dataUpTo: today });
    } catch (err) {
      console.error('[admin] manual rollup failed:', errorSummary(err));
      await appendAudit(db, owner, 'rollup_run', null, 'error').catch(() => {});
      throw new HttpError(500, 'The rollup failed. See Scheduled jobs for the error.', 'rollup_failed');
    }
  },
});

// ---------------------------------------------------------------------------

const LookupSchema = z.object({ query: z.string().trim().min(3).max(254) }).strict();

export const lookupHandler = apiRoute({
  POST: async (req, res) => {
    const admin = await requireAdmin(req);
    await rateLimit({ key: `admin-lookup:${admin.uid}`, limit: 60, windowSeconds: 3600 });
    const { query } = LookupSchema.parse(readJsonBody(req));
    const db = await store();
    const auth = await getAdminAuthClient();
    try {
      const user = await resolveReader(auth, db, query);
      const summary = await summarize(db, user);
      await appendAudit(db, admin, 'lookup', summary.readerId, 'ok');
      return res.status(200).json(summary);
    } catch (err) {
      await appendAudit(db, admin, 'lookup', READER_ID_PATTERN.test(query.trim()) ? query.trim() : null, (err as HttpError)?.code || 'error');
      throw err;
    }
  },
});

const ActionSchema = z
  .object({
    readerId: z.string().regex(READER_ID_PATTERN),
    action: z.enum(['suspend', 'reactivate', 'reset_password', 'delete']),
    confirm: z.string().max(40).optional(),
  })
  .strict();

export const accountHandler = apiRoute({
  POST: async (req, res) => {
    const admin = await requireAdmin(req);
    await rateLimit({ key: `admin-action:${admin.uid}`, limit: 30, windowSeconds: 3600 });
    const body = ActionSchema.parse(readJsonBody(req));
    const db = await store();
    const auth = await getAdminAuthClient();
    const user = await resolveReader(auth, db, body.readerId);
    const audit = (result: string) => appendAudit(db, admin, body.action, body.readerId, result);
    if (user.uid === admin.uid) {
      await audit('refused_self');
      throw new HttpError(400, 'You cannot change your own account here.', 'self_action');
    }
    if (user.customClaims?.role) {
      await audit('refused_staff');
      throw new HttpError(400, 'This is a staff account. Remove its role first.', 'staff_account');
    }
    switch (body.action) {
      case 'suspend':
      case 'reactivate':
        await setSuspended(auth, user.uid, body.action === 'suspend');
        break;
      case 'reset_password':
        if (!user.email) throw new HttpError(400, 'This account has no email address.', 'no_email');
        await sendPasswordResetEmail(user.email, siteUrlFor(req));
        break;
      case 'delete': {
        if (body.confirm !== `DELETE ${body.readerId}`) {
          await audit('refused_confirmation');
          throw new HttpError(400, `Type DELETE ${body.readerId} to confirm.`, 'confirmation_required');
        }
        await deleteReaderAccount(auth, db, user.uid);
        await audit('ok');
        return res.status(200).json({ ok: true, deleted: true });
      }
    }
    await audit('ok');
    return res.status(200).json(await summarize(db, await auth.getUser(user.uid)));
  },
});

// ---------------------------------------------------------------------------

const RoleSchema = z.object({ email: z.string().trim().email().max(254), role: z.enum(['admin', 'none']) }).strict();

export const rolesHandler = apiRoute({
  GET: async (req, res) => {
    await requireAdmin(req, { owner: true });
    return res.status(200).json({ roles: await listRoles(await store()) });
  },
  POST: async (req, res) => {
    const owner = await requireAdmin(req, { owner: true });
    await rateLimit({ key: `admin-roles:${owner.uid}`, limit: 20, windowSeconds: 3600 });
    const body = RoleSchema.parse(readJsonBody(req));
    const db = await store();
    const auth = await getAdminAuthClient();
    let user;
    try {
      user = await auth.getUserByEmail(body.email);
    } catch {
      throw new HttpError(404, 'No account uses that email. Ask them to sign up first.', 'no_match');
    }
    if (user.uid === owner.uid) throw new HttpError(400, 'You cannot change your own role.', 'self_action');
    if (user.customClaims?.role === 'owner') {
      throw new HttpError(400, 'Owners can only be changed with scripts/make-admin.ts.', 'owner_protected');
    }
    await setRole(auth, db, user.uid, body.role === 'admin' ? 'admin' : null, owner.uid);
    await appendAudit(db, owner, body.role === 'admin' ? 'role_grant' : 'role_remove', null, maskEmail(user.email) || 'ok');
    return res.status(200).json({ roles: await listRoles(db) });
  },
});

export const feedbackListHandler = apiRoute({
  GET: async (req, res) => {
    await requireAdmin(req);
    return res.status(200).json({ entries: await listFeedback(await store()) });
  },
});

export const auditHandler = apiRoute({
  GET: async (req, res) => {
    await requireAdmin(req, { owner: true });
    return res.status(200).json({ entries: await listAudit(await store()) });
  },
});

// ---------------------------------------------------------------------------

export const ADMIN_ROUTE_HANDLERS: Record<string, HttpHandler> = {
  me: meHandler,
  stats: statsHandler,
  health: healthHandler,
  rollup: rollupNowHandler,
  lookup: lookupHandler,
  account: accountHandler,
  roles: rolesHandler,
  audit: auditHandler,
  feedback: feedbackListHandler,
};

export const adminRouter: HttpHandler = (req, res) => {
  const handler = ADMIN_ROUTE_HANDLERS[queryParam(req, 'route')];
  if (!handler) {
    res.setHeader('Cache-Control', 'no-store');
    const e = NOT_FOUND();
    return res.status(e.status).json({ error: e.message, code: e.code });
  }
  return handler(req, res);
};
