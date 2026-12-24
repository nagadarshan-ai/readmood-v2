# Baseline (before the clean-up)

Measured on **2026-11-16** at commit **`bab680a`** (`develop`, after PR #31).
No app code was changed to take these numbers. Re-measure with the same scripts
after each refactor step and compare (see "How to re-measure").

## Where and how this was measured

All numbers come from a **local production build** (`vite build` + `NODE_ENV=production tsx server.ts`)
on a Windows laptop, against the **Firebase emulators** with seeded data
(`npm run seed:analytics`: 450 fake readers, 30 days). Nothing touched production.

Read them with these caveats:

| Caveat | Effect |
|---|---|
| The local Express server sends files **uncompressed**; Vercel sends gzip/brotli | Mobile Lighthouse (slow-4G simulation) looks much worse than production. Lighthouse estimates 822 KB saved by compression on `/`. Compare **local to local** only |
| No `GEMINI_API_KEY` or `GOOGLE_BOOKS_API_KEY` locally, and anonymous Google Books calls returned **429** | Recommendation timings measure the **fallback path** (built-in mood lists → Open Library). Production uses Gemini + Google Books |
| Emulators run on the same machine | Firestore-backed routes are faster than with real Firestore over the network |
| `/library` and `/insights` are not real URLs | Both load the Discover page (pages switch in app state). In-app timings for the real screens are listed separately |

## 1. Lighthouse

Lighthouse 12.6.1, Playwright Chromium, signed in as the seeded owner, **median of 3 runs**.
Mobile = default Lighthouse mobile (Moto G Power, simulated slow 4G, 4× CPU). Desktop = `--preset=desktop`.

| URL | Device | Perf | A11y | Best pr. | SEO | FCP | LCP | TBT | CLS | Speed Index | Page weight |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `/` | mobile | 62 | 96 | 100 | 92 | 5.2 s | 11.4 s | 71 ms | 0.010 | 5.2 s | 1450 KB |
| `/` | desktop | 85 | 96 | 100 | 92 | 1.2 s | 1.8 s | 0 ms | 0.148 | 1.2 s | 1365 KB |
| `/library` | mobile | 56 | 96 | 100 | 92 | 5.6 s | 11.3 s | 166 ms | 0.009 | 6.0 s | 1450 KB |
| `/library` | desktop | 87 | 96 | 100 | 92 | 1.3 s | 1.8 s | 0 ms | 0.057 | 1.4 s | 1365 KB |
| `/insights` | mobile | 60 | 96 | 100 | 92 | 6.0 s | 11.3 s | 87 ms | 0.009 | 6.0 s | 1450 KB |
| `/insights` | desktop | 88 | 96 | 100 | 92 | 1.3 s | 1.8 s | 0 ms | 0.057 | 1.3 s | 1365 KB |
| `/admin` | mobile | 63 | 100 | 100 | 58 | 4.9 s | 8.4 s | 66 ms | 0.000 | 4.9 s | 1121 KB |
| `/admin` | desktop | 94 | 100 | 100 | 58 | 1.1 s | 1.3 s | 0 ms | 0.000 | 1.1 s | 988 KB |
| `/g/<test gift>` | mobile | 67 | 96 | 100 | 58 | 4.8 s | 5.5 s | 0 ms | 0.015 | 4.8 s | 612 KB |
| `/g/<test gift>` | desktop | 90 | 96 | 100 | 58 | 1.0 s | 1.8 s | 0 ms | 0.001 | 1.3 s | 612 KB |

**In-app navigation** (signed in, click in the sidebar → screen heading visible, median of 3):

| Screen | Median | Runs |
|---|---:|---|
| Library | 61 ms | 64, 55, 61 ms |
| Insights | 62 ms | 84, 61, 62 ms |

**What Lighthouse flagged** (same on every run):

- **Unused JavaScript on first load: ~787 KB**, mostly the Firebase chunk (~480 KB unused on `/`), then `App` (~196 KB) and `index` (~112 KB).
- **No text compression locally** (~822 KB). Not an issue on Vercel.
- **Render-blocking resources:** ~160 ms (Google Fonts CSS).
- **Desktop CLS on `/` is 0.148** ("needs improvement" above 0.1). Other pages are at or below 0.06.
- **Accessibility:** quote-carousel dots are 6 px touch targets (`/`, `/library`, `/insights`). The italic "Mood" in the logo (#D9593D on #F4EFE6) has contrast 3.36:1 (needs 4.5:1) on `/g/<id>`.
- **SEO:** there is no `/robots.txt`, so the SPA catch-all serves `index.html` and Lighthouse reports "robots.txt is not valid" on every page. `/admin` and `/g/<id>` are `noindex` on purpose (hence SEO 58).

## 2. Production bundle

`npm run build` (Vite 8 / Rolldown). Sizes from `node scripts/baseline/bundle-sizes.mjs` (gzip level 9, brotli quality 11).
Vite warns that one chunk is larger than 500 KB (`firebase`).

| File | Raw (KB) | Gzip (KB) | Brotli (KB) |
|---|---:|---:|---:|
| `assets/firebase-DL9TOTPJ.js` | 541.6 | 160.5 | 137.4 |
| `assets/App-DCjdvWZT.js` | 275.6 | 67.1 | 54.2 |
| `assets/index-DIGYeoqq.js` | 218.9 | 67.9 | 58.5 |
| `assets/index-B0nvnwXQ.css` | 67.2 | 11.3 | 9.2 |
| `assets/AdminDashboard-CrAQ5rAz.js` | 35.8 | 11.3 | 10.0 |
| `assets/index.esm-BNPE32ma.js` | 31.5 | 10.3 | 9.3 |
| `assets/GiftComposer-CXo2py9p.js` | 17.0 | 5.4 | 4.8 |
| `assets/index.esm-Zs9-Qswq.js` | 16.0 | 5.4 | 4.8 |
| `assets/AdminGate-q54pAs7_.css` | 15.6 | 3.8 | 3.4 |
| `assets/AuthActionPage-CiPh_T-x.js` | 14.3 | 4.9 | 4.3 |
| `assets/RecipientApp-C_wYncLW.js` | 13.0 | 4.3 | 3.8 |
| `assets/AdminGate-BaX-Z8y1.js` | 6.3 | 2.7 | 2.4 |
| `assets/GiftsSentPage-md0-w0_R.js` | 6.2 | 2.4 | 2.2 |
| `assets/giftsPublic-BEqXBRwA.js` | 6.0 | 2.8 | 2.5 |
| `assets/Envelope-D3jD9Mqd.css` | 4.8 | 1.7 | 1.5 |
| `assets/Envelope-DftW9N8n.js` | 4.7 | 2.1 | 1.9 |
| `index.html` | 2.3 | 0.7 | 0.6 |
| `assets/gifts-DGnJ9dpI.js` | 1.9 | 0.9 | 0.8 |
| `assets/createLucideIcon-Dfv0EtcP.js` | 1.2 | 0.7 | 0.6 |
| `assets/mfa-CDcnEksH.js` | 1.0 | 0.5 | 0.5 |
| `assets/Logo-DWOy-62x.js` | 0.9 | 0.6 | 0.5 |
| `assets/shield-check-DsTAG0Wr.js` | 0.9 | 0.5 | 0.4 |
| `assets/index.esm--qSS2__u.js` | 0.8 | 0.4 | 0.3 |
| `assets/refresh-cw-Cmx_JO73.js` | 0.6 | 0.3 | 0.3 |
| `assets/firebase-applet-config-C3BDtIAy.js` | 0.5 | 0.4 | 0.3 |
| `assets/message-circle-DXB_CMZ-.js` | 0.4 | 0.3 | 0.3 |
| `assets/heart-B33EuulD.js` | 0.3 | 0.2 | 0.2 |
| `assets/search-DtoC11e8.js` | 0.2 | 0.2 | 0.1 |
| `assets/check-BVYsu6yF.js` | 0.1 | 0.1 | 0.1 |
| **All JS (25 files)** | 1195.5 | 352.1 | 300.4 |
| **All CSS (3 files)** | 87.6 | 16.8 | 14.0 |

`dist/` total on disk: 1.6 MB (including images). A first visit to `/` downloads `index` + `App` + `firebase` + CSS ≈ **307 KB gzip**.

## 3. API response times

`node scripts/baseline/api-timings.mjs`: 10 sequential calls per route, local server + emulators. With 10 calls, p95 is the slowest call.
Signed-in gift and admin routes use real emulator ID tokens.

| Route | p50 (ms) | p95 (ms) | Status codes |
|---|---:|---:|---|
| GET /api/health | 2 | 3 | 200×10 |
| POST /api/recommendations/pipeline (10 different moods, cold) | 4001 | 4050 | 200×10 |
| POST /api/recommendations/pipeline (same mood, cached) | 1 | 4 | 200×10 |
| POST /api/recommendations/candidates | 3998 | 4165 | 200×10 |
| POST /api/recommendations/rank | 3 | 11 | 200×10 |
| POST /api/gemini/analyze-mood | 1 | 2 | 200×10 |
| POST /api/gemini/rank-books | 1 | 2 | 200×10 |
| POST /api/quotes | 2 | 2 | 200×10 |
| POST /api/events (signed in) | 14 | 35 | 204×10 |
| POST /api/gifts/suggest (signed in) | 50 | 55 | 200×10 |
| POST /api/gifts (create, signed in) | 91 | 112 | 201×9 429×1 |
| GET /api/gifts (gifts sent, signed in) | 59 | 89 | 200×10 |
| GET /api/gifts/:giftId (public) | 48 | 53 | 200×10 |
| POST /api/gifts/:giftId/open | 63 | 68 | 200×10 |
| POST /api/gifts/:giftId/react (1st = 200, then 409) | 61 | 73 | 200×1 409×9 |
| POST /api/gifts/:giftId/claim (signed in) | 79 | 93 | 200×10 |
| GET /g/:giftId (share page HTML) | 48 | 56 | 200×10 |
| GET /api/og/gift/:giftId (share image) | 995 | 1943 | 200×10 |
| GET /api/admin/me (owner) | 3 | 6 | 200×10 |
| GET /api/admin/stats (owner) | 75 | 102 | 200×10 |
| GET /api/admin/health (owner) | 36 | 45 | 200×10 |
| GET /api/admin/audit (owner) | 16 | 18 | 200×10 |
| GET /api/admin/roles (owner) | 15 | 19 | 200×10 |
| POST /api/admin/lookup (owner) | 31 | 58 | 200×10 |
| GET /api/admin/me (non-admin → 404) | 4 | 5 | 404×10 |
| GET /api/cron/rollup (one day) | 564 | 666 | 200×10 |
| POST /api/gifts/:giftId/revoke (1st = 200, then no-op) | 75 | 79 | 200×10 |

Notes:

- **Pipeline / candidates ≈ 4.0 s**: without a key, Google Books answers 429 within about 1 s, and each book falls back to Open Library. The slowest Open Library lookup hits its 4 s timeout, so the whole request takes about 4 s. Production (Gemini + keyed Google Books) takes a different path; measure on a preview deployment for the real number.
- **`/api/og/gift/:id` ≈ 1–2 s**: it renders a PNG on every call. Production caches it on the CDN for a day (`s-maxage=86400`), so only the first request pays.
- **`POST /api/gifts` 429×1**: this run used 11 creates for one reader (limit 10 per day). The script has since been fixed; the timing is still valid.
- **react 409×9, revoke no-op×9**: expected. Only the first reaction counts, and revoking twice is a no-op.
- `/api/auth/email` (sends real emails) was **not** timed.

## 4. Repository

| Measure | Value |
|---|---|
| `git count-objects -vH` | count 514, size 2.42 MiB (loose); in-pack 319, size-pack 604.03 KiB; garbage 1 (0 bytes) |
| Tracked files (`git ls-files`) | 241 |
| Working tree without `node_modules` / `.git` | 5.8 MB |
| Lines in tracked code (`.ts .tsx .mjs .js .css .py`) | 34,846 |
| By folder | `src` 78 files / 19,863 lines · `server` 33 / 5,779 · `shared` 25 / 3,481 · `pipeline` 31 / 4,128 · `tests` 9 / 1,386 · `api` 11 / 71 · `scripts` 4 / 459 |
| Largest tracked files | `docs/screenshots/admin-ui/compare-phone.png` 813 KB, `compare-desktop.png` 374 KB, `bun.lock` 217 KB, `uv.lock` 208 KB |
| Largest source file | `server/core.ts` (1,638 lines) |

## 5. Tests at baseline

| Suite | Command | Result |
|---|---|---|
| Unit (including the safety-net tests below) | `npm test` | **198 passed** (18 files) |
| Firestore + Auth emulator (gifts API, admin API) | `npm run test:emulator` | **75 passed** |
| Firestore rules | `npm run test:rules` | **41 passed** |
| Browser end-to-end gift flow | `npm run test:e2e` | **passed** |
| Typecheck | `npm run lint` | clean |

Safety-net tests added with this baseline:

| File | Covers |
|---|---|
| `server/gifts/flow.test.ts` (7) | suggest → create → public fetch → open → react → sent list → revoke through the real handlers, with an in-memory Firestore. Also: a draft can't be reused or used by someone else, unverified email → 403, missing credentials → 500, bad token → 401, 3 reports hide a gift, unknown ids → 404 |
| `server/pipeline.test.ts` (9) | Normal mood query with Gemini + Google Books; no Gemini key; no Google Books key; everything down → typographic cards; Google Books down → Open Library; Gemini 429 and junk JSON → built-in lists; caching; study guides filtered out |
| `shared/moodMemory/golden.test.ts` (5) | Snapshot of the whole Mood Memory output, top lifts and boost order for 220 seeded sessions; order independence; empty case |
| `server/testing/fakeFirestore.ts` | Test-only in-memory Firestore used by the gift test |

Already covered before this step (not duplicated): the auth helper's 500 / 401 / valid-token cases (`server/security.test.ts`); every admin route refusing signed-out, invalid-token, non-admin and unknown-role callers (`server/admin/auth.test.ts`); Mood Memory rules (`shared/moodMemory/insights.test.ts`, 35 tests).

## Noticed during the baseline (not fixed yet)

| # | What | Where | Impact |
|---|---|---|---|
| 1 | No `robots.txt`: `/robots.txt` returns the app's `index.html` (catch-all rewrite) | `public/`, `vercel.json` | Crawlers get an invalid robots file; Lighthouse SEO flag on every page |
| 2 | Readers can't delete their own account: `deleteUserAccountAndData()` exists but nothing in the UI calls it | `src/api/index.ts` | Only an admin can delete an account (privacy / store-policy risk) |
| 3 | Library, Insights, Gifts and Settings have no URL | `src/App.tsx` | Reload or a shared link always lands on Discover |
| 4 | Google Books "title only" retry has no timeout (the first call's timer is already cleared) | `server/core.ts` ~line 1331 | If Google Books hangs, a recommendation request can run until the 30 s function limit |
| 5 | Unused files: `src/pages/ResultsPage.tsx`, `src/pages/UpcomingStepPage.tsx`, `src/hooks/useSpeechRecognition.ts` (never imported) | `src/` | Dead code; safe to remove in the clean-up |
| 6 | `firebase` chunk is 542 KB (Vite's 500 KB warning); ~480 KB of it unused on first load | build | Slower first visit on mobile |
| 7 | Desktop layout shift on `/`: CLS 0.148 | Discover | "Needs improvement" in Core Web Vitals |
| 8 | Quote-carousel dots are 6 px touch targets; logo "Mood" text contrast 3.36:1 | `QuoteCarousel.tsx`, `Logo.tsx` | Accessibility (Lighthouse a11y 96) |

## How to re-measure

```bash
# 1. Bundle
npm run build && node scripts/baseline/bundle-sizes.mjs

# 2. Emulators + seed + test users (password secret123)
npx firebase emulators:start --only firestore,auth --project demo-readmood-v2
export FIREBASE_PROJECT_ID=demo-readmood-v2 \
  FIRESTORE_DATABASE_ID='(default)' \
  FIRESTORE_EMULATOR_HOST=127.0.0.1:8181 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9199
npm run seed:analytics
# Create owner@example.com and reader@example.com (emailVerified, password secret123)
# in the Auth emulator, then:
npm run make-admin -- owner@example.com --role owner --emulator

# 3. Local production server (build with the emulator switch)
VITE_USE_FIREBASE_EMULATORS=true npx vite build
NODE_ENV=production PORT=3917 CRON_SECRET=local-baseline-cron \
  ANALYTICS_HMAC_SECRET=local-baseline-hmac-secret-0123456789abcdef \
  GEMINI_API_KEY= GOOGLE_BOOKS_API_KEY= npx tsx server.ts

# 4. API timings and Lighthouse
CRON_SECRET=local-baseline-cron node scripts/baseline/api-timings.mjs > api.json
LIGHTHOUSE_BIN="npx -y lighthouse@12.6.1" RUNS=3 node scripts/baseline/lighthouse.mjs > lighthouse.json

# 5. Repo
git count-objects -vH && git ls-files | wc -l
```
