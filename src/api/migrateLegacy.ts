/**
 * One-time move of reader data that this device kept outside the account.
 *
 * Two sources, both merged into users/{uid}/… when a reader signs in:
 *  1. legacy: the old unscoped keys (readmood_local_shelves_v2, readmood_sessions, …)
 *     written by builds before per-account caching;
 *  2. visitor: what was saved here while signed out (readmood:visitor:…).
 *
 * Merge rules (no duplicates; the newer copy wins):
 *  - shelf items by bookId: added when missing; replaced only when the local copy
 *    has a newer updatedAt (old items have none, so the account's copy is kept);
 *  - sessions by id: added when missing; mood answers missing in the account are filled in;
 *  - plans by year, mood feedback by book, Discover mood: newer updatedAt / timestamp wins;
 *  - custom books by id and Discover filters: added when missing.
 * The source keys are deleted only after every write reached the server.
 *
 * Legacy keys were shared by every account on the device, so they may belong to
 * someone else. They are uploaded only when nothing says they belong to another
 * account (see ownership()); otherwise they are left unread, and removed after 30 days.
 */
import { clampInt, countedBookMinutes, countedMinutes, countedPages, MAX_BOOK_MINUTES, MAX_BOOK_PAGES, STORED_NOTES_MAX } from '../../shared/limits.ts';
import { collection, doc, DocumentReference, getDoc, getDocs, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import { persist } from './syncStatus';
import { readCache, writeCache, clearReaderCache, VISITOR, announce } from './readerCache';
import type { Book, ReadingPlan, ReadingSession, ShelfItem } from './types';
import type { MoodFeedbackItem } from './moodFeedback';
import { forAccount, sanitizeFilters, type DiscoverFilters } from '../../shared/filters.ts';
import { isMoodId } from '../../shared/moodMemory/moods.ts';

export const LEGACY_KEYS = {
  shelves: 'readmood_local_shelves_v2',
  sessions: 'readmood_sessions',
  profile: 'readmood_profile',
  customBooks: 'readmood_custom_books_v1',
  moodFeedback: 'readmood_mood_feedback_v1',
  lastDiscover: 'readmood_last_discover_mood_v1',
  discovered: 'readmood_discovered_books_v2',
  filters: 'readmood_discover_filters_v1',
  prompts: 'readmood_mood_prompts_enabled_v1',
  analyticsOff: 'readmood_usage_analytics_off',
  sessionDay: 'readmood_session_start_day',
} as const;
const LEGACY_PREFIXES = ['readmood_reading_plan_', 'readmood_pipe_v3_'];
const LEGACY_SESSION_KEYS = ['readmood_discover_active_session_v1'];
const PARKED_AT_KEY = 'readmood:legacy:parkedAt';
const PARK_DAYS = 30;
const SYNC_TIMEOUT_MS = 20_000;

export interface DeviceData {
  shelves: ShelfItem[];
  sessions: ReadingSession[];
  plans: ReadingPlan[];
  customBooks: Book[];
  moodFeedback: MoodFeedbackItem[];
  lastDiscover: { mood: string; at: string } | null;
  filters: DiscoverFilters | null;
  discovered: Book[];
  /** username from the old profile cache, used only to tell whose data this is. */
  profileUsername: string | null;
}

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]).filter((x) => x && typeof x === 'object') : []);

function rawJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function localKeys(): string[] {
  const out: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k) out.push(k);
    }
  } catch {
    // storage unavailable
  }
  return out;
}

export function readLegacy(): DeviceData {
  const plans = localKeys()
    .filter((k) => k.startsWith('readmood_reading_plan_'))
    .map((k) => rawJson(k) as ReadingPlan | null)
    .filter((p): p is ReadingPlan => Boolean(p && typeof p === 'object' && p.year));
  const last = rawJson(LEGACY_KEYS.lastDiscover) as { mood?: unknown; at?: unknown } | null;
  const filters = rawJson(LEGACY_KEYS.filters);
  const profile = rawJson(LEGACY_KEYS.profile) as { username?: unknown } | null;
  return {
    shelves: arr<ShelfItem>(rawJson(LEGACY_KEYS.shelves)).filter((s) => typeof s.bookId === 'string'),
    sessions: arr<ReadingSession>(rawJson(LEGACY_KEYS.sessions)).filter((s) => typeof s.id === 'string'),
    plans,
    customBooks: arr<Book>(rawJson(LEGACY_KEYS.customBooks)).filter((b) => typeof b.id === 'string'),
    moodFeedback: arr<MoodFeedbackItem>(rawJson(LEGACY_KEYS.moodFeedback)).filter((f) => typeof f.bookId === 'string'),
    lastDiscover: last && typeof last.mood === 'string' && typeof last.at === 'string' ? { mood: last.mood, at: last.at } : null,
    filters: filters ? sanitizeFilters(filters) : null,
    discovered: arr<Book>(rawJson(LEGACY_KEYS.discovered)),
    profileUsername: typeof profile?.username === 'string' ? profile.username : null,
  };
}

