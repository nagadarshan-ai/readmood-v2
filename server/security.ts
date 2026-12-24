/**
 * Shared API security: verified Firebase users, App Check, per-key rate limits
 * and hashed client IPs.
 *
 * Env:
 *   APPCHECK_ENFORCE=true   reject JSON API calls without a valid App Check token
 *                           (otherwise tokens are verified when present, and missing ones are allowed)
 *   RATE_LIMIT_SALT         secret used to hash IPs / keys before storage (set it in production)
 */
import { createHash } from 'node:crypto';
import { HttpError, HttpRequest } from './http.ts';
import { checkAppCheckHeader, checkRequestToken, getAdminFirestore, VerifiedToken } from './firebaseAdmin.ts';

const MISCONFIGURED = () => new HttpError(500, 'Something went wrong on our side. Please try again.', 'server_misconfigured');

/**
 * A verified Firebase user. 401 only for token problems (missing, expired, bad
 * signature, wrong audience); 500 when the server can't verify tokens at all.
 */
export async function requireUser(req: HttpRequest): Promise<VerifiedToken> {
  const result = await checkRequestToken(req.headers);
  switch (result.status) {
    case 'ok':
      return result.user;
    case 'missing':
    case 'invalid':
      throw new HttpError(401, 'Please sign in again.', 'unauthenticated');
    case 'misconfigured':
      throw MISCONFIGURED();
    default:
      throw new HttpError(500, 'Something went wrong on our side. Please try again.', 'internal');
  }
}

/** Signed in AND email verified (Google sign-in accounts arrive verified). */
export async function requireVerifiedUser(req: HttpRequest): Promise<VerifiedToken> {
  const user = await requireUser(req);
  if (!user.emailVerified) {
    throw new HttpError(403, 'Please verify your email address first.', 'email_unverified');
  }
  return user;
}

/**
 * App Check. An invalid token is always rejected. A missing token is allowed
 * unless APPCHECK_ENFORCE=true: the web client doesn't send one until App Check
 * is configured. Signed-in routes still need a valid ID token after this
 * (`signedIn` only adds a log line), so a request with neither is never accepted.
 */
export async function enforceAppCheck(req: HttpRequest, opts: { signedIn?: boolean } = {}): Promise<void> {
  const result = await checkAppCheckHeader(req.headers);
  if (result === 'invalid') throw new HttpError(401, 'This request could not be verified.', 'app_check_failed');
  if (result === 'misconfigured') throw MISCONFIGURED();
  if (result === 'missing') {
    if (process.env.APPCHECK_ENFORCE === 'true') {
      throw new HttpError(401, 'This request could not be verified.', 'app_check_missing');
    }
    if (opts.signedIn) console.info('[app-check] no App Check token on a signed-in gift request; relying on the ID token.');
  }
}

export function clientIp(req: HttpRequest): string {
  // Set by Vercel and not spoofable by the client; preferred when present.
  const vercel = req.headers?.['x-vercel-forwarded-for'];
  const fromVercel = (Array.isArray(vercel) ? vercel[0] : vercel)?.split(',')[0]?.trim();
  if (fromVercel) return fromVercel;
  const fwd = req.headers?.['x-forwarded-for'];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(',')[0]?.trim();
  const real = req.headers?.['x-real-ip'];
  return first || (Array.isArray(real) ? real[0] : real) || req.socket?.remoteAddress || 'unknown';
}

export function hashKey(value: string): string {
  const salt = process.env.RATE_LIMIT_SALT || 'readmood-dev-salt';
  return createHash('sha256').update(`${salt}:${value}`).digest('base64url').slice(0, 32);
}

// ---------------------------------------------------------------------------
// Rate limiting: fixed windows stored in Firestore (rateLimits/{hash}) so the
// limit holds across serverless instances. Falls back to memory without creds.

const memory = new Map<string, { count: number; resetAt: number }>();

export interface RateLimitOptions {
  /** e.g. "gift-create:<uid>" — hashed before storage. */
  key: string;
  limit: number;
  windowSeconds: number;
  message?: string;
  /**
   * Count in this instance's memory instead of Firestore: no database write per
   * request, but each serverless instance counts separately. For cheap public
   * routes where a rough cap is enough.
   */
  local?: boolean;
}

export async function rateLimit({ key, limit, windowSeconds, message, local }: RateLimitOptions): Promise<void> {
  const id = hashKey(key);
  const now = Date.now();
  const windowMs = windowSeconds * 1000;
  const db = local ? null : await getAdminFirestore();

  let allowed: boolean;
  let resetAt: number;
  if (!db) {
    const entry = memory.get(id);
    if (!entry || entry.resetAt <= now) {
      if (memory.size > 50_000) memory.clear(); // bounded: this map lives as long as the instance
      memory.set(id, { count: 1, resetAt: now + windowMs });
      allowed = true;
      resetAt = now + windowMs;
    } else {
      entry.count += 1;
      allowed = entry.count <= limit;
      resetAt = entry.resetAt;
    }
  } else {
    const ref = db.collection('rateLimits').doc(id);
    ({ allowed, resetAt } = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const data = snap.exists ? (snap.data() as { count: number; resetAt: number }) : null;
      if (!data || data.resetAt <= now) {
        const next = now + windowMs;
        tx.set(ref, { count: 1, resetAt: next, expireAt: new Date(next + 60_000) });
        return { allowed: true, resetAt: next };
      }
      if (data.count >= limit) return { allowed: false, resetAt: data.resetAt };
      tx.update(ref, { count: data.count + 1 });
      return { allowed: true, resetAt: data.resetAt };
    }));
  }

  if (!allowed) {
    throw new HttpError(429, message || 'Too many requests. Please try again a little later.', 'rate_limited', {
      retryAfter: Math.max(1, Math.ceil((resetAt - now) / 1000)),
    });
  }
}

/** Test helper. */
export function resetMemoryRateLimits(): void {
  memory.clear();
}
