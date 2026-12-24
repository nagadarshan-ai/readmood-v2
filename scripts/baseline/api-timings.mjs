/**
 * Response time per /api route: 10 sequential calls each, p50 and p95.
 *
 * Runs against a local server (default http://localhost:3917) that uses the
 * Firebase emulators. It signs in seeded test users through the Auth emulator,
 * creates a test gift, then times every route. Nothing touches production.
 *
 *   BASE=http://localhost:3917 AUTH_EMULATOR=127.0.0.1:9199 CRON_SECRET=... node scripts/baseline/api-timings.mjs
 *
 * Users expected in the Auth emulator (password secret123): owner@example.com
 * (role owner, via npm run make-admin -- --emulator) and reader@example.com.
 * With n = 10, p95 is the slowest call (nearest-rank).
 */
const BASE = process.env.BASE || 'http://localhost:3917';
const AUTH = process.env.AUTH_EMULATOR || '127.0.0.1:9199';
const N = Number(process.env.N || 10);

async function idToken(email) {
  const r = await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'secret123', returnSecureToken: true }),
  });
  const j = await r.json();
  if (!j.idToken) throw new Error(`sign-in failed for ${email}: ${JSON.stringify(j)}`);
  return j.idToken;
}

const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];

async function time(label, make) {
  const ms = [];
  const statuses = new Map();
  for (let i = 0; i < N; i++) {
    const { url, init } = make(i);
    const t = performance.now();
    let status;
    try {
      const r = await fetch(BASE + url, init);
      await r.arrayBuffer();
      status = r.status;
    } catch (e) {
      status = 'ERR';
    }
    ms.push(performance.now() - t);
    statuses.set(status, (statuses.get(status) || 0) + 1);
  }
  ms.sort((a, b) => a - b);
  const row = { route: label, p50: Math.round(pct(ms, 50)), p95: Math.round(pct(ms, 95)), min: Math.round(ms[0]), statuses: [...statuses].map(([s, c]) => `${s}×${c}`).join(' ') };
  console.error(`${label.padEnd(58)} p50 ${String(row.p50).padStart(5)} ms  p95 ${String(row.p95).padStart(5)} ms  ${row.statuses}`);
  return row;
}

const json = (method, body, token) => ({
  method,
  headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const get = (token) => ({ headers: token ? { Authorization: `Bearer ${token}` } : {} });

const MOODS = [
  'I feel stressed and want something calm',
  'I am sad and need cheering up',
  'something to make me laugh',
  'I want a good cry',
  'anxious, need something gentle',
  'bored, want an adventure',
  'tired after work, something light',
  'inspired, want big ideas',
  'cozy mystery for a rainy night',
  'heartwarming story about friendship',
];

const owner = await idToken('owner@example.com');
const reader = await idToken('reader@example.com');

// One gift to read, plus a fresh draft per create call.
const suggestBody = { situation: 'My friend had a rough week at work', recipientName: 'Asha' };
const draft = async (token = reader) => (await (await fetch(`${BASE}/api/gifts/suggest`, json('POST', suggestBody, token))).json()).draftId;
// The shared test gift belongs to the owner, so the reader keeps all 10 daily creates for timing.
const giftRes = await (await fetch(`${BASE}/api/gifts`, json('POST', { draftId: await draft(owner), bookIndex: 0, moodTag: 'calm', note: 'For you', recipientName: 'Asha' }, owner))).json();
const giftId = giftRes.giftId;
if (!giftId) throw new Error(`could not create a test gift: ${JSON.stringify(giftRes)}`);
console.error(`test gift: /g/${giftId}`);
const drafts = [];
for (let i = 0; i < N; i++) drafts.push(await draft()); // 10 gifts per reader per day

const rows = [];
rows.push(await time('GET /api/health', () => ({ url: '/api/health', init: get() })));
rows.push(await time('POST /api/recommendations/pipeline (10 different moods, cold)', (i) => ({ url: '/api/recommendations/pipeline', init: json('POST', { userRequest: MOODS[i % MOODS.length] }) })));
rows.push(await time('POST /api/recommendations/pipeline (same mood, cached)', () => ({ url: '/api/recommendations/pipeline', init: json('POST', { userRequest: MOODS[0] }) })));
rows.push(await time('POST /api/quotes', () => ({ url: '/api/quotes', init: json('POST', { mood: 'calm', timeOfDay: 'evening' }) })));
rows.push(await time('POST /api/events (signed in)', () => ({ url: '/api/events', init: json('POST', { type: 'mood_search', props: { mood: 'calm', language: 'any' } }, reader) })));
rows.push(await time('POST /api/gifts/suggest (signed in)', () => ({ url: '/api/gifts/suggest', init: json('POST', suggestBody, owner) })));
rows.push(await time('POST /api/gifts (create, signed in)', (i) => ({ url: '/api/gifts', init: json('POST', { draftId: drafts[i] || 'x'.repeat(24), bookIndex: 0, moodTag: 'calm', note: 'Hi', recipientName: 'Asha' }, reader) })));
rows.push(await time('GET /api/gifts (gifts sent, signed in)', () => ({ url: '/api/gifts', init: get(reader) })));
rows.push(await time('GET /api/gifts/:giftId (public)', () => ({ url: `/api/gifts/${giftId}`, init: get() })));
rows.push(await time('POST /api/gifts/:giftId/open', () => ({ url: `/api/gifts/${giftId}/open`, init: json('POST', {}) })));
rows.push(await time('POST /api/gifts/:giftId/react (1st = 200, then 409)', () => ({ url: `/api/gifts/${giftId}/react`, init: json('POST', { reaction: 'heart' }) })));
rows.push(await time('POST /api/gifts/:giftId/claim (signed in)', () => ({ url: `/api/gifts/${giftId}/claim`, init: json('POST', {}, reader) })));
rows.push(await time('GET /g/:giftId (share page HTML)', () => ({ url: `/g/${giftId}`, init: get() })));
rows.push(await time('GET /api/og/gift/:giftId (share image)', () => ({ url: `/api/og/gift/${giftId}`, init: get() })));
for (const r of ['me', 'stats?days=30', 'health', 'audit', 'roles']) {
  rows.push(await time(`GET /api/admin/${r.split('?')[0]} (owner)`, () => ({ url: `/api/admin/${r}`, init: get(owner) })));
}
rows.push(await time('POST /api/admin/lookup (owner)', () => ({ url: '/api/admin/lookup', init: json('POST', { query: 'reader@example.com' }, owner) })));
rows.push(await time('GET /api/admin/me (non-admin → 404)', () => ({ url: '/api/admin/me', init: get(reader) })));
if (process.env.CRON_SECRET) {
  rows.push(await time('GET /api/cron/rollup (one day)', () => ({ url: '/api/cron/rollup', init: { headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` } } })));
}
// Revoke last: it ends the gift.
rows.push(await time('POST /api/gifts/:giftId/revoke (1st = 200, then no-op)', () => ({ url: `/api/gifts/${giftId}/revoke`, init: json('POST', {}, owner) })));

console.log(JSON.stringify({ base: BASE, n: N, giftId, rows }, null, 2));
