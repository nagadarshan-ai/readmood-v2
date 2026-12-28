/**
 * The daily rollup job (Vercel Cron → GET /api/cron/rollup).
 *
 *   events/{id}                         raw, read for one day at a time
 *   analytics_digest/{day}__{n}         per-day "who did what" sets keyed by anonId; server-only, 90 days
 *   stats_daily/{YYYY-MM-DD}            totals only; the dashboard reads nothing else
 *   stats_meta/jobs                     last run / last success of each job (for System health)
 *   jobs/{id}                           one document per run: { job, trigger, status, startedAt,
 *                                       finishedAt, durationMs, lastDay, error } (kept 90 days)
 *
 * Idempotent: re-running a day rewrites the same documents. Missing days in the
 * last week are filled in first, so a skipped cron run heals itself.
 */
import type { Firestore } from 'firebase-admin/firestore';
import { addDays, AnalyticsEvent, dayOf, dayRange } from '../../shared/analytics/events.ts';
import { computeDailyStats, DailyStats, Digest, retentionUpdates } from '../../shared/analytics/rollup.ts';
import { purgeExpired } from './purge.ts';
import { errorSummary } from '../../shared/redact.ts';

const CHUNK = 1500; // readers per digest document (well under Firestore's 1 MiB limit)

async function readEvents(db: Firestore, day: string): Promise<AnalyticsEvent[]> {
  const out: AnalyticsEvent[] = [];
  let last: FirebaseFirestore.QueryDocumentSnapshot | undefined;
  for (;;) {
    let q = db.collection('events').where('day', '==', day).orderBy('__name__').limit(2000);
    if (last) q = q.startAfter(last);
    const snap = await q.get();
    for (const d of snap.docs) {
      const e = d.data() as AnalyticsEvent;
      out.push({ type: e.type, day: e.day, anonId: e.anonId ?? null, props: e.props || {} });
    }
    if (snap.size < 2000) break;
    last = snap.docs[snap.docs.length - 1];
  }
  return out;
}

async function readDigests(db: Firestore, from: string, to: string): Promise<Record<string, Digest>> {
  const snap = await db.collection('analytics_digest').where('day', '>=', from).where('day', '<=', to).get();
  const out: Record<string, Digest> = {};
  for (const d of snap.docs) {
    const { day, readers } = d.data() as { day: string; readers: Digest };
    out[day] = { ...(out[day] || {}), ...readers };
  }
  return out;
}

async function writeDigest(db: Firestore, day: string, digest: Digest): Promise<void> {
  const old = await db.collection('analytics_digest').where('day', '==', day).get();
  const entries = Object.entries(digest);
  const batch = db.batch();
  old.docs.forEach((d) => batch.delete(d.ref));
  for (let i = 0, n = 0; i < Math.max(entries.length, 1); i += CHUNK, n += 1) {
    batch.set(db.collection('analytics_digest').doc(`${day}__${n}`), {
      day,
      chunk: n,
      readers: Object.fromEntries(entries.slice(i, i + CHUNK)),
    });
  }
  await batch.commit();
}

async function countReaders(db: Firestore): Promise<number> {
  try {
    const agg = await db.collection('users').count().get();
    return agg.data().count;
  } catch {
    return 0;
  }
}

export async function rollupDay(db: Firestore, day: string, digests: Record<string, Digest>, totalReaders: number): Promise<DailyStats> {
  const events = await readEvents(db, day);
  const { stats, digest } = computeDailyStats({ day, events, previousDigests: digests, totalReaders });
  await writeDigest(db, day, digest);
  digests[day] = digest;

  const ref = db.collection('stats_daily').doc(day);
  const existing = (await ref.get()).data() as DailyStats | undefined;
  // Keep retention numbers written by later days' runs.
  const kept = existing?.cohort ? Object.fromEntries((['d1', 'd7', 'd30'] as const).filter((k) => typeof existing.cohort[k] === 'number').map((k) => [k, existing.cohort[k]])) : {};
  await ref.set({ ...stats, cohort: { ...stats.cohort, ...kept } });

  for (const u of retentionUpdates(day, (d) => digests[d])) {
    const target = db.collection('stats_daily').doc(u.cohortDay);
    if ((await target.get()).exists) await target.set({ cohort: { [u.key]: u.value } }, { merge: true });
  }
  return stats;
}

async function recordJob(db: Firestore, job: string, data: Record<string, unknown>): Promise<void> {
  await db.collection('stats_meta').doc('jobs').set({ [job]: data }, { merge: true });
}

export type JobName = 'rollup' | 'purge' | 'reminders';
/** cron = Vercel Cron; manual = an owner pressed "Run rollup now"; backfill = cron URL with ?day=. */
export type JobTrigger = 'cron' | 'manual' | 'backfill';

