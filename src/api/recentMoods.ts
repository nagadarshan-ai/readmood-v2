import {
  collection,
  deleteDoc,
  doc,
  Firestore,
  getDocs,
  limit as limitTo,
  orderBy,
  query,
  setDoc,
} from 'firebase/firestore';
import { auth, db } from './firebase';

/** Stored at users/{uid}/recentMoods/{moodId}. One doc per distinct mood text. */
export interface RecentMood {
  id: string;
  text: string;
  createdAt: string;
}

const MAX_TEXT = 200;
const KEEP = 8;

/** Stable doc id so repeating a mood moves it to the top instead of duplicating it. */
export function moodId(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug || 'mood';
}

// ---- Core operations (take Firestore + uid explicitly so they can be tested against the emulator)

export async function listRecentMoods(store: Firestore, uid: string, max = 5): Promise<RecentMood[]> {
  const snap = await getDocs(
    query(collection(store, 'users', uid, 'recentMoods'), orderBy('createdAt', 'desc'), limitTo(max))
  );
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RecentMood, 'id'>) }));
}

export async function writeRecentMood(store: Firestore, uid: string, rawText: string, now = new Date()): Promise<void> {
  const text = rawText.trim().slice(0, MAX_TEXT);
  if (!text) return;
  await setDoc(doc(store, 'users', uid, 'recentMoods', moodId(text)), {
    text,
    createdAt: now.toISOString(),
  });
  // Trim older entries so the collection stays small.
  const snap = await getDocs(query(collection(store, 'users', uid, 'recentMoods'), orderBy('createdAt', 'desc')));
  await Promise.all(snap.docs.slice(KEEP).map((d) => deleteDoc(d.ref)));
}

export async function deleteAllRecentMoods(store: Firestore, uid: string): Promise<void> {
  const snap = await getDocs(collection(store, 'users', uid, 'recentMoods'));
  await Promise.all(snap.docs.map((d) => deleteDoc(d.ref)));
}

// ---- App-facing wrappers for the signed-in reader. Recent moods are a convenience,
//      so failures (missing rules, offline) are logged and swallowed.

export async function getRecentMoods(max = 5): Promise<RecentMood[]> {
  const user = auth.currentUser;
  if (!user) return [];
  try {
    return await listRecentMoods(db, user.uid, max);
  } catch (err) {
    console.warn('Could not load recent moods:', err);
    return [];
  }
}

export async function saveRecentMood(rawText: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  try {
    await writeRecentMood(db, user.uid, rawText);
  } catch (err) {
    console.warn('Could not save recent mood:', err);
  }
}

export async function clearRecentMoods(): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  try {
    await deleteAllRecentMoods(db, user.uid);
  } catch (err) {
    console.warn('Could not clear recent moods:', err);
  }
}
