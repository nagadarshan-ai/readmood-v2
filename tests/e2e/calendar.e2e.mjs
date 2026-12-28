/**
 * Reading time in Google Calendar, in a real browser (app + Firebase emulators).
 *
 *   npm run test:e2e:calendar
 *
 * Google is replaced by a stand-in: its permission window answers what the test says, and
 * its Calendar keeps calendars in memory. It can't show that the Google Cloud settings are right.
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const PORT = 3923;
const BASE = `http://localhost:${PORT}`;
const PROJECT = 'readmood-v2';
const SHOTS = 'tests/e2e/screenshots/calendar';
mkdirSync(SHOTS, { recursive: true });

const env = {
  ...process.env,
  PORT: String(PORT),
  VITE_USE_FIREBASE_EMULATORS: 'true',
  FIREBASE_PROJECT_ID: PROJECT,
  FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8181',
  FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9199',
  SARVAM_API_KEY: '',
};
process.env.FIREBASE_AUTH_EMULATOR_HOST = env.FIREBASE_AUTH_EMULATOR_HOST;
process.env.FIRESTORE_EMULATOR_HOST = env.FIRESTORE_EMULATOR_HOST;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (actual, expected, what) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  console.log(`  ✓ ${what}`);
};

/** Stand-in for https://accounts.google.com/gsi/client. `window.googleAnswer`: allow, deny or close. */
const GSI = `window.googleAnswer = 'allow';
window.google = { accounts: { oauth2: {
  initTokenClient: (c) => ({ requestAccessToken: () => setTimeout(() => {
    window.askedFor = c.scope;
    if (googleAnswer === 'close') c.error_callback({ type: 'popup_closed' });
    else c.callback(googleAnswer === 'allow' ? { access_token: 'token', scope: c.scope } : { error: 'access_denied' });
  }) }),
  hasGrantedAllScopes: (r, s) => r.scope === s,
} } };`;

const calendars = new Map();
let refuseEvents = false;
async function googleCalendar(route) {
  const req = route.request();
  const method = req.method();
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  const answer = (status, json) => route.fulfill({ status, headers: cors, ...(json && { json }) });
  if (method === 'OPTIONS') return answer(204);
  if (req.headers().authorization !== 'Bearer token') return answer(401, {});
  const [, , , , id, , eventId] = new URL(req.url()).pathname.split('/').map(decodeURIComponent);
  const body = req.postDataJSON();
  if (!id) {
    const made = `cal${Date.now()}@group.calendar.google.com`;
    calendars.set(made, { summary: body.summary, event: null });
    return answer(200, { id: made });
  }
  const calendar = calendars.get(id);
  if (!calendar) return answer(404, {});
  if (method === 'DELETE') return calendars.delete(id), answer(204);
  if (refuseEvents) return answer(403, {});
  if (method === 'PUT' && calendar.event?.id !== eventId) return answer(404, {});
  calendar.event = { id: eventId, ...body };
  return answer(200, calendar.event);
}

