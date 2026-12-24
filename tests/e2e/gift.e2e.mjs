/**
 * Gift a Mood browser E2E (real app + Firebase emulators).
 *
 *   npm run test:e2e
 *
 * which runs this inside `firebase emulators:exec` with the dev server pointed
 * at the emulators. Flow: sender signs in → Gift a mood → 3 books → note → wrap →
 * share screen; recipient (fresh incognito context) opens the link → unwraps →
 * thanks + reply → Add to my shelf → signs in → book is on Want to read with
 * "Gifted by"; sender's Gifts page shows "Opened" and the reaction.
 * Screenshots go to tests/e2e/screenshots/.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const PORT = 3917;
const BASE = `http://localhost:${PORT}`;
const PROJECT = 'readmood-v2';
const SHOTS = 'tests/e2e/screenshots';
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

const step = (msg) => console.log(`  • ${msg}`);
const fail = (msg) => {
  throw new Error(msg);
};

async function waitForServer() {
  for (let i = 0; i < 90; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  fail('dev server did not start');
}

async function signIn(page, email) {
  await page.getByPlaceholder('reader@example.com').first().fill(email);
  await page.locator('input[type="password"]').first().fill('secret123');
  await page.locator('form button[type="submit"]').first().click();
}

// A stale server on the port would serve a build without the emulator switch.
try {
  await fetch(`${BASE}/api/health`);
  console.error(`Port ${PORT} is already in use. Stop that server and re-run.`);
  process.exit(1);
} catch {}

// Run node directly (no shell/npx wrapper), so server.pid is the real root of the process tree.
// fillCatalog.ts gives the server test books to suggest.
const server = spawn(process.execPath, ['--import', 'tsx', '--import', './tests/e2e/fillCatalog.ts', 'server.ts'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
server.stdout.on('data', () => {});
server.stderr.on('data', () => {});

let browser;
try {
  await waitForServer();
  step('dev server up');

  const auth = getAuth(initializeApp({ projectId: PROJECT }));
  await fetch(`http://${env.FIREBASE_AUTH_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
  await auth.createUser({ email: 'meera@example.com', password: 'secret123', emailVerified: true, displayName: 'Meera Rao' });
  await auth.createUser({ email: 'asha@example.com', password: 'secret123', emailVerified: true, displayName: 'Asha' });
  step('test users created');

  browser = await chromium.launch();
  const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true };

  // ---------------------------------------------------------------- Sender
  const sender = await browser.newContext(phone);
  await sender.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
  const s = await sender.newPage();
  if (process.env.E2E_DEBUG) s.on('request', (req) => /identitytoolkit|firestore|securetoken/.test(req.url()) && console.log('    REQ', req.url().slice(0, 110)));
  await s.goto(BASE);
  await s.getByRole('button', { name: /Choosing for a friend\? Gift a mood/ }).click();
  await s.getByText('Sign in to your library').waitFor();
  await signIn(s, 'meera@example.com');
  // Resumes the composer after sign-in.
  await s.getByRole('heading', { name: "What's going on with your friend?" }).waitFor({ timeout: 20000 });
  step('sign-in resumes the composer');
  await s.getByText("Only you see this. It's never shown to your friend.").waitFor();
  await s.getByLabel("Your friend's situation").fill('My friend is going through a breakup, she loves Tamil novels');
  await s.getByLabel('Their first name (optional)').fill('Asha');
  await s.screenshot({ path: `${SHOTS}/1-situation.png`, fullPage: true });
  await s.getByRole('button', { name: /Find three books/ }).click();
  await s.getByRole('heading', { name: 'Pick the one that feels right' }).waitFor({ timeout: 40000 });
  const cards = s.getByRole('radio');
  if ((await cards.count()) !== 3) fail(`expected 3 suggestions, got ${await cards.count()}`);
  await s.getByText('We kept these gentle and comforting.').waitFor();
  await cards.nth(1).click();
  await s.screenshot({ path: `${SHOTS}/2-books.png`, fullPage: true });
  step('3 suggestions shown (comfort mode)');
  const pickedTitle = (await cards.nth(1).locator('p').first().textContent()).trim();
  await s.getByRole('button', { name: /Next: wrap it/ }).click();
  await s.getByRole('button', { name: 'a gentle lift' }).click();
  await s.getByRole('button', { name: /Suggest a note/ }).click();
  const draft = await s.locator('#gift-note').inputValue();
  if (!draft.includes('Asha') || /breakup/i.test(draft)) fail(`bad note draft: ${draft}`);
  step('note draft is warm and never mentions the situation');
  await s.getByPlaceholder('For the postmark').fill('Bengaluru');
  await s.screenshot({ path: `${SHOTS}/3-note.png`, fullPage: true });
  await s.getByRole('button', { name: 'Wrap the gift' }).click();
  await s.getByRole('heading', { name: 'Your gift is wrapped' }).waitFor({ timeout: 20000 });
  const giftUrl = await s.locator('#gift-link').inputValue();
  if (!/\/g\/[A-Za-z0-9_-]{22,}$/.test(giftUrl)) fail(`bad gift url ${giftUrl}`);
  const wa = s.getByRole('link', { name: /Send on WhatsApp/ });
  const href1 = await wa.getAttribute('href');
  if (!href1.startsWith('https://wa.me/?text=') || !decodeURIComponent(href1).endsWith(giftUrl)) fail(`bad wa link ${href1}`);
  await s.locator('#share-message').fill('Hi Asha, a little something for you.');
  const href2 = await wa.getAttribute('href');
  if (!decodeURIComponent(href2).startsWith('https://wa.me/?text=Hi Asha, a little something for you.')) fail('wa link did not update live');
  await s.getByRole('button', { name: 'Copy' }).click();
  await s.getByRole('button', { name: 'Copied' }).waitFor();
  await s.screenshot({ path: `${SHOTS}/4-share.png`, fullPage: true });
  step(`gift wrapped: ${giftUrl}`);

  // Link preview (what WhatsApp's crawler sees: no JS)
  const html = await (await fetch(giftUrl)).text();
  if (!html.includes('A book picked for you by Meera')) fail('og:title missing');
  if (html.includes(pickedTitle)) fail('preview leaks the book title');
  if (!html.includes('noindex')) fail('noindex missing');
  const og = await fetch(`${BASE}/api/og/gift/${giftUrl.split('/g/')[1]}`);
  const png = Buffer.from(await og.arrayBuffer());
  (await import('node:fs')).writeFileSync(`${SHOTS}/0-og-image.png`, png);
  if (og.headers.get('content-type') !== 'image/png' || png.length > 300 * 1024) fail(`og image bad (${png.length} bytes)`);
  step(`preview HTML + OG image ok (${Math.round(png.length / 1024)} KB)`);

  // ------------------------------------------------------------- Recipient
  const recipient = await browser.newContext(phone); // fresh "incognito" context
  const r = await recipient.newPage();
  await r.goto(giftUrl);
  await r.getByRole('heading', { name: 'Asha, a book is waiting for you' }).waitFor({ timeout: 20000 });
  await r.getByText('Wrapped for a gentle lift').waitFor();
  await r.getByText('BENGALURU ·', { exact: false }).waitFor();
  await r.screenshot({ path: `${SHOTS}/5-sealed.png`, fullPage: true });
  step('sealed envelope shown');
  await r.getByRole('button', { name: /Break the seal/ }).click();
  await r.waitForTimeout(800);
  await r.screenshot({ path: `${SHOTS}/6-unwrapping.png` });
  await r.getByText('Picked for you').waitFor({ timeout: 5000 });
  await r.getByRole('heading', { name: pickedTitle }).waitFor();
  await r.waitForTimeout(900);
  await r.screenshot({ path: `${SHOTS}/7-opened.png`, fullPage: true });
  step('unwrapped → opened view');
  await r.getByRole('button', { name: 'Send love' }).click();
  await r.getByText('Sent. Meera will see your thanks.').waitFor();
  await r.getByLabel('Add a short reply (optional)').fill('Thank you, Meera!');
  await r.getByRole('button', { name: 'Send reply' }).click();
  await r.getByText('Your reply is on its way.').waitFor();
  step('reaction + reply sent');
  await r.reload();
  await r.getByText('Picked for you').waitFor();
  step('revisit opens the card directly');
  await r.getByRole('button', { name: /Add to my shelf/ }).click();
  await r.waitForURL(`${BASE}/**`);
  await r.getByText('Create a free account to keep the book Meera gifted you.').waitFor({ timeout: 20000 });
  await r.getByRole('button', { name: 'Sign in' }).last().click();
  await signIn(r, 'asha@example.com');
  await r.getByText(/Gifted by Meera/).first().waitFor({ timeout: 20000 });
  await r.getByRole('button', { name: 'Library' }).first().click().catch(() => {});
  await r.getByText('Gifted by Meera').first().waitFor({ timeout: 10000 });
  await r.screenshot({ path: `${SHOTS}/8-shelf.png`, fullPage: true });
  step('book added to Want to read with "Gifted by Meera"');

  // ---------------------------------------------------------- Sender sees it
  await s.getByRole('button', { name: 'Gifts sent' }).click();
  await s.getByRole('heading', { name: 'Gifts sent' }).waitFor({ timeout: 10000 });
  await s.getByText('Opened').first().waitFor({ timeout: 10000 });
  await s.getByText('Asha sent love').first().waitFor();
  await s.getByText('“Thank you, Meera!”').waitFor();
  await s.screenshot({ path: `${SHOTS}/9-gifts-sent.png`, fullPage: true });
  step('sender sees Opened, the reaction and the reply');

  // ------------------------------------------------------ Reduced motion
  const calm = await browser.newContext({ ...phone, reducedMotion: 'reduce' });
  const c = await calm.newPage();
  await c.goto(giftUrl);
  await c.getByRole('button', { name: /Break the seal/ }).click();
  await c.getByText('Picked for you').waitFor({ timeout: 1000 });
  step('reduced motion goes straight to the opened view');

  // ------------------------------------------------------ Revoke → 404
  await s.once('dialog', (d) => d.accept());
  await s.getByRole('button', { name: 'Revoke' }).first().click();
  await s.getByText('Revoked').first().waitFor();
  const gone = await browser.newContext(phone);
  const g = await gone.newPage();
  await g.goto(giftUrl);
  await g.getByRole('heading', { name: "This gift isn't available anymore" }).waitFor({ timeout: 15000 });
  await g.screenshot({ path: `${SHOTS}/10-revoked.png`, fullPage: true });
  step('revoked gift shows the 404 page');

  console.log('\nE2E PASSED');
} catch (err) {
  console.error('\nE2E FAILED:', err.message.split('\n')[0]);
  for (const [i, ctx] of (browser?.contexts() ?? []).entries()) {
    for (const [j, page] of ctx.pages().entries()) {
      await page.screenshot({ path: `${SHOTS}/FAIL-${i}-${j}.png`, fullPage: true }).catch(() => {});
      console.error(`  page ${i}-${j}: ${page.url()}`);
    }
  }
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.kill();
  // Synchronous on Windows: an async taskkill can lose the race with process exit and orphan the dev server.
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
}
