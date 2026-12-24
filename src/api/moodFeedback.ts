/**
 * Mood Feedback Storage & Avoid List Manager
 * Saves "Fits my mood" and "Not my mood" ratings with timestamp and mood context.
 * Books marked "Not my mood" are automatically used as avoid items in future searches.
 *
 * Signed in: users/{uid}/moodFeedback/{bookId} (follows the reader to every device;
 * readerSync.ts keeps the local copy in step). Signed out: this device only, under
 * the visitor scope, merged into the account at the next sign-in.
 */
import { doc, setDoc } from 'firebase/firestore';
import { auth, db } from './firebase';
import { readCache, writeCache } from './readerCache';
import { persist } from './syncStatus';
import { feedbackDocId } from './migrateLegacy';

export interface MoodFeedbackItem {
  bookId: string;
  bookTitle: string;
  bookAuthor?: string;
  mood: string;
  fits: boolean;
  timestamp: string;
}

const MAX_ITEMS = 200;

export function getMoodFeedback(): MoodFeedbackItem[] {
  const parsed = readCache<unknown>('moodFeedback', []);
  return Array.isArray(parsed) ? (parsed as MoodFeedbackItem[]) : [];
}

export function saveMoodFeedback(
  bookId: string,
  bookTitle: string,
  mood: string,
  fits: boolean,
  bookAuthor?: string
): void {
  const item: MoodFeedbackItem = {
    bookId,
    bookTitle: String(bookTitle || '').slice(0, 300),
    ...(bookAuthor ? { bookAuthor: String(bookAuthor).slice(0, 200) } : {}),
    mood: String(mood || 'reflective').slice(0, 40),
    fits,
    timestamp: new Date().toISOString(),
  };
  // Remove previous feedback for the same book to avoid duplicate entries
  const filtered = getMoodFeedback().filter((f) => f.bookId !== bookId);
  writeCache('moodFeedback', [item, ...filtered].slice(0, MAX_ITEMS));
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('readmood:feedback-updated'));
  }
  const user = auth.currentUser;
  if (user) void persist('mood feedback', () => setDoc(doc(db, 'users', user.uid, 'moodFeedback', feedbackDocId(bookId)), item));
}

export function getFeedbackForBook(bookId: string): 'fits' | 'not_fits' | null {
  const items = getMoodFeedback();
  const match = items.find((i) => i.bookId === bookId);
  if (!match) return null;
  return match.fits ? 'fits' : 'not_fits';
}

/**
 * Returns a list of keywords / book titles to avoid based on "Not my mood" answers.
 */
export function getAvoidListFromFeedback(): string[] {
  const items = getMoodFeedback();
  const avoidTitles = items
    .filter((i) => i && !i.fits)
    // Tolerate malformed saved entries rather than breaking Discover.
    .map((i) => (typeof i.bookTitle === 'string' ? i.bookTitle.trim() : ''))
    .filter(Boolean);
  return Array.from(new Set(avoidTitles));
}
