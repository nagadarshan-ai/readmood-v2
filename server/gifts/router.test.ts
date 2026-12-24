import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GIFT_ROUTE_HANDLERS, giftRouter } from './router.ts';

const ROOT = resolve(__dirname, '../..');

/** Every .ts/.js file under /api becomes one Vercel Serverless Function. */
function apiFunctions(dir = join(ROOT, 'api')): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return apiFunctions(full);
    return /\.(ts|js|mjs)$/.test(name) && !/\.test\./.test(name) ? [full] : [];
  });
}

describe('Vercel deployment budget', () => {
  it('stays within the Hobby plan limit of 12 Serverless Functions', () => {
    const count = apiFunctions().length;
    expect(count, `api/ has ${count} functions; Hobby allows 12. Route new endpoints through an existing function.`).toBeLessThanOrEqual(12);
  });

  it('every gift rewrite in vercel.json targets a route the router handles', () => {
    const config = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8'));
    const giftRewrites = config.rewrites.filter((r: { destination: string }) => r.destination.startsWith('/api/gift-router'));
    expect(giftRewrites.length).toBe(Object.keys(GIFT_ROUTE_HANDLERS).length);
    for (const r of giftRewrites) {
      const route = new URL(r.destination, 'https://x').searchParams.get('route');
      expect(GIFT_ROUTE_HANDLERS[route!], r.source).toBeTypeOf('function');
    }
    // The gift page must be matched before the SPA fallback, and the fallback must skip /api.
    const sources = config.rewrites.map((r: { source: string }) => r.source);
    expect(sources.indexOf('/g/:giftId')).toBeLessThan(sources.indexOf('/((?!api(?:/|$)).*)'));
    expect(sources.indexOf('/api/gifts/suggest')).toBeLessThan(sources.indexOf('/api/gifts/:giftId'));
  });
});

describe('giftRouter', () => {
  it('returns 404 JSON for an unknown route', async () => {
    let status = 0;
    let body: unknown;
    const res = {
      status(c: number) {
        status = c;
        return res;
      },
      json(b: unknown) {
        body = b;
        return b;
      },
      send(b: unknown) {
        body = b;
        return b;
      },
      setHeader() {},
    };
    await giftRouter({ method: 'GET', query: { route: 'nope' } }, res);
    expect(status).toBe(404);
    expect(body).toEqual({ error: 'Not found.', code: 'not_found' });
  });
});
