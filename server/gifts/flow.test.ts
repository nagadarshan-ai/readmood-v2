/**
 * Gift a Mood happy path and its guard rails, through the real HTTP handlers
 * and service code, with an in-memory Firestore and stubbed token checks:
 *
 *   suggest → create → public fetch → open → react → sent list → revoke
 *
 * Runs in plain `npm test` (no emulator). The emulator suite in
 * tests/gifts/gifts.api.test.ts covers the same flow against real Firestore.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VerifiedToken } from '../firebaseAdmin.ts';

const h = vi.hoisted(() => ({
  store: null as unknown as import('../testing/fakeFirestore.ts').FakeFirestore,
  users: new Map<string, VerifiedToken>(),
  misconfigured: false,
}));

vi.mock('firebase-admin/firestore', async (importActual) => {
  const actual = await importActual<typeof import('firebase-admin/firestore')>();
  const { fakeIncrement } = await import('../testing/fakeFirestore.ts');
  return { ...actual, FieldValue: { increment: fakeIncrement } };
});

vi.mock('../firebaseAdmin.ts', () => ({
  getAdminFirestore: async () => h.store,
  checkAppCheckHeader: async () => 'missing',
  checkRequestToken: async (headers: Record<string, string> | undefined) => {
    if (h.misconfigured) return { status: 'misconfigured' };
    const token = headers?.authorization?.replace(/^Bearer\s+/i, '');
    if (!token) return { status: 'missing' };
    const user = h.users.get(token);
    return user ? { status: 'ok', user } : { status: 'invalid', code: 'auth/argument-error' };
  },
}));

const trackEvent = vi.fn(async () => {});
vi.mock('../analytics/track.ts', () => ({ trackEvent: (...a: unknown[]) => trackEvent(...(a as [])) }));

const book = (i: number) => ({
  index: i,
  reason: `Reason ${i}`,
  book: {
    id: `gb_${i}`,
    title: `Book ${i}`,
    authors: ['A. Writer'],
    coverUrl: null,
    language: 'English',
    pages: 200,
    tone: 'warm',
    synopsis: 'A gentle story.',
    links: [],
    minPrice: null,
    coverBgColor: '#eee',
    coverTextColor: '#111',
  },
});
vi.mock('./books.ts', () => ({
  suggestGiftBooks: async () => ({ suggestions: [book(0), book(1), book(2)], signals: { comfort: false, crisis: false } }),
}));

const { FakeFirestore } = await import('../testing/fakeFirestore.ts');
const { suggestGiftHandler, giftsCollectionHandler, publicGiftHandler, giftActionHandler } = await import('./handlers.ts');
const { resetMemoryRateLimits } = await import('../security.ts');

type Res = { status: number; body: any };
function call(handler: any, opts: { method: string; token?: string; body?: unknown; query?: Record<string, string>; ip?: string }): Promise<Res> {
  const out: Res = { status: 0, body: undefined };
  const res: any = {
    status(c: number) {
      out.status = c;
      return res;
    },
    json(b: unknown) {
      out.body = JSON.parse(JSON.stringify(b));
      return b;
    },
    send(b: unknown) {
      out.body = b;
      return b;
    },
    setHeader() {},
  };
  const headers: Record<string, string> = { 'x-forwarded-for': opts.ip || '203.0.113.1' };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  return Promise.resolve(handler({ method: opts.method, headers, query: opts.query || {}, body: opts.body }, res)).then(() => out);
}

const SENDER = 'sender-token';
const OTHER = 'other-token';
const UNVERIFIED = 'unverified-token';

beforeEach(() => {
  h.store = new FakeFirestore();
  h.misconfigured = false;
  h.users.clear();
  h.users.set(SENDER, { uid: 'u_sender', name: 'Meera Rao', emailVerified: true });
  h.users.set(OTHER, { uid: 'u_other', name: 'Ravi', emailVerified: true });
  h.users.set(UNVERIFIED, { uid: 'u_new', emailVerified: false });
  trackEvent.mockClear();
  resetMemoryRateLimits();
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

async function suggest(token = SENDER) {
  return call(suggestGiftHandler, { method: 'POST', token, body: { situation: 'My friend had a rough week at work', recipientName: 'Asha' } });
}
async function create(draftId: string, token = SENDER) {
  return call(giftsCollectionHandler, { method: 'POST', token, body: { draftId, bookIndex: 1, moodTag: 'calm', note: 'Thinking of you!', recipientName: 'Asha' } });
}
const pub = (giftId: string) => call(publicGiftHandler, { method: 'GET', query: { giftId } });
const act = (giftId: string, action: string, opts: { token?: string; body?: unknown; ip?: string } = {}) =>
  call(giftActionHandler, { method: 'POST', query: { giftId, action }, ...opts });

describe('gift flow: create → public fetch → open → react → revoke', () => {
  it('runs end to end and never exposes private fields', async () => {
    const s = await suggest();
    expect(s.status).toBe(200);
    expect(s.body.suggestions).toHaveLength(3);

    const c = await create(s.body.draftId);
    expect(c.status).toBe(201);
    const giftId: string = c.body.giftId;
    expect(c.body.url).toBe(`/g/${giftId}`);
    expect(c.body.gift.book.title).toBe('Book 1');
    expect(c.body.gift.senderName).toBe('Meera');
    // The situation is kept privately for the sender only; the draft is consumed.
    expect(h.store.dump('users/u_sender/giftsPrivate')[giftId]).toMatchObject({ situation: 'My friend had a rough week at work' });
    expect(h.store.dump('giftDrafts')).toEqual({});
    expect(trackEvent).toHaveBeenCalledWith({ uid: 'u_sender', type: 'gift_created' });

    const p = await pub(giftId);
    expect(p.status).toBe(200);
    expect(p.body.gift).toMatchObject({ giftId, recipientName: 'Asha', opened: false, reaction: null, note: 'Thinking of you!' });
    const json = JSON.stringify(p.body);
    expect(json).not.toContain('u_sender');
    expect(json).not.toContain('rough week');

    expect((await act(giftId, 'open')).body).toEqual({ ok: true, first: true });
    expect((await act(giftId, 'open')).body).toEqual({ ok: true, first: false });
    expect(trackEvent.mock.calls.filter((c) => (c as any)[0].type === 'gift_opened')).toHaveLength(1);

    expect((await act(giftId, 'react', { body: { reaction: 'heart' } })).status).toBe(200);
    const again = await act(giftId, 'react', { body: { reaction: 'smile' } });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('already_reacted');
    expect((await pub(giftId)).body.gift).toMatchObject({ opened: true, reaction: 'heart' });

    const notifications = Object.values(h.store.dump('users/u_sender/notifications')).map((n) => n.type);
    expect(notifications.sort()).toEqual(['opened', 'thanked']);

    const sent = await call(giftsCollectionHandler, { method: 'GET', token: SENDER });
    expect(sent.status).toBe(200);
    expect(sent.body.gifts).toHaveLength(1);
    expect(sent.body.gifts[0]).toMatchObject({ giftId, status: 'active', reaction: 'heart' });
    expect(sent.body.gifts[0].openedAt).toBeTruthy();

    // Only the sender may revoke; anyone else gets the "not found" answer.
    expect((await act(giftId, 'revoke', { token: OTHER })).status).toBe(404);
    expect((await act(giftId, 'revoke')).status).toBe(401);
    expect((await act(giftId, 'revoke', { token: SENDER })).status).toBe(200);

    const gone = await pub(giftId);
    expect(gone.status).toBe(404);
    expect(gone.body.code).toBe('gift_not_found');
    expect((await act(giftId, 'open')).status).toBe(404);
    expect((await call(giftsCollectionHandler, { method: 'GET', token: SENDER })).body.gifts[0].status).toBe('revoked');

    expect(h.store.dump('giftStats').totals).toMatchObject({ created: 1, opened: 1, reactions: 1, revoked: 1 });
  });
});

describe('gift guard rails', () => {
  it('a draft can be used once, and only by the reader who made it', async () => {
    const { body } = await suggest();
    const stolen = await create(body.draftId, OTHER);
    expect(stolen.status).toBe(410);
    expect((await create(body.draftId)).status).toBe(201);
    expect((await create(body.draftId)).status).toBe(410);
  });

  it('creating needs a signed-in reader with a verified email', async () => {
    const { body } = await suggest();
    expect((await call(giftsCollectionHandler, { method: 'POST', body: { draftId: body.draftId } })).status).toBe(401);
    expect((await create(body.draftId, 'forged-token')).status).toBe(401);
    const unverified = await create(body.draftId, UNVERIFIED);
    expect(unverified.status).toBe(403);
    expect(unverified.body.code).toBe('email_unverified');
  });

  it('missing server credentials → 500 server_misconfigured (not 401)', async () => {
    h.misconfigured = true;
    const r = await call(giftsCollectionHandler, { method: 'GET', token: SENDER });
    expect(r.status).toBe(500);
    expect(r.body.code).toBe('server_misconfigured');
  });

  it('unknown or malformed gift ids get the same 404', async () => {
    expect((await pub('not-a-real-gift-id-but-long-enough')).status).toBe(404);
    expect((await pub('../../etc')).status).toBe(404);
  });

  it('three reports from different people hide the gift; repeat reports from one IP count once', async () => {
    const { body } = await suggest();
    const giftId = (await create(body.draftId)).body.giftId;
    await act(giftId, 'report', { body: { reason: 'spam' }, ip: '198.51.100.1' });
    await act(giftId, 'report', { body: { reason: 'spam' }, ip: '198.51.100.1' });
    await act(giftId, 'report', { body: { reason: 'spam' }, ip: '198.51.100.2' });
    expect((await pub(giftId)).status).toBe(200);
    const third = await act(giftId, 'report', { body: { reason: 'spam' }, ip: '198.51.100.3' });
    expect(third.body).toEqual({ ok: true });
    expect((await pub(giftId)).status).toBe(404);
  });

  it('an unknown action is a 404', async () => {
    const { body } = await suggest();
    const giftId = (await create(body.draftId)).body.giftId;
    expect((await act(giftId, 'explode')).status).toBe(404);
  });
});