export function readVisitor(): DeviceData {
  const o = { scope: VISITOR };
  const plans = localKeys()
    .filter((k) => k.startsWith(`readmood:${VISITOR}:plan:`))
    .map((k) => rawJson(k) as ReadingPlan | null)
    .filter((p): p is ReadingPlan => Boolean(p && p.year));
  const last = readCache<{ mood?: string; at?: string } | null>('lastDiscoverMood', null, o);
  const filters = readCache<unknown>('discoverFilters', null, o);
  return {
    shelves: arr<ShelfItem>(readCache('shelves', [], o)),
    sessions: arr<ReadingSession>(readCache('sessions', [], o)),
    plans,
    customBooks: arr<Book>(readCache('customBooks', [], o)),
    moodFeedback: arr<MoodFeedbackItem>(readCache('moodFeedback', [], o)),
    lastDiscover: last?.mood && last.at ? { mood: last.mood, at: last.at } : null,
    filters: filters ? sanitizeFilters(filters) : null,
    discovered: arr<Book>(readCache('discoveredBooks', [], o)),
    profileUsername: null,
  };
}

/** True when there is nothing worth uploading (discovered books are only a cache). */
export function isEmpty(d: DeviceData): boolean {
  return !d.shelves.length && !d.sessions.length && !d.plans.length && !d.customBooks.length && !d.moodFeedback.length && !d.lastDiscover && !d.filters;
}

export function hasLegacyData(): boolean {
  const keys = localKeys();
  return (
    Object.values(LEGACY_KEYS).some((k) => keys.includes(k)) ||
    keys.some((k) => LEGACY_PREFIXES.some((p) => k.startsWith(p)))
  );
}

export function removeLegacy(): void {
  try {
    Object.values(LEGACY_KEYS).forEach((k) => localStorage.removeItem(k));
    localKeys()
      .filter((k) => LEGACY_PREFIXES.some((p) => k.startsWith(p)))
      .forEach((k) => localStorage.removeItem(k));
    localStorage.removeItem(PARKED_AT_KEY);
  } catch {
    // ignore
  }
  try {
    LEGACY_SESSION_KEYS.forEach((k) => sessionStorage.removeItem(k));
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// Ownership of legacy data

export interface Remote {
  shelf: Map<string, ShelfItem & { updatedAt?: string }>;
  sessions: Map<string, ReadingSession>;
  plans: Map<string, ReadingPlan>;
  customBooks: Set<string>;
  moodFeedback: Map<string, MoodFeedbackItem>;
  discover: { filters?: unknown; lastMood?: string; lastMoodAt?: string } | null;
  username: string | null;
  defaultUsername: string | null;
}

/**
 * 'mine' unless something shows the legacy data came from another account:
 *  - the old profile cache names a different username, or
 *  - both the account and the device have shelf / session data and none of it overlaps
 *    (the device copy was a mirror of whoever signed in last).
 */
export function ownership(local: DeviceData, remote: Remote): 'mine' | 'foreign' {
  if (local.profileUsername) {
    const expected = [remote.username, remote.defaultUsername].filter(Boolean);
    if (expected.length && !expected.includes(local.profileUsername)) return 'foreign';
  }
  const localIds = [...local.shelves.map((s) => `b:${s.bookId}`), ...local.sessions.map((s) => `s:${s.id}`)];
  const remoteIds = new Set([...[...remote.shelf.keys()].map((k) => `b:${k}`), ...[...remote.sessions.keys()].map((k) => `s:${k}`)]);
  if (localIds.length && remoteIds.size && !localIds.some((id) => remoteIds.has(id))) return 'foreign';
  return 'mine';
}

// ---------------------------------------------------------------------------
// Merge plan

const SESSION_KEYS = ['id', 'bookId', 'pagesRead', 'durationMinutes', 'date', 'notes', 'createdAt', 'moodBefore', 'moodAfter', 'moodSource', 'helped', 'attrs'] as const;
const MOOD_KEYS = ['moodBefore', 'moodAfter', 'moodSource', 'helped'] as const;

/** Only the fields the sessions rule accepts, with mood values checked and impossible numbers left out. */
export function cleanSession(s: ReadingSession): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of SESSION_KEYS) if ((s as unknown as Record<string, unknown>)[k] !== undefined && (s as unknown as Record<string, unknown>)[k] !== null) out[k] = (s as unknown as Record<string, unknown>)[k];
  if ('moodBefore' in out && !isMoodId(out.moodBefore)) delete out.moodBefore;
  if ('moodAfter' in out && !isMoodId(out.moodAfter)) delete out.moodAfter;
  if ('moodSource' in out && !['discover', 'manual'].includes(String(out.moodSource))) delete out.moodSource;
  if ('helped' in out && ![-1, 0, 1].includes(out.helped as number)) delete out.helped;
  if ('durationMinutes' in out) out.durationMinutes = countedMinutes(s);
  if ('pagesRead' in out) out.pagesRead = countedPages(s);
  if (typeof out.notes === 'string') out.notes = out.notes.slice(0, STORED_NOTES_MAX);
  return out;
}

