/**
 * HTTP handlers shared by the Vercel serverless functions (/api/*.ts) and the
 * local Express dev server (server.ts). Both runtimes give us `req.method`,
 * a parsed JSON `req.body`, and `res.status().json()`, so the handlers only
 * depend on that minimal shape.
 */
import {
  getPipelineRecommendations,
  getQuotes,
  isGoogleBooksKeyConfigured,
} from './core.ts';
import { z, ZodError } from 'zod';
import { sanitizeFilters } from '../shared/filters.ts';
import { HttpError } from './http.ts';
import { clientIp, rateLimit } from './security.ts';
import { applyMoodMemoryBoost } from '../shared/moodMemory/boost.ts';
import { isSarvamConfigured } from './sarvam.ts';
import { adminSelfCheck, isFirebaseAdminConfigured, isFirestoreDatabaseIdSet, verifyRequestUid } from './firebaseAdmin.ts';
import { loadServerMoodLifts, parseMoodContext } from './moodMemory.ts';
import { errorSummary } from '../shared/redact.ts';
import { isAnalyticsConfigured, isCronSecretSet } from './analytics/ids.ts';

export interface ApiRequest {
  method?: string;
  body?: any;
  headers?: Record<string, string | string[] | undefined>;
}

export interface ApiResponse {
  status(code: number): ApiResponse;
  json(body: unknown): unknown;
  setHeader(name: string, value: string): unknown;
  write?(chunk: string): unknown;
  end?(): unknown;
}

export type ApiHandler = (req: ApiRequest, res: ApiResponse) => Promise<unknown> | unknown;

function readBody(req: ApiRequest): Record<string, any> {
  const body = req.body;
  if (!body) return {};
  if (typeof body === 'string') {
    try {
      return JSON.parse(body);
    } catch {
      return {};
    }
  }
  return typeof body === 'object' ? body : {};
}

/**
 * Wraps a handler with method checking, no-store caching and safe errors:
 * HttpError → its status and message, ZodError → 400, anything else → a
 * generic 500 (the log gets the error type only, never request content).
 */
function route(methods: string[], handler: ApiHandler): ApiHandler {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const method = (req.method || 'GET').toUpperCase();
    if (!methods.includes(method)) {
      res.setHeader('Allow', methods.join(', '));
      return res.status(405).json({ error: `Method ${method} not allowed. Use ${methods.join(' or ')}.` });
    }
    try {
      return await handler(req, res);
    } catch (err) {
      if (err instanceof HttpError) {
        if (err.status === 429 && typeof err.extra.retryAfter === 'number') res.setHeader('Retry-After', String(err.extra.retryAfter));
        return res.status(err.status).json({ error: err.message, code: err.code, ...err.extra });
      }
      if (err instanceof ZodError) return res.status(400).json({ error: 'Invalid request.', code: 'invalid_request' });
      console.error('API handler failed:', (err as Error)?.name || 'Error');
      return res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'internal' });
    }
  };
}

/** A list of strings from untrusted input: non-strings dropped, each string and the list length capped. */
const stringList = (maxItems: number, maxLength: number, keep: 'first' | 'last' = 'first') =>
  z
    .array(z.unknown())
    .catch([])
    .transform((list) => {
      const strings = list.filter((v): v is string => typeof v === 'string').map((v) => v.slice(0, maxLength));
      return keep === 'first' ? strings.slice(0, maxItems) : strings.slice(-maxItems);
    });
const optionalText = (max: number) =>
  z
    .unknown()
    .transform((v) => (typeof v === 'string' ? v.slice(0, max) : undefined))
    .optional();

/** POST /api/recommendations/pipeline body. Bad or oversized fields are trimmed, not rejected. */
const PipelineBodySchema = z.object({
  userRequest: optionalText(500),
  mood: optionalText(500),
  avoid: stringList(30, 80).default([]),
  shownBookIds: stringList(300, 120, 'last').default([]),
  /** Titles of the most recent of those books: ids mean nothing to Sarvam. */
  shownTitles: stringList(60, 120, 'last').default([]),
  /** Send the books in parts, as they are ready (see BookStream). */
  stream: z.literal(true).optional().catch(undefined),
  filters: z.unknown().optional(),
  moodContext: z.unknown().optional(),
  /** Test searches only (scripts/try-prism-live.ts): adds Sarvam Prism's scores to each book. The app never sends it. */
  scoreMatches: z.literal(true).optional().catch(undefined),
});

/** POST /api/quotes body. */
const QuotesBodySchema = z.object({
  mood: optionalText(200),
  timeOfDay: z.enum(['morning', 'afternoon', 'evening', 'night']).catch('evening').default('evening'),
});

