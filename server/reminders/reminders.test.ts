import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { FakeFirestore } from '../testing/fakeFirestore.ts';
import type { PushDevice, SendPush } from './push.ts';

let store: FakeFirestore;
let user: { uid: string } | null;
vi.mock('../firebaseAdmin.ts', () => ({
  getAdminFirestore: async () => store,
  checkAppCheckHeader: async () => 'missing',
  checkRequestToken: async () => (user ? { status: 'ok', user } : { status: 'missing' }),
  bearerToken: (h: Record<string, string>) => h?.authorization?.replace('Bearer ', '') ?? null,
}));
const deliver = vi.hoisted(() => vi.fn());
vi.mock('web-push', async (original) => ({ ...(await original<object>()), sendNotification: deliver }));

const { isPushEndpoint, pushKeys } = await import('./push.ts');
const { remindersHandler } = await import('./handlers.ts');
const { remindCronHandler, sendReminders } = await import('./send.ts');

const NOW = new Date('2026-12-28T14:20:00Z');
const device = (n: number): PushDevice => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, keys: { p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) } });
const reader = (uid: string, sessions: { date: string; durationMinutes: number }[] = [], extra: object = {}) => {
  store.docs.set(`readingReminders/${uid}`, { minutes: 15, devices: [device(1)], lastSentDay: null, ...extra });
  sessions.forEach((s, i) => store.docs.set(`users/${uid}/sessions/${i}`, s));
};
const saved = (uid: string) => store.docs.get(`readingReminders/${uid}`) as any;
const db = () => store as unknown as Firestore;

async function call(handler: typeof remindersHandler, method: string, body: unknown = {}, headers: Record<string, string> = {}) {
  const out = { status: 0, json: undefined as any };
  const res = { status: (c: number) => ((out.status = c), res), json: (b: unknown) => (out.json = b), send: () => {}, setHeader: () => {} };
  await handler({ method, body, headers }, res);
  return out;
}

beforeEach(() => {
  store = new FakeFirestore();
  user = { uid: 'asha' };
  deliver.mockReset().mockResolvedValue({ statusCode: 201 });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('the evening run', () => {
  it('reminds only readers below their target who asked, once a day', async () => {
    reader('met', [{ date: '2026-12-28', durationMinutes: 15 }]);
    reader('short', [{ date: '2026-12-28', durationMinutes: 5 }]);
    reader('streak', [{ date: '2026-12-27', durationMinutes: 5 }, { date: '2026-12-26', durationMinutes: 5 }]);
    reader('off', [], { devices: [] });
    const send = vi.fn<SendPush>().mockResolvedValue('sent');
    expect(await sendReminders(db(), NOW, send)).toEqual({ sent: 2, failed: 0 });
    expect(send.mock.calls.map(([, m]) => m.title).sort()).toEqual(['10 minutes to go today', 'Keep your 2-day streak']);
    expect(await sendReminders(db(), NOW, send)).toEqual({ sent: 0, failed: 0 });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('forgets a browser that is gone, keeps one that only failed, and carries on after an error', async () => {
    reader('two', [], { devices: [device(1), device(2), device(3)] });
    reader('broken', [], { devices: [device(9)] });
    const send: SendPush = async (d) => {
      if (d.endpoint.endsWith('/9')) throw new Error('boom');
      return d.endpoint.endsWith('/1') ? 'gone' : d.endpoint.endsWith('/2') ? 'failed' : 'sent';
    };
    expect(await sendReminders(db(), NOW, send)).toEqual({ sent: 1, failed: 1 });
    expect(saved('two').devices).toEqual([device(2), device(3)]);
    expect(saved('two').lastSentDay).toBe('2026-12-28');
  });

  it('needs the cron secret, and records the run', async () => {
    vi.stubEnv('CRON_SECRET', 's3cret');
    Object.assign(store, { collection: (p: string) => Object.assign(FakeFirestore.prototype.collection.call(store, p), { add: async (d: object) => store.docs.set(`${p}/run`, d as any) }) });
    expect((await call(remindCronHandler, 'GET')).status).toBe(401);
    expect(await call(remindCronHandler, 'GET', {}, { authorization: 'Bearer s3cret' })).toEqual({ status: 200, json: { ok: true, sent: 0, failed: 0 } });
    expect(store.docs.get('jobs/run')).toMatchObject({ job: 'reminders', status: 'ok' });
  });
});

describe('/api/reminders', () => {
  it('needs a signed-in reader', async () => {
    user = null;
    expect((await call(remindersHandler, 'GET')).status).toBe(401);
  });

  it('keeps one key pair and never shows the private key', async () => {
    const keys = await pushKeys(db());
    const res = await call(remindersHandler, 'GET');
    expect(res.json).toEqual({ minutes: 15, devices: [], calendar: null, publicKey: keys.publicKey });
  });

  it('adds a browser after a first message reaches it, changes the target, and removes it', async () => {
    expect((await call(remindersHandler, 'POST', { minutes: 30, add: device(1) })).json).toMatchObject({ minutes: 30, devices: [device(1).endpoint] });
    expect(JSON.parse(deliver.mock.calls[0][1]).title).toBe('Reading reminders are on');
    await call(remindersHandler, 'POST', { add: device(1) });
    expect((await call(remindersHandler, 'POST', { minutes: 20 })).json).toMatchObject({ minutes: 20, devices: [device(1).endpoint] });
    expect((await call(remindersHandler, 'POST', { remove: device(1).endpoint })).json).toMatchObject({ minutes: 20, devices: [] });
    await call(remindersHandler, 'DELETE');
    expect(saved('asha')).toBeUndefined();
  });

  it('remembers the reading time in their calendar until it is removed, and leaves it alone otherwise', async () => {
    const calendar = { id: 'abc@group.calendar.google.com', time: '21:00', minutes: 20 };
    expect((await call(remindersHandler, 'POST', { calendar, minutes: 20 })).json).toEqual({ minutes: 20, devices: [], calendar });
    await call(remindersHandler, 'POST', { minutes: 30 });
    expect((await call(remindersHandler, 'GET')).json).toMatchObject({ minutes: 30, calendar });
    expect((await call(remindersHandler, 'POST', { calendar: null })).json.calendar).toBeNull();
    for (const time of ['24:00', '9:00', '']) {
      expect((await call(remindersHandler, 'POST', { calendar: { ...calendar, time } })).status).toBe(400);
    }
  });

  it('saves nothing when the message can’t be delivered', async () => {
    deliver.mockRejectedValue(Object.assign(new Error(), { statusCode: 403 }));
    expect((await call(remindersHandler, 'POST', { add: device(1) })).status).toBe(502);
    expect(saved('asha')).toBeUndefined();
  });

  it('refuses other addresses and silly targets', async () => {
    for (const body of [{ add: { ...device(1), endpoint: 'https://169.254.169.254/latest' } }, { minutes: 0 }, { minutes: 601 }]) {
      expect((await call(remindersHandler, 'POST', body)).status).toBe(400);
    }
    expect(deliver).not.toHaveBeenCalled();
  });
});

it('isPushEndpoint allows only the browsers’ push services', () => {
  expect(['https://web.push.apple.com/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-sg2p.notify.windows.com/w/?token=x'].every(isPushEndpoint)).toBe(true);
  expect(['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.test/x', 'https://fcm.googleapis.com:8443/x', 'https://evilpush.apple.com/x', 'x'].some(isPushEndpoint)).toBe(false);
});
