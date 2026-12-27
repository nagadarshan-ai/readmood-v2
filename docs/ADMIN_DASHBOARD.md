# Admin dashboard and anonymous analytics

`/admin` shows how readers as a group use ReadMood. It never shows one reader's
shelves, notes, moods or gifts. The only text it shows is **Reader feedback**: answers people
chose to send from the form at `/feedback`, which asks for no name or email.
Every number is a total:

- **Exact**: plain totals over everyone. Total, new and active readers (day / week / month),
  mood searches, books shelved, sessions logged, gifts created / opened / reacted.
- **`<10`** (`MIN_GROUP_SIZE`; set it to 1 in Preview / Development to test with a few accounts):
  breakdowns by mood, language, sign-up source and sign-up week, mood lift, search misses,
  the north star, streaks, sign-ups from gifts, and every percentage, including the change
  against the previous period.

Comparisons appear only when every day of the previous period was recorded.

## How data flows

```
browser (signed-in reader, usage analytics on)
  └─ POST /api/events {type, enum props}          api/events.ts
        server: verify ID token → check settings/privacy → anonId = HMAC(uid)
        └─ events/{id} {type, day, anonId, props}  (raw, 90 days)
gift routes (server)  ── gift_created / gift_opened / gift_reacted ──┘

Vercel Cron 19:30 UTC (01:00 IST) → GET /api/cron/rollup   api/cron/rollup.ts
  events(day) → analytics_digest/{day}__n (per-anonId keys, 90 days, server-only)
             → stats_daily/{day}          (totals only; the dashboard reads this)
  then deletes events / digests / search_misses / api_metrics older than 90 days

/admin (lazy chunk) → GET /api/admin/stats?days=7|30|90  (suppressed server-side)
```

| Collection | Holds | Who can read |
|---|---|---|
| `events` | `{type, day, anonId, props}` | server only |
| `analytics_digest` | per-day sets of short keys per anonId (for exact distinct counts) | server only |
| `stats_daily` | totals per day, 7/30/90-day distinct counts, signup cohorts | server only (dashboard via API) |
| `stats_meta/jobs` | last run / success of the rollup and purge | server only |
| `jobs` | one document per run: `{job, trigger: cron/manual/backfill, status, startedAt, finishedAt, durationMs, lastDay, error}` (90 days) | server only (System health → Recent runs) |
| `search_misses` | normalised query **only after 3 different readers**, reader count | server only |
| `api_metrics` | request count, 5xx count, response times (count per ms) per route per day | server only |
| `feedback` | answers from `/feedback`: `{rating 1–5, liked, stuck, improve, at}`, kept until deleted | server only (admins via API) |
| `audit_log` | append-only admin actions | server only (owners via API) |
| `admin_roles` | who has a role (display only; never used to authorise) | server only |
| `reader_ids` | readerId → uid, for support look-ups | server only |

Roles live only in Firebase custom claims (`role: "owner" | "admin"`).

## Setup checklist

1. **Vercel env vars**: `ANALYTICS_HMAC_SECRET` (Production, Preview, Development), `CRON_SECRET`
   (Production; Preview if you test the cron there), `FIREBASE_WEB_API_KEY`, and `MIN_GROUP_SIZE=1`
   in Preview and Development only. `FIREBASE_SERVICE_ACCOUNT` and `FIRESTORE_DATABASE_ID` are already set.
   Check with `GET /api/health`: `analyticsConfigured` and `cronSecretSet` must both be `true`.
2. **Deploy Firestore rules**: `npx firebase deploy --only firestore:rules --project readmood-v2`.
   No new composite indexes are needed.
3. **First owner**: sign up in the app with your email and verify it, then locally, with the
   service-account JSON in `.env.local`:
   `npm run make-admin -- you@example.com`. Without a terminal or key file, use Google Cloud Shell instead
   (SETUP_V2.md, step 8). Sign out and back in, then open `/admin`.
