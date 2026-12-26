/**
 * Share cards, in a real browser (app + Firebase emulators, with firestore.rules).
 *
 *   npm run test:e2e:share
 *
 * 1. A suggested book, a finished book and a better mood each offer a card.
 * 2. Hiding the mood or the time takes it out of the picture and the message.
 * 3. A phone's share menu gets the picture (with the message on Android only); a
 *    computer downloads it.
 * 4. A book read earlier shows no reading time; a worse mood offers no card.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const PORT = 3922;
const BASE = `http://localhost:${PORT}`;
const PROJECT = 'readmood-v2';
const SHOTS = 'tests/e2e/screenshots/share';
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

const book = (id, title, author, pages, extra) => ({ id, title, authors: [author], pages, language: 'English', categories: ['Classics'], fiction: true, isbn: '', summary: `${title} is a well-loved book.`, themes: [], mood: 'calm', prices: [], previewUrl: '', coverBgColor: '#1F3A5F', coverTextColor: '#F6F1E7', ...extra });
const malgudi = book('e2e-malgudi', 'Malgudi Days', 'R. K. Narayan', 256);
const gita = book('e2e-gita', 'Bhagavad-Gita As It Is', 'A. C. Bhaktivedanta Swami Prabhupada', 896, { coverBgColor: '#8C3A24' });
const lamp = book('e2e-lamp', 'Small Lamp', 'Test Author', 60);
const long = book('e2e-long', 'ಮಲೆಗಳಲ್ಲಿ ಮದುಮಗಳು: ಒಂದು ಬಹಳ ಉದ್ದವಾದ ಹೆಸರಿನ ಕಾದಂಬರಿ', 'ಕುವೆಂಪು', 700, { coverUrl: 'https://books.google.com/books/content?id=zyTCAlFPjgYC&printsec=frontcover&img=1&zoom=1' });
const item = (b, extra) => ({ id: `s-${b.id}`, bookId: b.id, book: b, shelf: 'currently_reading', pagesRead: 0, totalPages: b.pages, minutesRead: 0, startedAt: '2026-12-01', lastUpdated: 'x', updatedAt: '2026-12-01T00:00:00Z', ...extra });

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
  const { uid } = await getAuth(adminApp).createUser({ email: 'share@example.com', password: 'secret123', emailVerified: true, displayName: 'Share' });
  const store = getFirestore(adminApp);
  await store.doc(`users/${uid}`).set({ uid, createdAt: new Date().toISOString(), onboardingDone: true });
  await store.doc(`users/${uid}/shelf/${malgudi.id}`).set(item(malgudi));
  await store.doc(`users/${uid}/shelf/${lamp.id}`).set(item(lamp, { pagesRead: 30, minutesRead: 60 }));
  await store.doc(`users/${uid}/shelf/${gita.id}`).set(item(gita, { shelf: 'finished', pagesRead: 896, minutesRead: 1290, finishedHow: 'read_here' }));
  await store.doc(`users/${uid}/shelf/${long.id}`).set(item(long, { shelf: 'finished', pagesRead: 700, minutesRead: 45, finishedHow: 'read_earlier' }));

  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const errors = [];
  /** `phone`: a touch screen whose share menu takes pictures, recorded in window.shared. */
  const open = async (phone) => {
    const context = await browser.newContext({
      viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 900 },
      deviceScaleFactor: 2,
      hasTouch: Boolean(phone),
      isMobile: Boolean(phone),
      userAgent: phone || undefined,
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    if (phone) {
      await context.addInitScript(() => {
        window.shared = [];
        navigator.canShare = (data) => Boolean(data?.files?.length);
        navigator.share = async (data) => void window.shared.push({ files: data.files.map((f) => [f.name, f.type, f.size > 20000]), text: data.text ?? null });
      });
    }
    const p = await context.newPage();
    p.setDefaultTimeout(10000);
    p.on('pageerror', (e) => errors.push(e.message));
    // LIVE_COVERS=1 uses the real cover sites.
    if (!process.env.LIVE_COVERS) await p.route('**/api/cover?*', (r) => r.fulfill({ path: 'public/apple-touch-icon.png' }));
    await p.route('**/api/recommendations/pipeline', (r) =>
      r.fulfill({ json: { recommendations: [{ book: malgudi, matchLabel: 'Strong match', twoLineOverview: malgudi.summary, whyItFits: [], reason: 'Short, warm stories about small-town life. Easy to pick up when your day has been stressed.' }] } })
    );
    await p.goto(BASE);
    return p;
  };
  const dialog = () => page.getByRole('dialog').filter({ hasText: 'Your picture' });
  const picture = () => dialog().getByRole('img', { name: /Share card for/ });
  const message = () => dialog().getByLabel('Your message').inputValue();
  /** Saves the picture itself, and gives its size. */
  const keep = async (name) => {
    await picture().waitFor();
    const [size, data] = await picture().evaluate(async (img) => {
      await img.decode();
      const bytes = new Uint8Array(await (await fetch(img.src)).arrayBuffer());
      let s = '';
      for (const b of bytes) s += String.fromCharCode(b);
      return [[img.naturalWidth, img.naturalHeight], btoa(s)];
    });
    (await import('node:fs')).writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(data, 'base64'));
    same(size, [1080, 1350], `${name}: picture size`);
    return data;
  };
  const search = async (mood) => {
    await page.locator('textarea').first().fill(mood);
    await page.getByRole('button', { name: 'Discover', exact: true }).first().click();
    await page.locator('article').getByRole('button', { name: 'Share', exact: true }).first().click();
  };

  console.log('Mood to book, on an Android phone, signed out');
  page = await open('Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140 Mobile Safari/537.36');
  await search('Stressed and tired');
  const shown = await keep('card-1-mood');
  same((await message()).startsWith('I felt stressed, and ReadMood gave me Malgudi Days.'), true, 'message');
  await page.screenshot({ path: `${SHOTS}/phone-mood.png` });
  await dialog().getByRole('switch', { name: 'Hide my mood' }).click();
  same(/stressed|felt/i.test(await message()), false, 'hidden mood is not in the message');
  same((await keep('card-1-hidden')) !== shown, true, 'hiding draws a new picture');
  await dialog().getByRole('button', { name: 'Share', exact: true }).click();
  await dialog().getByText('Message copied.').waitFor();
  same(await page.evaluate(() => window.shared), [{ files: [['readmood-card.png', 'image/png', true]], text: await message() }], 'Android gets the picture and the message');
  same(await page.evaluate(() => navigator.clipboard.readText()), await message(), 'the message is copied too');
  same(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'nothing wider than the phone');
  await page.keyboard.press('Escape');
  await dialog().waitFor({ state: 'detached' });

  console.log('A search with no mood in it, on an iPhone');
  await page.context().close();
  page = await open('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Version/19.0 Mobile/15E148 Safari/604.1');
  await search('murder in a snowy village');
  await picture().waitFor();
  same(await dialog().getByRole('switch').count(), 0, 'no mood to hide');
  same((await message()).startsWith('ReadMood gave me Malgudi Days as my next read.'), true, 'message names no mood');
  await dialog().getByRole('button', { name: 'Share', exact: true }).click();
  await dialog().getByText('Message copied.').waitFor();
  same((await page.evaluate(() => window.shared))[0].text, null, 'iPhone gets the picture alone');

  console.log('Finished books, on a computer');
  await page.context().close();
  page = await open(null);
  await page.getByRole('button', { name: 'Sign in', exact: true }).first().click();
  await page.locator('#signin-email').fill('share@example.com');
  await page.locator('#signin-password').fill('secret123');
  await page.locator('form button[type="submit"]').first().click();
  await page.waitForFunction(async () => Boolean((await import('/src/api/firebase.ts')).auth.currentUser));
  await page.getByRole('button', { name: 'Library' }).first().click();
  const tab = (name) => page.getByRole('tab', { name }).or(page.getByRole('button', { name })).first().click();
  const card = (title) => page.locator('div.rounded-\\[12px\\]').filter({ has: page.getByRole('heading', { name: title }) }).last();
  await tab(/^Finished/);
  await card(gita.title).getByRole('button', { name: 'Share', exact: true }).click();
  await keep('card-2-finished');
  same((await message()).includes('896 pages in 21 hr 30 min'), true, 'pages and time');
  await page.screenshot({ path: `${SHOTS}/computer-finished.png` });
  const [download] = await Promise.all([page.waitForEvent('download'), dialog().getByRole('link', { name: 'Download picture' }).click()]);
  same([download.suggestedFilename(), readFileSync(await download.path()).subarray(1, 4).toString()], ['readmood-card.png', 'PNG'], 'downloaded picture');
  same((await dialog().getByRole('link', { name: 'X', exact: true }).getAttribute('href')).startsWith('https://x.com/intent/tweet?text=I%20finished'), true, 'X link carries the message');
  await dialog().getByRole('switch', { name: 'Hide my reading time' }).click();
  same(/21 hr/.test(await message()), false, 'hidden time is not in the message');
  await dialog().getByRole('button', { name: 'Close' }).click();

  await card(long.title).getByRole('button', { name: 'Share', exact: true }).click();
  await keep('card-2-read-earlier');
  same([await dialog().getByRole('switch').count(), /min/.test(await message())], [0, false], 'a book read earlier shows no time');
  await dialog().getByRole('button', { name: 'Close' }).click();

  console.log('Finishing a book, then the mood after it');
  await tab(/Currently Reading/);
  const log = page.getByRole('dialog').filter({ hasText: 'Log reading progress' });
  const after = page.getByRole('dialog').filter({ hasText: 'How do you feel now?' });
  const logBook = async (title, before) => {
    await card(title).getByRole('button', { name: 'Update progress' }).click();
    await log.getByRole('radio', { name: before }).click();
  };
  await logBook(lamp.title, 'Stressed');
  await log.getByRole('button', { name: 'Mark as finished' }).click();
  await log.getByRole('button', { name: 'Save progress' }).click();
  const done = page.getByRole('dialog').filter({ hasText: 'Finished!' });
  await done.waitFor();
  await page.screenshot({ path: `${SHOTS}/finished-prompt.png` });
  await done.getByRole('button', { name: 'Share that I finished' }).click();
  await picture().waitFor();
  same((await message()).startsWith('I finished Small Lamp! 60 pages in 1 hr 30 min.'), true, 'offered as soon as it is finished');
  await dialog().getByRole('button', { name: 'Close' }).click();

  await after.getByRole('radio', { name: 'Anxious' }).click();
  same(await after.getByRole('button', { name: 'Share this change' }).count(), 0, 'no card when the mood is no better');
  await after.getByRole('radio', { name: 'Calm' }).click();
  await page.screenshot({ path: `${SHOTS}/mood-after.png` });
  await after.getByRole('button', { name: 'Share this change' }).click();
  await keep('card-3-change');
  same((await message()).startsWith('I felt stressed. After reading Small Lamp, I feel calm.'), true, 'message');
  await dialog().getByRole('switch', { name: 'Hide how I felt before' }).click();
  await keep('card-3-hidden');
  same(/stressed/i.test(await message()), false, 'hidden mood is not in the message');

  same(errors, [], 'page errors');
  console.log('\nAll checks passed.');
} catch (err) {
  await page?.screenshot({ path: `${SHOTS}/failure.png` }).catch(() => {});
  throw err;
} finally {
  await browser?.close().catch(() => {});
  server.kill();
}
