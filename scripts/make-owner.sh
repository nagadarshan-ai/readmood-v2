#!/usr/bin/env bash
# Makes one ReadMood account the first owner of /admin, from Google Cloud Shell
# (https://shell.cloud.google.com). Needs no key file: it uses the Google account
# you are signed in with, which must own the Firebase project.
#
#   bash scripts/make-owner.sh you@example.com
#
# The account must already exist in the app, with a verified email (Google
# sign-in counts). After this, owners add or remove admins from /admin.
# With a key file on your own computer, scripts/make-admin.ts does the same.
set -euo pipefail

email="${1:-}"
project="${2:-readmood-v2}"
if [[ "$email" != *@* ]]; then
  echo "Usage: bash scripts/make-owner.sh <email> [firebase-project-id]" >&2
  exit 1
fi

if [[ -n "${FIREBASE_AUTH_EMULATOR_HOST:-}" ]]; then
  base="http://$FIREBASE_AUTH_EMULATOR_HOST/identitytoolkit.googleapis.com"
  token=owner
else
  base="https://identitytoolkit.googleapis.com"
  token="$(gcloud auth print-access-token)"
fi

call() { # <method> <json body>
  curl -sS --fail-with-body -X POST "$base/v1/projects/$project/accounts:$1" \
    -H "Authorization: Bearer $token" -H "x-goog-user-project: $project" \
    -H 'content-type: application/json' -d "$2" || { echo >&2; echo "Firebase refused the request (see above)." >&2; exit 1; }
}

user="$(call lookup "$(jq -n --arg e "$email" '{email: [$e]}')" | jq -c '.users[0] // empty')"
if [[ -z "$user" ]]; then
  echo "No account uses $email. Sign in to the app with it first, then run this again." >&2
  exit 1
fi
if [[ "$(jq -r '.emailVerified // false' <<<"$user")" != true ]]; then
  echo "$email is not verified yet. Verify it (or sign in with Google), then run this again." >&2
  exit 1
fi

# Keep any other custom claims the account has.
call update "$(jq '{localId, customAttributes: (((.customAttributes // "{}") | fromjson) + {role: "owner"} | tojson)}' <<<"$user")" >/dev/null
echo "Done: $email is now the owner. Sign out of the app, sign in again, then open /admin."