/** A shelf book the shelf rule accepts: impossible numbers are recounted from the device's own sessions. */
function cleanShelfItem(s: ShelfItem, sessions: ReadingSession[]): Record<string, unknown> {
  const out = strip(s);
  if ('totalPages' in out) out.totalPages = clampInt(s.totalPages, 0, MAX_BOOK_PAGES);
  if ('pagesRead' in out) out.pagesRead = clampInt(s.pagesRead, 0, MAX_BOOK_PAGES);
  if ('minutesRead' in out) out.minutesRead = Math.min(MAX_BOOK_MINUTES, countedBookMinutes(s, sessions));
  if (typeof out.notes === 'string') out.notes = out.notes.slice(0, STORED_NOTES_MAX);
  return out;
}

const newer = (a?: string, b?: string) => Boolean(a && (!b || a > b));

export type Write = { path: string[]; data: Record<string, unknown>; merge?: boolean };

/** Firestore doc id for a book id in moodFeedback (ids may contain characters Firestore refuses). */
export const feedbackDocId = (bookId: string) => encodeURIComponent(bookId).slice(0, 700) || 'book';

const strip = (o: unknown): Record<string, unknown> => JSON.parse(JSON.stringify(o ?? {}));

export function planWrites(uid: string, local: DeviceData, remote: Remote): Write[] {
  const u = ['users', uid];
  const out: Write[] = [];
  for (const s of local.shelves) {
    const r = remote.shelf.get(s.bookId);
    const lu = (s as ShelfItem & { updatedAt?: string }).updatedAt;
    if (!r || newer(lu, r.updatedAt)) out.push({ path: [...u, 'shelf', s.bookId], data: cleanShelfItem(s, local.sessions) });
  }
  for (const s of local.sessions) {
    const r = remote.sessions.get(s.id);
    if (!r) out.push({ path: [...u, 'sessions', s.id], data: cleanSession(s) });
    else {
      const clean = cleanSession(s);
      const fill = Object.fromEntries(MOOD_KEYS.filter((k) => clean[k] !== undefined && (r as unknown as Record<string, unknown>)[k] === undefined).map((k) => [k, clean[k]]));
      if (Object.keys(fill).length) out.push({ path: [...u, 'sessions', s.id], data: fill, merge: true });
    }
  }
  for (const p of local.plans) {
    const r = remote.plans.get(String(p.year));
    if (!r || newer(p.updatedAt, r.updatedAt)) out.push({ path: [...u, 'plans', String(p.year)], data: strip(p), merge: true });
  }
  for (const b of local.customBooks) {
    if (!remote.customBooks.has(b.id)) out.push({ path: [...u, 'customBooks', b.id], data: strip({ ...b, createdAt: (b as Book & { createdAt?: string }).createdAt || new Date().toISOString() }) });
  }
  for (const f of local.moodFeedback) {
    const r = remote.moodFeedback.get(f.bookId);
    if (!r || newer(f.timestamp, r.timestamp)) out.push({ path: [...u, 'moodFeedback', feedbackDocId(f.bookId)], data: strip(f) });
  }
  const discover: Record<string, unknown> = {};
  if (local.filters && !remote.discover?.filters) discover.filters = forAccount(local.filters);
  if (local.lastDiscover && isMoodId(local.lastDiscover.mood) && newer(local.lastDiscover.at, remote.discover?.lastMoodAt)) {
    discover.lastMood = local.lastDiscover.mood;
    discover.lastMoodAt = local.lastDiscover.at;
  }
  if (Object.keys(discover).length) out.push({ path: [...u, 'settings', 'discover'], data: { ...discover, updatedAt: new Date().toISOString() }, merge: true });
  return out;
}

