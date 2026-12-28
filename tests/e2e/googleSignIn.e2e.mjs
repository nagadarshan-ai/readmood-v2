/**
 * Signing in with Google, in a real browser (app + Firebase emulators).
 *
 *   npm run test:e2e:google
 *
 * Google's script is replaced by a stand-in that hands over an ID token. It can't show
 * that the Google Cloud settings are right.
 *
 * 1. A new reader joins with Google's button, only after agreeing to the terms.
 * 2. The same reader signs in again with Google: same account, no password.
 * 3. That account has no ReadMood password, and the message says to use Google.
 * 4. A reader who joined with an email and password keeps their account when they use Google.
 * 5. One Tap is offered on the sign-in page only.
 * 6. Without Google's script the plain button is there, and a window that can't open is explained.
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const PORT = 3924;
const BASE = `http://localhost:${PORT}`;
const PROJECT = 'readmood-v2';
const SHOTS = 'tests/e2e/screenshots/google-sign-in';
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

/** Stand-in for https://accounts.google.com/gsi/client. The emulator accepts an unsigned JSON token. */
const gsi = (email) => `window.oneTaps = 0;
window.google = { accounts: { id: {
  initialize: (c) => { window.gsi = c; },
  renderButton: (el, o) => {
    const b = document.createElement('button');
    b.textContent = 'Google: Continue with Google';
    b.style.cssText = 'height:40px;border:1px solid #dadce0;background:#fff;width:' + o.width + 'px';
    b.onclick = () => gsi.callback({ credential: ${JSON.stringify(JSON.stringify({ sub: `google-${email}`, email, email_verified: true, name: 'Asha Rao' }))} });
    el.append(b);
  },
  prompt: () => { window.oneTaps++; },
  cancel: () => {},
} } };`;

const server = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'server.ts'], { env, stdio: 'ignore' });
let browser;
let page;
try {
  for (let i = 0; ; i++) {
    if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) break;
    if (i > 90) throw new Error('dev server did not start');
    await sleep(1000);
  }
  const auth = getAuth(initializeApp({ projectId: PROJECT }));
  const store = getFirestore();
  await fetch(`http://${env.FIREBASE_AUTH_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
  await fetch(`http://${env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });

  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const errors = [];
  /** A fresh browser on the sign-in page. `email` is its Google account; null blocks Google's script. */
  const open = async (email, viewport = { width: 1280, height: 900 }) => {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
    await context.route('https://accounts.google.com/gsi/client', (r) => (email ? r.fulfill({ contentType: 'text/javascript', body: gsi(email) }) : r.abort()));
    page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(BASE);
    await page.getByRole('button', { name: 'Sign in', exact: true }).filter({ visible: true }).first().click();
    await page.locator('#signin-email').waitFor();
    return page;
  };
  const google = () => page.getByRole('button', { name: 'Google: Continue with Google' });
  const plain = () => page.getByRole('button', { name: 'Continue with Google', exact: true });
  const signedInAs = async () => {
    for (let i = 0; i < 100; i++) {
      const uid = await page.evaluate(async () => (await import('/src/api/firebase.ts')).auth.currentUser?.uid);
      if (uid) return uid;
      await sleep(100);
    }
    throw new Error('not signed in after 10 seconds');
  };

  console.log('A new reader joins with Google');
  await open('asha@gmail.com');
  await page.getByRole('button', { name: 'Create reader account' }).click();
  await plain().click();
  same(await page.getByText('Please confirm the terms and your age to continue.').isVisible(), true, 'the terms come first');
  same(await google().count(), 0, 'Google’s button waits for the terms');
  await page.getByRole('checkbox').check();
  await google().click();
  await page.getByText('What do you like to read?').waitFor();
  const uid = await signedInAs();
  same((await auth.getUser(uid)).providerData.map((p) => p.providerId), ['google.com'], 'a Google account is made');

  console.log('The same reader comes back in another browser');
  await open('asha@gmail.com');
  await google().waitFor();
  same(await page.evaluate(() => window.oneTaps), 1, 'One Tap is offered once');
  await page.screenshot({ path: `${SHOTS}/sign-in-computer.png` });
  await google().click();
  same(await signedInAs(), uid, 'same account, no password');

  console.log('Trying a password on that account');
  await open('asha@gmail.com');
  await page.locator('#signin-email').fill('asha@gmail.com');
  await page.locator('#signin-password').fill('secret123');
  await page.locator('form button[type="submit"]').click();
  await page.getByText('If you joined with Google, use “Continue with Google”').waitFor();
  same(true, true, 'the message says to use Google');

  console.log('A reader who joined with a password uses Google');
  for (const [email, emailVerified] of [['ravi@gmail.com', true], ['mina@gmail.com', false]]) {
    const user = await auth.createUser({ email, password: 'secret123', emailVerified });
    await store.doc(`users/${user.uid}`).set({ uid: user.uid, createdAt: 'before', onboardingDone: true });
    await open(email);
    await google().click();
    same(await signedInAs(), user.uid, `same account (email ${emailVerified ? 'confirmed' : 'not confirmed'})`);
    same((await store.doc(`users/${user.uid}`).get()).data().createdAt, 'before', 'their profile is kept');
    console.log(`    ways to sign in now: ${(await auth.getUser(user.uid)).providerData.map((p) => p.providerId).join(', ')}`);
  }

  console.log('Phone, and no Google script');
  await open('asha@gmail.com', { width: 390, height: 844 });
  await google().waitFor();
  same(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scrolling on a phone');
  await page.screenshot({ path: `${SHOTS}/sign-in-phone.png` });
  await open(null);
  same(await plain().isEnabled(), true, 'the plain button is there without Google’s script');
  const explain = (code) => page.evaluate(async (c) => (await import('/src/api/index.ts')).formatAuthErrorMessage({ code: c, message: `Firebase: Error (${c}).` }), code);
  for (const code of ['auth/popup-blocked', 'auth/unauthorized-domain', 'auth/cancelled-popup-request']) {
    same((await explain(code)).includes('Firebase'), false, `${code} is explained in plain words`);
  }
  same(errors, [], 'no page errors');
  console.log('PASS');
} catch (err) {
  await page?.screenshot({ path: `${SHOTS}/failure.png` }).catch(() => {});
  console.error('FAIL', err);
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.kill();
}
