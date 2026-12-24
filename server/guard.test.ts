/**
 * server/guard.ts: CORS allowlist, preflight, body-size limit and safe 500s.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { guarded, isAllowedOrigin } from './guard.ts';
import type { HttpHandler } from './http.ts';

type Out = { status: number; body: any; headers: Record<string, string> };
function call(handler: HttpHandler, opts: { method?: string; origin?: string; host?: string; body?: unknown; contentLength?: number } = {}): Promise<Out> {
  const out: Out = { status: 0, body: undefined, headers: {} };
  const res: any = {
    status(c: number) {
      out.status = c;
      return res;
    },
    json(b: unknown) {
      out.body = b;
      return b;
    },
    send(b: unknown) {
      out.body = b;
      return b;
    },
    setHeader(k: string, v: string) {
      out.headers[k.toLowerCase()] = v;
    },
  };
  const headers: Record<string, string> = { host: opts.host || 'readmood-v2.vercel.app' };
  if (opts.origin) headers.origin = opts.origin;
  if (opts.contentLength !== undefined) headers['content-length'] = String(opts.contentLength);
  return Promise.resolve(handler({ method: opts.method || 'POST', headers, body: opts.body }, res)).then(() => out);
}

const ok: HttpHandler = (_req, res) => res.status(200).json({ ok: true });
const ENV = ['VERCEL_ENV', 'VERCEL_URL', 'VERCEL_BRANCH_URL', 'APP_URL'];
afterEach(() => {
  for (const k of ENV) delete process.env[k];
  vi.restoreAllMocks();
});

describe('CORS', () => {
  it('allows requests without an Origin (same-origin GET, curl, Vercel Cron)', async () => {
    expect((await call(guarded(ok))).status).toBe(200);
  });

  it('allows the page’s own origin and echoes it with Vary: Origin', async () => {
    const r = await call(guarded(ok), { origin: 'https://readmood-v2.vercel.app' });
    expect(r.status).toBe(200);
    expect(r.headers['access-control-allow-origin']).toBe('https://readmood-v2.vercel.app');
    expect(r.headers.vary).toBe('Origin');
  });

  it('allows this deployment’s preview URLs', async () => {
    process.env.VERCEL_URL = 'readmode-abc123-team.vercel.app';
    process.env.VERCEL_BRANCH_URL = 'readmode-git-feature-team.vercel.app';
    for (const origin of ['https://readmode-abc123-team.vercel.app', 'https://readmode-git-feature-team.vercel.app']) {
      const r = await call(guarded(ok), { origin, host: 'readmood-v2.vercel.app' });
      expect(r.status).toBe(200);
    }
  });

  it('rejects any other origin with 403 and no CORS headers', async () => {
    for (const origin of ['https://evil.example', 'https://readmood-v2.vercel.app.evil.example', 'https://readmode-evil.vercel.app', 'null']) {
      const r = await call(guarded(ok), { origin });
      expect(r.status).toBe(403);
      expect(r.headers['access-control-allow-origin']).toBeUndefined();
    }
  });

  it('allows localhost only outside production', async () => {
    const req = { headers: { host: 'readmood-v2.vercel.app' } };
    expect(isAllowedOrigin('http://localhost:3000', req, { VERCEL_ENV: 'preview' })).toBe(true);
    expect(isAllowedOrigin('http://localhost:3000', req, { VERCEL_ENV: 'production' })).toBe(false);
  });

  it('answers preflight from an allowed origin without running the route', async () => {
    const route = vi.fn(ok);
    const r = await call(guarded(route), { method: 'OPTIONS', origin: 'https://readmood-v2.vercel.app' });
    expect(r.status).toBe(204);
    expect(r.headers['access-control-allow-headers']).toContain('Authorization');
    expect(route).not.toHaveBeenCalled();
  });
});

describe('body size', () => {
  it('rejects a body over the limit with 413', async () => {
    expect((await call(guarded(ok), { contentLength: 17 * 1024 })).status).toBe(413);
    expect((await call(guarded(ok), { body: { note: 'x'.repeat(20_000) } })).status).toBe(413);
  });

  it('honours a larger per-route limit', async () => {
    expect((await call(guarded(ok, { maxBodyBytes: 64 * 1024 }), { contentLength: 40 * 1024 })).status).toBe(200);
  });
});

describe('errors', () => {
  it('a crash becomes a generic 500: no message, no stack', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const boom: HttpHandler = () => {
      throw new Error('FIRESTORE_PERMISSION_DENIED users/abc reader@example.com');
    };
    const r = await call(guarded(boom));
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toMatch(/FIRESTORE|reader@|stack|at /);
    expect(JSON.stringify((console.error as any).mock.calls)).not.toContain('reader@example.com');
  });
});
