/**
 * Gift a Mood API end-to-end against the Firestore + Auth emulators.
 * Run with:  npm run test:emulator
 *
 * Exercises the real handlers (zod, auth, rate limits, transactions, rules-free
 * admin writes). Only the recommendation pipeline is stubbed, so no network.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

process.env.FIREBASE_PROJECT_ID = 'demo-readmood';
process.env.FIRESTORE_DATABASE_ID = '(default)';
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8181';
process.env.FIREBASE_AUTH_EMULATOR_HOST ||= '127.0.0.1:9199';
delete process.env.APPCHECK_ENFORCE;

const gb = (id: string, title: string) => ({
  id: `gb_${id}`,
  title,
  authors: ['A. Writer'],
  language: 'English',
  categories: ['Fiction'],
  fiction: true,
  pages: 240,
  summary: `${title}: a warm story about friendship and small kindnesses.`,
  mood: 'calm',
  coverUrl: 'https://books.google.com/cover.jpg',
  prices: [{ platform: 'Amazon.in', url: 'https://amazon.in/x', price: 299, currency: 'INR' }],
});
const pipelineCalls: string[] = [];
vi.mock('../../server/core.ts', async (importActual) => {
  const actual = await importActual<typeof import('../../server/core.ts')>();
  return {
    ...actual,
    getPipelineRecommendations: async (request: string) => {
      pipelineCalls.push(request);
      return { recommendations: [{ book: { id: 'rec_fake', title: 'Invented' } }, { book: gb('a1', 'Kind Days') }, { book: gb('b2', 'Small Lights') }, { book: gb('c3', 'Tea at Four') }] };
    },
  };
});

const { suggestGiftHandler, giftsCollectionHandler, publicGiftHandler, giftActionHandler } = await import('../../server/gifts/handlers.ts');
const { giftPageHandler, setSpaShellLoader } = await import('../../server/gifts/preview.ts');
const { getAdminFirestore } = await import('../../server/firebaseAdmin.ts');
const { getAuth } = await import('firebase-admin/auth');
const { getApps } = await import('firebase-admin/app');

type Res = { status: number; body: any; headers: Record<string, string> };
function call(handler: any, opts: { method: string; token?: string; body?: unknown; query?: Record<string, string>; ip?: string }): Promise<Res> {
  const out: Res = { status: 0, body: undefined, headers: {} };
  const res = {
    status(code: number) {
      out.status = code;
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
    setHeader(k: string, v: string) {
      out.headers[k.toLowerCase()] = v;
    },
  };
  const headers: Record<string, string> = { 'x-forwarded-for': opts.ip || '10.0.0.1', host: 'readmood.test' };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  return Promise.resolve(handler({ method: opts.method, body: opts.body, headers, query: opts.query || {} }, res)).then(() => out);
}

async function userToken(email: string, emailVerified: boolean, displayName?: string): Promise<{ uid: string; token: string }> {
  const auth = getAuth(getApps().find((a) => a.name === 'readmood-api')!);
  const user = await auth.createUser({ email, password: 'secret123', emailVerified, displayName });
  const r = await fetch(
    `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'secret123', returnSecureToken: true }) }
  );
  const data = await r.json();
  return { uid: user.uid, token: data.idToken };
}

const SITUATION = 'My friend is going through a breakup, she loves Tamil novels';
let alice: { uid: string; token: string };
let bob: { uid: string; token: string };
let carol: { uid: string; token: string };
let dave: { uid: string; token: string };
let db: FirebaseFirestore.Firestore;

async function suggest(who: { token: string }, situation = SITUATION) {
  return call(suggestGiftHandler, { method: 'POST', token: who.token, body: { situation, recipientName: 'Asha' } });
}
async function create(who: { token: string }, draftId: string, extra: Record<string, unknown> = {}) {
  return call(giftsCollectionHandler, {
    method: 'POST',
    token: who.token,
    body: { draftId, bookIndex: 1, moodTag: 'sad', note: 'Thinking of you. Read it slowly.', recipientName: 'Asha', senderCity: 'Bengaluru', ...extra },
  });
}
const publicGet = (giftId: string, ip?: string) => call(publicGiftHandler, { method: 'GET', query: { giftId }, ip });
const action = (giftId: string, act: string, body: unknown = {}, opts: { token?: string; ip?: string } = {}) =>
  call(giftActionHandler, { method: 'POST', query: { giftId, action: act }, body, ...opts });

beforeAll(async () => {
  // Reset emulator state for a clean run.
  await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/demo-readmood/databases/(default)/documents`, { method: 'DELETE' });
  await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/emulator/v1/projects/demo-readmood/accounts`, { method: 'DELETE' });
  db = (await getAdminFirestore())!;
  alice = await userToken('alice@example.com', true, 'Alice Sender');
  bob = await userToken('bob@example.com', true, 'Bob');
  carol = await userToken('carol@example.com', true, 'Carol');
  dave = await userToken('dave@example.com', true, 'Dave');
  setSpaShellLoader(async () => '<!doctype html><html><head><title>ReadMood</title><meta property="og:title" content="Site" /></head><body><div id="root"></div></body></html>');
}, 60_000);

afterAll(async () => {
  await Promise.all(getApps().map((a) => import('firebase-admin/app').then(({ deleteApp }) => deleteApp(a))));
});

describe('sender gating', () => {
  it('rejects signed-out and unverified senders', async () => {
    expect((await call(suggestGiftHandler, { method: 'POST', body: { situation: 'x' } })).status).toBe(401);
    const unverified = await userToken('eve@example.com', false);
    const r = await suggest(unverified);
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('email_unverified');
  });

  it('validates input with zod', async () => {
    const r = await call(suggestGiftHandler, { method: 'POST', token: alice.token, body: { situation: 'x'.repeat(301) } });
    expect(r.status).toBe(400);
  });
});

describe('full gift lifecycle', () => {
  let giftId = '';

  it('suggests 3 verified books and keeps the draft server-side', async () => {
    const r = await suggest(alice);
    expect(r.status).toBe(200);
    expect(r.body.suggestions).toHaveLength(3);
    expect(r.body.suggestions.map((s: any) => s.book.id)).toEqual(['gb_a1', 'gb_b2', 'gb_c3']);
    expect(r.body.comfortMode).toBe(true); // breakup → comfort-first
    for (const s of r.body.suggestions) expect(s.reason).not.toMatch(/breakup/i);
    const draft = (await db.collection('giftDrafts').doc(r.body.draftId).get()).data();
    expect(draft?.uid).toBe(alice.uid);
    expect(draft?.situation).toBe(SITUATION);
  });

  it('rejects a hurtful note with friendly copy', async () => {
    const { body } = await suggest(alice);
    const r = await create(alice, body.draftId, { note: 'nobody likes you' });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('moderation_rejected');
    expect(r.body.error).toMatch(/kind/i);
  });

  it("can't use someone else's draft", async () => {
    const { body } = await suggest(alice);
    const r = await create(bob, body.draftId);
    expect(r.status).toBe(410);
  });

  it('creates the gift with a long random id and stores the situation privately', async () => {
    const { body } = await suggest(alice);
    const r = await create(alice, body.draftId);
    expect(r.status).toBe(201);
    giftId = r.body.giftId;
    expect(giftId).toMatch(/^[A-Za-z0-9_-]{22,}$/);
    expect(r.body.url).toBe(`/g/${giftId}`);
    const priv = (await db.collection('users').doc(alice.uid).collection('giftsPrivate').doc(giftId).get()).data();
    expect(priv?.situation).toBe(SITUATION);
    expect((await db.collection('giftDrafts').doc(body.draftId).get()).exists).toBe(false);
    const gift = (await db.collection('gifts').doc(giftId).get()).data();
    expect(gift?.senderDisplayName).toBe('Alice');
    expect(gift?.bookSnapshot.id).toBe('gb_b2');
    const exp = new Date(gift!.expiresAt).getTime() - new Date(gift!.createdAt).getTime();
    expect(Math.round(exp / 86400000)).toBe(90);
  });

  it('public payload never includes senderUid, email or situation', async () => {
    const r = await publicGet(giftId);
    expect(r.status).toBe(200);
    expect(Object.keys(r.body.gift).sort()).toEqual(
      ['book', 'createdAt', 'giftId', 'moodPhrase', 'moodTag', 'note', 'opened', 'reaction', 'reason', 'recipientName', 'replied', 'senderCity', 'senderName'].sort()
    );
    const raw = JSON.stringify(r.body);
    expect(raw).not.toContain(alice.uid);
    expect(raw).not.toContain('alice@example.com');
    expect(raw).not.toContain('breakup');
    expect(raw).not.toContain('senderUid');
    expect(r.body.gift.moodPhrase).toBe('a gentle lift');
    expect(r.headers['x-robots-tag']).toMatch(/noindex/);
  });

  it('the preview page shows names only — no book, note or situation', async () => {
    const r = await call(giftPageHandler, { method: 'GET', query: { giftId } });
    expect(r.status).toBe(200);
    const html = String(r.body);
    expect(html).toContain('<meta property="og:title" content="A book picked for you by Alice" />');
    expect(html).toContain('og:description" content="Tap to unwrap your gift on ReadMood"');
    expect(html).toContain(`/api/og/gift/${giftId}`);
    expect(html).toContain('name="robots" content="noindex, nofollow"');
    expect(html).not.toContain('Small Lights');
    expect(html).not.toContain('Thinking of you');
    expect(html).not.toContain('breakup');
    expect(html).not.toContain('content="Site"');
  });

  it('records the first open only, and notifies the sender', async () => {
    expect((await action(giftId, 'open')).body.first).toBe(true);
    expect((await action(giftId, 'open')).body.first).toBe(false);
    const notes = await db.collection('users').doc(alice.uid).collection('notifications').get();
    expect(notes.docs.map((d) => d.data().type)).toContain('opened');
  });

  it('accepts one reaction and a moderated reply', async () => {
    expect((await action(giftId, 'react', { reaction: 'heart' })).status).toBe(200);
    expect((await action(giftId, 'react', { reaction: 'smile' })).status).toBe(409);
    expect((await action(giftId, 'react', { reaction: 'kiss' })).status).toBe(400);
    expect((await action(giftId, 'reply', { reply: 'you are a b1tch' })).status).toBe(422);
    expect((await action(giftId, 'reply', { reply: 'Thank you so much, Alice!' })).status).toBe(200);
  });

  it('claims the book after sign-up (counted once, not for the sender)', async () => {
    expect((await action(giftId, 'claim', {}, { token: carol.token })).status).toBe(200);
    expect((await action(giftId, 'claim', {}, { token: carol.token })).status).toBe(200);
    expect((await action(giftId, 'claim', {}, { token: alice.token })).status).toBe(200);
    expect((await action(giftId, 'claim')).status).toBe(401);
    const stats = (await db.collection('giftStats').doc('totals').get()).data();
    expect(stats?.signups).toBe(1);
    expect(stats?.opened).toBe(1);
    expect(stats?.reactions).toBe(1);
    expect(stats?.created).toBeGreaterThanOrEqual(1);
    // Counts only — no content in stats.
    expect(Object.values(stats || {}).every((v) => typeof v === 'number')).toBe(true);
  });

  it('the sender sees Opened, the reaction and the reply', async () => {
    const r = await call(giftsCollectionHandler, { method: 'GET', token: alice.token });
    const g = r.body.gifts.find((x: any) => x.giftId === giftId);
    expect(g.openedAt).toBeTruthy();
    expect(g.reaction).toBe('heart');
    expect(g.reply).toBe('Thank you so much, Alice!');
    expect(g.status).toBe('active');
    expect(JSON.stringify(r.body)).not.toContain('breakup'); // situation not even in the sender list
    const bobs = await call(giftsCollectionHandler, { method: 'GET', token: bob.token });
    expect(bobs.body.gifts.find((x: any) => x.giftId === giftId)).toBeUndefined();
  });

  it("user B cannot revoke user A's gift", async () => {
    const r = await action(giftId, 'revoke', {}, { token: bob.token });
    expect(r.status).toBe(404);
    expect((await publicGet(giftId)).status).toBe(200);
  });

  it('revoked, unknown and malformed gifts all return the same 404', async () => {
    expect((await action(giftId, 'revoke', {}, { token: alice.token })).status).toBe(200);
    const revoked = await publicGet(giftId);
    const unknown = await publicGet('A'.repeat(24));
    const malformed = await publicGet('short');
    for (const r of [revoked, unknown, malformed]) {
      expect(r.status).toBe(404);
      expect(r.body).toEqual({ error: "This gift isn't available anymore.", code: 'gift_not_found' });
    }
    expect((await action(giftId, 'react', { reaction: 'heart' })).status).toBe(404);
    expect((await call(giftPageHandler, { method: 'GET', query: { giftId } })).status).toBe(404);
  });
});

describe('expiry, reports and limits', () => {
  it('expired gifts return 404', async () => {
    const { body } = await suggest(alice);
    const { body: created } = await create(alice, body.draftId);
    await db.collection('gifts').doc(created.giftId).update({ expiresAt: new Date(Date.now() - 1000).toISOString() });
    expect((await publicGet(created.giftId)).status).toBe(404);
  });

  it('auto-hides a gift after 3 reports from different people and alerts the admin', async () => {
    const { body } = await suggest(bob);
    const { body: created } = await create(bob, body.draftId);
    const id = created.giftId;
    await action(id, 'report', { reason: 'harassment' }, { ip: '1.1.1.1' });
    await action(id, 'report', { reason: 'harassment' }, { ip: '1.1.1.1' }); // duplicate, ignored
    await action(id, 'report', { reason: 'spam' }, { ip: '2.2.2.2' });
    expect((await publicGet(id)).status).toBe(200);
    await action(id, 'report', { reason: 'other' }, { ip: '3.3.3.3' });
    expect((await publicGet(id)).status).toBe(404);
    const alerts = await db.collection('adminNotifications').where('giftId', '==', id).get();
    expect(alerts.size).toBe(1);
  });

  it('limits a sender to 10 gifts a day', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const { body } = await suggest(dave, `gift number ${i} for a friend who likes poetry`);
      statuses.push((await create(dave, body.draftId)).status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 201)).toBe(true);
    expect(statuses[10]).toBe(429);
  }, 60_000);

  it('shows the sender support info for crisis language, without sending the text on', async () => {
    pipelineCalls.length = 0;
    const r = await suggest(alice, 'my friend Ravi told me he wants to die');
    expect(r.status).toBe(200);
    expect(r.body.showSupport).toBe(true);
    expect(r.body.suggestions).toHaveLength(3);
    expect(pipelineCalls.join(' ')).not.toContain('Ravi');
  });
});
