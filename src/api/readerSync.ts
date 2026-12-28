/**
 * Keeps this device in step with the signed-in reader's account.
 *
 * On every auth change:
 *  - signed out (or a different account signed in): the previous account's
 *    cache is removed from this device;
 *  - signed in: any other account's leftover cache is removed, live listeners
 *    start for the data that used to be device-only (mood feedback, custom
 *    books, Discover settings), writes queued offline before this page load are
 *    shown as "Will sync when online", and old unscoped / visitor data on this
 *    device is merged into the account once (migrateLegacy.ts).
 *
 * Imported once for its side effects (src/api/index.ts).
 */
import { forgetThisBrowser } from './reminders';
import { onAuthStateChanged } from 'firebase/auth';
import { collection, doc, limit, onSnapshot, orderBy, query, waitForPendingWrites } from 'firebase/firestore';
import { auth, db } from './firebase';
import { announce, clearOtherAccounts, clearReaderCache, readCache, writeCache } from './readerCache';
import { trackQueuedWrites } from './syncStatus';
import { migrateDeviceData } from './migrateLegacy';
import { mergeAccountFilters } from '../../shared/filters.ts';
import { errorSummary } from '../../shared/redact.ts';

export const FEEDBACK_EVENT = 'readmood:feedback-updated';
export const DISCOVER_SETTINGS_EVENT = 'readmood:discover-settings-updated';

let currentUid: string | null = null;
let unsubs: (() => void)[] = [];

/**
 * The account this device last synced with. Lets a page load clean up after a
 * sign-out that happened elsewhere (the admin page, a closed tab, a revoked session).
 */
const LAST_UID_KEY = 'readmood:device:lastUid';
const lastUid = {
  get: (): string | null => {
    try {
      return localStorage.getItem(LAST_UID_KEY);
    } catch {
      return null;
    }
  },
  set: (uid: string | null) => {
    try {
      if (uid) localStorage.setItem(LAST_UID_KEY, uid);
      else localStorage.removeItem(LAST_UID_KEY);
    } catch {
      // ignore
    }
  },
};

const fire = (name: string) => {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(name));
};

function listen(uid: string) {
  const mine = () => auth.currentUser?.uid === uid;
  const warn = (what: string) => (err: unknown) => console.warn(`[ReadMood] ${what} listener stopped:`, errorSummary(err, 120));

  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'moodFeedback'), orderBy('timestamp', 'desc'), limit(200)),
      (snap) => {
        if (!mine()) return;
        writeCache('moodFeedback', snap.docs.map((d) => d.data()), { scope: uid });
        announce('moodFeedback');
        fire(FEEDBACK_EVENT);
      },
      warn('mood feedback')
    ),
    onSnapshot(
      collection(db, 'users', uid, 'customBooks'),
      (snap) => {
        if (!mine()) return;
        const books = snap.docs.map((d) => d.data()).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        writeCache('customBooks', books, { scope: uid });
        announce('customBooks');
        fire('readmood:data-updated');
      },
      warn('custom books')
    ),
    onSnapshot(
      doc(db, 'users', uid, 'settings', 'discover'),
      (snap) => {
        if (!mine() || !snap.exists()) return;
        const d = snap.data();
        if (d.filters) {
          const merged = mergeAccountFilters(d.filters, readCache<unknown>('discoverFilters', null, { scope: uid }));
          writeCache('discoverFilters', merged, { scope: uid });
        }
        if (typeof d.lastMood === 'string' && typeof d.lastMoodAt === 'string') {
          writeCache('lastDiscoverMood', { mood: d.lastMood, at: d.lastMoodAt }, { scope: uid });
        }
        announce('discoverFilters');
        fire(DISCOVER_SETTINGS_EVENT);
      },
      warn('Discover settings')
    )
  );
}

function stop() {
  unsubs.forEach((u) => u());
  unsubs = [];
}

let started = false;

onAuthStateChanged(auth, (user) => {
  const uid = user?.uid ?? null;
  if (started && uid === currentUid) return;
  // On the first report of this page load, compare with the last account this device synced.
  const previous = started ? currentUid : lastUid.get();
  started = true;
  currentUid = uid;
  stop();
  if (previous && previous !== uid) {
    clearReaderCache(previous);
    void forgetThisBrowser();
  }
  lastUid.set(uid);
  if (!uid) return;
  clearOtherAccounts(uid);
  listen(uid);
  trackQueuedWrites(waitForPendingWrites(db));
  void migrateDeviceData(uid).catch((err) => console.warn('[ReadMood] could not move device data to your account:', errorSummary(err, 120)));
});

/** The account this device is currently synced with (tests and sign-out). */
export function syncedUid(): string | null {
  return currentUid;
}
