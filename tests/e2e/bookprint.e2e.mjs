/**
 * The Bookprint tab, in a real browser (app + Firebase emulators, with firestore.rules).
 *
 *   npm run test:e2e:bookprint
 *
 * 1. Every design is drawn, and what the reader hides leaves the picture and the message.
 * 2. The message has the reader's own thoughts, and no link.
 * 3. A phone's share menu gets the picture itself. On a computer the picture is copied, and
 *    WhatsApp, LinkedIn and X open with the message; Instagram's tall picture is downloaded.
 * 4. A link shared before, when posts had one, still works until its reader turns it off.
 *
 * Nothing is posted: the four sites are replaced by empty pages.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const PORT = 3922;
const BASE = `http://localhost:${PORT}`;
const PROJECT = 'readmood-v2';
const SHOTS = 'tests/e2e/screenshots/bookprint';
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
  const { uid } = await getAuth(adminApp).createUser({ email: 'asha@example.com', password: 'secret123', emailVerified: true, displayName: 'Asha Rao' });
  const store = getFirestore(adminApp);
  await store.doc(`users/${uid}`).set({ uid, createdAt: new Date().toISOString(), onboardingDone: true });
  await store.doc(`users/${uid}/shelf/${malgudi.id}`).set(item(malgudi));
  await store.doc(`users/${uid}/shelf/${lamp.id}`).set(item(lamp, { pagesRead: 30, minutesRead: 60 }));
  await store.doc(`users/${uid}/shelf/${gita.id}`).set(item(gita, { shelf: 'finished', pagesRead: 896, minutesRead: 1290, finishedHow: 'read_here' }));
  const log = (id, b, minutes, before, after, day) => store.doc(`users/${uid}/sessions/${id}`).set({ id, bookId: b.id, pagesRead: 10, durationMinutes: minutes, date: `2026-12-0${day}`, createdAt: `2026-12-0${day}T10:00:00Z`, moodBefore: before, moodAfter: after });
  await store.doc('bookprints/oldlinkoldlinkoldlink1').set({ uid, kind: 'mood', title: malgudi.title, createdAt: '2026-12-26T19:00:00Z', reportCount: 0, hidden: false });
  await store.doc('bookprintPictures/oldlinkoldlinkoldlink1').set({ jpeg: readFileSync('public/og-image.png') });
  await log('l1', malgudi, 40, 'stressed', 'calm', 2);
  await log('l2', lamp, 30, 'tired', 'calm', 3);
  await log('l3', lamp, 30, 'bored', 'content', 4);
  await log('l4', malgudi, 20, 'stressed', 'calm', 5);
  await store.doc(`users/${uid}/shelf/${long.id}`).set(item(long, { shelf: 'finished', pagesRead: 700, minutesRead: 45, finishedHow: 'read_earlier' }));

  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const errors = [];
  const watch = (p) => {
    p.setDefaultTimeout(10000);
    p.on('pageerror', (e) => errors.push(e.message));
    return p;
  };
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
          const bytes = new Uint8Array(await data.files[0].arrayBuffer());
          window.shared.push({ type: data.files[0].type, text: data.text ?? null, data: btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')) });
        };
      });
    }
    await context.route(/^https:\/\/(wa\.me|x\.com|www\.linkedin\.com|www\.instagram\.com)\//, (r) => r.fulfill({ contentType: 'text/html', body: '<title>stand-in</title>' }));
    // LIVE_COVERS=1 uses the real cover sites.
    if (!process.env.LIVE_COVERS) await context.route('**/api/cover?*', (r) => r.fulfill({ path: 'public/apple-touch-icon.png' }));
    const p = watch(await context.newPage());
    await p.goto(BASE);
    await p.getByRole('button', { name: 'Sign in', exact: true }).first().click();
    await p.locator('#signin-email').fill('asha@example.com');
    await p.locator('#signin-password').fill('secret123');
    await p.locator('form button[type="submit"]').first().click();
    await p.waitForFunction(async () => Boolean((await import('/src/api/firebase.ts')).auth.currentUser));
    await p.getByRole('button', { name: 'Bookprint' }).filter({ visible: true }).first().click();
    return p;
  };
  const picture = () => page.getByRole('img', { name: /^Your Bookprint/ });
  const message = () => page.getByRole('group', { name: 'Your message' }).innerText();
  const flip = (name) => page.getByRole('switch', { name }).click();
  const design = (name) => page.getByRole('button', { name, exact: true }).click();
  const platform = (name) => page.getByRole('group', { name: 'Post your Bookprint' }).getByRole('button', { name, exact: true });
  /** Taps a button that opens a site, and gives the address it opened. */
  const opens = async (name) => {
    const [popup] = await Promise.all([page.waitForEvent('popup'), platform(name).click()]);
    await popup.waitForURL(/^https:/);
    const url = new URL(popup.url());
    await popup.close();
    await page.getByText(`${name} is open`).waitFor();
    return url;
  };
  /** Saves the picture itself, checks its size, and gives its bytes. */
  const keep = async (name) => {
    await picture().waitFor();
    const [size, data] = await picture().evaluate(async (img) => {
      await img.decode();
      const bytes = new Uint8Array(await (await fetch(img.src)).arrayBuffer());
      return [[img.naturalWidth, img.naturalHeight], btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''))];
    });
    const bytes = Buffer.from(data, 'base64');
    writeFileSync(`${SHOTS}/${name}.png`, bytes);
    same(size, [1200, 630], `${name}: 1200 × 630`);
    return data;
  };
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

  console.log('On an Android phone');
  page = await open('Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140 Mobile Safari/537.36');
  await page.getByLabel('Book', { exact: true }).selectOption({ label: malgudi.title });
  await page.waitForFunction(() => document.querySelector('#bookprint-mood')?.value === 'stressed');
  same((await message()).startsWith('I felt stressed, and ReadMood gave me Malgudi Days.'), true, 'the mood logged with the book is in the message');
  const shown = await keep('mood');
  await page.screenshot({ path: `${SHOTS}/phone.png`, fullPage: true });
  same(await fits(), true, 'fits a 390 px phone');
  await page.setViewportSize({ width: 320, height: 640 });
  same(await fits(), true, 'fits a 320 px phone');
  await page.screenshot({ path: `${SHOTS}/phone-320.png` });
  await page.setViewportSize({ width: 390, height: 844 });

  await flip('Show my mood');
  same(/stressed|felt/i.test(await message()), false, 'a hidden mood leaves the message');
  same((await keep('mood-hidden')) !== shown, true, 'hiding draws a new picture');

  await page.getByLabel('Add your own thoughts').fill('It feels like home.');
  const post = 'ReadMood gave me Malgudi Days as my next read. It feels like home.\n\nMade with ReadMood #Bookprint';
  const names = ['WhatsApp', 'Instagram', 'LinkedIn', 'X'];
  for (const [n, name] of names.entries()) {
    await platform(name).click();
    await page.waitForFunction((count) => window.shared.length === count, n + 1);
    await platform(name).and(page.locator(':enabled')).waitFor();
  }
  const shared = await page.evaluate(() => window.shared);
  same(shared.map(({ type, text }) => [type, text]), names.map((name) => [name === 'Instagram' ? 'image/jpeg' : 'image/png', post]), 'the share menu gets the picture and my words for all four');
  writeFileSync(`${SHOTS}/mood-hidden-tall.jpg`, Buffer.from(shared[1].data, 'base64'));
  await page.screenshot({ path: `${SHOTS}/phone-posted.png`, fullPage: true });

  console.log('A link shared before');
  const link = `${BASE}/b/oldlinkoldlinkoldlink1`;
  const html = await fetch(link).then((r) => r.text());
  const image = html.match(/og:image" content="([^"]+)"/)[1];
  same([html.includes('Malgudi Days'), (await fetch(image)).status], [true, 200], 'its preview has the book and picture');
  const friend = watch(await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage());
  await friend.goto(link);
  await friend.getByRole('heading', { name: 'A friend found this book on ReadMood' }).waitFor();
  await page.getByRole('button', { name: 'Turn off the link for Malgudi Days' }).click();
  await page.getByText('Link turned off.').waitFor();
  same([(await fetch(link)).status, (await fetch(image)).status], [404, 404], 'it is gone once turned off');
  await friend.reload();
  await friend.getByRole('heading', { name: 'This Bookprint isn’t available anymore' }).waitFor();

  console.log('On a computer');
  await page.context().close();
  page = await open(null);
  await page.getByLabel('Book', { exact: true }).selectOption({ label: malgudi.title });
  await page.waitForFunction(() => document.querySelector('#bookprint-mood')?.value === 'stressed');
  await keep('mood');
  await page.screenshot({ path: `${SHOTS}/computer.png` });
  await design('A book I finished');
  await page.getByLabel('Book', { exact: true }).selectOption({ label: gita.title });
  same((await message()).includes('896 pages in 21 hr 30 min'), true, 'the finished book has its pages and time');
  await flip('Show my name (Asha)');
  await keep('finished');
  await flip('Show my reading time');
  same(/hr|min/.test(await message()), false, 'hidden time leaves the message');
  const [step] = await Promise.all([page.waitForEvent('popup'), platform('X').click()]);
  await step.getByRole('heading', { name: 'Press Ctrl + V in your post' }).waitFor();
  await step.locator('img').evaluate((img) => img.decode());
  await step.screenshot({ path: `${SHOTS}/paste-step.png` });
  await step.waitForURL(/^https:/);
  const x = new URL(step.url());
  await step.close();
  await page.getByText('Your picture is copied.').waitFor();
  const copied = () =>
    page.evaluate(async () => {
      const [item] = await navigator.clipboard.read();
      const image = await createImageBitmap(await item.getType('image/png'));
      return [image.width, image.height];
    });
  same(await copied(), [1200, 630], 'the picture is on the clipboard, ready to paste into X');
  await page.screenshot({ path: `${SHOTS}/computer-posted.png`, fullPage: true });
  same([x.pathname, x.searchParams.get('text')], ['/intent/tweet', 'I read Bhagavad-Gita As It Is! 896 pages. What should I read next?\n\nMade with ReadMood #Bookprint'], 'X opens with the message and no link');

  await page.getByLabel('Book', { exact: true }).selectOption({ label: long.title });
  await keep('finished-long-kannada');
  same(await page.getByRole('switch', { name: 'Show my reading time' }).count(), 0, 'a book read before ReadMood shows no time');

  await design('Me as a reader');
  await page.getByRole('button', { name: 'ಕನ್ನಡ' }).click();
  await keep('reader');
  const linkedin = await opens('LinkedIn');
  same([linkedin.pathname, linkedin.searchParams.get('text').startsWith((await message()).split('\n')[0])], ['/feed/', true], 'LinkedIn opens with the Kannada message');
  same(await copied(), [1200, 630], 'the picture is ready to paste into LinkedIn');
  same((await opens('WhatsApp')).host, 'wa.me', 'WhatsApp opens');
  await page.getByRole('button', { name: 'Copy message' }).click();
  await page.getByText('Copied', { exact: true }).waitFor();
  same(await page.evaluate(() => navigator.clipboard.readText()), linkedin.searchParams.get('text'), 'the message can be copied');
  await page.screenshot({ path: `${SHOTS}/computer-reader.png`, fullPage: true });

  const saved = async (name) => {
    const [download, popup] = await Promise.all([page.waitForEvent('download'), page.waitForEvent('popup'), platform('Instagram').click()]);
    await download.saveAs(`${SHOTS}/${name}-tall.jpg`);
    await popup.close();
    await page.getByText('Instagram is open').waitFor();
    return download.suggestedFilename();
  };
  same(await saved('reader'), 'bookprint.jpg', 'Instagram on a computer: the tall picture is downloaded');
  await design('A book I finished');
  await page.getByLabel('Book', { exact: true }).selectOption({ label: gita.title });
  await picture().waitFor();
  await saved('finished');
  await design('A book for my mood');
  await picture().waitFor();
  await saved('mood');

  same([(await store.collection('bookprints').get()).size, (await store.collection('bookprintPictures').get()).size], [0, 0], 'nothing was made public');
  same(errors, [], 'no page errors');
  console.log('\nBookprint: all good');
} catch (err) {
  await page?.screenshot({ path: `${SHOTS}/failed.png`, fullPage: true }).catch(() => {});
  console.error(err);
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.kill();
}
process.exit();
