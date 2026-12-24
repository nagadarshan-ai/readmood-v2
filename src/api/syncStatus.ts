/**
 * Save status for writes to the reader's Firestore data.
 *
 * Every write goes through persist(): it updates a small shared state that the
 * header shows as "Saving…", "Saved", "Will sync when online" or "Couldn't save,
 * retrying". Nothing is silently dropped:
 *  - offline, Firestore keeps the write in its persistent queue and sends it
 *    when the connection returns (the promise just stays pending);
 *  - transient errors (unavailable, deadline-exceeded, …) are retried with backoff;
 *  - permanent errors (permission-denied, invalid-argument) are shown and logged.
 */
import { errorSummary } from '../../shared/redact.ts';

export type SyncState = 'idle' | 'saving' | 'saved' | 'offline' | 'retrying' | 'error';

const RETRYABLE = new Set(['unavailable', 'deadline-exceeded', 'resource-exhausted', 'aborted', 'internal', 'unknown', 'cancelled']);
const MAX_ATTEMPTS = 8;
const SAVED_MS = 2500;
const ERROR_MS = 8000;

let pending = 0;
let retrying = 0;
let lastError: { label: string; at: number } | null = null;
let savedUntil = 0;
let state: SyncState = 'idle';
const listeners = new Set<(s: SyncState) => void>();
let timer: ReturnType<typeof setTimeout> | null = null;

const online = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false);

function compute(): SyncState {
  const now = Date.now();
  if (lastError && now - lastError.at < ERROR_MS) return 'error';
  if (retrying > 0) return online() ? 'retrying' : 'offline';
  if (pending > 0) return online() ? 'saving' : 'offline';
  if (now < savedUntil) return 'saved';
  return 'idle';
}

function update(): void {
  const next = compute();
  if (next !== state) {
    state = next;
    listeners.forEach((l) => l(state));
  }
  // Re-check when the "Saved" / error message should disappear.
  if (timer) clearTimeout(timer);
  const now = Date.now();
  const wake = [savedUntil, lastError ? lastError.at + ERROR_MS : 0].filter((t) => t > now);
  if (wake.length) timer = setTimeout(update, Math.min(...wake) - now + 20);
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', update);
  window.addEventListener('offline', update);
}

export function getSyncState(): SyncState {
  return state;
}

export function subscribeSyncState(cb: (s: SyncState) => void): () => void {
  listeners.add(cb);
  cb(state);
  return () => listeners.delete(cb);
}

function codeOf(err: unknown): string {
  return String((err as { code?: string })?.code || '').replace(/^firestore\//, '');
}

export function isRetryable(err: unknown): boolean {
  return RETRYABLE.has(codeOf(err));
}

/**
 * Runs a Firestore write and tracks it. Returns immediately (fire and forget);
 * use the returned promise only when the caller must know the server has it.
 * `label` names the data for logs, e.g. "shelf" (never ids or content).
 */
export function persist(label: string, op: () => Promise<unknown>): Promise<boolean> {
  pending += 1;
  update();
  const attempt = (n: number): Promise<boolean> =>
    op().then(
      () => true,
      (err) => {
        if (isRetryable(err) && n < MAX_ATTEMPTS) {
          retrying += 1;
          update();
          const delay = Math.min(30_000, 1000 * 2 ** n) + Math.random() * 500;
          return new Promise<boolean>((resolve) =>
            setTimeout(() => {
              retrying -= 1;
              resolve(attempt(n + 1));
            }, delay)
          );
        }
        console.warn(`[ReadMood] could not save ${label}:`, errorSummary(err, 160));
        lastError = { label, at: Date.now() };
        return false;
      }
    );
  return attempt(0).then((ok) => {
    pending -= 1;
    if (ok && pending === 0) savedUntil = Date.now() + SAVED_MS;
    update();
    return ok;
  });
}

/**
 * Tracks writes Firestore queued before this page load (offline persistence):
 * shows "Will sync when online" until they reach the server. Writes that finish
 * within a moment are not shown at all.
 */
export function trackQueuedWrites(wait: Promise<unknown>): void {
  let shown = false;
  const t = setTimeout(() => {
    shown = true;
    pending += 1;
    update();
  }, 400);
  wait
    .catch(() => undefined)
    .then(() => {
      clearTimeout(t);
      if (shown) {
        pending -= 1;
        savedUntil = Date.now() + SAVED_MS;
        update();
      }
    });
}

/** True while a tracked write is pending or waiting to retry. Checked before signing out. */
export function hasUnsavedWrites(): boolean {
  return pending > 0 || retrying > 0;
}

/** Test hook. */
export function _resetSyncState(): void {
  pending = 0;
  retrying = 0;
  lastError = null;
  savedUntil = 0;
  state = 'idle';
  update();
}
