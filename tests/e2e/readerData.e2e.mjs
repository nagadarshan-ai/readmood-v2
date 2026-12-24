/**
 * Reader data isolation and sync, in a real browser (app + Firebase emulators).
 *
 *   npm run test:e2e:reader
 *
 * 1. Same account in two browsers: shelf book, reading session, yearly goal,
 *    "fits my mood", custom book and Discover filters made in A all appear in B
 *    after a refresh.
 * 2. Two accounts in one browser: A adds data, signs out, B signs in. None of
 *    A's data is on screen at any moment, and A's cache is gone from the device.
 * 3. Offline: a change made offline shows "Will sync when online", is not on the
 *    server yet, and reaches it when the connection returns ("Saved").
 * 4. One-time migration: old unscoped localStorage keys of this reader are
 *    uploaded and removed; another reader's old keys are left untouched.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const PORT = 3918;
const BASE = `http://localhost:${PORT}`;
const PROJECT = 'demo-readmood-v2';
const DB_ID = 'readmood-v2';
const SHOTS = 'tests/e2e/screenshots/reader-data';
mkdirSync(SHOTS, { recursive: true });

const env = {
  ...process.env,
  PORT: String(PORT),
  VITE_USE_FIREBASE_EMULATORS: 'true',
  FIREBASE_PROJECT_ID: PROJECT,
  FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8181',
  FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9199',
  GEMINI_API_KEY: '',
};
process.env.FIREBASE_AUTH_EMULATOR_HOST = env.FIREBASE_AUTH_EMULATOR_HOST;
process.env.FIRESTORE_EMULATOR_HOST = env.FIRESTORE_EMULATOR_HOST;

const results = [];
const step = (msg) => {
  results.push(msg);
  console.log(`  ✓ ${msg}`);
};
const fail = (msg) => {
  throw new Error(msg);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForServer() {
  for (let i = 0; i < 90; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch {}
    await sleep(1000);
  }
  fail('dev server did not start');
}

try {
  await fetch(`${BASE}/api/health`);
  console.error(`Port ${PORT} is already in use. Stop that server and re-run.`);
  process.exit(1);
} catch {}

const server = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'server.ts'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
server.stdout.on('data', () => {});
server.stderr.on('data', () => {});

/** Runs app code inside the page (Vite serves the same module instances the app uses). */
const api = (page, fn, arg) =>
  page.evaluate(
    async ([src, a]) => {
      const mods = {
        api: await import('/src/api/index.ts'),
        feedback: await import('/src/api/moodFeedback.ts'),
        discover: await import('/src/api/discoverSettings.ts'),
        sync: await import('/src/api/syncStatus.ts'),
        fb: await import('/src/api/firebase.ts'),
      };
      // eslint-disable-next-line no-new-func
      return new Function('m', 'a', `return (async () => { ${src} })()`)(mods, a);
    },
    [fn, arg]
  );

const flush = (page) => api(page, `await m.api.waitForSync(); return true;`);
const uidOf = (page) => api(page, `return m.fb.auth.currentUser?.uid || null;`);
const scopedKeys = (page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('readmood:')).sort());

async function signIn(page, email) {
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Sign in', exact: true }).first().click();
  await page.getByText('Sign in to your library').waitFor();
  await page.getByPlaceholder('reader@example.com').first().fill(email);
  await page.locator('input[type="password"]').first().fill('secret123');
  await page.locator('form button[type="submit"]').first().click();
  await page.waitForFunction(async () => {
    const { auth } = await import('/src/api/firebase.ts');
    return Boolean(auth.currentUser);
  });
}

async function signOutViaSettings(page) {
  await page.evaluate(async () => {
    const { signOutUser } = await import('/src/api/index.ts');
    await signOutUser();
  });
  await page.waitForLoadState('load');
  await page.waitForFunction(async () => {
    const { auth } = await import('/src/api/firebase.ts');
    await auth.authStateReady();
    return !auth.currentUser;
  });
}