export interface JobRun {
  job: JobName;
  trigger: JobTrigger;
  status: 'ok' | 'error';
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  /** The last day rolled up (rollup only). */
  lastDay: string | null;
  /** Short, redacted error text; null on success. */
  error: string | null;
}

const JOB_RUN_RETENTION_DAYS = 90;

/** Appends one run to jobs/. Never throws: a logging failure must not fail the job. */
export async function recordJobRun(db: Firestore, run: JobRun): Promise<void> {
  try {
    await db.collection('jobs').add(run);
  } catch (err) {
    console.error('[jobs] could not record run:', errorSummary(err));
  }
}

export async function listJobRuns(db: Firestore, limit = 20): Promise<JobRun[]> {
  const snap = await db.collection('jobs').orderBy('startedAt', 'desc').limit(limit).get();
  return snap.docs.map((d) => {
    const r = d.data() as Partial<JobRun>;
    return {
      job: (r.job as JobName) || 'rollup',
      trigger: (r.trigger as JobTrigger) || 'cron',
      status: r.status === 'ok' ? 'ok' : 'error',
      startedAt: r.startedAt || '',
      finishedAt: r.finishedAt || '',
      durationMs: Number(r.durationMs) || 0,
      lastDay: r.lastDay ?? null,
      error: r.error ?? null,
    };
  });
}

async function purgeOldJobRuns(db: Firestore, now: Date): Promise<void> {
  const cutoff = new Date(now.getTime() - JOB_RUN_RETENTION_DAYS * 86_400_000).toISOString();
  const old = await db.collection('jobs').where('startedAt', '<', cutoff).limit(400).get();
  if (old.empty) return;
  const batch = db.batch();
  old.docs.forEach((d) => batch.delete(d.ref));
  await batch.commit();
}

export interface RollupResult {
  days: string[];
  purged: Awaited<ReturnType<typeof purgeExpired>> | null;
}

/**
 * Rolls up `day` (default: yesterday in the reporting time zone), after first
 * filling any missing days in the 6 days before it.
 */
export async function runRollup(
  db: Firestore,
  opts: { day?: string; now?: Date; purge?: boolean; trigger?: JobTrigger } = {}
): Promise<RollupResult> {
  const now = opts.now ?? new Date();
  const started = Date.now();
  const target = opts.day ?? addDays(dayOf(now), -1);
  const runAt = now.toISOString();
  const trigger = opts.trigger ?? 'cron';
  const run = (job: JobName, status: JobRun['status'], since: number, error: unknown = null): JobRun => ({
    job,
    trigger,
    status,
    startedAt: new Date(since).toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - since,
    lastDay: job === 'rollup' ? target : null,
    error: error === null ? null : errorSummary(error, 160),
  });
  try {
    const recent = dayRange(addDays(target, -6), addDays(target, -1));
    const have = new Set(
      (await db.collection('stats_daily').where('day', '>=', recent[0]).where('day', '<=', target).get()).docs.map((d) => d.id)
    );
    const days = [...recent.filter((d) => !have.has(d)), target];
    const digests = await readDigests(db, addDays(days[0], -89), target);
    const totalReaders = await countReaders(db);
    for (const d of days) await rollupDay(db, d, digests, totalReaders);
    await recordJob(db, 'rollup', { lastRunAt: runAt, lastSuccessAt: new Date().toISOString(), lastDay: target, durationMs: Date.now() - started, lastError: null });
    await recordJobRun(db, run('rollup', 'ok', started));
    await purgeOldJobRuns(db, now).catch(() => {});

    let purged: RollupResult['purged'] = null;
    if (opts.purge !== false) {
      const t = Date.now();
      try {
        purged = await purgeExpired(db, dayOf(now));
        await recordJob(db, 'purge', { lastRunAt: runAt, lastSuccessAt: new Date().toISOString(), durationMs: Date.now() - t, lastError: null, ...purged });
        await recordJobRun(db, run('purge', 'ok', t));
      } catch (err) {
        // The rollup itself succeeded; a failed purge is retried tomorrow and shows in System health.
        console.error('[rollup] purge failed:', errorSummary(err));
        await recordJob(db, 'purge', { lastRunAt: runAt, lastError: String((err as Error)?.name || 'Error') }).catch(() => {});
        await recordJobRun(db, run('purge', 'error', t, err));
      }
    }
    return { days, purged };
  } catch (err) {
    console.error('[rollup] failed:', errorSummary(err));
    await recordJob(db, 'rollup', { lastRunAt: runAt, lastError: String((err as Error)?.name || 'Error') }).catch(() => {});
    await recordJobRun(db, run('rollup', 'error', started, err));
    throw err;
  }
}
