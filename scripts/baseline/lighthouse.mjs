/**
 * Lighthouse (mobile + desktop) for the main URLs, signed in as the seeded
 * owner, plus in-app timings for Library and Insights (which have no URL of
 * their own: the app switches pages in state, so /library and /insights load
 * the Discover page).
 *
 *   BASE=http://localhost:3917 LIGHTHOUSE_BIN=<path to lighthouse cli> OUT=<dir> node scripts/baseline/lighthouse.mjs
 *
 * Playwright signs in once on a temporary Chromium profile; Lighthouse then
 * launches Playwright's Chromium on that profile with --disable-storage-reset,
 * so the pages are measured signed in.
 *
 * Needs a local server on the Firebase emulators with a build made with
 * VITE_USE_FIREBASE_EMULATORS=true, and owner@example.com / secret123 in the
 * Auth emulator (role owner). Reports the median of RUNS runs per URL.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:3917';
const AUTH = process.env.AUTH_EMULATOR || '127.0.0.1:9199';
const OUT = process.env.OUT || join(tmpdir(), 'readmood-lighthouse');
const RUNS = Number(process.env.RUNS || 3);
const LH = process.env.LIGHTHOUSE_BIN || 'npx -y lighthouse@12.6.1';
mkdirSync(OUT, { recursive: true });

async function idToken(email) {
  const r = await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'secret123', returnSecureToken: true }),
  });
  return (await r.json()).idToken;
}

/** A fresh test gift so /g/<id> renders a real gift. */
async function testGift() {
  const token = await idToken('owner@example.com');
  const h = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
  const s = await (await fetch(`${BASE}/api/gifts/suggest`, { method: 'POST', headers: h, body: JSON.stringify({ situation: 'Needs a calm weekend', recipientName: 'Asha' }) })).json();
  const g = await (await fetch(`${BASE}/api/gifts`, { method: 'POST', headers: h, body: JSON.stringify({ draftId: s.draftId, bookIndex: 0, moodTag: 'calm', note: 'For you', recipientName: 'Asha' }) })).json();
  if (!g.giftId) throw new Error(`gift not created: ${JSON.stringify(g)}`);
  return g.giftId;
}

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

const giftId = await testGift();
const URLS = ['/', '/library', '/insights', '/admin', `/g/${giftId}`];

const profile = mkdtempSync(join(tmpdir(), 'rm-lh-profile-'));
const ctx = await chromium.launchPersistentContext(profile, { headless: true });
const page = ctx.pages()[0] || (await ctx.newPage());

// Sign in once; Firebase keeps the session in this profile's IndexedDB.
await page.goto(BASE);
await page.getByRole('button', { name: /^Sign in$/ }).first().click();
await page.getByPlaceholder('reader@example.com').first().fill('owner@example.com');
await page.locator('input[type="password"]').first().fill('secret123');
await page.locator('form button[type="submit"]').first().click();
await page.waitForTimeout(3000);

// In-app navigation timings (median of RUNS) for screens without their own URL:
// click in the nav → the screen's heading is visible. (Firestore keeps a live
// connection open, so "network idle" never happens.)
const inApp = {};
for (const [name, label, ready] of [
  ['Library', /^Library$/, /Currently Reading/],
  ['Insights', /^Insights$/, /Reading Insights/],
]) {
  const ms = [];
  for (let i = 0; i < RUNS; i++) {
    await page.goto(BASE);
    const nav = page.getByRole('button', { name: label }).first();
    await nav.waitFor({ timeout: 30000 });
    await page.waitForTimeout(1500);
    const t = Date.now();
    await nav.click();
    await page.getByText(ready).first().waitFor({ timeout: 30000 });
    ms.push(Date.now() - t);
  }
  inApp[name] = { medianMs: median(ms), runsMs: ms };
  await page.screenshot({ path: join(OUT, `inapp-${name.toLowerCase()}.png`) });
}
await ctx.close(); // Lighthouse launches its own Chromium on the same signed-in profile.

const results = [];
for (const url of URLS) {
  for (const formFactor of ['mobile', 'desktop']) {
    const runs = [];
    for (let i = 0; i < RUNS; i++) {
      const file = join(OUT, `${url.replace(/[^a-z0-9]+/gi, '_') || 'root'}-${formFactor}-${i}.json`);
      const args = [
        `"${BASE}${url}"`,
        `--chrome-flags="--headless=new --user-data-dir=${profile}"`,
        '--disable-storage-reset',
        '--only-categories=performance,accessibility,best-practices,seo',
        '--output=json',
        `--output-path="${file}"`,
        '--quiet',
        ...(formFactor === 'desktop' ? ['--preset=desktop'] : []),
      ];
      const r = spawnSync(`${LH} ${args.join(' ')}`, { shell: true, stdio: 'inherit', env: { ...process.env, CHROME_PATH: chromium.executablePath() } });
      if (r.status !== 0) throw new Error(`lighthouse failed for ${url} ${formFactor}`);
      const lhr = JSON.parse(readFileSync(file, 'utf8'));
      const a = lhr.audits;
      runs.push({
        performance: Math.round(lhr.categories.performance.score * 100),
        accessibility: Math.round(lhr.categories.accessibility.score * 100),
        bestPractices: Math.round(lhr.categories['best-practices'].score * 100),
        seo: Math.round(lhr.categories.seo.score * 100),
        fcp: a['first-contentful-paint'].numericValue,
        lcp: a['largest-contentful-paint'].numericValue,
        tbt: a['total-blocking-time'].numericValue,
        cls: a['cumulative-layout-shift'].numericValue,
        si: a['speed-index'].numericValue,
        bytes: a['total-byte-weight'].numericValue,
        finalUrl: lhr.finalDisplayedUrl,
      });
    }
    const pick = (k) => median(runs.map((r) => r[k]));
    const row = { url, formFactor, runs: runs.length, ...Object.fromEntries(['performance', 'accessibility', 'bestPractices', 'seo', 'fcp', 'lcp', 'tbt', 'cls', 'si', 'bytes'].map((k) => [k, pick(k)])) };
    results.push(row);
    console.error(`${url.padEnd(34)} ${formFactor.padEnd(8)} perf ${row.performance} a11y ${row.accessibility} bp ${row.bestPractices} seo ${row.seo} LCP ${Math.round(row.lcp)}ms TBT ${Math.round(row.tbt)}ms CLS ${row.cls.toFixed(3)}`);
  }
}
writeFileSync(join(OUT, 'summary.json'), JSON.stringify({ base: BASE, giftId, inApp, results }, null, 2));
console.log(JSON.stringify({ base: BASE, giftId, inApp, results }, null, 2));
