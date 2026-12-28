/**
 * "Tell me what you read", in a real browser (app + Firebase emulators, with
 * firestore.rules; Sarvam's answers come from fakeSarvam.mjs).
 *
 *   npm run test:e2e:recap
 *
 * 1. Log a session, answer three questions by voice, hear and save the recap.
 * 2. It is stored under the reader's own note, and shown in the Library and History.
 * 3. When Sarvam fails, ordinary questions are asked and the reader's words can be kept.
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
const PHONE = process.env.VIEWPORT === 'phone';
const KANNADA = process.env.FAKE_SARVAM_LANG === 'kn';
const SHOTS = `tests/e2e/screenshots/recap${KANNADA ? '-kn' : ''}${PHONE ? '-phone' : ''}`;
mkdirSync(SHOTS, { recursive: true });

const env = {
  ...process.env,
  PORT: String(PORT),
  VITE_USE_FIREBASE_EMULATORS: 'true',
  FIREBASE_PROJECT_ID: PROJECT,
  FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8181',
  FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9199',
  SARVAM_API_KEY: 'fake',
};
process.env.FIREBASE_AUTH_EMULATOR_HOST = env.FIREBASE_AUTH_EMULATOR_HOST;
process.env.FIRESTORE_EMULATOR_HOST = env.FIRESTORE_EMULATOR_HOST;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (actual, expected, what) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  console.log(`  ✓ ${what}`);
};

const server = spawn(process.execPath, ['--import', './tests/e2e/fakeSarvam.mjs', 'node_modules/tsx/dist/cli.mjs', 'server.ts'], {
  env: { ...env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import ./tests/e2e/fakeSarvam.mjs` },
  stdio: 'ignore',
});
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
  const { uid } = await auth.createUser({ email: 'recap@example.com', password: 'secret123', emailVerified: true, displayName: 'Recap' });
  await store.doc(`users/${uid}`).set({ uid, createdAt: new Date().toISOString(), onboardingDone: true });
  const book = (id, title) => ({ id, title, authors: ['R. K. Narayan'], pages: 220, language: 'English', categories: ['Classics'], fiction: true, isbn: '', summary: '', themes: [], mood: 'calm', prices: [], previewUrl: '', coverBgColor: '#2F6B4F', coverTextColor: '#fff' });
  const shelve = (b) => store.doc(`users/${uid}/shelf/${b.id}`).set({ id: `s-${b.id}`, bookId: b.id, book: b, shelf: 'currently_reading', pagesRead: 40, totalPages: 220, minutesRead: 60, lastUpdated: 'x', updatedAt: '2026-12-01T00:00:00Z', startedAt: '2026-12-01' });
  await shelve(book('e2e-guide', 'The Guide'));
  const notesOf = async (id) => (await store.collection(`users/${uid}/sessions`).where('bookId', '==', id).get()).docs.map((d) => d.data().notes);

  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
  const viewport = PHONE ? { width: 390, height: 844 } : { width: 1280, height: 900 };
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2, permissions: ['microphone'] });
  page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Sign in', exact: true }).filter({ visible: true }).first().click();
  await page.locator('#signin-email').fill('recap@example.com');
  await page.locator('#signin-password').fill('secret123');
  await page.locator('form button[type="submit"]').first().click();
  await page.waitForFunction(async () => Boolean((await import('/src/api/firebase.ts')).auth.currentUser));
  await page.getByRole('button', { name: 'Library' }).filter({ visible: true }).first().click();

  const flush = () => page.evaluate(async () => (await import('/src/api/index.ts')).waitForSync());
  const shot = (name) => page.screenshot({ path: `${SHOTS}/${name}.png` });
  const dialog = page.getByRole('dialog').filter({ hasText: /Tell me what you read|Your recap is saved/ });
  const logSession = async (title, notes) => {
    const card = page.locator('div.rounded-\\[12px\\]').filter({ has: page.getByRole('heading', { name: title }) }).last();
    await card.getByRole('button', { name: 'Update progress' }).click();
    const form = page.getByRole('dialog').filter({ hasText: 'Log reading progress' });
    await form.getByLabel("Page you've reached").fill('62');
    if (notes) await form.locator('textarea').fill(notes);
    await form.getByRole('button', { name: 'Save progress' }).click();
    await page.getByText('How do you feel now?').waitFor();
  };
  const speakAnswer = async () => {
    await dialog.getByRole('button', { name: /^(Speak|Say more)$/ }).click();
    const stop = dialog.getByRole('button', { name: /^Stop 0:/ });
    await stop.waitFor();
    await sleep(700);
    return stop;
  };
  const answerBox = dialog.getByLabel('Your answer');

  console.log('Three questions by voice');
  await logSession('The Guide', 'Slow start.');
  await sleep(300);
  await shot('1-after-session');
  await page.getByRole('button', { name: /Tell me what you read/ }).click();
  await dialog.getByText('Question 1 of 3').waitFor();
  same(await dialog.getByRole('button', { name: 'Next' }).isDisabled(), true, 'the first question needs an answer');
  const stop = await speakAnswer();
  await shot('2-listening');
  await stop.click();
  await page.waitForFunction(() => document.querySelector('#recap-answer')?.value);
  await shot('3-first-answer');
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByText('Question 2 of 3').waitFor();
  await dialog.getByText(KANNADA ? 'ರಾಜು ಏಕೆ' : 'win people over').waitFor();
  await dialog.getByRole('button', { name: 'Listen to the question' }).click();
  await dialog.getByRole('button', { name: 'Stop reading the question' }).waitFor();
  await shot('4-question-about-the-answer');
  await (await speakAnswer()).click();
  await page.waitForFunction(() => document.querySelector('#recap-answer')?.value);
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByText('Question 3 of 3').waitFor();
  same(await answerBox.inputValue(), '', 'the answer box is empty again');
  await (await speakAnswer()).click();
  await page.waitForFunction(() => document.querySelector('#recap-answer')?.value);
  await dialog.getByRole('button', { name: 'Finish' }).click();
  await dialog.getByText('Your recap is saved').waitFor();
  await sleep(300);
  await shot('5-recap');
  await dialog.getByRole('button', { name: 'Listen to your recap' }).click();
  await dialog.getByRole('button', { name: 'Stop reading your recap' }).waitFor();
  console.log('  ✓ the recap plays');
  await dialog.getByRole('button', { name: 'Done' }).click();
  await flush();
  const [saved] = await notesOf('e2e-guide');
  same(saved.startsWith(KANNADA ? 'Slow start.\n\nMy recap (kn): ' : 'Slow start.\n\nMy recap (en): '), true, 'stored under the reader’s own note');
  same(saved.includes('\nLook at again: '), true, 'with what to look at again');

  console.log('Seen again later');
  await page.getByText('Where you left off').waitFor();
  await page.getByText('Where you left off').scrollIntoViewIfNeeded();
  await shot('6-library');
  await page.getByRole('tab', { name: /History/ }).or(page.getByRole('button', { name: /History/ })).first().click();
  await page.getByText('My recap', { exact: true }).waitFor();
  await page.getByText('“Slow start.”').waitFor();
  await page.getByText('My recap', { exact: true }).scrollIntoViewIfNeeded();
  await shot('7-history');

  console.log('When Sarvam doesn’t answer');
  await shelve(book('e2e-broken', 'Broken'));
  await page.getByRole('tab', { name: /Currently/ }).or(page.getByRole('button', { name: /Currently/ })).first().click();
  await logSession('Broken');
  await page.getByRole('button', { name: /Tell me what you read/ }).click();
  await answerBox.fill('I read about a village school.');
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByText('Which moment or idea stayed').waitFor({ timeout: 20_000 });
  await dialog.getByRole('button', { name: 'Skip' }).click();
  await dialog.getByText('Question 3 of 3').waitFor();
  await dialog.getByRole('button', { name: 'Skip' }).click();
  await dialog.getByRole('button', { name: 'Try again' }).waitFor({ timeout: 20_000 });
  await shot('8-sarvam-down');
  await dialog.getByRole('button', { name: 'Save my own words' }).click();
  await dialog.getByText('Your recap is saved').waitFor();
  await flush();
  same(await notesOf('e2e-broken'), ['My recap: I read about a village school.'], 'the reader’s own words are kept');
  await dialog.getByRole('button', { name: 'Remove recap' }).click();
  await flush();
  same(await notesOf('e2e-broken'), [''], 'and can be removed');

  same(errors, [], 'no page errors');
  console.log('\nPASS');
} catch (err) {
  console.error('\nFAIL', err);
  await page?.screenshot({ path: `${SHOTS}/failure.png` }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.kill();
}
process.exit();
