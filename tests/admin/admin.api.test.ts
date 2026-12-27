/**
 * Analytics + admin API end-to-end against the Firestore + Auth emulators.
 * Run with: npm run test:emulator
 */
import { beforeAll, describe, expect, it } from 'vitest';

process.env.FIREBASE_PROJECT_ID = 'demo-readmood';
process.env.FIRESTORE_DATABASE_ID = '(default)';
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8181';
process.env.FIREBASE_AUTH_EMULATOR_HOST ||= '127.0.0.1:9199';
process.env.CRON_SECRET = 'test-cron-secret-0123456789';
delete process.env.ANALYTICS_HMAC_SECRET; // dev secret (not on Vercel)
delete process.env.VERCEL;

const { eventsHandler } = await import('../../server/analytics/handlers.ts');
const { adminRouter } = await import('../../server/admin/handlers.ts');
const { rollupCronHandler } = await import('../../server/analytics/cron.ts');
const { runRollup } = await import('../../server/analytics/rollupJob.ts');
const { clearOptOutCache } = await import('../../server/analytics/track.ts');
const { anonIdFor, readerIdFor } = await import('../../server/analytics/ids.ts');
const { feedbackHandler } = await import('../../server/feedback.ts');
const { getAdminFirestore } = await import('../../server/firebaseAdmin.ts');
const { addDays, dayOf } = await import('../../shared/analytics/events.ts');
const { getAuth } = await import('firebase-admin/auth');
const { getApps } = await import('firebase-admin/app');

type Res = { status: number; body: any };
function call(handler: any, opts: { method: string; token?: string; body?: unknown; query?: Record<string, string>; auth?: string; headers?: Record<string, string> }): Promise<Res> {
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
  const headers: Record<string, string> = { ...(opts.headers || {}) };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  if (opts.auth) headers.authorization = opts.auth;
  return Promise.resolve(handler({ method: opts.method, body: opts.body, headers, query: opts.query || {} }, res)).then(() => out);
}
const admin = (route: string, token: string | undefined, method = 'GET', body?: unknown, query: Record<string, string> = {}) =>
  call(adminRouter, { method, token, body, query: { route, ...query } });
const event = (token: string, body: unknown) => call(eventsHandler, { method: 'POST', token, body });

interface Person {
  uid: string;
  email: string;
  token: string;
}
let db: FirebaseFirestore.Firestore;
let auth: ReturnType<typeof getAuth>;
async function person(email: string, claims?: Record<string, unknown>): Promise<Person> {
  const user = await auth.createUser({ email, password: 'secret123', emailVerified: true });
  if (claims) await auth.setCustomUserClaims(user.uid, claims);
  const r = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'secret123', returnSecureToken: true }),
  });
  return { uid: user.uid, email, token: (await r.json()).idToken };
}

let reader: Person, reader2: Person, reader3: Person, adminP: Person, owner: Person;

beforeAll(async () => {
  await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/demo-readmood/databases/(default)/documents`, { method: 'DELETE' });
  await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/emulator/v1/projects/demo-readmood/accounts`, { method: 'DELETE' });
  db = (await getAdminFirestore())!;
  auth = getAuth(getApps().find((a) => a.name === 'readmood-api')!);
  reader = await person('nagaraj.reader@example.com');
  reader2 = await person('second@example.com');
  reader3 = await person('third@example.com');
  adminP = await person('admin@example.com', { role: 'admin' });
  owner = await person('owner@example.com', { role: 'owner' });
});

const allEvents = async () => (await db.collection('events').get()).docs.map((d) => d.data());

