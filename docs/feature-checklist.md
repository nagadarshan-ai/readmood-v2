# Feature checklist

Use this list before and after every refactor. Each row says what to do and what
you should see. The **Auto** column names the automated test that already
covers it (`npm test` unless marked *emulator* or *e2e*). Anything without one
has to be checked by hand.

How to run the app locally against the emulators: see `docs/baseline.md` →
"How to re-measure". Test accounts there: `owner@example.com` / `reader@example.com`, password `secret123`.

Mark each row ✅ / ❌ and add the date and commit:

> Checked on ________ at commit ________ by ________

---

## 1. Discover

| # | Check | Expected | Auto |
|---|---|---|---|
| 1.1 | Type a mood ("I feel stressed and want something calm") and search | Up to 12 books with cover, title, author, match label and a one-line reason | `server/pipeline.test.ts` |
| 1.2 | Tap a quick-mood chip | Same as 1.1 for that mood, and ready at once if anyone has tapped it in the last 7 days (no filters, or the same ones) | `server/pipeline.test.ts` |
| 1.3 | Search with no Sarvam key / Sarvam down | Catalogue books if there are any. With an empty catalogue: "No books yet" (no key) or an error with Retry (Sarvam down) | `server/pipeline.test.ts` |
| 1.4 | Search with Google Books down / no key | Still shows books (Open Library, then typographic covers) | `server/pipeline.test.ts` |
| 1.5 | Same search twice | Second answer is instant (cached for 30 min) | `server/pipeline.test.ts` |
| 1.6 | Filters: language, fiction / nonfiction, length, genre | Every result respects every filter | `server/handlers.test.ts` (partly) |
| 1.7 | Region / language menu | Choice is saved and used in the next search | — |
| 1.8 | "Fits my mood" on a result | Button shows the choice; event counted (admin → Usage) | — |
| 1.9 | "Not my mood" on a result | Book is hidden or marked; next searches avoid similar picks | — |
| 1.10 | "More like this" on a result | New list of similar books | — |
| 1.11 | Recent moods row | Shows your last moods; tapping one re-runs it | — |
| 1.12 | Quote carousel | Quotes rotate; hidden when Sarvam is off | — |
| 1.13 | Signed out | Discover works; Library / Insights ask you to sign in | — |
| 1.14 | "Listen" on a result, then again to stop | The title and reason are read aloud in the reason's language (English, Hindi, Bengali, Gujarati, Kannada, Malayalam, Marathi, Odia, Punjabi, Tamil, Telugu; no button for others); only one book at a time; a replay makes no new request | `server/speak.test.ts` (server) |
| 1.15 | Discover with a finished book on the shelf, before searching | "Picked for you" with "Because you finished …"; more rows with more history (README, "Rows picked for the reader") | `shared/homeRows.test.ts`, `src/api/homeRows.test.ts` |
| 1.16 | "Not for me" / "Shelf" on a book in a row | The book goes and another takes its place / the button says "On shelf" | `src/api/homeRows.test.ts` (partly) |
| 1.17 | Search as a reader with finished books | "Picked with your mood, your taste and a little variety in mind."; a card by an author they finished says so | `shared/taste.test.ts` |
| 1.18 | Discover signed out, before searching | The first screen says what ReadMood does and has "See how it works (2 min)", which goes to the walkthrough and plays it; nothing plays by itself; captions start off, and "Turn captions on" under the video shows them; below the filters: how it works, what an account adds, five common questions. Opening one question closes the other | — |
| 1.19 | Discover as a new signed-in reader | "How ReadMood works", plus a hint that picks will appear | — |
| 1.20 | Discover with a book on Currently Reading that hasn't been read for 7 days, before searching | "Pick up … again?" with the page and how long ago; "Log reading" opens its progress form; "Not now" hides it for 7 days; "Stop reminding me" turns it off for that book | `src/utils/unfinished.test.ts`, *e2e* `tests/e2e/readingLog.e2e.mjs` |
| 1.21 | Search a new mood and watch the list | The first book appears while others are still being found; books already on the page don't move | `npm run test:e2e:results` |
| 1.22 | "Show me more" until nothing new comes | The button goes, and a line says that was every book | `npm run test:e2e:results` |
| 1.23 | Scroll a long page on a computer | The sidebar stays put; only the page scrolls | `npm run test:e2e:results` |

