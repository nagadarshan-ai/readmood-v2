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
const { BOOKPRINT_ROUTES, bookprintRouter, jpegSize } = await import('./bookprints.ts');
const { setSpaShellLoader } = await import('./gifts/preview.ts');
const { resetMemoryRateLimits } = await import('./security.ts');

/** The start of a real JPEG: an APP0 block, then the size. */
function jpeg(width = 1200, height = 630, bytes = 200): Buffer {
  const head = Buffer.from('ffd8ffe000104a46494600010100000100010000ffc0001108', 'hex');
  const size = Buffer.alloc(4);
  size.writeUInt16BE(height, 0);
  size.writeUInt16BE(width, 2);
  return Buffer.concat([head, size, Buffer.alloc(bytes)]);
}
const picture = jpeg().toString('base64');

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
const create = (body: object = {}, user = 'asha') => call('collection', { method: 'POST', user, body: { kind: 'mood', title: 'Malgudi Days', picture, ...body } });

beforeEach(() => {
  h.store = new FakeFirestore();
  h.users.clear();
  for (const uid of ['asha', 'ravi']) h.users.set(uid, { uid, email: `${uid}@example.com`, email_verified: true, emailVerified: true } as unknown as VerifiedToken);
  h.users.set('new', { uid: 'new', email: 'new@example.com', email_verified: false, emailVerified: false });
  resetMemoryRateLimits();
  setSpaShellLoader(async () => '<html><head><title>ReadMood</title></head><body></body></html>');
});

describe('Bookprint links', () => {
  it('saves a picture, shows it to anyone, and deletes it when turned off', async () => {
    const { status, body } = await create();
    expect(status).toBe(201);
    const { id } = body;
    expect((await call('one', { id })).body).toEqual({ kind: 'mood', title: 'Malgudi Days' });
    const shown = await call('picture', { id });
    expect(shown.headers['Content-Type']).toBe('image/jpeg');
    expect(shown.body.equals(jpeg())).toBe(true);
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

  it('is only for signed-in readers with a verified email', async () => {
    expect((await call('collection', { method: 'POST', body: {} })).status).toBe(401);
    expect((await create({}, 'new')).status).toBe(403);
  });

  it.each([
    ['another size', jpeg(1080, 1350).toString('base64')],
    ['a web page', Buffer.from('<script>alert(1)</script>'.repeat(9)).toString('base64')],
    ['a cut-off file', jpeg().subarray(0, 12).toString('base64')],
    ['a file over 400 KB', jpeg(1200, 630, 400 * 1024).toString('base64')],
  ])('refuses %s', async (_, bad) => {
    expect((await create({ picture: bad })).status).toBe(415);
  });

  it('lists and deletes only your own', async () => {
    await create();
    const other = (await create({ kind: 'reader', title: null }, 'ravi')).body.id;
    expect((await call('collection', { user: 'asha' })).body.links).toHaveLength(1);
    expect((await call('collection', { method: 'DELETE', user: 'asha' })).body.deleted).toBe(1);
    expect((await call('picture', { id: other })).status).toBe(200);
  });

  it('hides a picture after reports from three people', async () => {
    const { id } = (await create()).body;
    const report = (ip: string) => call('report', { method: 'POST', id, ip, body: {} });
    for (const ip of ['203.0.113.1', '203.0.113.1', '203.0.113.2']) await report(ip);
    expect((await call('picture', { id })).status).toBe(200);
    await report('203.0.113.3');
    expect((await call('picture', { id })).status).toBe(404);
  });

  it('allows 20 a day', async () => {
    for (let i = 0; i < 20; i++) expect((await create()).status).toBe(201);
    expect((await create()).status).toBe(429);
  });
});

it('reads a JPEG’s size', () => expect(jpegSize(jpeg(640, 480))).toEqual({ width: 640, height: 480 }));

it('vercel.json sends every Bookprint address to the router', () => {
  const { rewrites } = JSON.parse(readFileSync(resolve(__dirname, '../vercel.json'), 'utf8')) as { rewrites: { source: string; destination: string }[] };
  const mine = rewrites.filter((r) => r.destination.startsWith('/api/bookprint-router')).map((r) => r.source);
  expect(mine).toEqual(['/b/:id', '/api/bookprints', '/api/bookprints/:id/:action(picture|report)', '/api/bookprints/:id']);
  expect(Object.keys(BOOKPRINT_ROUTES)).toEqual(expect.arrayContaining(['collection', 'one', 'picture', 'report', 'page']));
  expect(rewrites.findIndex((r) => r.source === '/b/:id')).toBeLessThan(rewrites.findIndex((r) => r.source.startsWith('/((?!api')));
});