describe('POST /api/events', () => {
  it('stores an anonymous event: anonId, day, enum props; no uid or email', async () => {
    const r = await event(reader.token, { type: 'mood_search', props: { mood: 'stressed', language: 'Kannada' } });
    expect(r.status).toBe(204);
    const [e] = await allEvents();
    expect(e).toEqual({ type: 'mood_search', day: dayOf(), anonId: anonIdFor(reader.uid), props: { mood: 'stressed', language: 'Kannada' } });
    expect(JSON.stringify(e)).not.toContain(reader.uid);
    expect(JSON.stringify(e)).not.toContain('example.com');
  });

  it('rejects free text in props, and ignores signed-out callers', async () => {
    expect((await event(reader.token, { type: 'mood_search', props: { mood: 'stressed', language: 'Kannada', text: 'my boss' } })).status).toBe(400);
    expect((await event(reader.token, { type: 'mood_search', note: 'hi' })).status).toBe(400);
    expect((await call(eventsHandler, { method: 'POST', body: { type: 'session_start' } })).status).toBe(204);
    expect((await allEvents()).length).toBe(1);
  });

  it('counts signup once per reader', async () => {
    await event(reader.token, { type: 'signup', props: { source: 'gift' } });
    await event(reader.token, { type: 'signup', props: { source: 'gift' } });
    const types = (await allEvents()).map((e) => e.type).sort();
    expect(types.filter((t) => t === 'signup')).toHaveLength(1);
    expect(types).toContain('signup_from_gift');
    expect((await db.collection('reader_ids').doc(readerIdFor(reader.uid)!).get()).data()).toEqual({ uid: reader.uid });
  });

  it('respects the reader’s opt-out, whatever the client sends', async () => {
    await db.collection('users').doc(reader2.uid).collection('settings').doc('privacy').set({ usageAnalytics: false });
    clearOptOutCache();
    const before = (await allEvents()).length;
    await event(reader2.token, { type: 'session_start' });
    expect((await allEvents()).length).toBe(before);
    await db.collection('users').doc(reader2.uid).collection('settings').doc('privacy').delete();
    clearOptOutCache();
  });

  it('answers 503 analytics_unconfigured on Vercel without ANALYTICS_HMAC_SECRET, and stores nothing', async () => {
    const before = (await allEvents()).length;
    process.env.VERCEL = '1';
    try {
      const r = await event(reader3.token, { type: 'session_start' });
      expect(r.status).toBe(503);
      expect(r.body.code).toBe('analytics_unconfigured');
      expect((await call(eventsHandler, { method: 'GET', token: reader3.token, query: { route: 'reader-id' } })).body.code).toBe('analytics_unconfigured');
    } finally {
      delete process.env.VERCEL;
    }
    expect((await allEvents()).length).toBe(before);
  });

  it('keeps search-miss text only once 3 different readers searched it, never in events', async () => {
    const miss = (p: Person) => event(p.token, { type: 'search_miss', props: { mood: 'other', language: 'any' }, query: 'Kannada POETRY for Monsoon!' });
    await miss(reader);
    await miss(reader);
    await miss(reader2);
    let docs = (await db.collection('search_misses').get()).docs.map((d) => d.data());
    expect(docs).toHaveLength(1);
    expect(docs[0].query).toBeNull();
    expect(docs[0].readers).toBe(2);
    await miss(reader3);
    docs = (await db.collection('search_misses').get()).docs.map((d) => d.data());
    expect(docs[0].query).toBe('kannada poetry for monsoon');
    expect(JSON.stringify(await allEvents())).not.toMatch(/poetry/i);
  });
});

describe('reader feedback', () => {
  it('is sent without signing in, and read newest first by an admin', async () => {
    for (const body of [{ rating: 3, stuck: 'The filters' }, { rating: 5, liked: 'The reasons' }]) {
      expect((await call(feedbackHandler, { method: 'POST', body })).status).toBe(201);
    }
    const r = await admin('feedback', adminP.token);
    expect(r.status).toBe(200);
    expect(r.body.entries).toMatchObject([
      { rating: 5, liked: 'The reasons', stuck: '' },
      { rating: 3, liked: '', stuck: 'The filters' },
    ]);
  });
});

