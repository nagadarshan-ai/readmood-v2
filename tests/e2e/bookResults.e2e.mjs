/**
 * Searching for books, in a real browser, with Sarvam and Google Books replaced
 * by tests/e2e/fakeBookServices.mjs. Needs no emulators:
 *
 *   npm run test:e2e:results
 *
 * 1. The first book appears while the others are still being found, and stays where it is.
 * 2. Opening a book half-way and coming back shows the whole list.
 * 3. "Show me more" goes away when there are no more books.
 * 4. On a computer the sidebar stays put while the page scrolls.
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const PORT = 3924;
const BASE = `http://localhost:${PORT}`;
const SHOTS = 'tests/e2e/screenshots/results';
mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (ok, what, detail = '') => {
  if (!ok) throw new Error(`${what} ${detail}`);
  console.log(`  ✓ ${what} ${detail}`);
};

const env = { ...process.env, PORT: String(PORT), SARVAM_API_KEY: 'test', FIREBASE_SERVICE_ACCOUNT: '' };
const server = spawn(process.execPath, ['--import', './tests/e2e/fakeBookServices.mjs', '--import', 'tsx', 'server.ts'], { env, stdio: ['ignore', 'ignore', 'inherit'] });
let browser;
try {
  for (let i = 0; !(await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)); i++) {
    if (i > 60) throw new Error('dev server did not start');
    await sleep(500);
  }
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });

  const run = async (name, viewport) => {
    console.log(name);
    const page = await (await browser.newContext({ viewport, deviceScaleFactor: 2 })).newPage();
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(BASE);
    const results = page.getByRole('region', { name: 'Recommendations' });
    const titles = () => results.getByRole('heading', { level: 3 }).allTextContents();
    const more = page.getByRole('button', { name: 'Show me more' });
    const settled = () => page.locator('section[aria-label="Recommendations"][aria-busy="false"]').waitFor();
    const search = async (mood) => {
      await page.locator('#mood-input').fill(mood);
      await page.getByRole('button', { name: 'Discover books for this mood' }).click();
      const started = Date.now();
      await results.getByText('Finding more books…').waitFor();
      return Date.now() - started;
    };

    const firstMs = await search(`calm ${name}`);
    const early = await titles();
    await page.screenshot({ path: `${SHOTS}/${name}-arriving.png` });
    check(early.length >= 1 && early.length < 5, 'the first books show while others are being found', `(${early.length} after ${firstMs} ms)`);
    check(!(await more.isVisible()), 'no "Show me more" yet');
    await settled();
    const full = await titles();
    check(full.length === 5 && early.every((t, i) => t === full[i]), 'they stay in place as the list fills');

    await more.click();
    await more.click();
    check((await titles()).length === 12, 'all 12 books');
    await more.click();
    await page.waitForFunction(() => document.querySelectorAll('section[aria-label="Recommendations"] h3').length === 16);
    await settled();
    await more.click();
    await results.getByText('That’s every book we found').waitFor();
    check(!(await more.isVisible()) && (await titles()).length === 16, '"Show me more" goes when nothing new is left');
    await results.getByText('That’s every book we found').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/${name}-no-more.png` });
    await page.reload();
    await results.getByRole('heading', { level: 3 }).first().waitFor();
    check(!(await more.isVisible()), 'and stays away after a reload');

    if (viewport.width >= 768) {
      const sidebar = page.getByRole('complementary', { name: 'Desktop Navigation' });
      await page.evaluate(() => window.scrollTo(0, 1500));
      const box = await sidebar.boundingBox();
      const own = await sidebar.evaluate((el) => el.scrollHeight - el.clientHeight);
      check(box.y === 0 && box.height === viewport.height && own === 0, 'the sidebar stays put and has no scroll of its own');
      await page.screenshot({ path: `${SHOTS}/${name}-scrolled.png` });
    }

    await search(`sad ${name}`);
    await results.getByRole('heading', { level: 3 }).first().click();
    await page.getByRole('button', { name: /back/i }).first().click();
    await settled();
    check((await titles()).length === 5 && (await more.isVisible()), 'opening a book half-way does not lose the rest');
    check(errors.length === 0, 'no page errors', errors.join('; '));
    await page.close();
  };
  // One page at a time each, and both at once: the searches have different texts.
  await Promise.all([run('computer', { width: 1280, height: 800 }), run('phone', { width: 390, height: 844 })]);
} finally {
  await browser?.close();
  server.kill();
}
