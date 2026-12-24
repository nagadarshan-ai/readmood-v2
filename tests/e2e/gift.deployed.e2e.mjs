/**
 * Gift a Mood E2E against a REAL deployment (preview or production), with real
 * Firebase Auth and the named Firestore database. Nothing is stubbed.
 *
 *   E2E_BASE_URL=https://readmode-xxxx.vercel.app \
 *   E2E_SERVICE_ACCOUNT_FILE=/path/outside/repo/key.json \
 *   VERCEL_OIDC_TOKEN=... \            # only for protected preview deployments
 *   node tests/e2e/gift.deployed.e2e.mjs
 *
 * For a protected preview, `vercel env run -- node tests/e2e/gift.deployed.e2e.mjs`
 * supplies VERCEL_OIDC_TOKEN. It is attached only to requests to E2E_BASE_URL,
 * never to Firebase or Google, and is never printed.
 *
 * Creates two throwaway users (sender A, other user B), runs the flow, and
 * deletes both users and every document they created, pass or fail.
 *
 * Flow: A signs in → Gift a mood → "Find three books" → 3 suggestions → pick →
 * note → wrap → share screen (link + wa.me button) → recipient in a fresh
 * context: sealed envelope → Break the seal → book + note → reaction → A's
 * "Gifts sent" shows Opened + the reaction → security checks → Revoke →
 * link shows the not-available page.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { cert, deleteApp, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const BASE = (process.env.E2E_BASE_URL || '').replace(/\/+$/, '');
if (!/^https:\/\//.test(BASE)) throw new Error('Set E2E_BASE_URL to the deployment, e.g. https://readmood-v2.vercel.app');
const keyFile = process.env.E2E_SERVICE_ACCOUNT_FILE;
if (!keyFile) throw new Error('Set E2E_SERVICE_ACCOUNT_FILE to the service-account key (keep it outside the repo).');
const sa = JSON.parse(readFileSync(keyFile, 'utf8'));
const DATABASE_ID = process.env.FIRESTORE_DATABASE_ID || '(default)';
const WEB_API_KEY = JSON.parse(readFileSync(new URL('../../firebase-applet-config.json', import.meta.url), 'utf8')).apiKey;
const PROTECTION = process.env.VERCEL_OIDC_TOKEN ? { 'x-vercel-trusted-oidc-idp-token': process.env.VERCEL_OIDC_TOKEN } : {};
const SHOTS = 'tests/e2e/screenshots/deployed';
mkdirSync(SHOTS, { recursive: true });

const SITUATION = 'My friend is going through a breakup, she loves Tamil novels';
const step = (msg) => console.log(`  • ${msg}`);
const fail = (msg) => {
  throw new Error(msg);
};

const app = initializeApp({ credential: cert(sa), projectId: sa.project_id }, `e2e-${Date.now()}`);
const adminAuth = getAuth(app);
const db = getFirestore(app, DATABASE_ID);

const run = randomBytes(4).toString('hex');
const password = randomBytes(18).toString('base64url');
const users = {
  a: { email: `e2e-gift-a-${run}@readmood.test`, displayName: 'Meera E2E' },
  b: { email: `e2e-gift-b-${run}@readmood.test`, displayName: 'Ravi E2E' },
};

/** fetch to the deployment, with the protection header only for that origin. */
const api = (path, init = {}) => fetch(`${BASE}${path}`, { ...init, headers: { ...PROTECTION, ...(init.headers || {}) } });

async function idTokenFor(email) {
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${WEB_API_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const body = await res.json();
  if (!body.idToken) fail(`could not sign in ${email}: ${body.error?.message}`);
  return body.idToken;
}

async function newContext(browser, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, ...opts });
  if (PROTECTION['x-vercel-trusted-oidc-idp-token']) {
    // Origin-scoped: the token must never reach Firebase / Google.
    await ctx.route(`${BASE}/**`, (route) => route.continue({ headers: { ...route.request().headers(), ...PROTECTION } }));
  }
  return ctx;
}

async function signIn(page, email) {
  await page.getByPlaceholder('reader@example.com').first().fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.locator('form button[type="submit"]').first().click();
}