4. **Cron** is in `vercel.json` (`30 19 * * *`, once a day, which the Hobby plan allows; Hobby runs
   it at some point within that hour). Cron jobs run on **Production deployments only**.
   Backfill a day: `curl -H "Authorization: Bearer $CRON_SECRET" "https://<site>/api/cron/rollup?day=2026-11-11"`.
5. **Run rollup now** (owners): rolls up today so far plus any missing day of the last week, so
   test activity shows without waiting for the night. At most 6 runs an hour per owner; each run
   is in the audit log (`rollup_run`) and in System health → Recent runs. The header shows
   "Data up to <day>" and "Events today <n>" (raw events stored today, before any rollup).

## When the dashboard is empty

| Symptom | Cause | Fix |
|---|---|---|
| Banner "Usage analytics is off"; `/api/health` `analyticsConfigured: false`; `/api/events` → `503 analytics_unconfigured` | `ANALYTICS_HMAC_SECRET` missing for this environment | Set it, redeploy |
| "Events today" stays 0 while you use the app | Events rejected: in development / preview builds the browser console says why (`[ReadMood analytics] … was not recorded`) | Fix what the warning names |
| Recent runs: "Failed: CRON_SECRET is not set on this deployment" | Cron called without a secret configured | Set `CRON_SECRET`, redeploy |
| Breakdowns show `<10` while testing | Fewer than `MIN_GROUP_SIZE` readers | `MIN_GROUP_SIZE=1` in Preview / Development |

## Password-reset emails

"Send password-reset email" needs `FIREBASE_WEB_API_KEY` in Vercel (Production and Preview), unless
branded email (`SMTP_USER` / `SMTP_PASS`) is set up. The value is in Firebase Console → Project
settings → General → *Web API key*. It is a public identifier, but if the key has an
*HTTP referrers* restriction in Google Cloud, calls from the server are refused
(`reset_key_rejected`). Redeploy after adding it; System health then shows "Web API key is set".

## Two-step sign-in for admins

- Easiest, no Firebase changes: sign in to ReadMood with Google, and turn on
  2-Step Verification for that Google account.
- Firebase TOTP (authenticator app): needs *Firebase Authentication with Identity Platform*
  (Firebase console → Authentication → Settings). Then enable TOTP for the project
  (`gcloud`/Admin SDK `projectConfigManager().updateProjectConfig({ multiFactorConfig: { providerConfigs: [{ state: 'ENABLED', totpProviderConfig: { adjacentIntervals: 5 } }] } })`).
  Enrol from `/admin` → "Your sign-in security". Set `ADMIN_REQUIRE_MFA=true` to make it mandatory.
  Check your plan's terms before upgrading.

## Seeing it populated locally

```
npx firebase emulators:start --only firestore,auth --project readmood-v2
# second terminal (same env for every command):
export FIREBASE_PROJECT_ID=readmood-v2 FIRESTORE_DATABASE_ID='(default)' \
       FIRESTORE_EMULATOR_HOST=127.0.0.1:8181 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9199
npm run seed:analytics                      # 30 days, 450 fake readers
# create a verified user in the app (VITE_USE_FIREBASE_EMULATORS=true npm run dev), then:
npm run make-admin -- you@example.com --emulator
VITE_USE_FIREBASE_EMULATORS=true npm run dev   # open http://localhost:3000/admin
```

`npm run seed:analytics -- --remove` deletes seeded data. `--production` writes fake data to the
real project (tagged `seed: true`, removable with `--production --remove`); avoid it.

## Definitions

- **North star**: distinct readers with `fits_my_mood`, `add_to_shelf` or `reading_session_logged` in a 7-day window.
- **Retention**: day 1 = active the day after signing up; day 7 = active on any of days 7–13; day 30 = any of days 30–36.
- **First-day success**: signed up, ran a mood search and shelved a book on the same (IST) day.
- **Search miss**: fewer than 2 live results (Discover falls back to catalogue picks).
- Days are India time (`Asia/Kolkata`). Signed-out visitors are not counted.
