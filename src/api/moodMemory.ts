/**
 * Mood Memory — client data layer.
 *
 * Privacy: mood data lives only under users/{uid}/… (owner-only rules) or, for
 * signed-out readers, in this browser's visitor cache. It is never shared or used
 * in public/aggregate features. "Delete all my mood data" removes it.
 */
import { collection, deleteDoc, deleteField, doc, getDoc, getDocs, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { auth, db } from './firebase';
import { cacheNames, CacheName, readCache, removeCache, writeCache } from './readerCache';
import { persist } from './syncStatus';
import { clearLastDiscoverMood, getLastDiscoverMood, setLastDiscoverMood } from './discoverSettings';
import { track } from './analytics';
import { liftFromHelped } from '../../shared/analytics/events.ts';
import { ReadingSession } from './types';
import { getRecentMoods, clearRecentMoods } from './recentMoods';
import { Helped, isMoodId, MoodId, moodFromDiscoverQuery } from '../../shared/moodMemory/moods.ts';
import type { MoodMemoryResult } from '../../shared/moodMemory/insights.ts';

/** A Discover search this recent pre-fills the before-mood. */
export const DISCOVER_PREFILL_WINDOW_MS = 3 * 60 * 60 * 1000;
const INSIGHTS_DOC = 'moodMemory';
const INSIGHTS_VERSION = 1;

const emit = (type: string, detail: Record<string, unknown> = {}) => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('readmood:data-updated', { detail: { type, ...detail } }));
  }
};

// ---------------------------------------------------------------------------
// Setting: mood prompts on/off

export function getMoodPromptsEnabledLocal(): boolean {
  return readCache<boolean>('moodPrompts', true) !== false;
}

export async function getMoodPromptsEnabled(): Promise<boolean> {
  const local = getMoodPromptsEnabledLocal();
  const user = auth.currentUser;
  if (!user) return local;
  try {
    const snap = await getDoc(doc(db, 'users', user.uid, 'settings', 'moodMemory'));
    const remote = snap.exists() ? snap.data().promptsEnabled : undefined;
    if (typeof remote === 'boolean') {
      writeCache('moodPrompts', remote, { scope: user.uid });
      return remote;
    }
  } catch (err) {
    console.warn('Could not load Mood Memory setting:', err);
  }
  return local;
}

export async function setMoodPromptsEnabled(enabled: boolean): Promise<void> {
  writeCache('moodPrompts', enabled);
  emit('mood-settings', { promptsEnabled: enabled });
  const user = auth.currentUser;
  if (!user) return;
  await setDoc(doc(db, 'users', user.uid, 'settings', 'moodMemory'), {
    promptsEnabled: enabled,
    updatedAt: new Date().toISOString(),
  });
}

// ---------------------------------------------------------------------------
// Before-mood pre-fill from a recent Discover search

/** Called when the reader runs a Discover search. Stores only the mapped mood id + time. */
export function rememberDiscoverMood(query: string, now = new Date()): MoodId | null {
  const mood = moodFromDiscoverQuery(query);
  if (mood) setLastDiscoverMood(mood, now);
  return mood;
}

/** The before-mood implied by a Discover search in the last 3 hours, if any. */
export async function getDiscoverPrefillMood(now = new Date()): Promise<MoodId | null> {
  const fresh = (iso: unknown) =>
    typeof iso === 'string' && now.getTime() - new Date(iso).getTime() <= DISCOVER_PREFILL_WINDOW_MS;
  const parsed = getLastDiscoverMood();
  if (parsed && fresh(parsed.at) && isMoodId(parsed.mood)) return parsed.mood;
  // Signed in on another device? Recent Discover queries are synced.
  if (auth.currentUser) {
    const [latest] = await getRecentMoods(1);
    if (latest && fresh(latest.createdAt)) return moodFromDiscoverQuery(latest.text);
  }
  return null;
}

// ---------------------------------------------------------------------------
// After-mood

function localSessions(): ReadingSession[] {
  const list = readCache<ReadingSession[]>('sessions', []);
  return Array.isArray(list) ? list : [];
}