## 2. Book details and prices

| # | Check | Expected | Auto |
|---|---|---|---|
| 2.1 | Open a book from results | Detail view: cover, synopsis, pages, language, "Why this book" | — |
| 2.2 | "Where to find this book" | Amazon, Kindle, Flipkart, Google Play Books, Audible, Open Library links open the right search | — |
| 2.3 | Book without a cover | Typographic cover in the book's colours, no broken image | `server/pipeline.test.ts` (data) |
| 2.4 | Add to shelf from details | Book appears on the chosen shelf in Library | — |
| 2.5 | Gift this book (from details) | Gift composer opens with this book included | — |
| 2.6 | Close / back | Returns to the same results, scroll kept | — |

## 3. Library

| # | Check | Expected | Auto |
|---|---|---|---|
| 3.1 | Shelves: Currently Reading, Want to Read, Finished, History | Tabs switch; counts correct | — |
| 3.2 | Add a book (search modal) | Book added to the selected shelf | — |
| 3.3 | Move a book between shelves | Moves; Finished sets a finish date | — |
| 3.4 | Remove a book | Gone after a reload too | — |
| 3.5 | Log progress (pages) | Progress bar and page count update | — |
| 3.6 | Log a reading session (manual) | Session saved with date and pages; mood before/after prompts appear | — |
| 3.7 | Delete a session | Gone; stats update | — |
| 3.8 | History tab / reading calendar | Past sessions by date; previous / next month work | — |
| 3.9 | Gifted book on shelf | "Gifted by <name>" shown | *e2e* `tests/e2e/gift.e2e.mjs` |
| 3.10 | Reload the page while on Library | **Known:** returns to Discover (no URL for Library) | — |

## 4. Insights

| # | Check | Expected | Auto |
|---|---|---|---|
| 4.1 | Reading stats | Books finished, pages, sessions, streak match the Library data | — |
| 4.2 | Yearly book goal | +/− change the goal; progress updates; saved after reload | — |
| 4.3 | Daily page goal | +/− change it; today's progress shown | — |
| 4.4 | Reading calendar / streak | Days with sessions highlighted; streak correct | — |
| 4.5 | Mood Memory card | Shows insights once there are enough sessions (see 5) | `shared/moodMemory/*.test.ts` |
| 4.6 | Daily reading reminder: turn on, change the minutes, turn off (also in Profile) | The browser asks permission and a first notification arrives; the target is kept after a reload; on days with less logged, one notification comes around 8 pm India time | `shared/reminders.test.ts`, `server/reminders/reminders.test.ts` |
| 4.7 | Reading time in Google Calendar: add, change the time, remove (also in Profile) | Google asks permission; a "ReadMood reading time" calendar appears with a daily event that notifies at its start; Remove deletes that calendar | `npm run test:e2e:calendar` (*emulator*), `src/utils/readingEvent.test.ts`, `server/reminders/reminders.test.ts` |

## 5. Mood Memory

