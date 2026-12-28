/**
 * Minimal request/response shape shared by Vercel functions and the local
 * Express server, plus a route wrapper that turns HttpError / ZodError into
 * JSON responses. Error bodies never echo request content (notes, situations).
 */
import { ZodError } from 'zod';
import { firstIssue } from '../shared/gifts/schemas.ts';
import { errorSummary } from '../shared/redact.ts';

export interface HttpRequest {
  method?: string;
  url?: string;
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
  /** Vercel puts dynamic path segments here; the Express adapter does the same. */
  query?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
}

export interface HttpResponse {
  status(code: number): HttpResponse;
  json(body: unknown): unknown;
  send(body: unknown): unknown;
  setHeader(name: string, value: string): unknown;
  /** Node's own stream methods, for answers sent in parts. */
  write?(chunk: string): unknown;
  end?(): unknown;
}

export type HttpHandler = (req: HttpRequest, res: HttpResponse) => Promise<unknown> | unknown;

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code: string = 'error',
    public extra: Record<string, unknown> = {}
  ) {
    super(message);
  }
}

export function readJsonBody(req: HttpRequest): unknown {
  const body = req.body;
  if (typeof body === 'string') {
    try {
      return JSON.parse(body);
    } catch {
      throw new HttpError(400, 'Invalid JSON body.', 'bad_json');
    }
  }
  return body && typeof body === 'object' ? body : {};
}

export function queryParam(req: HttpRequest, name: string): string {
  const v = req.query?.[name];
  return (Array.isArray(v) ? v[0] : v) || '';
}

/** Method check + no-store default + uniform error handling. */
export function apiRoute(handlers: Partial<Record<string, HttpHandler>>): HttpHandler {
  const allowed = Object.keys(handlers);
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const method = (req.method || 'GET').toUpperCase();
    const handler = handlers[method] ?? (method === 'HEAD' ? handlers.GET : undefined);
    if (!handler) {
      res.setHeader('Allow', allowed.join(', '));
      return res.status(405).json({ error: `Use ${allowed.join(' or ')}.`, code: 'method_not_allowed' });
    }
    try {
      return await handler(req, res);
    } catch (err) {
      if (err instanceof HttpError) {
        if (err.status === 429 && typeof err.extra.retryAfter === 'number') {
          res.setHeader('Retry-After', String(err.extra.retryAfter));
        }
        return res.status(err.status).json({ error: err.message, code: err.code, ...err.extra });
      }
      if (err instanceof ZodError) {
        return res.status(400).json({ error: firstIssue(err), code: 'invalid_request' });
      }
      // Log the error type only: messages from Firestore can include document data.
      console.error('Gift API error:', errorSummary(err));
      return res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'internal' });
    }
  };
}