// ---------------------------------------------------------------------------

async function loadRemote(uid: string, email: string | null): Promise<Remote> {
  const sub = (name: string) => getDocs(collection(db, 'users', uid, name));
  const [userSnap, shelf, sessions, plans, customBooks, feedback, discover] = await Promise.all([
    getDoc(doc(db, 'users', uid)),
    sub('shelf'),
    sub('sessions'),
    sub('plans'),
    sub('customBooks'),
    sub('moodFeedback'),
    getDoc(doc(db, 'users', uid, 'settings', 'discover')),
  ]);
  return {
    shelf: new Map(shelf.docs.map((d) => [d.id, d.data() as ShelfItem])),
    sessions: new Map(sessions.docs.map((d) => [d.id, d.data() as ReadingSession])),
    plans: new Map(plans.docs.map((d) => [d.id, d.data() as ReadingPlan])),
    customBooks: new Set(customBooks.docs.map((d) => d.id)),
    moodFeedback: new Map(feedback.docs.map((d) => [String(d.data().bookId || d.id), d.data() as MoodFeedbackItem])),
    discover: discover.exists() ? (discover.data() as Remote['discover']) : null,
    username: (userSnap.data()?.username as string) || null,
    defaultUsername: email ? email.split('@')[0].toLowerCase().replace(/[^a-z0-9_]/g, '_') : null,
  };
}

/** Sends the writes; true once every one is settled (sent, or refused for good). */
async function send(writes: Write[]): Promise<boolean> {
  const all = Promise.all(
    writes.map((w) => {
      let ref: DocumentReference;
      try {
        ref = doc(db, w.path[0], ...w.path.slice(1));
      } catch {
        return Promise.resolve(true); // an id Firestore can't store; nothing to keep it for
      }
      return persist('device data', () => setDoc(ref, w.data, w.merge ? { merge: true } : {}));
    })
  );
  const timeout = new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), SYNC_TIMEOUT_MS));
  return (await Promise.race([all, timeout])) !== 'timeout';
}

function mergeDiscovered(uid: string, books: Book[]) {
  if (!books.length) return;
  const map = new Map<string, Book>();
  readCache<Book[]>('discoveredBooks', [], { scope: uid }).forEach((b) => b?.id && map.set(b.id, b));
  books.forEach((b) => b?.id && !map.has(b.id) && map.set(b.id, b));
  writeCache('discoveredBooks', [...map.values()].slice(-500), { scope: uid });
}

const running = new Set<string>();

/** Runs on sign-in (readerSync.ts). Safe to repeat: the merge is idempotent. */
export async function migrateDeviceData(uid: string, email: string | null = null, now = Date.now()): Promise<'none' | 'merged' | 'parked' | 'pending'> {
  const legacyPresent = hasLegacyData();
  const visitor = readVisitor();
  if ((!legacyPresent && isEmpty(visitor)) || running.has(uid)) return 'none';
  running.add(uid);
  try {
    const { auth } = await import('./firebase');
    const remote = await loadRemote(uid, email ?? auth.currentUser?.email ?? null);
    let result: 'none' | 'merged' | 'parked' | 'pending' = 'none';

    if (legacyPresent) {
      const legacy = readLegacy();
      if (ownership(legacy, remote) === 'foreign') {
        let parkedAt = Number(localStorage.getItem(PARKED_AT_KEY) || 0);
        if (!parkedAt) localStorage.setItem(PARKED_AT_KEY, String((parkedAt = now)));
        if (now - parkedAt > PARK_DAYS * 86_400_000) removeLegacy();
        result = 'parked';
      } else if (await send(planWrites(uid, legacy, remote))) {
        mergeDiscovered(uid, legacy.discovered);
        removeLegacy();
        result = 'merged';
      } else {
        result = 'pending';
      }
    }

    if (!isEmpty(visitor) || visitor.discovered.length) {
      if (await send(planWrites(uid, visitor, remote))) {
        mergeDiscovered(uid, visitor.discovered);
        clearReaderCache(VISITOR);
        if (result === 'none') result = 'merged';
      } else result = 'pending';
    }
    if (result === 'merged') {
      announce('shelves');
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('readmood:data-updated'));
    }
    return result;
  } finally {
    running.delete(uid);
  }
}
