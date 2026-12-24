/**
 * API health metrics: request count, 5xx count and response times (count per ms)
 * per route per day, in api_metrics/{day}__{route}__{shard}. No request content,
 * no ids, no IPs. Sharded so a busy route doesn't hit Firestore's per-document
 * write rate. The write runs after the response (Vercel waitUntil when present).
 *
 * Env: API_METRICS=off disables it.
 */
import { FieldValue } from 'firebase-admin/firestore';
import { dayOf } from '../../shared/analytics/events.ts';
import { getAdminFirestore } from '../firebaseAdmin.ts';
import type { HttpHandler } from '../http.ts';

const SHARDS = 5;

/**
 * The time a request is counted under: whole ms up to 1 s, 10 ms steps up to 10 s,
 * 100 ms steps above (at most 60 s). Finer than the dashboard prints, and it keeps
 * a busy day's document small (about 2,400 keys at the very most).
 */
export function timeKey(ms: number): number {
  const t = Math.min(60_000, Math.max(0, Math.round(ms)));
  if (t < 1000) return t;
  return t < 10_000 ? Math.round(t / 10) * 10 : Math.round(t / 100) * 100;
}

/** Nearest-rank percentile of recorded times ({ "<ms>": count }); null without data. */
export function percentile(times: Record<string, number>, p: number): number | null {
  const rows = Object.entries(times)
    .map(([ms, n]) => [Number(ms), Number(n) || 0] as const)
    .filter(([ms, n]) => Number.isFinite(ms) && n > 0)
    .sort((a, b) => a[0] - b[0]);
  const total = rows.reduce((a, [, n]) => a + n, 0);
  if (!total) return null;
  const rank = Math.ceil(p * total);
  let seen = 0;
  for (const [ms, n] of rows) {
    seen += n;
    if (seen >= rank) return ms;
  }
  return rows[rows.length - 1][0];
}

type WaitUntil = (p: Promise<unknown>) => void;
function vercelWaitUntil(): WaitUntil | null {
  const ctx = (globalThis as Record<symbol, { get?: () => { waitUntil?: WaitUntil } } | undefined>)[Symbol.for('@vercel/request-context')];
  return ctx?.get?.()?.waitUntil ?? null;
}

async function record(route: string, status: number, ms: number): Promise<void> {
  const db = await getAdminFirestore();
  if (!db) return;
  const day = dayOf();
  const shard = Math.floor(Math.random() * SHARDS);
  await db
    .collection('api_metrics')
    .doc(`${day}__${route}__${shard}`)
    .set(
      {
        day,
        route,
        count: FieldValue.increment(1),
        errors: FieldValue.increment(status >= 500 ? 1 : 0),
        ms: { [String(timeKey(ms))]: FieldValue.increment(1) },
      },
      { merge: true }
    );
}

export function withMetrics(route: string, handler: HttpHandler): HttpHandler {
  return async (req, res) => {
    if (process.env.API_METRICS === 'off') return handler(req, res);
    const start = Date.now();
    let status = 200;
    const originalStatus = res.status.bind(res);
    res.status = (code: number) => {
      status = code;
      return originalStatus(code);
    };
    try {
      return await handler(req, res);
    } catch (err) {
      status = 500;
      throw err;
    } finally {
      const p = record(route, status, Date.now() - start).catch(() => {});
      const waitUntil = vercelWaitUntil();
      if (waitUntil) waitUntil(p);
      else if (!process.env.VERCEL) await p;
    }
  };
}
