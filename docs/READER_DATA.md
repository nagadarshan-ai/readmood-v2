# Reader data on the device: per-account cache, sync and sign-out

Firestore (`users/{uid}/…`, owner-only rules) is the source of truth for everything a
reader saves. The browser keeps two caches of it, both tied to the account:

| Cache | What | Cleared |
|---|---|---|
| Firestore offline persistence (IndexedDB) | the reader's own documents and **writes made offline** (sent when the connection returns, even after a reload) | on sign-out (unless unsynced writes remain and the reader chose to sign out anyway) |
| localStorage / sessionStorage, `readmood:<uid>:<name>` | fast first paint: shelves, sessions, plan per year, profile (no photo), custom books, mood feedback, Discover filters and last mood, discovered-book details, search results, books in the personal rows | on sign-out, and on sign-in for every other account |

Signed-out use is stored under `readmood:visitor:<name>` and merged into the account at the next sign-in.
Device-level keys that are not personal keep their own names: theme, first-touch source
(`readmood_first_touch`), a pending gift claim before sign-up, the quote cache, gift-opened flags.

## What follows the reader to every device

| Data | Firestore path |
|---|---|
| Shelves, reading progress | `users/{uid}/shelf/{bookId}` |
| Reading sessions (incl. moods) | `users/{uid}/sessions/{id}` |
| Yearly goal | `users/{uid}/plans/{year}` |
| "Fits my mood" / "Not my mood" | `users/{uid}/moodFeedback/{encoded bookId}` (new) |
| Books added by hand | `users/{uid}/customBooks/{id}` (new) |
| Discover filters + last searched mood | `users/{uid}/settings/discover` (new) |
| Recent Discover moods | `users/{uid}/recentMoods/{id}` |
| Profile photo uploaded in Settings | `users/{uid}/avatar/current` `{dataUrl}` (new; was inline in `users/{uid}` and in localStorage) |

The project has no Cloud Storage bucket (a new one needs the paid Blaze plan), so the
resized 512 px photo stays in Firestore, in its own document, and never in localStorage.
`users/{uid}.photoURL` keeps only real URLs (e.g. the Google photo). Old inline photos
move to `avatar/current` the first time the profile is read.

## Saving

Every write goes through `persist()` (`src/api/syncStatus.ts`) and the header shows:
**Saving…**, **Saved**, **Will sync when online** (offline; queued on disk),
**Couldn't save, retrying** (transient errors, retried with backoff), or
**Couldn't save** (refused, e.g. by the rules; also logged).

## Sign-out

`signOutUser()` waits up to 4 s for queued writes. If some are still queued (offline) it
asks first: signing out anyway keeps them on disk for this account's next sign-in here.
Then it signs out, removes `readmood:<uid>:*`, clears Firestore's offline cache and reloads.
A sign-out that happened elsewhere (the admin page, another tab) is cleaned up on the next
page load (`readmood:device:lastUid`).

## One-time migration of the old shared keys

Builds before this one used unscoped keys (`readmood_local_shelves_v2`, `readmood_sessions`,
`readmood_profile`, `readmood_reading_plan_<year>`, `readmood_custom_books_v1`,
`readmood_mood_feedback_v1`, `readmood_last_discover_mood_v1`, `readmood_discovered_books_v2`,
`readmood_discover_filters_v1`, …). At sign-in (`src/api/migrateLegacy.ts`):

- items missing from the account are uploaded; for items in both, the newer copy wins
  (`updatedAt` / `timestamp`); old shelf items have no timestamp, so the account's copy is kept;
- the keys are deleted only after every write reached the server (retried next sign-in otherwise);
- these keys were shared by every account on the device, so they are **not** uploaded when they
  look like another account's (the old profile cache names another username, or both sides have
  books and none overlap). They stay unread and are removed after 30 days.

## Tests

- `src/api/readerData.test.ts`: cache scoping, clearing, merge rules, ownership, save status.
- `tests/rules/isolation.rules.test.ts`: each reader reads/writes only `users/{their uid}/**`,
  including the new paths, and their field rules (`npm run test:rules`).
- `tests/e2e/readerData.e2e.mjs` (`npm run test:e2e:reader`): two browsers on one account,
  two accounts on one browser (the page is watched every 25 ms for the other account's data),
  offline then online, and the legacy-key migration.