describe('rollup job', () => {
  const D = addDays(dayOf(), -2);

  it('produces correct totals in stats_daily from seeded events', async () => {
    const batch = db.batch();
    for (let i = 0; i < 15; i += 1) {
      const id = `seed${i}`;
      batch.set(db.collection('events').doc(), { type: 'session_start', day: D, anonId: id, props: {} });
      batch.set(db.collection('events').doc(), { type: 'mood_search', day: D, anonId: id, props: { mood: i < 10 ? 'calm' : 'sad', language: 'English' } });
      if (i < 12) batch.set(db.collection('events').doc(), { type: 'add_to_shelf', day: D, anonId: id, props: { shelf: 'want_to_read' } });
    }
    batch.set(db.collection('events').doc(), { type: 'gift_opened', day: D, anonId: null, props: {} });
    await batch.commit();

    await runRollup(db, { day: D, purge: false });
    const s = (await db.collection('stats_daily').doc(D).get()).data()!;
    expect(s.counts.mood_search).toBe(15);
    expect(s.counts.add_to_shelf).toBe(12);
    expect(s.counts.gift_opened).toBe(1);
    expect(s.searchByMood.calm).toBe(10);
    expect(s.windows['1'].act).toBe(15);
    expect(s.windows['1'].good).toBe(12);
    expect(JSON.stringify(s)).not.toMatch(/seed\d/);
    const jobs = (await db.collection('stats_meta').doc('jobs').get()).data()!;
    expect(jobs.rollup.lastDay).toBe(D);
    expect(jobs.rollup.lastSuccessAt).toBeTruthy();
  });

  it('cron route needs the secret, and purges raw events older than 90 days', async () => {
    expect((await call(rollupCronHandler, { method: 'GET' })).status).toBe(401);
    expect((await call(rollupCronHandler, { method: 'GET', auth: 'Bearer wrong' })).status).toBe(401);
    await db.collection('events').doc('ancient').set({ type: 'session_start', day: addDays(dayOf(), -91), anonId: 'old', props: {} });
    const r = await call(rollupCronHandler, { method: 'GET', auth: `Bearer ${process.env.CRON_SECRET}` });
    expect(r.status).toBe(200);
    expect((await db.collection('events').doc('ancient').get()).exists).toBe(false);
    const runs = (await db.collection('jobs').orderBy('startedAt', 'desc').get()).docs.map((d) => d.data());
    expect(runs.find((x) => x.job === 'rollup' && x.trigger === 'cron')).toMatchObject({ status: 'ok', lastDay: addDays(dayOf(), -1), error: null });
    expect(runs.find((x) => x.job === 'purge')).toMatchObject({ status: 'ok', trigger: 'cron' });
  });

  it('records a failed run when Vercel Cron calls but CRON_SECRET is not set', async () => {
    const saved = process.env.CRON_SECRET;
    delete process.env.CRON_SECRET;
    try {
      const r = await call(rollupCronHandler, { method: 'GET', headers: { 'user-agent': 'vercel-cron/1.0' } });
      expect(r.status).toBe(401);
    } finally {
      process.env.CRON_SECRET = saved;
    }
    const runs = (await db.collection('jobs').where('status', '==', 'error').get()).docs.map((d) => d.data());
    expect(runs.some((x) => x.error === 'CRON_SECRET is not set on this deployment')).toBe(true);
  });
});

