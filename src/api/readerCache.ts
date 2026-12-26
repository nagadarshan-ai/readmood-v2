/**
 * Per-account offline cache in localStorage / sessionStorage.
 *
 * Every per-reader key is scoped to the account:  readmood:<uid>:<name>
 * and signed-out use gets its own scope:          readmood:visitor:<name>
 *
 * Firestore (users/{uid}/…) is the source of truth; this cache only makes the
 * first paint fast and keeps the app usable offline. One account never reads
 * another account's scope, and signing out removes that account's scope from
 * the device (see clearReaderCache). Device-level settings that are not
 * personal (theme, first-touch source, pending gift claim) keep their own keys.
 */
import { auth } from './firebase';

const PREFIX = 'readmood:';
export const VISITOR = 'visitor';

/** The cache names in use. `plan:<year>`, `homeRow:<id>` and `pipe:<query>` are families. */
export type CacheName =
  | 'shelves'
  | 'sessions'
  | 'profile'
  | 'customBooks'
  | 'moodFeedback'
  | 'lastDiscoverMood'
  | 'discoverFilters'
  | 'discoveredBooks'
  | 'moodPrompts'
  | 'analyticsOff'
  | 'sessionStartDay'
  | 'discoverSession'
  | `plan:${string}`
  | `homeRow:${string}`
  | `pipe:${string}`;

/** The signed-in reader's uid, or "visitor". */
export function cacheScope(): string {
  return auth.currentUser?.uid || VISITOR;
}

export function cacheKey(name: CacheName, scope: string = cacheScope()): string {
  return `${PREFIX}${scope}:${name}`;
}

function store(kind: 'local' | 'session'): Storage | null {
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

export function readCache<T>(name: CacheName, fallback: T, opts: { scope?: string; session?: boolean } = {}): T {
  try {
    const raw = store(opts.session ? 'session' : 'local')?.getItem(cacheKey(name, opts.scope));
    return raw === null || raw === undefined ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

/** Returns false when storage is unavailable or full (the cache is best effort). */
export function writeCache(name: CacheName, value: unknown, opts: { scope?: string; session?: boolean } = {}): boolean {
  try {
    store(opts.session ? 'session' : 'local')?.setItem(cacheKey(name, opts.scope), JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function removeCache(name: CacheName, opts: { scope?: string; session?: boolean } = {}): void {
  try {
    store(opts.session ? 'session' : 'local')?.removeItem(cacheKey(name, opts.scope));
  } catch {
    // ignore
  }
}

function keysOf(s: Storage): string[] {
  const out: string[] = [];
  for (let i = 0; i < s.length; i += 1) {
    const k = s.key(i);
    if (k) out.push(k);
  }
  return out;
}

/** Removes every cached item for one scope (a uid, or "visitor") from this device. */
export function clearReaderCache(scope: string): void {
  if (!scope) return;
  const prefix = `${PREFIX}${scope}:`;
  for (const kind of ['local', 'session'] as const) {
    const s = store(kind);
    if (!s) continue;
    keysOf(s)
      .filter((k) => k.startsWith(prefix))
      .forEach((k) => s.removeItem(k));
  }
}

/**
 * Removes the cache of every account except `keepUid` (and the visitor scope).
 * Called on sign-in, so a device never holds a previous account's data.
 */
export function clearOtherAccounts(keepUid: string): void {
  for (const kind of ['local', 'session'] as const) {
    const s = store(kind);
    if (!s) continue;
    keysOf(s)
      .filter((k) => k.startsWith(PREFIX))
      .filter((k) => {
        const scope = k.slice(PREFIX.length).split(':')[0];
        return scope !== keepUid && scope !== VISITOR && scope !== 'legacy';
      })
      .forEach((k) => s.removeItem(k));
  }
}

/** Every key whose name starts with `family` (e.g. "plan:") in the current scope. */
export function cacheNames(family: string, scope: string = cacheScope()): string[] {
  const s = store('local');
  if (!s) return [];
  const prefix = `${PREFIX}${scope}:${family}`;
  return keysOf(s)
    .filter((k) => k.startsWith(prefix))
    .map((k) => k.slice(`${PREFIX}${scope}:`.length));
}

/** Fired on window when a cached collection changes (detail.name says which). */
export const CACHE_EVENT = 'readmood:cache-updated';

export function announce(name: CacheName): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(CACHE_EVENT, { detail: { name } }));
}