export function patchLocalSession(sessionId: string, patch: (s: ReadingSession) => ReadingSession): void {
  const list = localSessions();
  if (list.length) writeCache('sessions', list.map((s) => (s.id === sessionId ? patch(s) : s)));
}

/** Adds the after-mood and/or "did this help?" to a saved session. */
export async function updateSessionMood(
  sessionId: string,
  update: { moodAfter?: MoodId; helped?: Helped }
): Promise<void> {
  const clean: { moodAfter?: MoodId; helped?: Helped } = {};
  if (update.moodAfter) clean.moodAfter = update.moodAfter;
  if (update.helped === -1 || update.helped === 0 || update.helped === 1) clean.helped = update.helped;
  if (!Object.keys(clean).length) return;

  patchLocalSession(sessionId, (s) => ({ ...s, ...clean }));
  emit('session-mood', { sessionId });
  // Only better / same / worse leaves the device, never the moods themselves.
  const lift = clean.helped !== undefined ? liftFromHelped(clean.helped) : null;
  if (lift) track('mood_after_logged', { lift });

  const user = auth.currentUser;
  if (!user) return;
  // Never a blocking error: the session itself is already saved. Shown in the save status.
  void persist('after-session mood', () => updateDoc(doc(db, 'users', user.uid, 'sessions', sessionId), clean));
}

// ---------------------------------------------------------------------------
// Insights cache (users/{uid}/insights/moodMemory)

let lastCacheKey = '';

export async function saveInsightsCache(result: MoodMemoryResult): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const trimmed = {
    pairedCount: result.pairedCount,
    ready: result.ready,
    overallAvgLift: result.overallAvgLift,
    insights: result.insights,
    worksWhen: result.worksWhen,
  };
  const key = `${user.uid}:${JSON.stringify(trimmed)}`;
  if (key === lastCacheKey) return;
  lastCacheKey = key;
  try {
    await setDoc(
      doc(db, 'users', user.uid, 'insights', INSIGHTS_DOC),
      JSON.parse(
        JSON.stringify({
          version: INSIGHTS_VERSION,
          computedAt: new Date().toISOString(),
          sessionCount: result.pairedCount,
          result: trimmed,
        })
      )
    );
  } catch (err) {
    lastCacheKey = '';
    console.warn('Could not cache Mood Memory insights:', err);
  }
}

// ---------------------------------------------------------------------------
// Delete all my mood data

const MOOD_FIELDS = ['moodBefore', 'moodAfter', 'moodSource', 'helped'] as const;

/**
 * Removes before/after moods and "did it help" from every session, the insights
 * cache, recent Discover moods and the Discover pre-fill. Sessions, pages and
 * minutes are kept.
 */
export async function deleteAllMoodData(): Promise<void> {
  patchLocalAll();
  clearLastDiscoverMood();
  // Searches and the home row made from this data say which moods it held.
  [...cacheNames('pipe:'), 'homeRow:helped'].forEach((name) => removeCache(name as CacheName));
  lastCacheKey = '';

  const user = auth.currentUser;
  if (user) {
    const sessions = await getDocs(collection(db, 'users', user.uid, 'sessions'));
    const withMood = sessions.docs.filter((d) => MOOD_FIELDS.some((f) => f in d.data()));
    const removal = Object.fromEntries(MOOD_FIELDS.map((f) => [f, deleteField()]));
    for (let i = 0; i < withMood.length; i += 400) {
      const batch = writeBatch(db);
      withMood.slice(i, i + 400).forEach((d) => batch.update(d.ref, removal));
      await batch.commit();
    }
    const insights = await getDocs(collection(db, 'users', user.uid, 'insights'));
    await Promise.all(insights.docs.map((d) => deleteDoc(d.ref)));
    await clearRecentMoods();
  }
  emit('mood-data-deleted');
}

function patchLocalAll(): void {
  const list = localSessions();
  if (!list.length) return;
  writeCache(
    'sessions',
    list.map((s) => {
      const copy: Record<string, unknown> = { ...s };
      MOOD_FIELDS.forEach((f) => delete copy[f]);
      return copy;
    })
  );
}