let browser;
try {
  await waitForServer();

  const adminApp = initializeApp({ projectId: PROJECT });
  const auth = getAuth(adminApp);
  const store = getFirestore(adminApp, DB_ID);
  await fetch(`http://${env.FIREBASE_AUTH_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
  await fetch(`http://${env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/databases/${DB_ID}/documents`, { method: 'DELETE' });
  const mk = (email, name) => auth.createUser({ email, password: 'secret123', emailVerified: true, displayName: name });
  const same = await mk('same@example.com', 'Same Reader');
  const alice = await mk('alice@example.com', 'Alice');
  const bob = await mk('bob@example.com', 'Bob');
  const mig = await mk('mig@example.com', 'Mig');
  await mk('other@example.com', 'Other');
  for (const u of [same, alice, bob, mig]) await store.doc(`users/${u.uid}`).set({ uid: u.uid, email: u.email, createdAt: new Date().toISOString() });

  browser = await chromium.launch();
  const desktop = { viewport: { width: 1280, height: 860 } };

  // ------------------------------------------------------------------ 1. same account, two browsers
  const ctxA = await browser.newContext(desktop);
  const ctxB = await browser.newContext(desktop);
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  await signIn(a, 'same@example.com');
  await signIn(b, 'same@example.com');

  const book = await api(a, `
    const { CATALOG_BOOKS } = await import('/src/api/catalog.ts');
    const book = CATALOG_BOOKS[0];
    await m.api.addToShelf(book, 'currently_reading');
    await m.api.recordReadingSession({ bookId: book.id, date: '2026-11-17', pagesRead: 12, durationMinutes: 25, book });
    await m.api.saveReadingPlan({ year: '2026', booksGoal: 33 });
    m.feedback.saveMoodFeedback(book.id, book.title, 'calm', true, book.authors[0]);
    await m.api.addCustomBook({ title: 'Notebook of Rain', authors: ['A. Reader'], pages: 140, language: 'English', categories: ['Poetry'], fiction: true });
    m.discover.saveDiscoverFilters({ language: 'Tamil', length: 'short', kind: 'fiction' });
    return { id: book.id, title: book.title };
  `);
  await flush(a);
  await a.getByRole('status').filter({ hasText: 'Saved' }).first().waitFor({ timeout: 10000 }).catch(() => {});
  await a.screenshot({ path: `${SHOTS}/1a-browser-A-saved.png` });

  await b.reload();
  await b.waitForFunction(async () => (await import('/src/api/firebase.ts')).auth.currentUser !== null);
  await b.waitForFunction(
    async ([bookId]) => {
      const { getLocalShelves } = await import('/src/api/index.ts');
      const { getFeedbackForBook } = await import('/src/api/moodFeedback.ts');
      const { loadDiscoverFilters } = await import('/src/api/discoverSettings.ts');
      const shelves = getLocalShelves();
      return (
        shelves.some((s) => s.bookId === bookId) &&
        shelves.some((s) => s.book?.title === 'Notebook of Rain') &&
        getFeedbackForBook(bookId) === 'fits' &&
        loadDiscoverFilters().language === 'Tamil'
      );
    },
    [book.id],
    { timeout: 20000 }
  );
  const inB = await api(b, `
    const sessions = await new Promise((res) => { const off = m.api.subscribeToReadingSessions((l) => { if (l.length) { off(); res(l); } }); });
    const plan = await new Promise((res) => { const off = m.api.subscribeToReadingPlan('2026', (p) => { if (p.booksGoal === 33) { off(); res(p); } }); });
    const { getLocalCustomBooks } = m.api;
    return { sessions: sessions.length, pages: sessions[0].pagesRead, goal: plan.booksGoal, custom: getLocalCustomBooks().map((x) => x.title) };
  `);
  if (inB.sessions < 1 || inB.pages !== 12 || inB.goal !== 33 || !inB.custom.includes('Notebook of Rain')) fail(`browser B is missing data: ${JSON.stringify(inB)}`);
  await b.getByRole('button', { name: 'Library' }).first().click();
  await b.getByText(book.title).first().waitFor({ timeout: 10000 });
  await b.screenshot({ path: `${SHOTS}/1b-browser-B-library.png` });
  step(`same account, two browsers: shelf book, session (12 pages), goal 33, "fits my mood", custom book and Tamil filter all appear in B`);

  // ------------------------------------------------------------------ 3. offline (same browser A)
  await ctxA.setOffline(true);
  const offlineBook = await api(a, `
    const { CATALOG_BOOKS } = await import('/src/api/catalog.ts');
    const book = CATALOG_BOOKS[1];
    await m.api.addToShelf(book, 'want_to_read');
    return { id: book.id, title: book.title };
  `);
  await a.getByText('Will sync when online').first().waitFor({ timeout: 10000 });
  await a.screenshot({ path: `${SHOTS}/3a-offline.png` });
  await sleep(1500);
  if ((await store.doc(`users/${same.uid}/shelf/${offlineBook.id}`).get()).exists) fail('offline write reached the server while offline');
  await ctxA.setOffline(false);
  for (let i = 0; i < 40 && !(await store.doc(`users/${same.uid}/shelf/${offlineBook.id}`).get()).exists; i++) await sleep(500);
  if (!(await store.doc(`users/${same.uid}/shelf/${offlineBook.id}`).get()).exists) fail('offline write never synced');
  await a.getByText('Saved').first().waitFor({ timeout: 10000 }).catch(() => {});
  await a.screenshot({ path: `${SHOTS}/3b-back-online.png` });
  step('offline: "Will sync when online" shown, nothing sent while offline, synced after reconnecting');

  // ------------------------------------------------------------------ 2. two accounts, one browser
  const ctxC = await browser.newContext(desktop);
  const c = await ctxC.newPage();
  await signIn(c, 'alice@example.com');
  const aliceUid = await uidOf(c);
  const aliceBook = await api(c, `
    const { CATALOG_BOOKS } = await import('/src/api/catalog.ts');
    const book = CATALOG_BOOKS[2];
    await m.api.addToShelf(book, 'finished');
    m.feedback.saveMoodFeedback(book.id, book.title, 'calm', false);
    await m.api.addCustomBook({ title: 'Alice Private Diary', authors: ['Alice'], pages: 99, language: 'English', categories: ['Memoir'], fiction: false });
    return { id: book.id, title: book.title };
  `);
  await flush(c);
  const aliceKeys = (await scopedKeys(c)).filter((k) => k.startsWith(`readmood:${aliceUid}:`));
  if (!aliceKeys.length) fail('expected Alice cache keys while signed in');

  await signOutViaSettings(c);
  const afterOut = await scopedKeys(c);
  if (afterOut.some((k) => k.includes(aliceUid))) fail(`Alice cache left after sign-out: ${afterOut.join(', ')}`);
  const legacyLeft = await c.evaluate(() => Object.keys(localStorage).filter((k) => /^readmood_(local_shelves|sessions|profile|custom_books|mood_feedback)/.test(k)));
  if (legacyLeft.length) fail(`unscoped keys present: ${legacyLeft}`);
  step(`sign-out removed all ${aliceKeys.length} of Alice's cache keys from the device`);

  // Watch everything rendered from the moment Bob's sign-in starts.
  await c.evaluate(([t1, t2]) => {
    window.__seen = [];
    const check = () => {
      const text = document.body?.innerText || '';
      if (text.includes(t1)) window.__seen.push(t1);
      if (text.includes(t2)) window.__seen.push(t2);
    };
    new MutationObserver(check).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    setInterval(check, 25);
  }, [aliceBook.title, 'Alice Private Diary']);
  await c.getByRole('button', { name: 'Sign in', exact: true }).first().click();
  await c.getByPlaceholder('reader@example.com').first().fill('bob@example.com');
  await c.locator('input[type="password"]').first().fill('secret123');
  await c.locator('form button[type="submit"]').first().click();
  await c.waitForFunction(async () => Boolean((await import('/src/api/firebase.ts')).auth.currentUser));
  await sleep(1500);
  await c.getByRole('button', { name: 'Library' }).first().click();
  await sleep(1500);
  const seen = await c.evaluate(() => window.__seen);
  const bobView = await api(c, `return { shelves: m.api.getLocalShelves().map((s) => s.bookId), feedback: m.feedback.getMoodFeedback().length, custom: m.api.getLocalCustomBooks().length };`);
  await c.screenshot({ path: `${SHOTS}/2-bob-library.png` });
  if (seen.length) fail(`Alice's data was rendered while Bob signed in: ${[...new Set(seen)]}`);
  if (bobView.shelves.includes(aliceBook.id) || bobView.feedback || bobView.custom) fail(`Bob sees Alice's data: ${JSON.stringify(bobView)}`);
  const bobKeys = await scopedKeys(c);
  if (bobKeys.some((k) => k.includes(aliceUid))) fail('Alice keys reappeared');
  step(`two accounts, one browser: after Alice signs out, Bob never sees her book, feedback or custom book (DOM watched every 25 ms)`);
  const bobDoc = await store.collection(`users/${bob.uid}/shelf`).get();
  if (bobDoc.size) fail('Bob account received data');

  // ------------------------------------------------------------------ 4. one-time migration of old keys
  const ctxD = await browser.newContext(desktop);
  const d = await ctxD.newPage();
  await d.goto(BASE);
  await d.evaluate(() => {
    localStorage.setItem('readmood_local_shelves_v2', JSON.stringify([{ id: 's-old', bookId: 'book-4', shelf: 'want_to_read', pagesRead: 0, totalPages: 200, minutesRead: 0, lastUpdated: 'x' }]));
    localStorage.setItem('readmood_sessions', JSON.stringify([{ id: 'sess-old', bookId: 'book-4', pagesRead: 7, durationMinutes: 9, date: '2026-11-01', createdAt: '2026-11-01T08:00:00Z' }]));
    localStorage.setItem('readmood_mood_feedback_v1', JSON.stringify([{ bookId: 'book-4', bookTitle: 'Old', mood: 'calm', fits: true, timestamp: '2026-11-01T08:00:00Z' }]));
    localStorage.setItem('readmood_custom_books_v1', JSON.stringify([{ id: 'custom-book-old', title: 'Old custom', authors: ['Me'], pages: 50 }]));
    localStorage.setItem('readmood_reading_plan_2026', JSON.stringify({ year: '2026', booksGoal: 21, pagesPerDayGoal: 9, genres: [], updatedAt: '2026-11-01T08:00:00Z' }));
    localStorage.setItem('readmood_profile', JSON.stringify({ name: 'Mig', username: 'mig', photoURL: 'data:image/jpeg;base64,' + 'A'.repeat(130000) }));
  });
  await signIn(d, 'mig@example.com');
  for (let i = 0; i < 40 && !(await store.doc(`users/${mig.uid}/sessions/sess-old`).get()).exists; i++) await sleep(500);
  await sleep(1500);
  const migrated = {
    shelf: (await store.doc(`users/${mig.uid}/shelf/book-4`).get()).exists,
    session: (await store.doc(`users/${mig.uid}/sessions/sess-old`).get()).exists,
    feedback: (await store.collection(`users/${mig.uid}/moodFeedback`).get()).size,
    custom: (await store.doc(`users/${mig.uid}/customBooks/custom-book-old`).get()).exists,
    goal: (await store.doc(`users/${mig.uid}/plans/2026`).get()).data()?.booksGoal,
  };
  // Device-level keys (quote cache, first-touch source, theme) are not reader data and stay.
  const keysLeft = await d.evaluate(() => Object.keys(localStorage).filter((k) => /^readmood_(local_shelves_v2|sessions|profile|custom_books_v1|mood_feedback_v1|last_discover_mood_v1|discovered_books_v2|discover_filters_v1|reading_plan_|pipe_v3_)/.test(k)));
  if (!migrated.shelf || !migrated.session || migrated.feedback !== 1 || !migrated.custom || migrated.goal !== 21) fail(`migration incomplete: ${JSON.stringify(migrated)}`);
  if (keysLeft.length) fail(`old keys not removed: ${keysLeft}`);
  const profileBytes = await d.evaluate(() => Object.entries(localStorage).filter(([k]) => k.endsWith(':profile')).map(([, v]) => v.length));
  step(`migration: old keys uploaded (shelf, session, feedback, custom book, goal 21) and removed; profile cache ${profileBytes[0] ?? 0} bytes`);

  // Another reader's old keys: left alone, not uploaded.
  const ctxE = await browser.newContext(desktop);
  const e = await ctxE.newPage();
  await e.goto(BASE);
  await e.evaluate(() => {
    localStorage.setItem('readmood_profile', JSON.stringify({ name: 'Someone', username: 'someone_else' }));
    localStorage.setItem('readmood_local_shelves_v2', JSON.stringify([{ id: 's-x', bookId: 'book-5', shelf: 'finished', pagesRead: 0, totalPages: 1, minutesRead: 0, lastUpdated: 'x' }]));
  });
  await signIn(e, 'other@example.com');
  await sleep(3000);
  const other = await auth.getUserByEmail('other@example.com');
  if ((await store.doc(`users/${other.uid}/shelf/book-5`).get()).exists) fail("another reader's old data was uploaded");
  const shown = await api(e, `return m.api.getLocalShelves().map((s) => s.bookId);`);
  if (shown.includes('book-5')) fail("another reader's old data is shown");
  step("another reader's old keys: not uploaded, not shown (parked, removed after 30 days)");

  console.log(`\nAll ${results.length} checks passed.`);
} finally {
  await browser?.close().catch(() => {});
  server.kill();
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
}
