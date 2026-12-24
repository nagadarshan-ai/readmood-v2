# Setting up ReadMood V2

This repo starts with a placeholder Firebase project (`demo-readmood-v2`), so it
can never read or change data in the original ReadMood app. Until you do the
steps below, sign-in, Library, Insights, gifts and `/admin` do not work.
Mood search works signed out.

1. **Create a new Firebase project** at https://console.firebase.google.com. Do not reuse the original one.
   Stay on the free Spark plan and don't link a billing account.
2. **Turn on sign-in**: Authentication → Sign-in method → Email/Password and Google.
3. **Create a Firestore database** and keep the default ID, `(default)`. Only that one is free: a database
   with a custom name needs billing turned on. Choose Standard edition,
   production mode and a region near your readers. The region can't be changed later.
4. **Add a web app** in Project settings and copy its config values into `firebase-applet-config.json`.
   These values are public by design.
5. **Replace the project ID** `demo-readmood-v2` with yours everywhere it appears in the repo. It is in
   `server/firebaseAdmin.ts`, `vercel.json` (`frame-src`), `package.json`, `tests/e2e/` and the docs.
6. **Deploy the database rules**: `npx firebase deploy --only firestore --project <your-project-id>`.
7. **Create a new Vercel project** from this repo and set the variables listed in `README.md`, with new
   values. At minimum: `FIREBASE_SERVICE_ACCOUNT` (new project's key), `FIRESTORE_DATABASE_ID=(default)`,
   `ANALYTICS_HMAC_SECRET`, `CRON_SECRET`, `GEMINI_API_KEY`, `GOOGLE_BOOKS_API_KEY`.
8. **Set `APP_URL`** in Vercel to V2's own address. Without it, account emails link to the original site.
9. **Add V2's domain** in Firebase → Authentication → Settings → Authorized domains.

The app doesn't need Cloud Storage, which requires the paid Blaze plan. Skip it, leave
`FIREBASE_STORAGE_BUCKET` empty and don't deploy `storage.rules`.

## Keeping it free

- **Firebase Spark plan**: 1 GiB stored, 50,000 reads and 20,000 writes a day.
- **Vercel Hobby plan**: free within its monthly limits; the nightly job runs once a day, which Hobby allows.
- **Gemini key**: create it in Google AI Studio in a project without billing. Google uses free-tier prompts to
  improve its products, and those prompts include the mood text readers type. Without a key, or past the
  limit, the app uses its built-in book lists.
- **Not needed**: Cloud Storage, a custom domain, and the offline book-data pipeline (Neon and a storage bucket).

Never commit the service-account key file or put secret keys in this public repo.

The original address, `readmode.vercel.app`, is still written in `index.html`, `vercel.json`,
`server/guard.ts`, `server/email/authEmail.ts`, some tests and the docs. Change it once V2 has its own address.