| # | Check | Expected | Auto |
|---|---|---|---|
| 5.1 | Mood before / after prompts on a session | Saved with the session | `tests/rules/moodMemory.rules.test.ts` (*emulator*) |
| 5.2 | Fewer than 3 paired sessions | "Not enough yet" state, no insight | `shared/moodMemory/insights.test.ts` |
| 5.3 | 3+ sessions with a clear pattern | Hedged, non-clinical insight sentence with the sample size | `insights.test.ts`, `golden.test.ts` |
| 5.4 | 30-day mood timeline | Before → after points in date order | `insights.test.ts` |
| 5.5 | Discover after insights exist | Matching books move up with a "has helped you before" note | `golden.test.ts`, `server/handlers.test.ts` |
| 5.6 | Turn Mood Memory off in settings | No prompts, no personalisation | — |
| 5.7 | Delete Mood Memory data | All mood data removed; insights reset | — |
| 5.8 | Pipeline with someone else's token / no token | Never personalised | `server/handlers.test.ts` |

## 6. Gifts (Gift a Mood)

| # | Check | Expected | Auto |
|---|---|---|---|
| 6.1 | Create: describe situation → 3 suggestions → pick → note → wrap | Share screen with link | `server/gifts/flow.test.ts`; *emulator* `tests/gifts`; *e2e* |
| 6.2 | Crisis wording in the situation | Support info shown to the sender; comfort picks | `server/gifts/books.test.ts` |
| 6.3 | Rude words in note / names | 422 with a friendly message | *emulator* `tests/gifts` |
| 6.4 | WhatsApp share | Opens WhatsApp with the message and `/g/<id>` link | — |
| 6.5 | Copy link | Link copied; toast shown | — |
| 6.6 | Link preview (WhatsApp / social) | Title, description and OG image of the gift | `server/gifts/*` (*emulator*) |
| 6.7 | Recipient opens `/g/<id>` signed out | Envelope → unwrap → book, note, "Why this book" | `flow.test.ts` (API); *e2e* (UI) |
| 6.8 | Recipient reacts (heart / smile / book) | Only once; sender notified | `flow.test.ts` |
| 6.9 | Recipient replies | Only once; sender sees the reply | *emulator* `tests/gifts` |
| 6.10 | Recipient "Add to my shelf" → sign up | Book on Want to Read with "Gifted by" | *e2e* |
| 6.11 | Gifts sent page | Every gift with opened / reaction / reply status | `flow.test.ts` |
| 6.12 | Revoke a gift | Link shows "This gift isn't available anymore"; only the sender can revoke | `flow.test.ts` |
| 6.13 | Report a gift | 3 reports from different people hide it | `flow.test.ts` |
| 6.14 | 11th gift in a day | Friendly 429 | `flow.test.ts` (rate limit path), *emulator* |
| 6.15 | Expired / fake gift id | Same "not available" page | `flow.test.ts` |

## 7. Profile and settings

| # | Check | Expected | Auto |
|---|---|---|---|
| 7.1 | Edit name / photo | Saved; photo shown in nav | — |
| 7.2 | Reading languages / region | Saved; used by Discover | — |
| 7.3 | Reading goals | Same as Insights 4.2 / 4.3 | — |
| 7.4 | Usage analytics on / off | Off → no `/api/events` writes for this reader | `server/analytics/*` (partly) |
| 7.5 | Mood Memory settings | See 5.6 / 5.7 | — |
| 7.6 | Terms / privacy | Modal opens and closes | — |
| 7.7 | Delete my account | **Known:** no button in the app (only admin can delete) | — |

## 8. Sign-in, sign-out, password reset

| # | Check | Expected | Auto |
|---|---|---|---|
| 8.1 | Sign up with email + password | Account created; verification email sent | — |
| 8.2 | Sign in with email + password | Lands on Discover signed in | *e2e* |
| 8.3 | Sign in with Google | One tap with a Google account already signed in to the browser; returns to the page you were on | *e2e:google* |
| 8.4 | Wrong password | Friendly error, no crash | — |
| 8.5 | Forgot password | Email arrives with ReadMood branding; `/auth/action` page resets it | `shared/authAction.test.ts`, `server/email/*` |
| 8.6 | Verify email link | `/auth/action` confirms verification | `shared/authAction.test.ts` |
| 8.7 | Sign out | Back to Discover signed out; Library asks to sign in | — |
| 8.8 | Sign-in resumes the action you started (e.g. gift) | Composer continues after sign-in | *e2e* |

