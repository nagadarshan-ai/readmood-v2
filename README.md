# ReadMood V2

> **This is a copy of an existing app.** The code was imported on 25 December 2026 from ReadMood
> (live at [readmode.vercel.app](https://readmode.vercel.app)), which was built before this repo existed.
> New features will be added on top, in later commits.
>
> V2 uses its own Firebase project, separate from the original's.
>
> **Book data:** the original lists and catalogue were removed on 25 December 2026, and a new dataset is being built.
> Until it is added (`src/api/catalog.ts`) or a Sarvam key is set, searches show "No books yet".
>
> **New in V2:** Sarvam 105B picks the books and quotes. The original app uses Gemini. See [SETUP_V2.md](SETUP_V2.md).

# Mood-Based Book Finder: How It Works

A simple overview of what the reader does and what happens behind the scenes.

## At a glance

```mermaid
flowchart TD
    A["Reader enters a mood + filters"] --> B{"Same search in the last 30 minutes?"}
    B -- Yes --> Z["Show cached results instantly"]
    B -- No --> C["Server asks Sarvam 105B for 12 books"]
    C -- No key, unavailable or overloaded --> J
    C --> D["Verify each book on Google Books"]
    D -- Not found --> D2["Try Open Library"]
    D2 -- Still not found --> D3["Leave it out"]
    D --> E["Clean the list"]
    D2 --> E
    E --> F{"Signed in with Mood Memory?"}
    F -- Yes --> G["Move similar books higher"]
    F -- No --> H["Check result count"]
    G --> H
    H -- "3 or more books" --> I["Show 10-12 book cards"]
    H -- "Fewer than 3, error, or over 25 seconds" --> J{"Any books in the app's own catalogue?"}
    J -- Yes --> I
    J -- "No (empty for now)" --> K["Say there are no books yet, or offer a retry"]
```

## What the reader does

1. They describe a mood, like "I want something cozy and funny." They can type it, or press Speak and say it in Hindi, Kannada or English; the words appear in the box to check first. They can also set filters (language, genre, fiction or non-fiction) and pick a mood.
2. They tap search and wait a few seconds.
3. They see about 10–12 book cards, each with a short reason it fits.
4. They can ask for more, and the app avoids books it has already shown

## What happens behind the scenes

### Step 1: Have we answered this already?

If someone searched the same mood with the same filters in the last 30 minutes, the app shows those results again instantly.

### Step 2: Ask the AI for book ideas

The request goes to the server, and the server asks Sarvam 105B: "Name 12 real, well-known books for this mood, with one line on why each fits.

Without a Sarvam key, or when Sarvam is overloaded, there are no AI picks and the app goes straight to its own catalogue (step 6).

### Step 3: Check that the books are real

For each of the 12 titles, the server looks the book up on Google Books, then on Open Library if needed. That's where the cover, summary, rating and links come from.

The title and the author both have to match. A book that neither catalogue lists is left out, because the AI can invent titles.

### New books

Sarvam's own knowledge stops around June 2025, so the server also gives it a list of recent books to choose from (`server/newBooks.data.ts`): title, author, year and what each is about. It can only answer with a number from that list, and the title, cover and year shown come from Open Library. Books first published this year or last get a "New" label.

`npx tsx scripts/refresh-new-books.ts` updates the list from Open Library, along with the Hindi and Kannada shelves of most-read books: read the diff, then commit it. English books are the ones Open Library readers saved most. Hindi and Kannada books are picked by hand in that script, because Open Library lists few and dates many scans and reprints of old books as new.

### If a reader may be in danger

When a search suggests that the reader may harm themselves (`shared/gifts/safety.ts`, in English, Hindi and Kannada), the page shows the Tele-MANAS helpline above the books. The words aren't sent to Sarvam or saved; it is asked for gentle, hopeful books instead. This is a list of phrases, so it won't catch everything.

### Indian languages

The language filter covers English and the 22 scheduled Indian languages (`shared/languages.ts`). For an Indian language the server does two things at once:

- It asks Sarvam 105B for books in that language, then checks each one as in step 3.
- It gets a list of books Open Library has in that language, adds the new ones, and asks Sarvam 105B to choose from it.

105B writes the reasons itself in the 10 Indian languages it supports. For the other 12, Sarvam Translate turns the reader's mood into English and the reasons into their language. If few books are found, the page says so.

### Step 4: Clean the list

It removes study guides and summaries, books rated below 3.5, books that don't match the filters, and books already shown.

### Step 5: Personalize it (signed-in readers only)

If the reader has used Mood Memory before ("this kind of book made me feel better"), the server moves those kinds of books higher up the list.

### Step 6: Show the results

If fewer than 3 books come back, or the request fails or takes longer than 25 seconds, the app fills the gap from its own catalogue. That catalogue is empty until the new dataset is added, so the reader sees "No books yet", or an error with a Retry button if something failed.

## In one line

Mood → AI suggests 12 books → Google Books / Open Library check them → filter → personalize → show. If anything breaks, the app falls back to its own catalogue, once it has books.

## Development and deployment

Mood-based book discovery (React + Vite) with a serverless API on Vercel (`api/`, code in `server/`), Firebase Auth and a **named** Firestore database.

```sh
npm install        # Vercel and CI install with bun: bun install --frozen-lockfile
npm run dev        # Express dev server (server.ts) with the same handlers as Vercel
npm test           # unit tests
npm run lint       # tsc --noEmit
```

The API runs in Vercel's Mumbai region (`regions` in `vercel.json`), next to Sarvam's servers.

The offline book data platform is documented in [docs/DATA_PLATFORM.md](docs/DATA_PLATFORM.md).

### Environment variables (Vercel → Project → Settings → Environment Variables)

Set these for **Production and Preview**. `GET /api/health` reports each one as `true`/`false`, never its value.

| Variable | Required | Format / purpose |
|---|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | **yes** | The complete service-account key file as one value: either the **raw JSON exactly as downloaded** (starts with `{`, multi-line is fine) or **that JSON base64-encoded** (no line breaks). Not separate variables. `private_key` may contain real newlines or `\n` escapes. Get it from Firebase Console → Project settings → Service accounts → *Generate new private key* (project `readmood-v2`). Without it, every signed-in gift route returns `500 server_misconfigured`, and Mood Memory personalisation is off. |
| `FIRESTORE_DATABASE_ID` | yes | `(default)`. V2 uses the project's default database; the original app used a named one. |
| `SARVAM_API_KEY` | recommended | Create it at [indus.sarvam.ai](https://indus.sarvam.ai/key-management). Sarvam 105B picks the books for a mood (Discover and gift suggestions) and writes the quote carousel, and Saaras turns a spoken mood into text. Without it, books come only from the app's own catalogue (empty for now), the quote carousel is hidden and the Speak button asks readers to type instead. |
| `GOOGLE_BOOKS_API_KEY` | recommended | Covers, summaries and links when the server verifies picked books. Without it, calls use Google's anonymous per-IP quota, which shared Vercel IPs run out of, and verification falls back to Open Library (fewer covers, no prices). |
| `RATE_LIMIT_SALT` | recommended | Random secret used to hash IPs in rate-limit records. |
| `ANALYTICS_HMAC_SECRET` | **yes** (all environments) | 32+ random characters (`openssl rand -base64 48`). Turns a uid into the anonymous id stored with usage events. **Never change it once set** (every reader would look new). Without it, `/api/events` answers `503 analytics_unconfigured`, nothing is recorded and `/admin` stays empty. `/api/health` → `analyticsConfigured`. |
| `CRON_SECRET` | **yes** (Production) | Random secret. Vercel Cron sends it to `/api/cron/rollup` as `Authorization: Bearer …`. Without it the nightly rollup is refused and shows as a failed run in `/admin` → System health. `/api/health` → `cronSecretSet`. |
| `MIN_GROUP_SIZE` | no | Dashboard breakdown groups and percentages smaller than this show as `<N` (plain totals are exact). Unset in Production (default **10**); set **1** in Preview and Development so test accounts show real numbers. |
| `APPCHECK_ENFORCE` | no | `true` rejects requests without an App Check token. Leave it unset until the web client sends App Check tokens. |

Setting the analytics secrets with the Vercel CLI (values are generated locally and never printed):

```sh
openssl rand -base64 48 | tr -d '\n' | vercel env add ANALYTICS_HMAC_SECRET production
openssl rand -base64 48 | tr -d '\n' | vercel env add CRON_SECRET production
echo -n 1 | vercel env add MIN_GROUP_SIZE preview
echo -n 1 | vercel env add MIN_GROUP_SIZE development
# then redeploy: env changes reach only new deployments
```

Setting the service account from a downloaded key file with the Vercel CLI (the value is read from the file and never printed):

```sh
vercel env add FIREBASE_SERVICE_ACCOUNT production < path/to/key.json
vercel env add FIREBASE_SERVICE_ACCOUNT preview    < path/to/key.json
```

Never commit the key file: `*firebase-adminsdk*.json` and `service-account*.json` are gitignored.

### Gift a Mood E2E against a deployment

Runs the full gift flow plus the security checks against a real preview or production deployment. It creates two throwaway users and deletes them, and everything they created, afterwards.

```sh
E2E_BASE_URL=https://<deployment>.vercel.app \
E2E_SERVICE_ACCOUNT_FILE=/path/outside/repo/key.json \
vercel env run -- npm run test:e2e:deployed   # vercel env run supplies the preview-protection token
```

### Reader data: per-account cache, sync and sign-out

See [docs/READER_DATA.md](docs/READER_DATA.md). Browser check against the emulators: `npm run test:e2e:reader`.

### Firestore rules

`firebase.json` targets the `(default)` database, so `firebase deploy --only firestore` deploys `firestore.rules` and `firestore.indexes.json` to it. The gift queries need no composite indexes.

## Admin Dashboard

A private page for the ReadMood team at `/admin`. Readers never see it; non-admins get a 404

**What it shows (totals only, no personal data)**
- Readers: total, new, active, and how many come back
- Usage: mood searches, books shelved, reading sessions
- Quality: "Fits my mood" vs "Not my mood" rate, and search misses
- Gifts: sent, opened, and sign-ups from gifts
- Health: server keys, errors, scheduled jobs

**Privacy**
- Events are stored with an anonymous ID, never an email or name
- Groups under 10 readers are hidden
- Admins cannot view shelves, notes, moods or gift messages

**Access**
- Admin role is set on the server (Firebase custom claims)
- First admin: `npx tsx scripts/make-admin.ts you@example.com`
- Every admin action is recorded in an audit log

**Account actions:** suspend, password reset, delete account and data
