/**
 * Sharing a finished book, in a real browser (app + Firebase emulators, with firestore.rules).
 *
 *   npm run test:e2e:share
 *
 * 1. Finishing a book shows its card, and a finished book in Library has a Share button.
 * 2. The card changes as the reader types, and has three designs.
 * 3. A phone's share menu gets the picture itself. On a computer it is downloaded, and the
 *    site opens with the message.
 * 4. A book with no cover, or a long title in Kannada, still gets a good card.
 *
 * Nothing is posted: the four sites are replaced by empty pages.
 * LIVE_COVERS=1 uses the real cover sites, and COVER=<file> a picture of your own.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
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
const gita = book('e2e-gita', 'Bhagavad-Gita As It Is', 'A. C. Bhaktivedanta Swami Prabhupada', 896, { isbn: '9789171495341' });
const lamp = book('e2e-lamp', 'Small Lamp', 'Test Author', 60);
const long = book('e2e-long', 'ಮಲೆಗಳಲ್ಲಿ ಮದುಮಗಳು: ಒಂದು ಬಹಳ ಉದ್ದವಾದ ಹೆಸರಿನ ಕಾದಂಬರಿ', 'ಕುವೆಂಪು', 700, { coverBgColor: '#E8B431', coverTextColor: '#1B1A17' });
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
  const { uid } = await getAuth(adminApp).createUser({ email: 'asha@example.com', password: 'secret123', emailVerified: true, displayName: 'Asha Rao' });
  const store = getFirestore(adminApp);
  await store.doc(`users/${uid}`).set({ uid, createdAt: new Date().toISOString(), onboardingDone: true });
  const seed = async () => {
    await store.doc(`users/${uid}/shelf/${gita.id}`).set(item(gita, { shelf: 'finished', pagesRead: 896, minutesRead: 1290, finishedHow: 'read_here' }));
    await store.doc(`users/${uid}/shelf/${long.id}`).set(item(long, { shelf: 'finished', pagesRead: 700, finishedHow: 'read_earlier' }));
    await store.doc(`users/${uid}/shelf/${lamp.id}`).set(item(lamp, { updatedAt: new Date().toISOString() }));
  };
  await seed();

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
        navigator.share = async (data) => {
          const image = await createImageBitmap(data.files[0]);
          window.shared.push([data.files[0].type, image.width, image.height, data.text ?? null]);
        };
      });
    }
    await context.route(/^https:\/\/(wa\.me|x\.com|www\.linkedin\.com|www\.instagram\.com)\//, (r) => r.fulfill({ contentType: 'text/html', body: '<title>stand-in</title>' }));
    if (!process.env.LIVE_COVERS) await context.route('**/api/cover?*', (r) => r.fulfill({ path: process.env.COVER || 'public/apple-touch-icon.png' }));
    const p = await context.newPage();
    p.setDefaultTimeout(10000);
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(BASE);
    await p.getByRole('button', { name: 'Sign in', exact: true }).first().click();
    await p.locator('#signin-email').fill('asha@example.com');
    await p.locator('#signin-password').fill('secret123');
    await p.locator('form button[type="submit"]').first().click();
    await p.waitForFunction(async () => Boolean((await import('/src/api/firebase.ts')).auth.currentUser));
    await p.getByRole('button', { name: 'Library' }).filter({ visible: true }).first().click();
    return p;
  };
  const dialog = (name) => page.getByRole('dialog', { name });
  const share = () => dialog('Share your book');
  const tab = (name) => page.getByRole('tab', { name }).or(page.getByRole('button', { name })).first().click();
  const platform = (name) => share().getByRole('button', { name: `Post on ${name}` });
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('[role=dialog]')].every((d) => d.scrollWidth <= d.clientWidth));
  const card = () => page.getByRole('img', { name: /^Your card/ });
  /** Saves the card itself and checks its size. */
  const keep = async (name) => {
    await card().waitFor();
    await page.waitForSelector('canvas[data-ready]');
    const [size, data] = await card().evaluate((c) => [[c.width, c.height], c.toDataURL('image/png').split(',')[1]]);
    writeFileSync(`${SHOTS}/card-${name}.png`, Buffer.from(data, 'base64'));
    same(size, [1080, 1350], `${name}: 1080 × 1350`);
    return data;
  };
  const shareFromShelf = async (title) => {
    await tab(/Finished/);
    const row = page.locator('div.rounded-\\[12px\\]').filter({ has: page.getByRole('heading', { name: title }) }).last();
    await row.getByRole('button', { name: 'Share', exact: true }).click();
    await share().waitFor();
  };
  const finish = async (answer) => {
    await tab(/Currently Reading/);
    await page.getByLabel('Change shelf').first().selectOption('finished');
    await page.getByRole('dialog').getByRole('button', { name: answer }).click();
  };

  console.log('On an Android phone');
  page = await open('Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140 Mobile Safari/537.36');
  await finish('I read it before');
  await dialog('Finished!').waitFor();
  await keep('no-cover');
  await page.screenshot({ path: `${SHOTS}/phone-finished.png` });
  same(await page.getByRole('dialog').count(), 1, 'only one dialog is open');
  await page.getByRole('button', { name: 'Share this book' }).click();
  same(await share().getByText('Your message: “I read Small Lamp!').count(), 1, 'a book read before ReadMood isn’t "just" read');
  await page.getByRole('button', { name: 'Close' }).click();
  await shareFromShelf(gita.title);
  await keep('cover');
  await page.screenshot({ path: `${SHOTS}/phone-share.png` });
  same(await fits(), true, 'fits a 390 px phone');
  await page.setViewportSize({ width: 320, height: 640 });
  same(await fits(), true, 'fits a 320 px phone');
  await page.screenshot({ path: `${SHOTS}/phone-320.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await share().getByLabel('Your thoughts').fill('It feels like home.');
  const names = ['WhatsApp', 'Instagram', 'LinkedIn', 'X'];
  const words = 'I just read Bhagavad-Gita As It Is!\n\nIt feels like home.\n\nTracked on ReadMood.';
  for (const [n, name] of names.entries()) {
    await platform(name).click();
    await page.waitForFunction((count) => window.shared.length === count, n + 1);
    await platform(name).and(page.locator(':enabled')).waitFor();
  }
  same(await page.evaluate(() => window.shared), names.map(() => ['image/png', 1080, 1350, words]), 'the share menu gets the picture and my words for all four');
  await share().getByText('Your card is on its way').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/phone-posted.png` });
  await page.context().close();

  console.log('On a computer');
  await seed();
  page = await open(null);
  await finish('I read it just now');
  await page.getByLabel('Minutes').fill('60');
  await page.getByRole('button', { name: 'Add time' }).click();
  await dialog('Finished!').getByText('It now counts towards your goal and stats.').waitFor();
  await page.screenshot({ path: `${SHOTS}/computer-finished.png` });
  await page.keyboard.press('Escape');
  await dialog('Finished!').waitFor({ state: 'detached' });
  await shareFromShelf(long.title);
  await keep('long-kannada');
  await page.keyboard.press('Escape');
  await page.screenshot({ path: `${SHOTS}/computer-library.png` });
  await shareFromShelf(gita.title);
  await page.waitForSelector('canvas[data-ready]');
  await page.screenshot({ path: `${SHOTS}/computer-share.png` });

  const before = await keep('big-cover');
  await share().getByLabel('Your name').fill('Asha');
  await share().getByLabel('Your thoughts').fill('I came for the story and stayed for the calm it gave me.');
  await share().getByLabel('Book name').fill('Bhagavad-Gita');
  await page.getByRole('img', { name: 'Your card: Asha just read Bhagavad-Gita' }).waitFor();
  same((await keep('big-cover-name')) !== before, true, 'the card changes as I type');
  for (const design of ['Your words', 'Library pocket']) {
    await share().getByRole('button', { name: design }).click();
    await keep(design.toLowerCase().replace(' ', '-'));
    await page.screenshot({ path: `${SHOTS}/computer-${design.toLowerCase().replace(' ', '-')}.png` });
  }
  const pocket = await keep('library-pocket');
  await share().getByRole('button', { name: 'Mustard' }).click();
  same((await keep('library-pocket-mustard')) !== pocket, true, 'another colour changes the card');
  await share().getByLabel('Your thoughts').fill('x'.repeat(10) + ' A long thought about the book, with many words in it.'.repeat(6));
  await share().getByRole('button', { name: 'Your words' }).click();
  await keep('your-words-long');
  await share().getByLabel('Your thoughts').fill('');

  const plain = 'I just read Bhagavad-Gita!\n\nTracked on ReadMood.';
  for (const [name, address] of [['X', 'https://x.com/intent/tweet'], ['LinkedIn', 'https://www.linkedin.com/feed/'], ['WhatsApp', 'https://wa.me/'], ['Instagram', 'https://www.instagram.com/']]) {
    const [file, popup] = await Promise.all([page.waitForEvent('download'), page.waitForEvent('popup'), platform(name).click()]);
    await popup.waitForURL(/^https:/);
    const url = new URL(popup.url());
    await popup.close();
    await share().getByText(`Card downloaded and ${name} opened`).waitFor();
    same([url.origin + url.pathname, url.searchParams.get('text')], [address, name === 'Instagram' ? null : plain], `${name} opens with the message`);
    same(file.suggestedFilename(), 'readmood-bhagavad-gita.png', `${name}: the card is downloaded`);
  }
  same(await page.getByText(/ctrl|⌘/i).count(), 0, 'nothing says to press Ctrl + V');
  await share().getByText('Card downloaded and').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/computer-posted.png` });
  const [file] = await Promise.all([page.waitForEvent('download'), share().getByRole('button', { name: 'Download card' }).click()]);
  same(file.suggestedFilename(), 'readmood-bhagavad-gita.png', 'Download card');

  same(errors, [], 'no page errors');
  console.log('\nSharing a book: all good');
} catch (err) {
  await page?.screenshot({ path: `${SHOTS}/failed.png` }).catch(() => {});
  console.error(err);
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.kill();
}
process.exit();