/** GET /api/health — quick deploy check. Reports which env vars are present, never their values. */
export const healthHandler = route(['GET', 'HEAD'], async (req, res) => {
  await rateLimit({ key: `health:${clientIp(req)}`, limit: 60, windowSeconds: 60, local: true });
  // Booleans only: never values, keys or project details.
  const admin = await adminSelfCheck();
  return res.status(200).json({
    ok: true,
    service: 'readmood-api',
    time: new Date().toISOString(),
    runtime: process.env.VERCEL ? 'vercel' : 'local',
    region: process.env.VERCEL_REGION || null,
    commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) || null,
    env: {
      SARVAM_API_KEY: isSarvamConfigured(),
      GOOGLE_BOOKS_API_KEY: isGoogleBooksKeyConfigured(),
      // Needed for every signed-in gift route and for Mood Memory personalisation.
      FIREBASE_SERVICE_ACCOUNT: isFirebaseAdminConfigured(),
      FIRESTORE_DATABASE_ID: isFirestoreDatabaseIdSet(),
      // Without these the admin dashboard stays empty: /api/events answers 503
      // analytics_unconfigured and the nightly rollup is refused.
      ANALYTICS_HMAC_SECRET: isAnalyticsConfigured(),
      CRON_SECRET: isCronSecretSet(),
    },
    firebaseAdminInitialized: admin.firebaseAdminInitialized,
    firestoreDatabaseIdSet: isFirestoreDatabaseIdSet(),
    canVerifyTokens: admin.canVerifyTokens,
    analyticsConfigured: isAnalyticsConfigured(),
    cronSecretSet: isCronSecretSet(),
  });
});

/**
 * An answer in parts: one JSON object per line, `{"books": [...]}` for each group
 * that is ready and then `{"done": payload}` with the whole list, or `{"failed": true}`.
 * Nothing is sent before the first books, so until then an error still gets its own status.
 */
class BookStream {
  started = false;
  constructor(private res: ApiResponse) {}

  send(line: { books: unknown[] } | { done: unknown } | { failed: true }) {
    if (!this.started) {
      this.started = true;
      this.res.status(200);
      this.res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      this.res.setHeader('X-Accel-Buffering', 'no');
    }
    this.res.write!(`${JSON.stringify(line)}\n`);
  }
}

/** POST /api/recommendations/pipeline */
export const pipelineHandler = route(['POST'], async (req, res) => {
  const body = PipelineBodySchema.parse(readBody(req));
  const userRequest = (body.userRequest ?? body.mood ?? '').trim();
  if (!userRequest) {
    return res.status(400).json({ error: 'userRequest is required' });
  }
  // Each search can call Sarvam and the book APIs: per-IP cap, shared across instances.
  await rateLimit({ key: `pipeline:${clientIp(req)}`, limit: 60, windowSeconds: 600, message: 'Too many searches. Please wait a few minutes.' });
  if (body.scoreMatches) {
    await rateLimit({ key: `prism:${clientIp(req)}`, limit: 20, windowSeconds: 600, message: 'Too many test searches. Please wait a few minutes.' });
  }
  // Mood Memory: only for a verified reader, using lifts re-read from their own
  // sessions server-side. Runs alongside the (shared, cached) recommendations and
  // never fails the search.
  const moodContext = parseMoodContext(body.moodContext);
  const liftsPromise = moodContext
    ? verifyRequestUid(req.headers)
        .then((uid) => (uid ? loadServerMoodLifts(uid, moodContext.moodBefore) : []))
        .catch((err) => {
          console.warn('Mood Memory personalisation skipped:', errorSummary(err));
          return [];
        })
    : Promise.resolve([]);

  const stream = body.stream && res.write && res.end ? new BookStream(res) : undefined;
  const boost = (recs: any[], lifts: Awaited<typeof liftsPromise>) =>
    moodContext ? applyMoodMemoryBoost(recs, moodContext.moodBefore, lifts) : { recommendations: recs, applied: false };

  const sent: Promise<void>[] = [];
  const sendBooks = async (recs: any[]) => stream!.send({ books: boost(recs, await liftsPromise).recommendations });

  try {
    const [payload, lifts] = await Promise.all([
      getPipelineRecommendations(
        userRequest,
        body.avoid,
        body.shownBookIds,
        sanitizeFilters(body.filters),
        {
          prism: body.scoreMatches ? 'score' : 'act',
          shownTitles: body.shownTitles,
          onBooks: stream && ((recs) => void sent.push(sendBooks(recs))),
        }
      ),
      liftsPromise,
    ]);
    await Promise.all(sent);
    const boosted = boost(payload.recommendations, lifts);
    // A copy: `payload` may be the shared cache entry and must stay unpersonalised.
    const answer = boosted.applied ? { ...payload, recommendations: boosted.recommendations, personalized: true } : payload;
    if (!stream?.started) return res.status(200).json(answer);
    stream.send({ done: answer });
  } catch (err) {
    if (!stream?.started) throw err; // route() answers with its status
    console.error('API handler failed:', errorSummary(err));
    stream.send({ failed: true });
  }
  return res.end!();
});

/** POST /api/quotes */
export const quotesHandler = route(['POST'], async (req, res) => {
  const body = QuotesBodySchema.parse(readBody(req));
  await rateLimit({ key: `quotes:${clientIp(req)}`, limit: 30, windowSeconds: 600 });
  const quotes = await getQuotes(body.mood || '', body.timeOfDay);
  return res.status(200).json({ quotes });
});

/** Route table used by the local Express server so paths match /api/* on Vercel. */
export const API_ROUTES: Record<string, ApiHandler> = {
  '/api/health': healthHandler,
  '/api/recommendations/pipeline': pipelineHandler,
  '/api/quotes': quotesHandler,
};
