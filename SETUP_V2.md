# Setting up ReadMood V2

V2 has its own Firebase project, `readmood-v2`, so it can never read or change data in the
original ReadMood app. The project ID and web config are already in the code
(`firebase-applet-config.json`; those values are public by design).

1. **Firebase project**: done. Stay on the free Spark plan and don't link a billing account.
2. **Sign-in**: Authentication → Sign-in method → Email/Password and Google. Done.
3. **Firestore database**: done, with the ID `(default)`. Only that one is free: a database with a custom
   name needs billing turned on.
4. **Publish the security rules**: copy all of [`firestore.rules`](firestore.rules) into Firestore →
   Rules and press Publish (or run `npx firebase deploy --only firestore --project readmood-v2`). No indexes are needed.
5. **Import this repo into Vercel** as a new project and set these variables, with values made for V2:
   `FIREBASE_SERVICE_ACCOUNT`, `FIRESTORE_DATABASE_ID` = `(default)`, `SARVAM_API_KEY`,
   `ANALYTICS_HMAC_SECRET`, `CRON_SECRET`, `RATE_LIMIT_SALT`, and optionally `GOOGLE_BOOKS_API_KEY`.
   `README.md` explains each one.
6. **Add V2's Vercel address** in Firebase → Authentication → Settings → Authorized domains.
7. **Set `APP_URL`** in Vercel to V2's address (`https://…`) and redeploy.
8. **Make yourself the first admin** (after step 5): sign in to V2 with Google once, open
   [Google Cloud Shell](https://shell.cloud.google.com) with the Google account that owns the Firebase
   project, and run this with your sign-in email. It needs no key file:

   ```sh
   git clone https://github.com/nagadarshan-ai/readmood-v2 && bash readmood-v2/scripts/make-owner.sh you@example.com
   ```

   Then sign out of V2, sign in again and open `/admin`.

The app doesn't need Cloud Storage, which requires the paid Blaze plan. Skip it, leave
`FIREBASE_STORAGE_BUCKET` empty and don't deploy `storage.rules`.

## Keeping it free

- **Firebase Spark plan**: 1 GiB stored, 50,000 reads and 20,000 writes a day.
- **Vercel Hobby plan**: free within its monthly limits; the nightly job runs once a day, which Hobby allows.
- **Sarvam key**: create it at https://indus.sarvam.ai/key-management. New accounts get ₹100 of free credits,
  which don't expire. After that you buy credits. Each new mood search uses a little credit; repeated
  searches are cached for 30 minutes. Each new reason read aloud costs about ₹0.60 (₹3 per 1,000 characters). Without a key or credits, the app has only its own catalogue, which is empty until the new dataset is added.
  The moods readers type are sent to Sarvam.
  Searches in the 12 Indian languages that 105B doesn't write also use Sarvam Translate (₹2 per 1,000
  characters, so roughly ₹1-2 a search). 105B's own share is a small fraction of a rupee.
- **After a change to `firestore.rules`** (such as the language list): publish it again as in step 4, before the
  new code goes live. Until then Firestore refuses to save filters and reading sessions in the new languages.
- **Not needed**: Cloud Storage, a custom domain, and the offline book-data pipeline (Neon and a storage bucket).

## What Sarvam keeps

Recordings made with the Speak button are sent to Sarvam, like the moods readers type. The Listen button sends the
book's title and the reason shown. Sarvam keeps API data until you
set a period: choose it in Sarvam under Settings → Workspace → Data policy.

Never commit the service-account key file or put secret keys in this public repo.
