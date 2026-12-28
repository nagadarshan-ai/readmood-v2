/**
 * The reader's daily reading time in their Google Calendar, which then notifies them.
 *
 * Google asks the reader's permission in its own window. We ask only for
 * calendar.app.created: ReadMood can make a calendar and change that one, and can't see
 * any other. The access token stays in this browser and is never saved, so each change
 * asks Google again.
 */
import firebaseConfig from '../../firebase-applet-config.json';
import { READING_CALENDAR, READING_EVENT_ID, readingEvent } from '../utils/readingEvent';

const SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';
const API = 'https://www.googleapis.com/calendar/v3/calendars';

interface TokenResponse {
  access_token?: string;
  error?: string;
}
interface GoogleOAuth {
  initTokenClient(config: {
    client_id: string;
    scope: string;
    callback: (res: TokenResponse) => void;
    error_callback: (err: { type: string }) => void;
  }): { requestAccessToken(): void };
  hasGrantedAllScopes(res: TokenResponse, scope: string): boolean;
}
const google = () => (window as { google?: { accounts?: { oauth2?: GoogleOAuth } } }).google?.accounts?.oauth2;

let loading: Promise<GoogleOAuth> | null = null;

/** Loads Google's permission window code. Call it before the tap that needs it, or browsers may block the window. */
export function prepareGoogle(): Promise<GoogleOAuth> {
  // The Google sign-in button may have loaded the same code already (googleIdentity.ts).
  const ready = google();
  if (ready) return Promise.resolve(ready);
  loading ??= new Promise<GoogleOAuth>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      loading = null;
      script.remove();
      reject(new Error('Google couldn’t be reached. Check your connection, or any ad blocker, and try again.'));
    };
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => {
      const oauth = google();
      if (oauth) resolve(oauth);
      else fail();
    };
    script.onerror = fail;
    document.head.append(script);
  });
  return loading;
}

async function askPermission(): Promise<string> {
  const oauth = await prepareGoogle();
  return new Promise((resolve, reject) => {
    oauth
      .initTokenClient({
        client_id: firebaseConfig.oAuthClientId,
        scope: SCOPE,
        callback: (res) => {
          if (res.access_token && oauth.hasGrantedAllScopes(res, SCOPE)) resolve(res.access_token);
          else reject(new Error('Google Calendar wasn’t allowed, so nothing was changed.'));
        },
        error_callback: ({ type }) =>
          reject(
            new Error(
              type === 'popup_failed_to_open'
                ? 'Your browser blocked Google’s window. Allow pop-ups for ReadMood and try again.'
                : 'Google’s window was closed before you allowed it, so nothing was changed.'
            )
          ),
      })
      .requestAccessToken();
  });
}

/** Calls Google. `null` means that the calendar isn't in this Google account. */
async function call<T>(token: string, method: string, path: string, body?: object): Promise<T | null> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  if (res.status === 404 || res.status === 410) return null;
  if (!res.ok) {
    console.error('[calendar] Google answered', res.status);
    throw new Error('Google Calendar didn’t accept the change. Please try again in a few minutes.');
  }
  return res.status === 204 ? ({} as T) : res.json();
}

/**
 * Puts the reading time in the reader's calendar, or moves the one already there.
 * `save` stores the calendar's id; if that fails, a calendar made here is removed again.
 */
export async function putReadingTime(
  calendarId: string | null,
  time: string,
  minutes: number,
  save: (calendarId: string) => Promise<void>
): Promise<void> {
  const token = await askPermission();
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const event = readingEvent(time, minutes, timeZone, window.location.origin);
  if (calendarId && (await call(token, 'PUT', `/${encodeURIComponent(calendarId)}/events/${READING_EVENT_ID}`, event))) {
    return save(calendarId);
  }
  const made = await call<{ id: string }>(token, 'POST', '', { summary: READING_CALENDAR, timeZone });
  if (!made) throw new Error('Google Calendar isn’t available for this Google account.');
  const path = `/${encodeURIComponent(made.id)}`;
  try {
    if (!(await call(token, 'POST', `${path}/events`, { ...event, id: READING_EVENT_ID }))) {
      throw new Error('Google Calendar didn’t accept the change. Please try again in a few minutes.');
    }
    await save(made.id);
  } catch (err) {
    await call(token, 'DELETE', path).catch(() => {});
    throw err;
  }
}

/** Deletes ReadMood's calendar. False when it isn't in the Google account the reader chose. */
export async function removeReadingTime(calendarId: string): Promise<boolean> {
  return (await call(await askPermission(), 'DELETE', `/${encodeURIComponent(calendarId)}`)) !== null;
}
