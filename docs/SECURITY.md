# Security

What protects ReadMood, how to check it, and what is still to do. Last reviewed 2026-11-16.

## 1. Response headers (`vercel.json`)

| Header | App pages (`/…`) | `/g/:id` gift page | `/api/*` |
|---|---|---|---|
| Strict-Transport-Security | Vercel default (2 years, preload) | same | same |
| Content-Security-Policy | **Report-Only** for now (see below) | its own enforced CSP (`server/gifts/preview.ts`) | `default-src 'none'; frame-ancestors 'none'` |
| X-Frame-Options | `DENY` | `DENY` | `DENY` |
| X-Content-Type-Options | `nosniff` | `nosniff` | `nosniff` |
| Referrer-Policy | `strict-origin-when-cross-origin` (`/auth/action`: `no-referrer`) | `no-referrer` | `strict-origin-when-cross-origin` |
| Permissions-Policy | microphone for ReadMood itself only (speak your mood); camera, geolocation, payment, usb, interest-cohort off | all off, microphone too | all off, microphone too |
| Access-Control-Allow-Origin | `https://readmood-v2.vercel.app` (replaces Vercel's default `*`) | — | only for allowed origins (below) |

### CSP: what it allows

`'self'` plus: Firebase Auth (`identitytoolkit`, `securetoken`, the `…firebaseapp.com` auth iframe, `apis.google.com`, `accounts.google.com`), Firestore (`firestore.googleapis.com`), Google Books API (`www.googleapis.com`), Open Library (`openlibrary.org`), covers (`books.google.com`, `books.googleusercontent.com`, `covers.openlibrary.org`, `archive.org`), Google profile photos (`*.googleusercontent.com`), Google Fonts, reCAPTCHA / App Check. `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`. `style-src` needs `'unsafe-inline'` because React sets `style=` attributes; scripts do **not** allow inline or eval.

### CSP rollout (Report-Only → enforced)

1. **Done:** the policy ships as `Content-Security-Policy-Report-Only` with `report-uri /api/csp-report`. Browsers report violations; nothing is blocked.
2. **Done locally:** `LOCAL_CSP_ENFORCE=1 NODE_ENV=production npx tsx server.ts` serves the same headers with the CSP *enforced*. A browser walk-through of every screen (Discover, search, book details, sign-in, Library, Insights, gifts, gift page, profile, admin, sign-out) found **0 violations**.
3. **After deploying:** use the live site for a few days (including Google sign-in, which the emulators can't exercise), then search the Vercel logs for `[csp]`. Each line shows only the directive, the blocked origin and the page path.
4. **Enforce:** in `vercel.json`, rename `Content-Security-Policy-Report-Only` to `Content-Security-Policy` (keep `report-uri`), deploy, and check the logs again.

### Checking the headers

```bash
curl -sI https://readmood-v2.vercel.app/ | grep -iE 'content-security|x-frame|x-content-type|referrer|permissions|access-control|strict-transport'
curl -s -o /dev/null -w '%{http_code}\n' -H 'Origin: https://evil.example' https://readmood-v2.vercel.app/api/health   # 403
```

## 2. CORS and the API guard (`server/guard.ts`)

Every `/api` function is wrapped by `guarded()`:

- **Origin:** allowed if it is the page's own origin, `https://readmood-v2.vercel.app`, `APP_URL`, this deployment's preview URLs (`VERCEL_URL`, `VERCEL_BRANCH_URL`), or `http://localhost:*` outside production. Any other `Origin` → `403` with no CORS headers. Requests without an `Origin` (same-origin GETs, curl, Vercel Cron) pass.
- **Body size:** `413` above 16 KB (64 KB for the recommendation pipeline, 2 MB for a voice recording).
- **Errors:** anything unexpected → `500 {"error":"Something went wrong…"}`; never a stack trace or internal message.

| Route | Who | Validation | Rate limit |
|---|---|---|---|
| `GET /api/health` | public | — | 60/min per IP (per instance) |
| `POST /api/recommendations/pipeline` | public (token only for personalisation) | zod: fields trimmed and capped | 60 / 10 min per IP |
| `POST /api/transcribe` | public | size, and the first bytes must be a WebM, Ogg or MP4 recording | 30 / 10 min per IP |
| `GET /api/transcribe` (wakes the function) | public | — | 60 / 10 min per IP |
| `POST /api/speak` | public | zod: title and reason length; only the 11 languages Bulbul speaks | 20 / 10 min per IP |
| `POST /api/quotes` | public | zod | 30 / 10 min per IP |
| `POST /api/events` | signed-in (others ignored) | zod | 300 / h per reader (per instance) |
| `GET /api/events?route=reader-id` | signed-in | — | 30 / h per reader (per instance) |
| `POST /api/auth/email` | reset: public · verify: signed-in | zod | 10 / h per IP; 3 / h per email or reader |
| `POST /api/csp-report` | public (browsers) | parsed defensively | 60 / 10 min per IP (per instance) |
| `GET /api/cover` (book cover for a Bookprint) | public | Google Books, Open Library or ISBN id patterns; it never takes an address, and follows redirects only to the cover sites | 60 / 10 min per IP (per instance) |
| `POST /api/bookprints` | verified email | zod; only a 1200 × 630 JPEG up to 400 KB; title moderation | 20 / day per reader |
| `GET /api/bookprints` · `DELETE /api/bookprints` (account deletion) · `DELETE /api/bookprints/:id` | signed-in, own links only | id pattern | 240 · 5 · 120 / h per reader |
| `GET /api/bookprints/:id` · `/picture` · `/b/:id` | public | id pattern | 120 · 300 · 300 / 10 min per IP (per instance) |
| `POST /api/bookprints/:id/report` (the 3rd hides it) | public | id pattern | 10 / h per IP |
| `POST /api/gifts/suggest` | verified email | zod | 40 / day per reader |
| `POST /api/gifts` | verified email | zod + moderation | 10 / day per reader |
| `GET /api/gifts` · `DELETE /api/gifts` (account deletion) | signed-in | — | 240 · 5 / h per reader |
| `GET /api/gifts/:id` | public | id pattern | 60 / 10 min per IP |
| `POST /api/gifts/:id/open · react · reply · report` | public | zod + moderation | 30 · 20 · 10 / 10 min, 10 / h per IP |
| `POST /api/gifts/:id/claim · revoke` | signed-in | id pattern | 30 · 60 / h per reader |
| `GET /g/:id`, `/api/og/gift/:id` | public | id pattern | 300 · 60 / 10 min per IP |
| `/api/admin/*` | ID token + `role` claim (owner/admin) + verified email + sign-in < 12 h (+ MFA if `ADMIN_REQUIRE_MFA`) | zod | 120 / 10 min per IP; lookup 60/h, account actions 30/h, role changes 20/h per admin |
| `GET /api/cron/rollup` | `CRON_SECRET` (timing-safe compare) | `day` pattern | — |

Limits without "(per instance)" are shared across serverless instances (Firestore `rateLimits/*`). Client IP comes from `x-vercel-forwarded-for`.

**Identity:** every private route takes the uid from the verified ID token and the role from the token's custom claim. No route reads a uid or role from the request body; `/api/admin/roles` takes an *email* from an owner, who is verified first.

## 3. Firestore and Storage rules

- `firestore.rules`: deny by default; `users/{uid}/**` only for that reader (sessions, insights, settings and recent moods are also schema-checked; numbers and notes on sessions, shelves, custom books and plans have upper limits, kept in step with `shared/limits.ts`); `giftsPrivate` and `notifications` are written only by the server; analytics, admin, gift internals and `rateLimits` are closed to every client, whatever claims the token carries.
- `storage.rules`: browsers get nothing (no client uploads; only the server deletes `users/{uid}/` on account deletion).
- Tests: `npm run test:rules` (including `tests/rules/isolation.rules.test.ts`, which sweeps every path for cross-reader and signed-out access).
- Deploy (Firestore rules go to the database configured in `firebase.json`):

```bash
npx firebase login
npx firebase deploy --only firestore:rules,storage --project readmood-v2
```

## 4. Secrets

- `gitleaks` (8.18.4) over the whole git history: **no secrets**. Two allowlisted non-secrets (`.gitleaks.toml`): the Firebase *web* config (public by design) and a fake test cron secret. CI runs gitleaks on every push.
- Client bundle: only the Firebase web API key (public). No service-account, Sarvam, SMTP, cron, HMAC or salt values. The only `VITE_` variables are `VITE_USE_FIREBASE_EMULATORS` and `VITE_APPCHECK_SITE_KEY` (a public reCAPTCHA site key).
- `.env.local` and `service-account.json` hold real credentials locally; both are gitignored and were never committed.
- **Recommended:** restrict the Firebase web API key in Google Cloud → Credentials (HTTP referrers `readmood-v2.vercel.app/*` and your preview domains; APIs: Identity Toolkit, Token Service, Cloud Firestore, Firebase App Check).

## 5. Dependencies

- `bun audit`: the high (`@grpc/grpc-js`) and the `uuid` / `fflate` advisories are fixed with `overrides` in `package.json`. CI fails on any new **high** advisory. Dependabot (`.github/dependabot.yml`) opens weekly update PRs for Bun, uv and GitHub Actions.
- Accepted, with reasons:
  - `@opentelemetry/core`, `glob`, `minimatch` (moderate): only through `firebase-tools` (local CLI) and an install-time path of `google-gax`; no user input reaches them.
  - `satori` 0.16 (moderate, SVG escaping): bundled *inside* `@vercel/og` 0.8.5, so an override can't replace it, and `@vercel/og` 1.0.3 fails to load as ESM. Not reachable: every name and city drawn on the share image passes the `shortName` check (letters, spaces and `.'-` only), and the SVG is rasterised to PNG. Revisit when `@vercel/og` ships an ESM-safe release.

## 6. Output and logging

- No `dangerouslySetInnerHTML` / `innerHTML` anywhere. External links from book data go through `httpsUrl()` (`shared/safeUrl.ts`): `http` is upgraded, every other scheme is dropped. Auth-action "continue" links are same-origin only.
- Server logs never include request bodies. Error messages are passed through `errorSummary()` / `redact()` (`shared/redact.ts`), which strips emails, tokens, API keys, private keys and reader ids. `handleFirestoreError` in the browser no longer logs the reader's email or provider details. `server/codeHygiene.test.ts` blocks `console.log` / `debugger` in shipped code.