const server = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'server.ts'], { env, stdio: 'ignore' });
let browser;
let page;
try {
  for (let i = 0; ; i++) {
    if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) break;
    if (i > 90) throw new Error('dev server did not start');
    await sleep(1000);
  }
  const adminApp = initializeApp({ projectId: PROJECT });
  await fetch(`http://${env.FIREBASE_AUTH_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
  await fetch(`http://${env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  const { uid } = await getAuth(adminApp).createUser({ email: 'asha@example.com', password: 'secret123', emailVerified: true, displayName: 'Asha Rao' });
  const store = getFirestore(adminApp);
  await store.doc(`users/${uid}`).set({ uid, createdAt: new Date().toISOString(), onboardingDone: true });
  const saved = async () => (await store.doc(`readingReminders/${uid}`).get()).data()?.calendar ?? null;

  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const errors = [];
  const open = async (viewport) => {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2, timezoneId: 'Asia/Kolkata', locale: 'en-IN' });
    await context.route('https://accounts.google.com/gsi/client', (r) => r.fulfill({ contentType: 'text/javascript', body: GSI }));
    await context.route('https://www.googleapis.com/calendar/v3/**', googleCalendar);
    const p = await context.newPage();
    p.setDefaultTimeout(10000);
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(BASE);
    await p.getByRole('button', { name: 'Sign in', exact: true }).first().click();
    await p.locator('#signin-email').fill('asha@example.com');
    await p.locator('#signin-password').fill('secret123');
    await p.locator('form button[type="submit"]').first().click();
    await p.waitForFunction(async () => Boolean((await import('/src/api/firebase.ts')).auth.currentUser));
    await p.getByRole('button', { name: 'Insights' }).filter({ visible: true }).first().click();
    return p;
  };
  const button = (name) => page.getByRole('button', { name, exact: true });
  const says = (text) => page.getByRole('status').filter({ hasText: text }).waitFor();
  const card = () => page.locator('section[aria-labelledby="reminder-title"]');
  const shot = (name) => card().screenshot({ path: `${SHOTS}/${name}.png` });

  page = await open({ width: 1280, height: 900 });
  await button('Add to calendar').click();
  await page.getByLabel('Every day at').fill('21:30');
  await page.getByLabel('My target is').fill('25');
  await shot('choose-time');

  for (const [answer, text] of [['deny', 'wasn’t allowed'], ['close', 'was closed']]) {
    await page.waitForFunction(() => window.google);
    await page.evaluate((a) => (window.googleAnswer = a), answer);
    await button('Allow and add').click();
    await says(text);
    same([calendars.size, await saved()], [0, null], `${answer}: nothing is added`);
  }
  await page.evaluate(() => (window.googleAnswer = 'allow'));

  refuseEvents = true;
  await button('Allow and add').click();
  await says('didn’t accept');
  same([calendars.size, await saved()], [0, null], 'Google refuses the event: no empty calendar is left');
  refuseEvents = false;

  await button('Allow and add').click();
  await says('every day at 9:30');
  same(await page.evaluate(() => window.askedFor), 'https://www.googleapis.com/auth/calendar.app.created', 'asks only for its own calendar');
  const [[id, calendar]] = [...calendars];
  same([calendar.summary, calendar.event.start.dateTime.slice(11), calendar.event.end.dateTime.slice(11), calendar.event.recurrence], ['ReadMood reading time', '21:30:00', '21:55:00', ['RRULE:FREQ=DAILY']], 'a daily event at 9:30 for 25 minutes');
  same(await saved(), { id, time: '21:30', minutes: 25 }, 'remembered for the reader');
  await shot('added');

  await page.context().close();
  page = await open({ width: 390, height: 844 });
  await page.getByText('for 25 minutes.').waitFor();
  same(await button('Update calendar').count(), 0, 'on another device: shown, with nothing to update');
  same(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'fits a phone');
  await shot('phone');
  await page.getByLabel('Every day at').fill('07:00');
  await button('Update calendar').click();
  await says('every day at 7:00');
  same([calendars.size, calendar.event.start.dateTime.slice(11)], [1, '07:00:00'], 'a new time moves the same event');

  calendars.clear();
  await page.getByLabel('Every day at').fill('08:00');
  await button('Update calendar').click();
  await says('every day at 8:00');
  same([calendars.size, (await saved()).id !== id], [1, true], 'deleted in Google: made again');

  await button('Remove from calendar').click();
  await says('Removed from your Google Calendar');
  same([calendars.size, await saved()], [0, null], 'Remove deletes the calendar');
  await button('Add to calendar').waitFor();

  same(errors, [], 'no page errors');
  console.log('\nReading time in Google Calendar: all good');
} catch (err) {
  await page?.screenshot({ path: `${SHOTS}/failed.png` }).catch(() => {});
  console.error(err);
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.kill();
}
process.exit();
