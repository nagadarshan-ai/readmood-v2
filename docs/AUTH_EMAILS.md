# Branded account emails and the /auth/action page

ReadMood sends its own password-reset and email-verification emails, styled in the
app's theme. The links in them open ReadMood's own page at `/auth/action` instead of
Firebase's default `firebaseapp.com` page.

```
"Forgot password?" / sign-up / admin "Reset password"
  └─ POST /api/auth/email {kind: reset|verify}        (rewritten to api/events.ts?route=auth-email)
       server: rate limit → Firebase Admin generate*Link → rewrite to <site>/auth/action?mode=…&oobCode=…
              → render shared/email/authEmails.ts → send over SMTP (server/email/smtp.ts)
       503 email_unconfigured → the client sends Firebase's built-in email instead
/auth/action (src/auth/AuthActionPage.tsx, lazy chunk)
  resetPassword → new-password form; verifyEmail / verifyAndChangeEmail → confirmed;
  recoverEmail / revertSecondFactorAddition → asks before applying
```

No new Vercel function: the endpoint shares `api/events.ts` (11 of 12 functions are used).

## Setup

1. **Gmail app password**: on the Google account that will send the email, turn on
   2-Step Verification, then open https://myaccount.google.com/apppasswords, create one named
   `ReadMood` and copy the 16 letters.
2. **Vercel → Settings → Environment Variables** (Production and Preview):
   `SMTP_USER` = that Gmail address, `SMTP_PASS` = the app password. Redeploy.
3. **Firebase's own emails** should also open the branded page: Firebase console →
   Authentication → Templates → any template → pencil → **Customize action URL** →
   `https://readmood-v2.vercel.app/auth/action` → Save. Do this *after* the deploy that includes
   `/auth/action`, or links will 404.

Gmail allows about 500 emails a day from a personal account. Limits per hour: 10 per IP,
3 resets per email address, 3 verifications per reader.

## Security notes

- The reset endpoint always answers `{ ok: true }`, so it never reveals whether an account exists.
- Links only ever point at `APP_URL`, `readmood-v2.vercel.app`, `AUTH_EMAIL_HOSTS` or localhost
  (never a host taken from an untrusted header).
- `/auth/action` removes the one-time code from the address bar on load, and is served with
  `no-store`, `noindex` and `Referrer-Policy: no-referrer`.