describe('/api/admin', () => {
  it('refuses signed-out callers and readers on every route', async () => {
    for (const route of ['me', 'stats', 'health', 'rollup', 'lookup', 'account', 'roles', 'audit', 'feedback']) {
      const method = ['lookup', 'account', 'rollup'].includes(route) ? 'POST' : 'GET';
      expect((await admin(route, undefined, method, {})).status).toBe(404);
      expect((await admin(route, reader.token, method, {})).status).toBe(404);
    }
  });

  it('stats: totals only, no ids or personal fields', async () => {
    const r = await admin('stats', adminP.token, 'GET', undefined, { days: '7' });
    expect(r.status).toBe(200);
    const json = JSON.stringify(r.body);
    for (const p of [reader, reader2, reader3]) {
      expect(json).not.toContain(p.uid);
      expect(json).not.toContain(p.email);
      expect(json).not.toContain(anonIdFor(p.uid)!);
    }
    expect(r.body.usage.topMoods.find((b: any) => b.key === 'sad').value).toEqual({ value: null, suppressed: true });
    expect(r.body.gifts.opened.value).toEqual({ value: 1, suppressed: false }); // plain total: exact
  });

  it('stats meta: data up to, and raw events stored today', async () => {
    const r = await admin('stats', adminP.token, 'GET', undefined, { days: '7' });
    expect(r.body.meta.today).toBe(dayOf());
    expect(r.body.meta.eventsToday).toBe((await db.collection('events').where('day', '==', dayOf()).get()).size);
    expect(r.body.meta.dataUpTo).toBe(r.body.to);
    expect(r.body.minGroupSize).toBe(10);
  });

  it('health reports analytics/cron booleans and recent runs', async () => {
    const r = await admin('health', adminP.token);
    expect(r.status).toBe(200);
    expect(r.body.cronSecretSet).toBe(true);
    expect(typeof r.body.analyticsConfigured).toBe('boolean');
    expect(r.body.env.CRON_SECRET).toBe(true);
    expect(r.body.runs.length).toBeGreaterThan(0);
    expect(Object.keys(r.body.runs[0]).sort()).toEqual(['durationMs', 'error', 'finishedAt', 'job', 'lastDay', 'startedAt', 'status', 'trigger']);
  });

  it('health shows real p50 and p95 from recorded response times', async () => {
    const day = dayOf();
    await db.collection('api_metrics').doc(`${day}__quotes__0`).set({ day, route: 'quotes', count: 90, errors: 0, ms: { '37': 90 } });
    await db.collection('api_metrics').doc(`${day}__quotes__1`).set({ day, route: 'quotes', count: 10, errors: 0, ms: { '1240': 10 } });
    await db.collection('api_metrics').doc(`${day}__gifts__0`).set({ day, route: 'gifts', count: 5, errors: 0, h: { b2: 5 } });
    const r = await admin('health', adminP.token);
    const route = (name: string) => r.body.routes.find((x: any) => x.route === name);
    expect(route('quotes')).toEqual({ route: 'quotes', requests: 100, errorRate: 0, p50Ms: 37, p95Ms: 1240 });
    expect(route('gifts')).toMatchObject({ requests: 5, p50Ms: null, p95Ms: null }); // old histogram only
  });

  it('Run rollup now: owner only, includes today, recorded and audited', async () => {
    expect((await admin('rollup', adminP.token, 'POST', {})).status).toBe(403);
    await event(reader3.token, { type: 'add_to_shelf', props: { shelf: 'want_to_read' } });
    const r = await admin('rollup', owner.token, 'POST', {});
    expect(r.status).toBe(200);
    expect(r.body.dataUpTo).toBe(dayOf());
    const today = (await db.collection('stats_daily').doc(dayOf()).get()).data()!;
    expect(today.counts.add_to_shelf).toBeGreaterThanOrEqual(1);
    const run = (await db.collection('jobs').where('trigger', '==', 'manual').get()).docs.map((d) => d.data());
    expect(run[0]).toMatchObject({ job: 'rollup', status: 'ok', lastDay: dayOf() });
    const audit = (await db.collection('audit_log').where('action', '==', 'rollup_run').get()).docs.map((d) => d.data());
    expect(audit[0]).toMatchObject({ adminUid: owner.uid, result: 'ok', targetReaderId: null });
    const stats = await admin('stats', adminP.token, 'GET', undefined, { days: '7' });
    expect(stats.body.meta.dataUpTo).toBe(dayOf());
    // Plain totals are exact even when tiny; the breakdown of the same sign-ups is not.
    expect(stats.body.readers.signups.value).toEqual({ value: 1, suppressed: false });
    expect(stats.body.readers.bySource.every((b: any) => b.value.suppressed)).toBe(true);
  });

  it('Run rollup now is rate-limited', async () => {
    let last = 0;
    for (let i = 0; i < 7; i += 1) last = (await admin('rollup', owner.token, 'POST', {})).status;
    expect(last).toBe(429);
  });

  it('CSV export is audited', async () => {
    const r = await admin('stats', adminP.token, 'GET', undefined, { days: '7', format: 'csv' });
    expect(r.status).toBe(200);
    expect(r.body).toContain('section,metric,breakdown,value');
    const audit = (await db.collection('audit_log').where('action', '==', 'export').get()).docs.map((d) => d.data());
    expect(audit[0]).toMatchObject({ adminUid: adminP.uid, action: 'export', targetReaderId: null });
  });

  it('lookup by exact email shows only the allowed fields, and is audited', async () => {
    await db.collection('users').doc(reader.uid).set({ uid: reader.uid, email: reader.email, name: 'Nagaraj' });
    await db.collection('users').doc(reader.uid).collection('shelf').doc('b1').set({ notes: 'private' });
    await db.collection('users').doc(reader.uid).collection('sessions').doc('s1').set({ notes: 'private', moodBefore: 'sad' });
    const r = await admin('lookup', adminP.token, 'POST', { query: reader.email });
    expect(r.status).toBe(200);
    expect(Object.keys(r.body).sort()).toEqual(['counts', 'isStaff', 'joined', 'lastActive', 'maskedEmail', 'readerId', 'status']);
    expect(r.body.maskedEmail).toBe('na•••@example.com');
    expect(r.body.counts).toEqual({ booksShelved: 1, sessions: 1, giftsSent: 0 });
    const json = JSON.stringify(r.body);
    expect(json).not.toContain(reader.uid);
    expect(json).not.toContain(reader.email);
    expect(json).not.toMatch(/private|Nagaraj|sad/);
    const byId = await admin('lookup', adminP.token, 'POST', { query: r.body.readerId });
    expect(byId.body.readerId).toBe(r.body.readerId);
    const audit = (await db.collection('audit_log').where('action', '==', 'lookup').get()).docs.map((d) => d.data());
    expect(audit.some((a) => a.targetReaderId === r.body.readerId && a.adminUid === adminP.uid)).toBe(true);
  });

  it('there is no way to list readers', async () => {
    expect((await admin('lookup', adminP.token, 'POST', { query: '*' })).status).toBe(400);
    expect((await admin('lookup', adminP.token, 'POST', { query: 'example.com' })).status).toBe(400);
  });

  it('suspend disables sign-in, reactivate restores it', async () => {
    const readerId = readerIdFor(reader3.uid)!;
    await admin('lookup', adminP.token, 'POST', { query: reader3.email });
    expect((await admin('account', adminP.token, 'POST', { readerId, action: 'suspend' })).body.status).toBe('suspended');
    expect((await auth.getUser(reader3.uid)).disabled).toBe(true);
    expect((await admin('account', adminP.token, 'POST', { readerId, action: 'reactivate' })).body.status).toBe('active');
  });

  it('reset_password sends Firebase’s reset email and is audited', async () => {
    const readerId = readerIdFor(reader3.uid)!;
    const r = await admin('account', adminP.token, 'POST', { readerId, action: 'reset_password' });
    expect(r.status).toBe(200);
    const oob = await (await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/emulator/v1/projects/demo-readmood/oobCodes`)).json();
    expect(oob.oobCodes.filter((c: any) => c.requestType === 'PASSWORD_RESET' && c.email === reader3.email)).toHaveLength(1);
    const audit = (await db.collection('audit_log').where('action', '==', 'reset_password').get()).docs.map((d) => d.data());
    expect(audit[0]).toMatchObject({ adminUid: adminP.uid, targetReaderId: readerId, result: 'ok' });
  });

  it('delete needs the typed confirmation, then removes the account and all its data', async () => {
    const readerId = readerIdFor(reader.uid)!;
    expect((await admin('account', adminP.token, 'POST', { readerId, action: 'delete', confirm: 'yes' })).status).toBe(400);
    expect((await auth.getUser(reader.uid)).uid).toBe(reader.uid);
    const r = await admin('account', adminP.token, 'POST', { readerId, action: 'delete', confirm: `DELETE ${readerId}` });
    expect(r.status).toBe(200);
    await expect(auth.getUser(reader.uid)).rejects.toBeTruthy();
    expect((await db.collection('users').doc(reader.uid).get()).exists).toBe(false);
    expect((await db.collection('users').doc(reader.uid).collection('sessions').get()).size).toBe(0);
    expect((await db.collection('events').where('anonId', '==', anonIdFor(reader.uid)).get()).size).toBe(0);
    expect((await db.collection('reader_ids').doc(readerId).get()).exists).toBe(false);
    const actions = (await db.collection('audit_log').where('targetReaderId', '==', readerId).get()).docs.map((d) => d.data().action);
    expect(actions).toContain('delete');
  });

  it('staff accounts cannot be suspended or deleted from the dashboard', async () => {
    await admin('lookup', owner.token, 'POST', { query: adminP.email });
    const r = await admin('account', owner.token, 'POST', { readerId: readerIdFor(adminP.uid), action: 'suspend' });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('staff_account');
  });

  it('only owners manage roles; role changes are audited', async () => {
    expect((await admin('roles', adminP.token, 'POST', { email: reader2.email, role: 'admin' })).status).toBe(403);
    const r = await admin('roles', owner.token, 'POST', { email: reader2.email, role: 'admin' });
    expect(r.status).toBe(200);
    expect((await auth.getUser(reader2.uid)).customClaims?.role).toBe('admin');
    expect((await admin('roles', owner.token, 'POST', { email: owner.email, role: 'none' })).status).toBe(400);
    await admin('roles', owner.token, 'POST', { email: reader2.email, role: 'none' });
    expect((await auth.getUser(reader2.uid)).customClaims?.role).toBeUndefined();
    const audit = await admin('audit', owner.token);
    expect(audit.body.entries.map((e: any) => e.action)).toEqual(expect.arrayContaining(['role_grant', 'role_remove', 'lookup', 'delete', 'export']));
  });
});
