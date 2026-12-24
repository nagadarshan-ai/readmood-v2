/**
 * Anonymous usage events, sent to /api/events for signed-in readers only.
 *
 * What is sent: the event name and a few fixed choices (mapped mood, language
 * filter, minute/page buckets, better/same/worse). Never mood text, notes, book
 * titles or gift messages. The single exception is search_miss, which sends the
 * search so the server can normalise it; the server stores the text only after
 * 3 different readers searched for it, and never inside an event.
 *
 * Readers can switch this off in Settings (users/{uid}/settings/privacy). The
 * server checks that setting too, so a stale tab can't record an opted-out reader.
 * No third-party trackers, cookies or referrer URLs are used.
 */
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db } from './firebase';
import type { ClientEventType, SearchLanguage, SearchMood } from '../../shared/analytics/events.ts';
import { firstTouchSource } from './firstTouch';
import { authHeader, postJson, readJson } from './http';
import { devWarn } from './deployEnv';
import { readCache, removeCache, writeCache } from './readerCache';
import { utcDay } from '../../shared/format.ts';

// Per-account local mirrors (readerCache.ts); the reader's choice itself lives in
// users/{uid}/settings/privacy and is loaded at sign-in.
let optedOut = false;

function send(type: ClientEventType, props: Record<string, string> = {}, extra: Record<string, string> = {}, wait = false): Promise<void> {
  const user = auth.currentUser;
  if (!user || (optedOut && type !== 'account_deleted')) return Promise.resolve();
  const p = authHeader(user)
    .then((headers) => postJson('/api/events', { type, props, ...extra }, { headers, keepalive: true }))
    .then(async (res) => {
      if (res.ok) return;
      const body = await readJson<{ code?: string; error?: string }>(res);
      const code = body.code || `http_${res.status}`;
      devWarn(
        `events:${code}`,
        `[ReadMood analytics] "${type}" was not recorded: ${res.status} ${code}.` +
          (code === 'analytics_unconfigured' ? ' Set ANALYTICS_HMAC_SECRET for this environment in Vercel, then redeploy.' : '') +
          ' (Shown in development and preview only; readers never see this.)'
      );
    })
    .catch((err) => {
      devWarn('events:network', `[ReadMood analytics] "${type}" could not be sent:`, (err as Error)?.message || err);
    }); // analytics never interrupts the reader
  return wait ? p : Promise.resolve();
}

export function track(type: Exclude<ClientEventType, 'search_miss' | 'account_deleted'>, props: Record<string, string> = {}): void {
  void send(type, props);
}

// ---- Search context: the last mood search, attached to feedback events --------

let searchContext: { mood: SearchMood; language: SearchLanguage } = { mood: 'other', language: 'any' };

export function trackMoodSearch(mood: SearchMood | null, language: SearchLanguage): void {
  searchContext = { mood: mood ?? 'other', language };
  track('mood_search', searchContext);
}
export function trackResults(found: boolean, query: string): void {
  if (found) track('results_shown', searchContext);
  else void send('search_miss', searchContext, { query: query.slice(0, 200) });
}
export function trackFeedback(fits: boolean): void {
  track(fits ? 'fits_my_mood' : 'not_my_mood', searchContext);
}

// ---- Buckets (mirrors shared/analytics/events.ts) --------------------------------

export { minutesBucket, pagesBucket, liftFromHelped } from '../../shared/analytics/events.ts';

// ---- Session start: once per day -----------------------------------------------

export function trackSessionStart(): void {
  const today = utcDay();
  if (readCache<string | null>('sessionStartDay', null) === today) return;
  writeCache('sessionStartDay', today);
  track('session_start');
}

export function trackSignup(): void {
  track('signup', { source: firstTouchSource() });
}

/** Awaited before the account is deleted, while the ID token still works. */
export function trackAccountDeleted(): Promise<void> {
  return send('account_deleted', {}, {}, true);
}

// ---- Reader choice: usage analytics on/off -------------------------------------

export function isUsageAnalyticsOn(): boolean {
  return !optedOut;
}

function remember(off: boolean) {
  optedOut = off;
  if (off) writeCache('analyticsOff', true);
  else removeCache('analyticsOff');
}

/** Reads the saved choice for the signed-in reader (default: on). */
export async function loadUsageAnalyticsPreference(): Promise<boolean> {
  const user = auth.currentUser;
  if (!user) return !optedOut;
  // The cached choice first (offline), then the account's saved choice.
  optedOut = readCache<boolean>('analyticsOff', false) === true;
  try {
    const snap = await getDoc(doc(db, 'users', user.uid, 'settings', 'privacy'));
    remember(snap.exists() && snap.data()?.usageAnalytics === false);
  } catch {}
  return !optedOut;
}

export async function setUsageAnalytics(on: boolean): Promise<void> {
  remember(!on);
  const user = auth.currentUser;
  if (!user) return;
  await setDoc(doc(db, 'users', user.uid, 'settings', 'privacy'), { usageAnalytics: on, updatedAt: new Date().toISOString() });
}

/** The reader's support ID (r_…), which admins can use to find the account. */
export async function getReaderId(): Promise<string | null> {
  const user = auth.currentUser;
  if (!user) return null;
  try {
    const res = await fetch('/api/events?route=reader-id', { headers: await authHeader(user) });
    if (!res.ok) {
      const body = await readJson<{ code?: string }>(res);
      devWarn(`reader-id:${body.code || res.status}`, `[ReadMood analytics] reader id unavailable: ${res.status} ${body.code || ''}`.trim());
      return null;
    }
    return ((await res.json()) as { readerId?: string }).readerId ?? null;
  } catch {
    return null;
  }
}
