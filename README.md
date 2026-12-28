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
    E --> P["Sarvam Prism removes poor fits (English)"]
    P --> F{"Signed in with Mood Memory?"}
    F -- Yes --> G["Move similar books higher"]
    F -- No --> H["Check result count"]
    G --> H
    H -- "3 or more books" --> I["Show 10-12 book cards"]
    H -- "Fewer than 3, error, or over 25 seconds" --> J{"Any books in the app's own catalogue?"}
    J -- Yes --> I
    J -- "No (empty for now)" --> K["Say there are no books yet, or offer a retry"]
```

## What the reader does

1. They describe a mood, like "I want something cozy and funny." They can type it, or press Speak and say it in English or any of 22 Indian languages; the words appear in the box to check first. They can also set filters (language, genre, fiction or non-fiction) and pick a mood.
2. They tap search and wait a few seconds.
3. They see about 10–12 book cards, each with a short reason it fits.
4. They can ask for more, and the app avoids books it has already shown

## What happens behind the scenes

### Step 1: Have we answered this already?

If someone searched the same mood with the same filters in the last 30 minutes, the app shows those results again instantly.

### Step 2: Ask the AI for book ideas

The request goes to the server, and the server asks Sarvam 105B: "Name 12 real, well-known books for this mood, with one line on why each fits.

Without a Sarvam key, or when Sarvam is overloaded, there are no AI picks and the app goes straight to its own catalogue (step 7).

### Step 3: Check that the books are real

For each of the 12 titles, the server looks the book up on Google Books, then on Open Library if needed. That's where the cover, summary, rating and links come from.

The title and the author both have to match. A book that neither catalogue lists is left out, because the AI can invent titles.

### Indian languages

The language filter covers English and the 22 scheduled Indian languages (`shared/languages.ts`). For an Indian language the server does two things at once:

- It asks Sarvam 105B for books in that language, then checks each one as in step 3.
- It gets a list of books Open Library has in that language and asks Sarvam 105B to choose from it.

105B writes the reasons itself in the 10 Indian languages it supports. For the other 12, Sarvam Translate turns the reader's mood into English and the reasons into their language. If few books are found, the page says so.

### Step 4: Clean the list

It removes study guides and summaries, books rated below 3.5, books that don't match the filters, and books already shown.

### Step 5: Check each book against the mood (English)

In an English search, Sarvam Prism says how likely each English book is to suit what the reader asked for, in one quick request (`server/prism.ts`). A book with less than a 20% chance is removed. The rest are labelled by it: "Strong match" from 80%, "Good match" from 50%, otherwise "Worth a look". If Prism doesn't answer within 3 seconds, the books are shown unchecked.

When fewer than 6 books are left, the server asks Sarvam 105B once more for 6 other books and checks them the same way. That adds at most about 8 seconds, plus the check, and is skipped when the search has already taken too long.

Searches and books in Indian languages skip this step, because Prism turned good books away there in our tests. Gift suggestions skip it too. `scripts/try-prism-live.ts` runs test searches that show Prism's scores in any language without acting on them.

### Step 6: Personalize it

If a signed-in reader has used Mood Memory before ("this kind of book made me feel better"), the server moves those kinds of books higher up the list.

The browser then builds a **taste profile** (`shared/taste.ts`) from the reader's finished, rated and abandoned books and their "Fits my mood" / "Not my mood" answers. It orders the list by one score: fit to the mood, fit to their taste, and some variety. Where it's true, a card also says something about the reader, such as "You finished Malgudi Days, by the same author." With no history, the list stays as it was.

### Rows picked for the reader

Before a search, Discover shows up to three rows (`shared/homeRows.ts`, `src/api/homeRows.ts`):

| Row | Appears after |
|---|---|
| Because you finished … | 1 finished book, not rated below 3 |
| For when you feel … | 3 sessions with a mood before and after, once Mood Memory sees one kind of book help |
| Something different | 3 finished books |

Each row is an ordinary search, run one at a time and kept on the device for a day. A new reader sees how ReadMood works and a short hint instead, and a visitor also sees what an account adds and common questions (`src/components/WelcomeGuide.tsx`).

### Reminder about an unfinished book

When a book on Currently Reading hasn't been read for 7 days, Discover shows a signed-in reader one card about it: the page they stopped at, their note, and **Log reading** (`src/utils/unfinished.ts`). **Not now** hides reminders for 7 days, and **Stop reminding me** turns them off for that book. The choice is stored on the shelf item (`remindFrom`). It shows only inside ReadMood; no email or notification is sent.

### Evening reading reminder

In Profile or Insights a reader can set a daily target in minutes and turn on a reminder. Vercel Cron calls `GET /api/cron/remind` at 14:00 UTC (the free plan runs it some time in that hour, 7:30 to 8:30 pm in India). It sends one browser notification to each reader who has logged less than their target that day, naming their streak when they have one (`shared/reminders.ts`, `server/reminders/`).

It uses standard Web Push, with no extra service or setting: the key pair is made on first use and kept in `serverKeys/webPush`, and each reader's target and browsers are in `readingReminders/{uid}`. Only the server can read either. Turning it on sends a first notification straight away, which also works on a preview deployment; the evening run happens only in Production. It needs `CRON_SECRET`. An iPhone or iPad allows notifications only after ReadMood is added to the Home Screen. Signing out stops reminders on that device.

### Reading time in Google Calendar

Under the daily target, **Add to calendar** asks the reader's permission in Google's own window, then makes a calendar called "ReadMood reading time" with one event a day at the time they choose, as long as their target (`src/api/googleCalendar.ts`). Google Calendar sends the notification when it starts, every day, whether or not they have already read. ReadMood asks only for `calendar.app.created`, so it can't see their other calendars. The permission isn't stored, so changing or removing the time asks Google again.

It needs three settings in the `readmood-v2` project in Google Cloud, made once:

1. Enable the **Google Calendar API**.
2. Google Auth Platform → **Clients** → the web client in `firebase-applet-config.json` (`oAuthClientId`): add each site address (such as `https://readmood-v2.vercel.app`) under **Authorized JavaScript origins**.
3. Google Auth Platform → **Data Access**: add the scope `https://www.googleapis.com/auth/calendar.app.created`. The console lists it as non-sensitive (checked 28 December 2026), so it doesn't need Google's review of sensitive permissions. Under **Audience**, the app must be **In production**, or only listed test users can allow it.