## 9. Admin dashboard (`/admin`)

| # | Check | Expected | Auto |
|---|---|---|---|
| 9.1 | Signed out / reader / unknown role opens `/admin` | Normal 404 page | `server/admin/auth.test.ts`, `shared/admin/gate` |
| 9.2 | Admin with unverified email | "Verify your email first" | `server/admin/auth.test.ts` |
| 9.3 | Admin signed in > 12 h ago | "Confirm it's you" re-auth | `server/admin/auth.test.ts` |
| 9.4 | Overview, Usage, Gifts cards | Numbers match the CSV download; `<10` pill for small groups | `shared/analytics/dashboard.test.ts` |
| 9.5 | Date range 7 / 30 / 90 | All numbers change; comparison line correct | `dashboard.test.ts` |
| 9.6 | No data yet | One banner, cards show "—" | — |
| 9.7 | System health | Checklist (problems first), jobs table, API table | — |
| 9.8 | Download CSV | File matches the screen | `dashboard.test.ts` |
| 9.9 | Owner-only: Staff card, audit log | Hidden for admins; API refuses admins | `server/admin/auth.test.ts` |
| 9.10 | Two-step sign-in setup | TOTP enrolment works (if enabled in Firebase) | — |

## 10. Admin account actions

| # | Check | Expected | Auto |
|---|---|---|---|
| 10.1 | Look up by reader ID or exact email | Card with masked email, dates, counts | *emulator* `tests/admin` |
| 10.2 | Suspend / reactivate | Sign-in disabled / enabled; audit entry | *emulator* `tests/admin` |
| 10.3 | Send password-reset email | Email sent (needs `FIREBASE_WEB_API_KEY`); audit entry | *emulator* `tests/admin` |
| 10.4 | Delete account | Needs typing `DELETE <readerId>`; all data gone; audit entry | *emulator* `tests/admin` |
| 10.5 | Staff accounts / own account | Can't be changed | `server/admin/auth.test.ts`, *emulator* |
| 10.6 | Make admin / remove admin (owner) | Role changes after they sign in again | *emulator* `tests/admin` |

## 11. Platform

| # | Check | Expected | Auto |
|---|---|---|---|
| 11.1 | Vercel function count | ≤ 12 (Hobby plan) | `server/gifts/router.test.ts` |
| 11.2 | `/api/health` | `ok: true`, all env flags true in production | — |
| 11.3 | Nightly rollup cron | Runs ~01:00 IST; admin "Last updated" moves | `shared/analytics/rollup.test.ts` |
| 11.4 | Firestore rules | Readers only see their own data | `npm run test:rules` (*emulator*) |
| 11.5 | Missing server credentials | 500 `server_misconfigured`, never 401 | `server/security.test.ts`, `flow.test.ts` |

## 12. Sharing a finished book

| # | Check | Expected | Auto |
|---|---|---|---|
| 12.1 | Mark a book finished | "Finished!" with its card and a Share button; **Not now** closes it | `npm run test:e2e:share` (*emulator*) |
| 12.2 | Library → Finished → Share | The share page for that book: three designs, book name, your name, thoughts and colour, all shown on the card as you type | *emulator* |
| 12.3 | A book with no cover, or a long title | A plain cover with the title; nothing cut off | *emulator* (look at the pictures) |
| 12.4 | Read earlier | "I read …", not "I just read …" | `shared/shareBook.test.ts`, *emulator* |
| 12.5 | WhatsApp, LinkedIn, X | Phone: the share menu gets the picture. Computer: the card is downloaded, the site opens with the message, and a note says to drag the card in | *emulator* (addresses only) |
| 12.6 | Instagram | Phone: share menu. Computer: the picture is downloaded and Instagram opens | *emulator* |
