/**
 * Logging reading, in a real browser (app + Firebase emulators, with firestore.rules).
 *
 *   npm run test:e2e:log
 *
 * 1. Number boxes can't go past their limit, drop leading zeros, and can be emptied.
 * 2. Text boxes stop at their limit.
 * 3. Moving a book to Finished counts its pages; moving it back restores the page.
 * 4. A session on a finished book is "Read again" and keeps it finished; a session
 *    without new pages on an unfinished book shows only the minutes.
 * 5. An absurd number saved before the limits is left out of totals and never changed.
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const PORT = 3921;
const BASE = `http://localhost:${PORT}`;
const PROJECT = 'readmood-v2';
const SHOTS = 'tests/e2e/screenshots/reading-log';
const ABSURD = 7.6464447676767644e26;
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
  console.log(`  ✓ ${what}: ${JSON.stringify(actual)}`);
};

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
  const auth = getAuth(adminApp);
  const store = getFirestore(adminApp);
  await fetch(`http://${env.FIREBASE_AUTH_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
  await fetch(`http://${env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  const { uid } = await auth.createUser({ email: 'log@example.com', password: 'secret123', emailVerified: true, displayName: 'Log' });
  await store.doc(`users/${uid}`).set({ uid, createdAt: new Date().toISOString(), onboardingDone: true });
  const shelfDoc = (id) => store.doc(`users/${uid}/shelf/${id}`);
  const stored = async (id) => (await shelfDoc(id).get()).data();
  const sessionsOf = async (id) => (await store.collection(`users/${uid}/sessions`).where('bookId', '==', id).get()).docs.map((d) => d.data()).sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const book = (id, title, pages) => ({ id, title, authors: ['Test Author'], pages, language: 'English', categories: ['Classics'], fiction: false, isbn: '', summary: '', themes: [], mood: 'calm', prices: [], previewUrl: '', coverBgColor: '#2F6B4F', coverTextColor: '#fff' });
  const item = (b, extra) => ({ id: `s-${b.id}`, bookId: b.id, book: b, shelf: 'currently_reading', pagesRead: 0, totalPages: b.pages, minutesRead: 0, lastUpdated: 'x', updatedAt: '2026-12-01T00:00:00Z', ...extra });
  const gita = book('e2e-gita', 'Long Song', 409);
  const lamp = book('e2e-lamp', 'Small Lamp', 100);
  // As left by the app before this change: moved to Finished with 0 pages, and a huge session.
  await shelfDoc(gita.id).set(item(gita, { shelf: 'finished', minutesRead: ABSURD }));
  await store.doc(`users/${uid}/sessions/sess-bad`).set({ id: 'sess-bad', bookId: gita.id, pagesRead: 0, durationMinutes: ABSURD, date: '2026-12-02', createdAt: '2026-12-02T10:00:00Z' });
  await shelfDoc(lamp.id).set(item(lamp, { pagesRead: 40 }));

  // CHROMIUM_PATH: use an installed Chromium instead of the one Playwright downloads.
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 })).newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Sign in', exact: true }).first().click();
  await page.locator('#signin-email').fill('log@example.com');
  await page.locator('#signin-password').fill('secret123');
  await page.locator('form button[type="submit"]').first().click();
  await page.waitForFunction(async () => Boolean((await import('/src/api/firebase.ts')).auth.currentUser));
  await page.getByRole('button', { name: 'Library' }).first().click();

  const flush = () => page.evaluate(async () => (await import('/src/api/index.ts')).waitForSync());
  const tab = (name) => page.getByRole('tab', { name }).or(page.getByRole('button', { name })).first().click();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Log reading progress' });
  const open = async () => {
    await page.getByRole('button', { name: 'Update progress' }).first().click();
    await dialog.waitFor();
  };
  const save = async () => {
    await dialog.getByRole('button', { name: 'Save progress' }).click();
    await dialog.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Skip' }).last().click();
    await flush();
  };

  console.log('Number and text boxes');
  await tab(/Currently Reading/);
  await page.getByText('Small Lamp').first().waitFor();
  await open();
  const minutes = dialog.getByLabel('Minutes in this session');
  const reached = dialog.getByLabel("Page you've reached");
  await minutes.fill('');
  await minutes.pressSequentially('0764644476767676446464666446744');
  same(await minutes.inputValue(), '720', 'the number from the screenshot stops at');
  await dialog.getByText('One session can be up to 720 minutes').waitFor();
  await page.screenshot({ path: `${SHOTS}/1-minutes-limit.png` });
  await minutes.fill('');
  await minutes.pressSequentially('-1e');
  same(await minutes.inputValue(), '1', '"-1e" becomes');
  await minutes.fill('');
  await minutes.blur();
  same(await minutes.inputValue(), '0', 'an emptied box returns to');
  await reached.fill('99999');
  same(await reached.inputValue(), '100', 'page reached stops at the last page');
  same(await dialog.locator('textarea').getAttribute('maxlength'), '2000', 'notes limit');

  console.log('No new pages on an unfinished book');
  await reached.fill('40');
  await dialog.getByText('No new pages').waitFor();
  await minutes.fill('25');
  await save();
  same((await sessionsOf(lamp.id)).map((s) => [s.pagesRead, s.durationMinutes]), [[0, 25]], 'saved session [pages, minutes]');

  console.log('Moving to Finished and back');
  await page.getByLabel('Change shelf').first().selectOption('finished');
  await flush();
  same((({ shelf, pagesRead }) => [shelf, pagesRead])(await stored(lamp.id)), ['finished', 100], 'moved to Finished');
  await tab(/^Finished/);
  const card = (title) => page.locator('div.rounded-\\[12px\\]').filter({ has: page.getByRole('heading', { name: title }) }).last();
  await card('Long Song').getByText('409 of 409 pages (100%)').waitFor();
  console.log('  ✓ a book finished earlier with 0 pages shows 409 of 409');
  await card('Small Lamp').getByLabel('Change shelf').selectOption('currently_reading');
  await flush();
  same((({ shelf, pagesRead }) => [shelf, pagesRead])(await stored(lamp.id)), ['currently_reading', 40], 'moved back');

  console.log('Reading a finished book again');
  await card('Long Song').getByRole('button', { name: 'Update progress' }).click();
  await dialog.getByText('finished this book').waitFor();
  same(await reached.count(), 0, 'page boxes on a finished book');
  await page.screenshot({ path: `${SHOTS}/2-finished-book.png` });
  await save();
  const after = await stored(gita.id);
  same([after.shelf, after.pagesRead], ['finished', 409], 'the finished book stays');
  same(after.minutesRead, ABSURD, 'its old stored total is untouched');

  console.log('Finishing by page');
  await tab(/Currently Reading/);
  await open();
  await dialog.getByRole('button', { name: 'Mark as finished' }).click();
  await dialog.getByText('60 new pages in this session.').waitFor();
  await save();
  same((await sessionsOf(lamp.id)).at(-1).pagesRead, 60, 'remaining pages counted');

  console.log('History and totals');
  await tab(/History/);
  await page.getByText('Read again').first().waitFor();
  const history = await page.locator('main').innerText().catch(() => page.locator('body').innerText());
  same(/\+0 pages/.test(history), false, '"+0 pages" shown');
  same(/e\+|\d{10}/.test(history), false, 'absurd numbers shown');
  same(/1\.4\s*hrs/.test(history), true, '25 + 30 + 30 good minutes add up to 1.4 hrs');
  same(/Time not counted/.test(history), true, 'the bad session says its time is not counted');
  await page.screenshot({ path: `${SHOTS}/3-history.png`, fullPage: true });
  await page.getByRole('button', { name: 'Insights' }).first().click();
  await page.getByText('Total reading time').waitFor();
  const insights = await page.locator('body').innerText();
  same(/e\+|\d{10}/.test(insights), false, 'absurd numbers in Insights');
  await page.screenshot({ path: `${SHOTS}/4-insights.png`, fullPage: true });
  await page.locator('button', { hasText: 'Edit target' }).click();
  await page.locator('#custom-books-goal').fill('');
  await page.locator('#custom-books-goal').pressSequentially('25');
  same(await page.locator('#custom-books-goal').inputValue(), '25', 'clearing the goal and typing 25 gives');
  await page.locator('#custom-books-goal').fill('9999');
  same(await page.locator('#custom-books-goal').inputValue(), '365', 'yearly goal stops at');
  await page.getByText('Maximum limit reached: 365').waitFor();
  await page.locator('#custom-daily-pages').fill('9999');
  same(await page.locator('#custom-daily-pages').inputValue(), '500', 'daily pages stop at');

  console.log('Other forms');
  await page.getByRole('button', { name: 'Library' }).first().click();
  await page.getByRole('button', { name: 'Log session' }).first().click();
  const manual = page.getByRole('dialog').filter({ hasText: 'Log reading session' });
  await manual.getByLabel('Duration in minutes').fill('5000');
  same(await manual.getByLabel('Duration in minutes').inputValue(), '720', 'manual session minutes stop at');
  await manual.locator('select').selectOption(gita.id);
  await manual.getByLabel('Pages read in this session').fill('99999');
  same(await manual.getByLabel('Pages read in this session').inputValue(), '409', 'manual session pages stop at');
  await manual.locator('select').selectOption(lamp.id);
  await page.waitForTimeout(300); // corrected just after the new book renders
  same(await manual.getByLabel('Pages read in this session').inputValue(), '100', 'switching to a shorter book lowers them to');
  await manual.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Add books' }).first().click();
  await page.getByRole('button', { name: 'Add Custom Book' }).click();
  await page.getByLabel('Total pages').fill('99999999');
  same(await page.getByLabel('Total pages').inputValue(), '5000', 'custom book pages stop at');
  await page.getByPlaceholder('e.g. The God of Small Things').pressSequentially('x'.repeat(210), { delay: 0 });
  same((await page.getByPlaceholder('e.g. The God of Small Things').inputValue()).length, 200, 'custom book title stops at');

  same(errors, [], 'page errors');
  console.log('\nAll checks passed.');
} catch (err) {
  await page?.screenshot({ path: `${SHOTS}/failure.png` }).catch(() => {});
  throw err;
} finally {
  await browser?.close().catch(() => {});
  server.kill();
}
