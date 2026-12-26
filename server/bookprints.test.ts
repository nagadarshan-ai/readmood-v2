import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VerifiedToken } from './firebaseAdmin.ts';

const h = vi.hoisted(() => ({ store: null as unknown as import('./testing/fakeFirestore.ts').FakeFirestore, users: new Map<string, unknown>() }));

vi.mock('./firebaseAdmin.ts', () => ({
  getAdminFirestore: async () => h.store,
  checkAppCheckHeader: async () => 'missing',
  checkRequestToken: async (headers: Record<string, string> | undefined) => {
    const token = headers?.authorization?.replace(/^Bearer\s+/i, '');
    if (!token) return { status: 'missing' };
    return h.users.has(token) ? { status: 'ok', user: h.users.get(token) } : { status: 'invalid', code: 'auth/argument-error' };
  },
}));

const { FakeFirestore } = await import('./testing/fakeFirestore.ts');
const { BOOKPRINT_ROUTES, bookprintRouter } = await import('./bookprints.ts');
const { setSpaShellLoader } = await import('./gifts/preview.ts');
const { resetMemoryRateLimits } = await import('./security.ts');

const JPEG = Buffer.from('ffd8ffe0', 'hex');

async function call(route: string, opts: { method?: string; user?: string; id?: string; body?: unknown; ip?: string } = {}) {
  const out = { status: 0, body: undefined as any, headers: {} as Record<string, string> };
  const res: any = {
    status: (code: number) => ((out.status = code), res),
    json: (b: unknown) => (out.body = b),
    send: (b: unknown) => (out.body = b),
    setHeader: (name: string, value: string) => (out.headers[name] = value),
  };
  const headers: Record<string, string> = { 'x-forwarded-for': opts.ip ?? '203.0.113.1', host: 'localhost' };
  if (opts.user) headers.authorization = `Bearer ${opts.user}`;
  await bookprintRouter({ method: opts.method ?? 'GET', headers, query: { route, ...(opts.id ? { id: opts.id } : {}) }, body: opts.body }, res);
  return out;
}
/** A link as the first version saved it. */
async function saved(uid = 'asha', kind = 'mood', title: string | null = 'Malgudi Days') {
  const id = `${uid}${kind}`.padEnd(22, 'x');
  await h.store.collection('bookprints').doc(id).set({ uid, kind, title, createdAt: '2026-12-26T19:00:00Z', reportCount: 0, hidden: false });
  await h.store.collection('bookprintPictures').doc(id).set({ jpeg: JPEG });
  return id;
}

beforeEach(() => {
  h.store = new FakeFirestore();
  h.users.clear();
  for (const uid of ['asha', 'ravi']) h.users.set(uid, { uid, email: `${uid}@example.com`, email_verified: true, emailVerified: true } as unknown as VerifiedToken);
  resetMemoryRateLimits();
  setSpaShellLoader(async () => '<html><head><title>ReadMood</title></head><body></body></html>');
});

describe('Bookprint links', () => {
  it('shows an old link to anyone, and deletes it when turned off', async () => {
    const id = await saved();
    expect((await call('one', { id })).body).toEqual({ kind: 'mood', title: 'Malgudi Days' });
    const shown = await call('picture', { id });
    expect(shown.headers['Content-Type']).toBe('image/jpeg');
    expect(shown.body.equals(JPEG)).toBe(true);
    const page = await call('page', { id });
    expect(page.status).toBe(200);
    expect(page.body).toContain(`/api/bookprints/${id}/picture`);
    expect(page.body).toContain('image/jpeg');
    expect(page.body).toContain('Malgudi Days');

    expect((await call('one', { method: 'DELETE', id, user: 'ravi' })).status).toBe(404);
    expect((await call('one', { method: 'DELETE', id })).status).toBe(401);
    expect((await call('one', { method: 'DELETE', id, user: 'asha' })).status).toBe(200);
    for (const route of ['one', 'picture', 'page']) expect((await call(route, { id })).status).toBe(404);
    expect((await call('collection', { user: 'asha' })).body).toEqual({ links: [] });
  });

  it('makes no new links', async () => {
    expect((await call('collection', { method: 'POST', user: 'asha', body: {} })).status).toBe(405);
  });

  it('lists and deletes only your own', async () => {
    await saved();
    const other = await saved('ravi', 'reader', null);
    expect((await call('collection', { user: 'asha' })).body.links).toHaveLength(1);
    expect((await call('collection', { method: 'DELETE', user: 'asha' })).body.deleted).toBe(1);
    expect((await call('picture', { id: other })).status).toBe(200);
  });

  it('hides a picture after reports from three people', async () => {
    const id = await saved();
    const report = (ip: string) => call('report', { method: 'POST', id, ip, body: {} });
    for (const ip of ['203.0.113.1', '203.0.113.1', '203.0.113.2']) await report(ip);
    expect((await call('picture', { id })).status).toBe(200);
    await report('203.0.113.3');
    expect((await call('picture', { id })).status).toBe(404);
  });
});

it('vercel.json sends every Bookprint address to the router', () => {
  const { rewrites } = JSON.parse(readFileSync(resolve(__dirname, '../vercel.json'), 'utf8')) as { rewrites: { source: string; destination: string }[] };
  const mine = rewrites.filter((r) => r.destination.startsWith('/api/bookprint-router')).map((r) => r.source);
  expect(mine).toEqual(['/b/:id', '/api/bookprints', '/api/bookprints/:id/:action(picture|report)', '/api/bookprints/:id']);
  expect(Object.keys(BOOKPRINT_ROUTES)).toEqual(expect.arrayContaining(['collection', 'one', 'picture', 'report', 'page']));
  expect(rewrites.findIndex((r) => r.source === '/b/:id')).toBeLessThan(rewrites.findIndex((r) => r.source.startsWith('/((?!api')));
});