### Step 7: Show the results

If fewer than 3 books come back, or the request fails or takes longer than 25 seconds, the app fills the gap from its own catalogue. That catalogue is empty until the new dataset is added, so the reader sees "No books yet", or an error with a Retry button if something failed.

## In one line

Mood → AI suggests 12 books → Google Books / Open Library check them → filter → Prism checks the match → personalize → show. If anything breaks, the app falls back to its own catalogue, once it has books.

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
| `SARVAM_API_KEY` | recommended | Create it at [indus.sarvam.ai](https://indus.sarvam.ai/key-management). Sarvam 105B picks the books for a mood (Discover and gift suggestions) and writes the quote carousel, Saaras turns a spoken mood into text, and Bulbul reads a book's reason aloud. Without it, books come only from the app's own catalogue (empty for now), the quote carousel is hidden, the Speak button asks readers to type instead, and Listen says it isn't available. |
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

### Signing in with Google

The sign-in page shows Google's own button and One Tap (`src/api/googleIdentity.ts`), which use the Google accounts already signed in to the browser. Google asks for the reader's Google password only when that account is signed out there. **Try another way**, or the plain button when Google's script can't load, opens Firebase's window instead.

Each site address must be listed in two places, or that way in fails there:

- Google's button: Google Auth Platform → **Clients** → the web client in `firebase-applet-config.json` (`oAuthClientId`) → **Authorized JavaScript origins**.
- Firebase's window: Firebase → Authentication → Settings → **Authorized domains**.

`npm run test:e2e:google` checks new, returning and password accounts with a stand-in for Google.

### Reader data: per-account cache, sync and sign-out

See [docs/READER_DATA.md](docs/READER_DATA.md). Browser check against the emulators: `npm run test:e2e:reader`.

### Sharing a finished book

When a book becomes finished, "Finished!" shows its card and a **Share this book** button (`src/share/ShareBook.tsx`). Finished books in Library have a Share button too.
The share page has three card designs, boxes for the book's name, the reader's name and their thoughts, and a preview that changes as they type. The browser draws the card (`src/share/draw.ts`) around the book's cover, on a colour taken from it or one the reader picks. A book with no cover gets a plain one with its title. The words, colours and addresses are in `shared/shareBook.ts`. Nothing is stored.
A phone's share menu gets the picture itself. On a computer no site lets a web page attach one, so the card is downloaded, the site opens with the message written, and the reader drags the card in. Instagram takes no message from a link, so it only opens.
`GET /api/cover` supplies the cover, because Google Books doesn't let a page put its images in a picture.
Browser check against the emulators: `npm run test:e2e:share` (`LIVE_COVERS=1` uses the real cover sites).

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
