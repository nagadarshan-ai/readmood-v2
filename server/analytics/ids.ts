/**
 * Pseudonymous ids derived from a uid with a server-side secret.
 *
 *   anonId    HMAC(uid, "anon")    in events only. Lets the rollup count distinct readers.
 *   readerId  HMAC(uid, "reader")  shown to the reader (Settings) and to admins for support.
 *
 * Different contexts, so an admin who knows a readerId cannot find that reader's
 * events. Neither can be reversed without the secret; reader_ids/{readerId}
 * (server-only) maps a readerId back to its uid for account actions.
 *
 * Env: ANALYTICS_HMAC_SECRET (required in production; >= 32 random characters).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

const DEV_SECRET = 'readmood-dev-analytics-secret-not-for-production';

export function analyticsSecret(): string | null {
  const s = process.env.ANALYTICS_HMAC_SECRET?.trim();
  if (s && s.length >= 16) return s;
  // Local dev and tests only. On Vercel a missing secret switches tracking off.
  return process.env.VERCEL ? null : DEV_SECRET;
}

export function isAnalyticsConfigured(): boolean {
  const s = process.env.ANALYTICS_HMAC_SECRET?.trim();
  return Boolean(s && s.length >= 16);
}

/** CRON_SECRET: Vercel Cron sends it as `Authorization: Bearer <value>` to /api/cron/rollup. */
export function isCronSecretSet(): boolean {
  return Boolean(process.env.CRON_SECRET?.trim());
}

function hmac(context: string, value: string): string | null {
  const secret = analyticsSecret();
  if (!secret) return null;
  return createHmac('sha256', secret).update(`${context}:${value}`).digest('base64url');
}

export function anonIdFor(uid: string): string | null {
  return hmac('anon', uid)?.slice(0, 22) ?? null;
}

/** "r_" + 12 lower-case base32-ish characters, easy to read out over email. */
export function readerIdFor(uid: string): string | null {
  const h = hmac('reader', uid);
  if (!h) return null;
  return `r_${h.replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 12)}`;
}

export const READER_ID_PATTERN = /^r_[a-z0-9]{12}$/;

/** Hash of a normalised search-miss query (doc id) and of a reader within it. */
export function missQueryKey(query: string): string | null {
  return hmac('miss-query', query)?.slice(0, 32) ?? null;
}
export function missReaderKey(anonId: string): string | null {
  return hmac('miss-reader', anonId)?.slice(0, 16) ?? null;
}

/** Constant-time compare for bearer secrets (cron). */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** "na•••@gmail.com". Keeps the first two characters of the local part only. */
export function maskEmail(email: string | null | undefined): string | null {
  if (!email || !email.includes('@')) return null;
  const [local, domain] = email.split('@');
  return `${local.slice(0, Math.min(2, Math.max(1, local.length - 1)))}•••@${domain}`;
}