async function cleanup() {
  for (const u of Object.values(users)) {
    if (!u.uid) continue;
    const gifts = await db.collection('gifts').where('senderUid', '==', u.uid).get();
    const drafts = await db.collection('giftDrafts').where('uid', '==', u.uid).get();
    await Promise.all([...gifts.docs, ...drafts.docs].map((d) => d.ref.delete()));
    await db.recursiveDelete(db.collection('users').doc(u.uid));
    await adminAuth.deleteUser(u.uid).catch(() => {});
  }
  step('cleanup: test users and their gifts, drafts and user data deleted');
}

let browser;
try {
  for (const u of Object.values(users)) {
    u.uid = (await adminAuth.createUser({ email: u.email, password, emailVerified: true, displayName: u.displayName })).uid;
  }
  step('throwaway users A and B created');

  const health = await (await api('/api/health')).json();
  if (!health.env?.FIREBASE_SERVICE_ACCOUNT || !health.firebaseAdminInitialized || !health.canVerifyTokens) {
    fail(`health not ready: ${JSON.stringify({ env: health.env, a: health.firebaseAdminInitialized, v: health.canVerifyTokens })}`);
  }
  step('health: service account set, admin initialised, can verify tokens');

  browser = await chromium.launch();

  // ---------------------------------------------------------------- Sender A
  const sender = await newContext(browser);
  const s = await sender.newPage();
  await s.goto(BASE);
  await s.getByRole('button', { name: /Choosing for a friend\? Gift a mood/ }).click();
  await s.getByText('Sign in to your library').waitFor({ timeout: 20000 });
  await signIn(s, users.a.email);
  await s.getByRole('heading', { name: "What's going on with your friend?" }).waitFor({ timeout: 30000 });
  step('A signed in; composer open');
  await s.getByLabel("Your friend's situation").fill(SITUATION);
  await s.getByLabel('Their first name (optional)').fill('Asha');
  await s.getByRole('button', { name: /Find three books/ }).click();
  await s.getByRole('heading', { name: 'Pick the one that feels right' }).waitFor({ timeout: 60000 });
  const cards = s.getByRole('radio');
  if ((await cards.count()) !== 3) fail(`expected 3 suggestions, got ${await cards.count()}`);
  await s.screenshot({ path: `${SHOTS}/1-books.png`, fullPage: true });
  step('"Find three books" returned 3 suggestions');
  await cards.nth(0).click();
  const pickedTitle = (await cards.nth(0).locator('p').first().textContent()).trim();
  await s.getByRole('button', { name: /Next: wrap it/ }).click();
  await s.getByRole('button', { name: 'a gentle lift' }).click();
  await s.locator('#gift-note').fill('Thinking of you, Asha. This one is for slow evenings.');
  await s.getByRole('button', { name: 'Wrap the gift' }).click();
  await s.getByRole('heading', { name: 'Your gift is wrapped' }).waitFor({ timeout: 30000 });
  const giftUrl = await s.locator('#gift-link').inputValue();
  if (!/\/g\/[A-Za-z0-9_-]{22,}$/.test(giftUrl)) fail(`bad gift url ${giftUrl}`);
  const giftId = giftUrl.split('/g/')[1];
  const wa = await s.getByRole('link', { name: /Send on WhatsApp/ }).getAttribute('href');
  if (!wa.startsWith('https://wa.me/?text=') || !decodeURIComponent(wa).includes(giftUrl)) fail(`bad WhatsApp link ${wa}`);
  await s.screenshot({ path: `${SHOTS}/2-share.png`, fullPage: true });
  step(`gift created; share link + WhatsApp button ok (${pickedTitle})`);

  // ------------------------------------------------------------- Recipient
  const recipient = await newContext(browser); // fresh, signed-out context ("private window")
  const r = await recipient.newPage();
  await r.goto(giftUrl);
  await r.getByRole('heading', { name: 'Asha, a book is waiting for you' }).waitFor({ timeout: 30000 });
  await r.screenshot({ path: `${SHOTS}/3-sealed.png`, fullPage: true });
  step('recipient: sealed envelope');
  await r.getByRole('button', { name: /Break the seal/ }).click();
  await r.getByText('Picked for you').waitFor({ timeout: 10000 });
  await r.getByRole('heading', { name: pickedTitle }).waitFor();
  await r.getByText('Thinking of you, Asha.', { exact: false }).first().waitFor();
  // Let the staggered entrance animation (g-rise) finish before clicking, as the emulator E2E does.
  await r.waitForTimeout(1200);
  await r.getByRole('button', { name: 'Send love' }).click();
  await r.getByText(/will see your thanks/).waitFor({ timeout: 15000 });
  await r.screenshot({ path: `${SHOTS}/4-opened.png`, fullPage: true });
  step('recipient: break the seal → book + note → reaction sent');

  // ------------------------------------------------------- A sees it
  await s.getByRole('button', { name: 'Gifts sent' }).click();
  await s.getByRole('heading', { name: 'Gifts sent' }).waitFor({ timeout: 15000 });
  await s.getByText('Opened').first().waitFor({ timeout: 15000 });
  await s.getByText('Asha sent love').first().waitFor();
  await s.screenshot({ path: `${SHOTS}/5-gifts-sent.png`, fullPage: true });
  step('A: "Gifts sent" shows Opened + the reaction');

  // ------------------------------------------------------- Security
  const tokenA = await idTokenFor(users.a.email);
  const tokenB = await idTokenFor(users.b.email);
  for (const [method, path] of [['GET', '/api/gifts'], ['POST', '/api/gifts/suggest'], ['POST', `/api/gifts/${giftId}/revoke`]]) {
    const res = await api(path, { method, headers: { 'Content-Type': 'application/json' }, body: method === 'POST' ? '{}' : undefined });
    if (res.status !== 401) fail(`${method} ${path} without a token: expected 401, got ${res.status}`);
  }
  step('no token → 401 (list, suggest, revoke)');
  const bad = await api('/api/gifts', { headers: { Authorization: 'Bearer not.a.token' } });
  if (bad.status !== 401) fail(`garbage token: expected 401, got ${bad.status}`);
  const bRevoke = await api(`/api/gifts/${giftId}/revoke`, { method: 'POST', headers: { Authorization: `Bearer ${tokenB}`, 'Content-Type': 'application/json' }, body: '{}' });
  if (bRevoke.status === 200) fail("B revoked A's gift");
  const stillThere = await api(`/api/gifts/${giftId}`);
  if (stillThere.status !== 200) fail(`gift unavailable after B's revoke attempt (${stillThere.status})`);
  step(`B cannot revoke A's gift (${bRevoke.status}); gift still available`);
  const raw = await stillThere.text();
  for (const secret of [users.a.uid, users.a.email, 'breakup', 'senderUid', 'situation']) {
    if (raw.includes(secret)) fail(`public gift payload leaks "${secret === users.a.uid ? 'sender uid' : secret}"`);
  }
  step('public payload has no senderUid, email or situation text');
  const listB = await (await api('/api/gifts', { headers: { Authorization: `Bearer ${tokenB}` } })).json();
  if ((listB.gifts || []).some((g) => g.giftId === giftId)) fail("B's gift list includes A's gift");
  const listA = await (await api('/api/gifts', { headers: { Authorization: `Bearer ${tokenA}` } })).json();
  if (!(listA.gifts || []).some((g) => g.giftId === giftId)) fail("A's gift list is missing the gift");
  step("gift lists are per sender (A sees it, B doesn't)");

  // ------------------------------------------------------- Revoke
  s.once('dialog', (d) => d.accept());
  await s.getByRole('button', { name: 'Revoke' }).first().click();
  await s.getByText('Revoked').first().waitFor({ timeout: 15000 });
  const gone = await newContext(browser);
  const g = await gone.newPage();
  await g.goto(giftUrl);
  await g.getByRole('heading', { name: "This gift isn't available anymore" }).waitFor({ timeout: 20000 });
  await g.screenshot({ path: `${SHOTS}/6-revoked.png`, fullPage: true });
  step('A revoked it; the link shows the not-available page');

  console.log('\nDEPLOYED E2E PASSED');
} catch (err) {
  console.error('\nDEPLOYED E2E FAILED:', String(err.message).split('\n')[0]);
  for (const [i, ctx] of (browser?.contexts() ?? []).entries()) {
    for (const [j, page] of ctx.pages().entries()) {
      await page.screenshot({ path: `${SHOTS}/FAIL-${i}-${j}.png`, fullPage: true }).catch(() => {});
      console.error(`  page ${i}-${j}: ${page.url()}`);
    }
  }
  process.exitCode = 1;
} finally {
  await browser?.close();
  await cleanup().catch((e) => console.error('cleanup failed:', e.message));
  await deleteApp(app);
}
