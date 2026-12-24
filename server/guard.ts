/**
 * The outermost wrapper for every /api function (api/*.ts) and the local
 * Express routes (server.ts):
 *
 *  - CORS: browsers may call the API only from the page's own origin, the
 *    production site, this deployment's preview URLs, or (outside production)
 *    localhost. A request carrying any other Origin gets 403 and no CORS headers.
 *    Requests without an Origin (same-origin GETs, curl, Vercel Cron) pass.
 *  - Body size: 413 above the route's limit (default 16 KB).
 *  - A last-resort catch that answers 500 with a generic message, never a
 *    stack trace or an internal error message.
 */
import type { HttpHandler, HttpRequest, HttpResponse } from './http.ts';

export const PRODUCTION_ORIGIN = 'https://readmood-v2.vercel.app';
export const DEFAULT_MAX_BODY_BYTES = 16 * 1024;

const ALLOWED_METHODS = 'GET, HEAD, POST, DELETE, OPTIONS';
const ALLOWED_HEADERS = 'Authorization, Content-Type, X-Firebase-AppCheck';

function header(req: HttpRequest, name: string): string {
  const v = req.headers?.[name];
  return (Array.isArray(v) ? v[0] : v) || '';
}

const httpsHost = (host: string | undefined) => (host ? `https://${host.trim().replace(/\/+$/, '')}` : '');

/** Origins allowed to call the API cross-origin, from the deployment's own env. */
export function allowedOrigins(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const list = [
    PRODUCTION_ORIGIN,
    env.APP_URL?.trim().replace(/\/+$/, '') || '',
    // Set by Vercel on every deployment: this deployment's URL, its branch alias, the production domain.
    httpsHost(env.VERCEL_URL),
    httpsHost(env.VERCEL_BRANCH_URL),
    httpsHost(env.VERCEL_PROJECT_PRODUCTION_URL),
  ];
  return new Set(list.filter((o) => /^https:\/\/[a-z0-9.-]+$/i.test(o)));
}

const LOCALHOST = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;

export function isAllowedOrigin(origin: string, req: HttpRequest, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!origin) return true;
  // Same origin: the page and the API share a host (production, previews, local dev).
  const host = header(req, 'x-forwarded-host') || header(req, 'host');
  if (host && (origin === `https://${host}` || (LOCALHOST.test(origin) && origin.endsWith(`//${host}`)))) return true;
  if (allowedOrigins(env).has(origin)) return true;
  return env.VERCEL_ENV !== 'production' && LOCALHOST.test(origin);
}

function bodyBytes(req: HttpRequest): number {
  const declared = Number(header(req, 'content-length'));
  if (Number.isFinite(declared) && declared > 0) return declared;
  const b = req.body;
  if (b === undefined || b === null) return 0;
  return typeof b === 'string' ? Buffer.byteLength(b) : Buffer.byteLength(JSON.stringify(b) || '');
}

export function guarded(handler: HttpHandler, opts: { maxBodyBytes?: number } = {}): HttpHandler {
  const maxBody = opts.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  return async (req: HttpRequest, res: HttpResponse) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const origin = header(req, 'origin');
    if (!isAllowedOrigin(origin, req)) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(403).json({ error: 'Forbidden.', code: 'origin_not_allowed' });
    }
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    if ((req.method || '').toUpperCase() === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', ALLOWED_METHODS);
      res.setHeader('Access-Control-Allow-Headers', ALLOWED_HEADERS);
      res.setHeader('Access-Control-Max-Age', '600');
      return res.status(204).send('');
    }
    let size = 0;
    try {
      size = bodyBytes(req);
    } catch {
      // Vercel throws when the body isn't valid JSON; the route answers that with a 400.
    }
    if (size > maxBody) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(413).json({ error: 'Request is too large.', code: 'payload_too_large' });
    }
    try {
      return await handler(req, res);
    } catch (err) {
      console.error('Unhandled API error:', (err as Error)?.name || 'Error');
      return res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'internal' });
    }
  };
}
