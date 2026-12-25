/**
 * Discover settings that follow the reader: the filters (language, length,
 * fiction) and the last mood searched (pre-fills the before-mood for 3 hours).
 *
 * Signed in: users/{uid}/settings/discover { filters, lastMood, lastMoodAt, updatedAt },
 * mirrored into the per-account cache by readerSync.ts. Signed out: the visitor
 * cache only.
 */
import { doc, setDoc } from 'firebase/firestore';
import { auth, db } from './firebase';
import { readCache, writeCache } from './readerCache';
import { persist } from './syncStatus';
import { DEFAULT_FILTERS, DiscoverFilters, forAccount, sanitizeFilters } from '../../shared/filters.ts';
import type { MoodId } from '../../shared/moodMemory/moods.ts';

function saveRemote(fields: Record<string, unknown>): void {
  const user = auth.currentUser;
  if (!user) return;
  void persist('Discover settings', () =>
    setDoc(doc(db, 'users', user.uid, 'settings', 'discover'), { ...fields, updatedAt: new Date().toISOString() }, { merge: true })
  );
}

export function loadDiscoverFilters(): DiscoverFilters {
  const raw = readCache<unknown>('discoverFilters', null);
  return raw ? sanitizeFilters(raw) : DEFAULT_FILTERS;
}

export function saveDiscoverFilters(filters: DiscoverFilters): void {
  const clean = sanitizeFilters(filters);
  writeCache('discoverFilters', clean);
  saveRemote({ filters: forAccount(clean) });
}

export function getLastDiscoverMood(): { mood: string; at: string } | null {
  const v = readCache<{ mood?: unknown; at?: unknown } | null>('lastDiscoverMood', null);
  return v && typeof v.mood === 'string' && typeof v.at === 'string' ? { mood: v.mood, at: v.at } : null;
}

export function setLastDiscoverMood(mood: MoodId, at: Date): void {
  const iso = at.toISOString();
  writeCache('lastDiscoverMood', { mood, at: iso });
  saveRemote({ lastMood: mood, lastMoodAt: iso });
}

export function clearLastDiscoverMood(): void {
  writeCache('lastDiscoverMood', null);
  saveRemote({ lastMood: null, lastMoodAt: null });
}
