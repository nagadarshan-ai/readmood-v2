import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithCredential,
  signInWithPopup,
  GoogleAuthProvider,
  signOut,
  sendPasswordResetEmail,
  sendEmailVerification,
  deleteUser,
  onAuthStateChanged,
  updateProfile,
  User,
} from 'firebase/auth';
import {
  clearIndexedDbPersistence,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  onSnapshot,
  terminate,
  waitForPendingWrites,
} from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from './firebase';
import { clearReaderCache, readCache, writeCache, cacheScope } from './readerCache';
import { hasUnsavedWrites, persist } from './syncStatus';
import './readerSync';
import { deleteReminders, forgetThisBrowser } from './reminders';
import { track, trackAccountDeleted, trackSignup } from './analytics';
import { minutesBucket, pagesBucket, SHELVES } from '../../shared/analytics/events.ts';

const SHELF_EVENT_VALUES: readonly string[] = SHELVES;

/** Accounts with two-step sign-in (admins) finish signing in with an authenticator code. */
async function withSecondFactor(err: unknown) {
  const { isSecondFactorRequired, resolveSecondFactor } = await import('./mfa');
  if (!isSecondFactorRequired(err)) throw err;
  return resolveSecondFactor(err);
}
import { CATALOG_BOOKS } from './catalog';
import {
  Book,
  BookLanguage,
  ReaderCard,
  ReadingPlan,
  ReadingSession,
  ShelfItem,
  ShelfType,
  SignUpProfile,
  UserPreferences,
  UserProfile,
  UserSession,
} from './types';
import {
  normalizeGoogleBook,
} from './googleBooks';
import {
  runRecommendationPipeline,
  PipelineResponse,
  getShownBookIds,
  markBookAsShown,
  markBooksAsShown,
  clearShownBookIds,
} from './pipeline';
import {
  getDiscoveredBooks,
  saveDiscoveredBooks,
  saveDiscoveredBook,
} from './discoveredBooks';
import { isMoodId, MoodId, MoodSource } from '../../shared/moodMemory/moods.ts';
import { snapshotBookAttrs } from '../../shared/moodMemory/attributes.ts';
import { postJson, readJson } from './http';
import { utcDay } from '../../shared/format.ts';
import { errorSummary } from '../../shared/redact.ts';
import { checkFinish } from '../utils/readingLog';
import {
  addBookMinutes,
  AUTHOR_MAX,
  AVOID_TOPIC_MAX,
  BIO_MAX,
  BOOK_TITLE_MAX,
  CATEGORY_MAX,
  clampInt,
  clipNotes,
  clipText,
  FAVORITE_BOOK_MAX,
  LOCATION_MAX,
  MAX_ANNUAL_BOOKS,
  MAX_BOOK_PAGES,
  MAX_CUSTOM_BOOK_PAGES,
  MAX_DAILY_PAGES,
  MAX_SESSION_MINUTES,
  minutesLeftOn,
  PROFILE_NAME_MAX,
  sessionDate,
} from '../../shared/limits.ts';

export {
  runRecommendationPipeline,
  getShownBookIds,
  markBookAsShown,
  markBooksAsShown,
  clearShownBookIds,
  getDiscoveredBooks,
  saveDiscoveredBooks,
  saveDiscoveredBook,
};
export type { PipelineResponse };

function mapUser(user: User | null): UserSession | null {
  if (!user) return null;
  return {
    uid: user.uid,
    email: user.email,
    displayName: user.displayName || (user.email ? user.email.split('@')[0] : 'Reader'),
    emailVerified: user.emailVerified,
    photoURL: user.photoURL,
  };
}

export function formatAuthErrorMessage(error: unknown): string {
  if (!error) return 'An unexpected error occurred. Please try again.';
  const code = (error as { code?: string }).code || '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect email or password. If you joined with Google, use “Continue with Google”: your account may have no ReadMood password. You can also set one with “Forgot password?”.';
    case 'auth/email-already-in-use':
      return 'An account with this email address already exists. Sign in instead, with “Continue with Google” if you joined that way.';
    case 'auth/weak-password':
      return 'Password should be at least 6 characters.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not yet enabled in the Firebase Console. You can enable it in Authentication > Sign-in method, or sign in using Google.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Google’s window was closed before you finished signing in.';
    case 'auth/popup-blocked':
      return 'Your browser blocked Google’s window. Allow pop-ups for ReadMood and try again.';
    case 'auth/unauthorized-domain':
      return 'Google sign-in isn’t set up for this address. Please use readmood-v2.vercel.app.';
    case 'auth/network-request-failed':
      return 'Network unavailable. Please check your internet connection.';
    case 'auth/requires-recent-login':
      return 'For security, please sign in again before deleting your account.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please try again in a few minutes.';
    default:
      return (error as Error).message || 'Unable to complete sign-in. Please try again.';
  }
}

// ----------------------------------------------------
// Branded account emails (server sends ReadMood-styled emails when SMTP is set up).
// Returns false when the server can't send them, so the caller uses Firebase's own email.
// ----------------------------------------------------
async function requestBrandedEmail(kind: 'reset' | 'verify', email?: string): Promise<boolean> {
  const headers: Record<string, string> = {};
  if (kind === 'verify') {
    const token = await auth.currentUser?.getIdToken().catch(() => null);
    if (!token) return false;
    headers.Authorization = `Bearer ${token}`;
  }
  let res: Response;
  try {
    res = await postJson('/api/auth/email', { kind, email }, { headers });
  } catch {
    return false;
  }
  if (res.ok) return true;
  if (res.status === 429) {
    const data = await readJson<{ error?: string }>(res);
    throw new Error(data.error || 'Too many attempts. Please try again in a few minutes.');
  }
  // 503 email_unconfigured, 404 (older deployment), 502 send failure: fall back to Firebase.
  return false;
}

// ----------------------------------------------------
// Real Firebase Authentication APIs
// ----------------------------------------------------

export async function signUpWithEmail(email: string, pass: string): Promise<UserSession> {
  try {
    const cred = await createUserWithEmailAndPassword(auth, email.trim(), pass);
    const user = cred.user;

    // Send verification email (ReadMood-branded when available)
    try {
      if (!(await requestBrandedEmail('verify'))) await sendEmailVerification(user);
    } catch (verErr) {
      console.warn('Could not dispatch verification email:', errorSummary(verErr));
    }

    // Create user profile in Firestore
    const userRef = doc(db, 'users', user.uid);
    try {
      await setDoc(userRef, {
        uid: user.uid,
        email: user.email,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
    }

    // Create default reader taste card
    const cardRef = doc(db, 'users', user.uid, 'readerCard', 'profile');
    try {
      await setDoc(cardRef, {
        favoriteGenres: ['Literary Fiction', 'Philosophy', 'Nature', 'Memoir'],
        readingTempo: 'Thoughtful',
        activeLanguages: ['English', 'Hindi', 'Kannada', 'Tamil'],
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/readerCard/profile`);
    }

    trackSignup();
    return mapUser(user)!;
  } catch (error) {
    throw new Error(formatAuthErrorMessage(error));
  }
}

export async function signInWithEmail(email: string, pass: string): Promise<UserSession> {
  try {
    const cred = await signInWithEmailAndPassword(auth, email.trim(), pass).catch(withSecondFactor);
    return mapUser(cred.user)!;
  } catch (error) {
    throw new Error(formatAuthErrorMessage(error));
  }
}

/** Signs in with the ID token from Google's own button, or in Firebase's window without one. */
export async function signInWithGoogle(idToken?: string): Promise<UserSession> {
  try {
    const signIn = idToken
      ? signInWithCredential(auth, GoogleAuthProvider.credential(idToken))
      : signInWithPopup(auth, googleProvider);
    const cred = await signIn.catch(withSecondFactor);
    const user = cred.user;

    const userRef = doc(db, 'users', user.uid);
    try {
      const snap = await getDoc(userRef);
      if (!snap.exists()) {
        await setDoc(userRef, {
          uid: user.uid,
          email: user.email,
          displayName: user.displayName,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });

        const cardRef = doc(db, 'users', user.uid, 'readerCard', 'profile');
        await setDoc(cardRef, {
          favoriteGenres: ['Literary Fiction', 'Essays', 'History'],
          readingTempo: 'Steady',
          activeLanguages: ['English', 'Hindi', 'Kannada', 'Tamil'],
          updatedAt: new Date().toISOString(),
        });
        trackSignup();
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
    }

    return mapUser(user)!;
  } catch (error) {
    throw new Error(formatAuthErrorMessage(error));
  }
}

export async function sendPasswordReset(email: string): Promise<void> {
  try {
    const trimmed = email.trim();
    if (!(await requestBrandedEmail('reset', trimmed))) await sendPasswordResetEmail(auth, trimmed);
  } catch (error) {
    throw new Error(formatAuthErrorMessage(error));
  }
}

export async function resendVerificationEmail(): Promise<void> {
  if (!auth.currentUser) throw new Error('No signed-in user found.');
  try {
    if (!(await requestBrandedEmail('verify'))) await sendEmailVerification(auth.currentUser);
  } catch (error) {
    throw new Error(formatAuthErrorMessage(error));
  }
}

/** Thrown by signOutUser when changes made on this device haven't reached the server yet. */
export class UnsyncedChangesError extends Error {
  constructor() {
    super('Some changes haven’t synced yet. If you sign out now they stay queued on this device and are sent the next time you sign in here.');
    this.name = 'UnsyncedChangesError';
  }
}

/**
 * Signs out and removes this account's data from the device: the per-account
 * localStorage cache and Firestore's offline cache. Then reloads, so nothing
 * from this account stays in memory either.
 *
 * Unsynced writes: waits a few seconds for them; if they are still queued
 * (offline), throws UnsyncedChangesError unless `force` is set. With `force`,
 * Firestore's on-disk queue is kept (it holds only this account's pending
 * writes, which only this account can send) and sent at the next sign-in.
 */
export async function signOutUser(opts: { force?: boolean } = {}): Promise<void> {
  const uid = auth.currentUser?.uid;
  const flushed = await Promise.race([
    waitForPendingWrites(db).then(() => !hasUnsavedWrites()),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 4000)),
  ]).catch(() => false);
  if (!flushed && !opts.force) throw new UnsyncedChangesError();
  try {
    await signOut(auth);
  } catch (error) {
    throw new Error(formatAuthErrorMessage(error));
  }
  if (uid) clearReaderCache(uid);
  await forgetThisBrowser();
  if (flushed) {
    try {
      await terminate(db);
      await clearIndexedDbPersistence(db);
    } catch {
      // Another tab still has the database open; it is cleared when that tab signs out.
    }
  }
  if (typeof window !== 'undefined') window.location.assign('/');
}

export function getCurrentUserSession(): UserSession | null {
  return mapUser(auth.currentUser);
}

export function subscribeToAuth(
  callback: (session: UserSession | null, loading: boolean) => void
): () => void {
  return onAuthStateChanged(auth, (user) => {
    callback(mapUser(user), false);
  });
}

/**
 * Permanently delete user account and all Firestore subcollections
 */
export async function deleteUserAccountAndData(): Promise<void> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('No authenticated reader to delete.');
  }
  const uid = user.uid;

  // Analytics: drop this reader's pseudonymous usage data while the token still works.
  await trackAccountDeleted();

  // Gift a Mood: revoke every gift and delete private situations (server-only data).
  try {
    const { purgeMyGiftData } = await import('./gifts');
    await purgeMyGiftData();
  } catch (err) {
    // 503 = gifts aren't configured on this deployment, so there is nothing to purge.
    if ((err as { status?: number })?.status !== 503) {
      throw new Error('Could not remove your gifts. Please try again before deleting your account.');
    }
  }

  // The daily target and this account's browsers (server-only data).
  await deleteReminders();
  await forgetThisBrowser();

  const deleteSubcollection = async (sub: string) => {
    const colRef = collection(db, 'users', uid, sub);
    try {
      const snapshot = await getDocs(colRef);
      const deletions = snapshot.docs.map((d) => deleteDoc(d.ref));
      await Promise.all(deletions);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users/${uid}/${sub}`);
    }
  };

  await deleteSubcollection('shelf');
  await deleteSubcollection('sessions');
  await deleteSubcollection('plans');
  await deleteSubcollection('readerCard');
  await deleteSubcollection('sharePreferences');
  await deleteSubcollection('recentMoods');
  await deleteSubcollection('insights');
  await deleteSubcollection('settings');
  await deleteSubcollection('notifications');
  await deleteSubcollection('moodFeedback');
  await deleteSubcollection('customBooks');
  await deleteSubcollection('avatar');

  try {
    await deleteDoc(doc(db, 'users', uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${uid}`);
  }

  try {
    await deleteUser(user);
  } catch (err) {
    throw new Error(formatAuthErrorMessage(err));
  }
  clearReaderCache(uid);
}

// ----------------------------------------------------
// Real Firestore Data APIs Scoped to /users/{uid} with Local Fallback
// ----------------------------------------------------

// Per-account offline cache (readerCache.ts): readmood:<uid>:shelves etc., or
// readmood:visitor:… while signed out. Firestore is the source of truth.

const nowIso = () => new Date().toISOString();

export function getLocalShelves(): ShelfItem[] {
  const items = readCache<ShelfItem[]>('shelves', []);
  return Array.isArray(items) ? items : [];
}

function saveLocalShelves(items: ShelfItem[]) {
  writeCache('shelves', items);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('readmood:data-updated'));
  }
}

export function getLocalCustomBooks(): Book[] {
  const books = readCache<Book[]>('customBooks', []);
  return Array.isArray(books) ? books : [];
}

export function getLocalSessions(): ReadingSession[] {
  const list = readCache<ReadingSession[]>('sessions', []);
  return Array.isArray(list) ? list : [];
}

function saveLocalSessions(list: ReadingSession[]) {
  writeCache('sessions', list);
}

/** Tracked write for the signed-in reader; a no-op while signed out (the cache is the only copy). */
function save(label: string, write: (uid: string) => Promise<unknown>): void {
  const user = auth.currentUser;
  if (user) void persist(label, () => write(user.uid));
}

export async function addCustomBook(custom: {
  title: string;
  authors: string[];
  pages: number;
  language: BookLanguage;
  categories: string[];
  fiction: boolean;
  shelf?: ShelfType;
}): Promise<{ book: Book; shelfItem: ShelfItem }> {
  const authors = custom.authors.map((a) => clipText(a, AUTHOR_MAX)).filter(Boolean);
  const categories = custom.categories.map((c) => clipText(c, CATEGORY_MAX)).filter(Boolean);
  const newBook: Book = {
    id: `custom-book-${Date.now()}`,
    title: clipText(custom.title, BOOK_TITLE_MAX),
    authors: authors.length > 0 ? authors : ['Unknown Author'],
    pages: clampInt(custom.pages, 1, MAX_CUSTOM_BOOK_PAGES, 250),
    language: custom.language || 'English',
    categories: categories.length > 0 ? categories : ['General'],
    fiction: custom.fiction ?? true,
    isbn: `CUSTOM-${Date.now()}`,
    mood: 'reflective',
    summary: 'A personalized title added directly to your reader shelves.',
    themes: categories.length > 0 ? categories : ['Personal Reading'],
    prices: [],
    previewUrl: '',
    coverBgColor: '#2F6B4F',
    coverTextColor: '#FFFFFF',
    coverAccentColor: '#D9593D',
  };

  const stored = { ...newBook, createdAt: nowIso() };
  writeCache('customBooks', [stored, ...getLocalCustomBooks()]);
  // Custom books follow the reader to every device (users/{uid}/customBooks).
  save('custom book', (uid) => setDoc(doc(db, 'users', uid, 'customBooks', newBook.id), sanitizeForFirestore(stored)));

  const shelfItem = await addToShelf(newBook.id, custom.shelf || 'want_to_read', newBook.pages);
  return { book: newBook, shelfItem };
}

/**
 * Real-time subscription to shelves with automatic Firestore onSnapshot + local event fallback
 */
export function subscribeToShelves(callback: (items: ShelfItem[]) => void): () => void {
  let firestoreUnsub: (() => void) | null = null;

  const emitLocal = () => {
    callback(getLocalShelves());
  };

  const setupFirestoreListener = (user: User | null) => {
    if (firestoreUnsub) {
      firestoreUnsub();
      firestoreUnsub = null;
    }

    if (!user) {
      emitLocal();
      return;
    }

    const uid = user.uid;
    // This account's own cache first (never another account's), then live data.
    emitLocal();
    const shelfRef = collection(db, 'users', uid, 'shelf');
    firestoreUnsub = onSnapshot(
      shelfRef,
      (snapshot) => {
        if (auth.currentUser?.uid !== uid) return;
        const firestoreItems = snapshot.docs.map((d) => d.data() as ShelfItem);
        writeCache('shelves', firestoreItems, { scope: uid });
        callback(firestoreItems);
      },
      (error) => {
        console.warn('Shelves real-time listener error, using this account’s offline copy:', error);
        if (auth.currentUser?.uid === uid) emitLocal();
      }
    );
  };

  // onAuthStateChanged reports the restored session first, so nothing is shown
  // before we know which account (if any) is signed in.
  const authUnsub = onAuthStateChanged(auth, (user) => {
    setupFirestoreListener(user);
  });

  const handleWindowUpdate = () => {
    if (!auth.currentUser) {
      emitLocal();
    }
  };
  window.addEventListener('readmood:data-updated', handleWindowUpdate);

  return () => {
    if (firestoreUnsub) firestoreUnsub();
    authUnsub();
    window.removeEventListener('readmood:data-updated', handleWindowUpdate);
  };
}

// Helper to remove any undefined fields before writing to Firestore
export function sanitizeForFirestore<T extends Record<string, any>>(obj: T): T {
  const result: any = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      if (value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
        result[key] = sanitizeForFirestore(value);
      } else {
        result[key] = value;
      }
    }
  }
  return result;
}

/** Fired when a book was marked finished sooner than it could have been read (FinishPrompt asks about it). */
export const FINISH_CHECK_EVENT = 'readmood:finish-check';

function askWhenRead(item: ShelfItem) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(FINISH_CHECK_EVENT, { detail: { bookId: item.bookId, title: item.book?.title } }));
  }
}

/** Fired when a book becomes finished, and by the Share button on one (ShareBook opens). */
export const SHARE_BOOK_EVENT = 'readmood:share-book';

export function openShareBook(item: ShelfItem, justFinished = false) {
  if (typeof window !== 'undefined') {
    const detail = { item: { ...item, book: item.book ?? findLocalBook(item.bookId) }, justFinished };
    window.dispatchEvent(new CustomEvent(SHARE_BOOK_EVENT, { detail }));
  }
}

/** The start of a book, for one that has none yet. */
function startNow(item?: ShelfItem): Partial<ShelfItem> {
  return item?.startedTime || item?.startedAt ? {} : { startedAt: utcDay(), startedTime: nowIso() };
}

/**
 * What changing shelf does to the page count. Moving a book to Finished counts its
 * remaining pages; moving it back restores the page the reader was on.
 */
function shelfMove(item: ShelfItem, shelf: ShelfType): Partial<ShelfItem> {
  if (shelf === 'finished' && item.shelf !== 'finished') {
    return {
      pagesRead: item.totalPages,
      pagesBeforeFinished: item.pagesRead || 0,
      finishedHow: 'read_here',
      completedAt: utcDay(),
    };
  }
  if (shelf !== 'finished' && item.shelf === 'finished') {
    return {
      pagesRead: item.pagesBeforeFinished ?? item.pagesRead,
      pagesBeforeFinished: null,
      finishedHow: null,
      completedAt: '',
      ...(shelf === 'currently_reading' ? startNow(item) : {}),
    };
  }
  return shelf === 'currently_reading' ? startNow(item) : {};
}

/**
 * Puts a book on a shelf. Asked for Finished without the reading time to match, the book
 * stays where it is (a new one goes to Currently Reading) and the reader is asked when
 * they read it.
 */
export async function addToShelf(
  bookOrId: string | Book,
  requestedShelf: ShelfType = 'want_to_read',
  customTotalPages?: number,
  optionalBook?: Book
): Promise<ShelfItem> {
  const isBookObject = typeof bookOrId === 'object' && bookOrId !== null && 'id' in bookOrId;
  const bookId = isBookObject ? (bookOrId as Book).id : (bookOrId as string);
  const providedBook = isBookObject ? (bookOrId as Book) : optionalBook;

  if (providedBook) {
    saveDiscoveredBook(providedBook);
  }

  const allBooks = [...CATALOG_BOOKS, ...getLocalCustomBooks(), ...getDiscoveredBooks()];
  const matchedBook = providedBook || allBooks.find((b) => b.id === bookId);
  const totalPages = clampInt(customTotalPages || matchedBook?.pages || 300, 1, MAX_BOOK_PAGES, 300);

  const localItems = getLocalShelves();
  const existingIdx = localItems.findIndex((i) => i.bookId === bookId);

  const existing = localItems[existingIdx];
  const tooQuick =
    requestedShelf === 'finished' &&
    existing?.shelf !== 'finished' &&
    !(existing && checkFinish({ ...existing, totalPages }, getLocalSessions()).ok);
  const shelf: ShelfType = tooQuick ? existing?.shelf ?? 'currently_reading' : requestedShelf;
  let updatedItem: ShelfItem;

  if (existingIdx >= 0) {
    updatedItem = {
      ...localItems[existingIdx],
      shelf,
      totalPages: totalPages || localItems[existingIdx].totalPages,
      book: matchedBook || localItems[existingIdx].book,
      lastUpdated: 'Just now',
      updatedAt: nowIso(),
    };
    Object.assign(updatedItem, shelfMove({ ...localItems[existingIdx], totalPages: updatedItem.totalPages }, shelf));
    localItems[existingIdx] = updatedItem;
  } else {
    updatedItem = {
      id: `shelf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      bookId,
      shelf,
      pagesRead: 0,
      totalPages,
      minutesRead: 0,
      book: matchedBook,
      startedAt: '',
      ...(shelf === 'currently_reading' ? startNow() : {}),
      lastUpdated: 'Just now',
      updatedAt: nowIso(),
    };
    localItems.unshift(updatedItem);
  }

  saveLocalShelves(localItems);
  if (existingIdx < 0) track('add_to_shelf', { shelf: SHELF_EVENT_VALUES.includes(shelf) ? shelf : 'other' });

  save('shelf', (uid) => setDoc(doc(db, 'users', uid, 'shelf', bookId), sanitizeForFirestore(updatedItem)));
  if (tooQuick) askWhenRead(updatedItem);
  else if (shelf === 'finished' && existing?.shelf !== 'finished') openShareBook(updatedItem, true);

  return updatedItem;
}

export async function removeFromShelf(bookId: string): Promise<void> {
  const localItems = getLocalShelves().filter((i) => i.bookId !== bookId);
  saveLocalShelves(localItems);

  save('shelf', (uid) => deleteDoc(doc(db, 'users', uid, 'shelf', bookId)));
}

/** Like addToShelf, a move to Finished has to pass the time check unless the book was read earlier. */
export async function updateShelf(bookId: string, updates: Partial<ShelfItem>): Promise<ShelfItem> {
  const localItems = getLocalShelves();
  const existingIdx = localItems.findIndex((i) => i.bookId === bookId);
  const existing = localItems[existingIdx];
  if (
    existing &&
    updates.shelf === 'finished' &&
    existing.shelf !== 'finished' &&
    updates.finishedHow !== 'read_earlier' &&
    !checkFinish(existing, getLocalSessions()).ok
  ) {
    askWhenRead(existing);
    return existing;
  }

  let updatedItem: ShelfItem;
  if (existingIdx >= 0) {
    updatedItem = {
      ...localItems[existingIdx],
      ...(updates.shelf ? shelfMove(localItems[existingIdx], updates.shelf) : {}),
      ...updates,
      lastUpdated: 'Just now',
      updatedAt: nowIso(),
    };
    localItems[existingIdx] = updatedItem;
  } else {
    updatedItem = {
      id: `shelf-${Date.now()}`,
      bookId,
      shelf: updates.shelf || 'want_to_read',
      pagesRead: updates.pagesRead || 0,
      totalPages: updates.totalPages || 300,
      minutesRead: updates.minutesRead || 0,
      startedAt: updates.shelf === 'currently_reading' ? utcDay() : '',
      lastUpdated: 'Just now',
      ...updates,
      updatedAt: nowIso(),
    };
    localItems.unshift(updatedItem);
  }

  saveLocalShelves(localItems);

  save('shelf', (uid) => setDoc(doc(db, 'users', uid, 'shelf', bookId), sanitizeForFirestore(updatedItem), { merge: true }));
  if (updatedItem.shelf === 'finished' && existing?.shelf !== 'finished') openShareBook(updatedItem, true);

  return updatedItem;
}

/** Before-mood captured when a session starts. Both fields optional: the prompt is skippable. */
export interface SessionMoodInput {
  moodBefore?: MoodId | null;
  moodSource?: MoodSource;
}

/** Looks up a book synchronously from local sources (no network) for the attribute snapshot. */
function findLocalBook(bookId: string): Book | undefined {
  return (
    CATALOG_BOOKS.find((b) => b.id === bookId) ||
    getLocalCustomBooks().find((b) => b.id === bookId) ||
    getDiscoveredBooks().find((b) => b.id === bookId) ||
    getLocalShelves().find((s) => s.bookId === bookId)?.book
  );
}

/** Mood Memory fields for a new session: before-mood + snapshot of the book's attributes. */
function moodMemoryFields(bookId: string, mood?: SessionMoodInput, book?: Book): Partial<ReadingSession> {
  const fields: Partial<ReadingSession> = {};
  const source = book || findLocalBook(bookId);
  if (source) fields.attrs = snapshotBookAttrs(source);
  if (mood && isMoodId(mood.moodBefore)) {
    fields.moodBefore = mood.moodBefore;
    fields.moodSource = mood.moodSource === 'discover' ? 'discover' : 'manual';
  }
  return fields;
}

export async function logProgress(
  bookId: string,
  pagesRead: number,
  minutesRead: number,
  notes?: string,
  mood?: SessionMoodInput,
  book?: Book
): Promise<ShelfItem> {
  return (await logProgressSession(bookId, pagesRead, minutesRead, notes, mood, book)).item;
}

/** Whether this session gives the book enough reading time to count as finished. */
function finishesWith(
  item: ShelfItem | undefined,
  session: Pick<ReadingSession, 'bookId' | 'date' | 'durationMinutes'>,
  totalPages: number
): boolean {
  const before = item ?? { bookId: session.bookId, minutesRead: 0, startedTime: nowIso() };
  const after = { ...before, ...startNow(item), totalPages, minutesRead: addBookMinutes(before.minutesRead, session.durationMinutes) };
  return checkFinish(after, [session, ...getLocalSessions()]).ok;
}

/**
 * Like logProgress, but also returns the session it created (null when nothing changed).
 * `pagesRead` is the page reached, not the pages in this session. A finished book stays
 * finished at its last page: more time on it is reading it again.
 */
export async function logProgressSession(
  bookId: string,
  pagesRead: number,
  minutesRead: number,
  notes?: string,
  mood?: SessionMoodInput,
  bookOverride?: Book
): Promise<{ item: ShelfItem; session: ReadingSession | null }> {
  const book = bookOverride || findLocalBook(bookId);
  const totalPages = clampInt(book?.pages || 300, 1, MAX_BOOK_PAGES, 300);
  const minutes = clampInt(minutesRead, 0, Math.min(MAX_SESSION_MINUTES, minutesLeftOn(utcDay(), getLocalSessions())));
  const now = utcDay();

  // 1. Immediately update local shelves so UI reflects in real time (0ms delay)
  const localItems = getLocalShelves();
  const existingIdx = localItems.findIndex((i) => i.bookId === bookId);
  const alreadyFinished = localItems[existingIdx]?.shelf === 'finished';
  const previousPages = localItems[existingIdx]?.pagesRead || 0;
  const pageGiven = clampInt(pagesRead, 0, totalPages);
  // The last page, reached too quickly: save the time, leave the page, and ask.
  const tooQuick =
    !alreadyFinished && pageGiven >= totalPages && !finishesWith(localItems[existingIdx], { bookId, date: now, durationMinutes: minutes }, totalPages);
  const newPages = alreadyFinished ? totalPages : tooQuick ? Math.min(previousPages, totalPages - 1) : pageGiven;
  const sessionDelta = alreadyFinished ? 0 : Math.max(0, newPages - previousPages);
  const savedNotes = notes === undefined ? undefined : clipNotes(notes, localItems[existingIdx]?.notes);

  let updatedItem: ShelfItem;
  if (existingIdx >= 0) {
    const current = localItems[existingIdx];
    updatedItem = {
      ...current,
      pagesRead: newPages,
      minutesRead: addBookMinutes(current.minutesRead, minutes),
      notes: savedNotes !== undefined ? savedNotes : current.notes,
      shelf: newPages >= totalPages ? 'finished' : (current.shelf === 'want_to_read' ? 'currently_reading' : current.shelf),
      ...startNow(current),
      pagesBeforeFinished: alreadyFinished ? current.pagesBeforeFinished : null,
      finishedHow: alreadyFinished ? current.finishedHow : newPages >= totalPages ? 'read_here' : null,
      completedAt: alreadyFinished ? current.completedAt : newPages >= totalPages ? now : undefined,
      lastUpdated: 'Just now',
      updatedAt: nowIso(),
    };
    localItems[existingIdx] = updatedItem;
  } else {
    updatedItem = {
      id: `shelf-${Date.now()}`,
      bookId,
      shelf: newPages >= totalPages ? 'finished' : 'currently_reading',
      pagesRead: newPages,
      totalPages,
      minutesRead: minutes,
      notes: savedNotes,
      ...startNow(),
      completedAt: newPages >= totalPages ? now : undefined,
      lastUpdated: 'Just now',
      updatedAt: nowIso(),
    };
    localItems.unshift(updatedItem);
  }

  saveLocalShelves(localItems);

  // 2. Immediately update local reading sessions
  let createdSession: ReadingSession | null = null;
  if (minutes > 0 || sessionDelta > 0) {
    const sessionId = `sess-${Date.now()}`;
    createdSession = {
      id: sessionId,
      bookId,
      pagesRead: sessionDelta,
      durationMinutes: minutes,
      date: now,
      notes: savedNotes,
      createdAt: new Date().toISOString(),
      ...moodMemoryFields(bookId, mood, book),
    };
    saveLocalSessions([createdSession, ...getLocalSessions()]);
    track('reading_session_logged', { minutes: minutesBucket(createdSession.durationMinutes), pages: pagesBucket(createdSession.pagesRead) });
  }

  // 3. Dispatch global real-time event
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('readmood:data-updated', {
        detail: { type: 'progress', updatedItem, session: createdSession },
      })
    );
  }

  // 4. Persist to Firestore (queued while offline; shown in the save status)
  save('shelf', (uid) => setDoc(doc(db, 'users', uid, 'shelf', bookId), sanitizeForFirestore(updatedItem), { merge: true }));
  if (createdSession) {
    const session = createdSession;
    save('reading session', (uid) => setDoc(doc(db, 'users', uid, 'sessions', session.id), sanitizeForFirestore(session)));
  }

  if (tooQuick) askWhenRead(updatedItem);
  else if (updatedItem.shelf === 'finished' && !alreadyFinished) openShareBook(updatedItem, true);

  return { item: updatedItem, session: createdSession };
}

/**
 * Real-time subscription to reading sessions with automatic Firestore onSnapshot + local fallback
 */
export function subscribeToReadingSessions(
  callback: (sessions: ReadingSession[]) => void
): () => void {
  let firestoreUnsub: (() => void) | null = null;

  const emitLocal = () => {
    const list = [...getLocalSessions()];
    list.sort((a, b) => {
      if (b.date !== a.date) return String(b.date).localeCompare(String(a.date));
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    });
    callback(list);
  };

  const setupFirestoreListener = (user: User | null) => {
    if (firestoreUnsub) {
      firestoreUnsub();
      firestoreUnsub = null;
    }

    if (!user) {
      emitLocal();
      return;
    }

    const uid = user.uid;
    emitLocal();
    const sessionsRef = collection(db, 'users', uid, 'sessions');
    firestoreUnsub = onSnapshot(
      sessionsRef,
      (snapshot) => {
        if (auth.currentUser?.uid !== uid) return;
        const list = snapshot.docs.map((d) => d.data() as ReadingSession);
        list.sort((a, b) => {
          if (b.date !== a.date) return String(b.date).localeCompare(String(a.date));
          return (b.createdAt || '').localeCompare(a.createdAt || '');
        });
        writeCache('sessions', list, { scope: uid });
        callback(list);
      },
      (error) => {
        console.warn('Sessions real-time listener error, using this account’s offline copy:', error);
        if (auth.currentUser?.uid === uid) emitLocal();
      }
    );
  };

  const authUnsub = onAuthStateChanged(auth, (user) => {
    setupFirestoreListener(user);
  });

  const handleWindowUpdate = () => {
    if (!auth.currentUser) {
      emitLocal();
    }
  };
  window.addEventListener('readmood:data-updated', handleWindowUpdate);

  return () => {
    if (firestoreUnsub) firestoreUnsub();
    authUnsub();
    window.removeEventListener('readmood:data-updated', handleWindowUpdate);
  };
}

export interface RecordSessionInput {
  bookId: string;
  date: string;
  pagesRead: number;
  durationMinutes?: number;
  notes?: string;
  /** Optional before-mood (Mood Memory). */
  mood?: SessionMoodInput;
  /** The book, when the caller has it, for the attribute snapshot. */
  book?: Book;
}

/**
 * Manually record a reading session for a book on a shelf to build reading history
 */
export async function recordReadingSession(input: RecordSessionInput): Promise<ReadingSession> {
  const sessionId = `sess-${Date.now()}`;
  const now = new Date().toISOString();
  const date = sessionDate(input.date, utcDay());
  const session: ReadingSession = {
    id: sessionId,
    bookId: input.bookId,
    pagesRead: clampInt(input.pagesRead, 0, MAX_BOOK_PAGES),
    durationMinutes: clampInt(input.durationMinutes, 0, Math.min(MAX_SESSION_MINUTES, minutesLeftOn(date, getLocalSessions()))),
    date,
    notes: clipNotes(input.notes ?? '') || undefined,
    createdAt: now,
    ...moodMemoryFields(input.bookId, input.mood, input.book),
  };

  // 1. Advance local shelf progress immediately
  const localItems = getLocalShelves();
  const existingIdx = localItems.findIndex((i) => i.bookId === input.bookId);
  const wasShelf = localItems[existingIdx]?.shelf;
  let updatedShelfItem: ShelfItem | null = null;
  let tooQuick = false;

  if (existingIdx >= 0) {
    const item = localItems[existingIdx];
    const total = item.totalPages || 300;
    const reached = item.shelf === 'finished' ? total : Math.min(total, (item.pagesRead || 0) + session.pagesRead);
    // The last page, reached too quickly: save the time, leave the page, and ask.
    tooQuick = item.shelf !== 'finished' && reached >= total && !finishesWith(item, session, total);
    if (tooQuick) session.pagesRead = 0;
    const newPages = tooQuick ? Math.min(item.pagesRead || 0, total - 1) : reached;
    updatedShelfItem = {
      ...item,
      pagesRead: newPages,
      minutesRead: addBookMinutes(item.minutesRead, session.durationMinutes),
      ...startNow(item),
      lastUpdated: 'Just now',
      updatedAt: nowIso(),
    };
    if (newPages >= total && item.shelf !== 'finished') {
      updatedShelfItem.shelf = 'finished';
      updatedShelfItem.completedAt = session.date;
      updatedShelfItem.pagesBeforeFinished = null;
      updatedShelfItem.finishedHow = 'read_here';
    } else if (item.shelf === 'want_to_read') {
      updatedShelfItem.shelf = 'currently_reading';
    }
    localItems[existingIdx] = updatedShelfItem;
    saveLocalShelves(localItems);
  }

  // 2. Save local session
  saveLocalSessions([session, ...getLocalSessions()]);
  track('reading_session_logged', { minutes: minutesBucket(session.durationMinutes), pages: pagesBucket(session.pagesRead) });

  // 3. Dispatch global real-time event
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('readmood:data-updated', { detail: { type: 'session', session } })
    );
  }

  // 4. Firestore persistence (queued while offline; shown in the save status)
  save('reading session', (uid) => setDoc(doc(db, 'users', uid, 'sessions', sessionId), sanitizeForFirestore(session)));
  if (updatedShelfItem) {
    const item = updatedShelfItem;
    save('shelf', (uid) => setDoc(doc(db, 'users', uid, 'shelf', input.bookId), sanitizeForFirestore(item), { merge: true }));
  }
  if (tooQuick && updatedShelfItem) askWhenRead(updatedShelfItem);
  else if (updatedShelfItem?.shelf === 'finished' && wasShelf !== 'finished') openShareBook(updatedShelfItem, true);

  return session;
}

/**
 * Remove a previously logged reading session
 */
export async function deleteReadingSession(sessionId: string): Promise<void> {
  // 1. Remove from local cache
  saveLocalSessions(getLocalSessions().filter((s) => s.id !== sessionId));

  // 2. Dispatch global real-time event
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('readmood:data-updated', { detail: { type: 'session-deleted', sessionId } })
    );
  }

  // 3. Delete from Firestore
  save('reading session', (uid) => deleteDoc(doc(db, 'users', uid, 'sessions', sessionId)));
}

/**
 * Real-time subscription to annual reading plan with Firestore onSnapshot + local fallback
 */
export function subscribeToReadingPlan(
  year: string = '2026',
  callback: (plan: ReadingPlan) => void
): () => void {
  let firestoreUnsub: (() => void) | null = null;

  const emitLocal = () => {
    const stored = readCache<ReadingPlan | null>(`plan:${year}`, null);
    if (stored && typeof stored === 'object') {
      callback(stored);
      return;
    }
    callback({
      year,
      booksGoal: 12,
      pagesPerDayGoal: 9,
      genres: ['Literature & Fiction', 'Nonfiction'],
    });
  };

  const setupFirestoreListener = (user: User | null) => {
    if (firestoreUnsub) {
      firestoreUnsub();
      firestoreUnsub = null;
    }

    if (!user) {
      emitLocal();
      return;
    }

    const uid = user.uid;
    emitLocal();
    const planRef = doc(db, 'users', uid, 'plans', year);
    firestoreUnsub = onSnapshot(
      planRef,
      (snapshot) => {
        if (auth.currentUser?.uid !== uid) return;
        if (snapshot.exists()) {
          const plan = snapshot.data() as ReadingPlan;
          writeCache(`plan:${year}`, plan, { scope: uid });
          callback(plan);
        } else {
          emitLocal();
        }
      },
      (error) => {
        console.warn('Reading plan snapshot error, using this account’s offline copy:', error);
        if (auth.currentUser?.uid === uid) emitLocal();
      }
    );
  };

  const authUnsub = onAuthStateChanged(auth, (user) => {
    setupFirestoreListener(user);
  });

  const handleWindowUpdate = (e: Event) => {
    const customEvent = e as CustomEvent;
    if (customEvent.detail?.type === 'plan' && customEvent.detail?.payload) {
      callback(customEvent.detail.payload);
    } else if (!auth.currentUser) {
      emitLocal();
    }
  };
  window.addEventListener('readmood:data-updated', handleWindowUpdate);

  return () => {
    if (firestoreUnsub) firestoreUnsub();
    authUnsub();
    window.removeEventListener('readmood:data-updated', handleWindowUpdate);
  };
}

/**
 * Save or update user's annual reading plan
 */
export async function saveReadingPlan(plan: Partial<ReadingPlan>): Promise<ReadingPlan> {
  const year = plan.year || '2026';
  const booksGoal = clampInt(plan.booksGoal || 12, 1, MAX_ANNUAL_BOOKS, 12);
  const pagesPerDayGoal = clampInt(plan.pagesPerDayGoal || (booksGoal * 280) / 365, 1, MAX_DAILY_PAGES);

  const payload: ReadingPlan = {
    year,
    booksGoal,
    pagesPerDayGoal,
    genres: plan.genres || [],
    plannedBookIds: plan.plannedBookIds || [],
    notes: plan.notes || '',
    updatedAt: new Date().toISOString(),
  };

  writeCache(`plan:${year}`, payload);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('readmood:data-updated', { detail: { type: 'plan', payload } })
    );
  }

  save('reading goal', (uid) => setDoc(doc(db, 'users', uid, 'plans', year), sanitizeForFirestore(payload), { merge: true }));
  return payload;
}


export async function getUserPreferences(): Promise<UserPreferences> {
  const defaultPrefs: UserPreferences = {
    shoppingRegion: 'India',
    pincode: '560001',
    bookLanguages: ['English', 'Hindi', 'Kannada', 'Tamil'],
    uiLanguage: 'English',
    theme: 'light',
  };

  const user = auth.currentUser;
  if (!user) return defaultPrefs;

  try {
    const [userSnap, cardSnap] = await Promise.all([
      getDoc(doc(db, 'users', user.uid)),
      getDoc(doc(db, 'users', user.uid, 'readerCard', 'profile')),
    ]);
    const profile = userSnap.exists() ? (userSnap.data() as Partial<SignUpProfile>) : {};
    const card = cardSnap.exists() ? (cardSnap.data() as ReaderCard) : null;
    return {
      ...defaultPrefs,
      shoppingRegion: profile.shoppingRegion || defaultPrefs.shoppingRegion,
      bookLanguages: (profile.bookLanguages ??
        card?.activeLanguages ??
        defaultPrefs.bookLanguages) as UserPreferences['bookLanguages'],
    };
  } catch (error) {
    return defaultPrefs;
  }
}
export async function updateUserPreferences(
  updates: Partial<UserPreferences>
): Promise<UserPreferences> {
  const current = await getUserPreferences();
  const next: UserPreferences = { ...current, ...updates };

  const user = auth.currentUser;
  if (user) {
    const cardRef = doc(db, 'users', user.uid, 'readerCard', 'profile');
    try {
      await setDoc(
        cardRef,
        {
          activeLanguages: next.bookLanguages,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${user.uid}/readerCard/profile`);
    }
  }

  return next;
}

// ----------------------------------------------------
// Book Discovery & Catalog APIs
// ----------------------------------------------------

export async function getBook(id: string): Promise<Book | null> {
  const local = CATALOG_BOOKS.find((b) => b.id === id) || getLocalCustomBooks().find((b) => b.id === id);
  if (local) return local;

  const discovered = getDiscoveredBooks().find((b) => b.id === id);
  if (discovered) return discovered;

  const shelfItem = getLocalShelves().find((s) => s.bookId === id);
  if (shelfItem?.book) return shelfItem.book;

  // If it's a Google Books volume id, fetch live
  try {
    const rawId = id.startsWith('gb_') ? id.replace('gb_', '') : id;
    const res = await fetch(`https://www.googleapis.com/books/v1/volumes/${encodeURIComponent(rawId)}`);
    if (res.ok) {
      const data = await res.json();
      const normalized = normalizeGoogleBook(data);
      if (normalized) {
        saveDiscoveredBook(normalized);
        return normalized;
      }
    }
  } catch (e) {
    console.warn('Could not fetch book details from Google Books:', e);
  }

  // If it's an Open Library ID
  try {
    if (id.startsWith('ol_')) {
      const workKey = id.replace('ol_', '');
      const cleanKey = workKey.startsWith('/works/') ? workKey : `/works/${workKey}`;
      const res = await fetch(`https://openlibrary.org${cleanKey}.json`);
      if (res.ok) {
        const data = await res.json();
        const olBook: Book = {
          id,
          title: data.title || 'Selected Book',
          authors: ['Open Library Author'],
          summary: typeof data.description === 'string' ? data.description : data.description?.value || 'Discovered via Open Library catalog.',
          categories: Array.isArray(data.subjects) ? data.subjects.slice(0, 3) : ['Literature'],
          pages: 320,
          language: 'English',
          fiction: true,
          isbn: `OL-${id.replace('ol_', '')}`,
          themes: ['Literature'],
          previewUrl: '',
          prices: [],
          mood: 'reflective',
          coverBgColor: '#2B3A42',
          coverTextColor: '#FFFFFF',
          coverAccentColor: '#D9593D',
          coverUrl: data.covers?.[0] ? `https://covers.openlibrary.org/b/id/${data.covers[0]}-M.jpg` : undefined,
        };
        saveDiscoveredBook(olBook);
        return olBook;
      }
    }
  } catch (e) {
    console.warn('Could not fetch Open Library book details:', e);
  }

  // Graceful fallback Book object so that a shelf book NEVER leaves a blank screen
  const fallbackTitle = id
    .replace(/^(gb_|ol_|custom-book-|shelf-)/, '')
    .replace(/[-_]/g, ' ')
    .trim();
  const displayTitle = fallbackTitle
    ? fallbackTitle.charAt(0).toUpperCase() + fallbackTitle.slice(1)
    : 'Reading List Title';

  return {
    id,
    title: displayTitle,
    authors: ['Saved to Reading List'],
    summary: 'A selected title in your personal reading collection.',
    categories: ['Reading List'],
    pages: 300,
    language: 'English',
    fiction: true,
    isbn: `SAVED-${id}`,
    themes: ['Reading List'],
    previewUrl: '',
    prices: [],
    mood: 'reflective',
    coverBgColor: '#2F4858',
    coverTextColor: '#FFFFFF',
    coverAccentColor: '#D9593D',
  };
}

export async function getAllBooks(): Promise<Book[]> {
  await new Promise((resolve) => setTimeout(resolve, 50));
  const map = new Map<string, Book>();
  CATALOG_BOOKS.forEach((b) => map.set(b.id, b));
  getLocalCustomBooks().forEach((b) => map.set(b.id, b));
  getDiscoveredBooks().forEach((b) => map.set(b.id, b));
  try {
    getLocalShelves().forEach((s) => {
      if (s.book) map.set(s.book.id, s.book);
    });
  } catch {}
  return Array.from(map.values());
}

// ----------------------------------------------------
// Reader profile (collected at sign-up, editable later)
// ----------------------------------------------------

export async function saveProfile(profile: SignUpProfile): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in first.');

  const now = new Date().toISOString();
  const displayName = clipText(profile.name ?? '', PROFILE_NAME_MAX);

  if (displayName) {
    try {
      await updateProfile(user, { displayName });
    } catch (err) {
      console.warn('Could not update display name:', err);
    }
  }

  const userData: Record<string, unknown> = {
    shoppingRegion: profile.shoppingRegion || 'India',
    bookLanguages: profile.bookLanguages,
    fictionPreference: profile.fictionPreference,
    readingGoals: profile.readingGoals,
    favoriteGenres: profile.favoriteGenres,
    favoriteBooks: profile.favoriteBooks?.map((b) => clipText(b, FAVORITE_BOOK_MAX)),
    topicsToAvoid: profile.topicsToAvoid?.map((t) => clipText(t, AVOID_TOPIC_MAX)),
    onboardingDone: profile.onboardingDone,
    updatedAt: now,
  };
  if (displayName) userData.displayName = displayName;

  try {
    await setDoc(doc(db, 'users', user.uid), sanitizeForFirestore(userData), { merge: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
  }

  // Keep the reader card in step with the real choices.
  try {
    await setDoc(
      doc(db, 'users', user.uid, 'readerCard', 'profile'),
      sanitizeForFirestore({
        favoriteGenres: profile.favoriteGenres,
        activeLanguages: profile.bookLanguages,
        updatedAt: now,
      }),
      { merge: true }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/readerCard/profile`);
  }
}

export async function getProfile(): Promise<SignUpProfile | null> {
  const user = auth.currentUser;
  if (!user) return null;
  try {
    const snap = await getDoc(doc(db, 'users', user.uid));
    return snap.exists() ? (snap.data() as SignUpProfile) : null;
  } catch (err) {
    console.warn('Could not read profile:', errorSummary(err));
    return null;
  }
}

// ----------------------------------------------------
// Reader User Profile (Avatar, Name, Username, Bio)
// ----------------------------------------------------

const isDataUrl = (v: unknown): v is string => typeof v === 'string' && v.startsWith('data:');

/**
 * Profile photos uploaded from this app are stored in users/{uid}/avatar/current
 * ({ dataUrl, updatedAt }), not in the users/{uid} document (read on every page)
 * and never in localStorage. users/{uid}.photoURL holds only a real URL (e.g. the
 * Google account photo) or null; avatarUpdatedAt says a custom photo exists.
 * There is no Cloud Storage bucket on this project (creating one needs the paid
 * Blaze plan), so Firestore is the photo store; a 512 px JPEG is ~50–150 KB.
 */
async function loadAvatar(uid: string): Promise<string | null> {
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'avatar', 'current'));
    const url = snap.exists() ? snap.data().dataUrl : null;
    return isDataUrl(url) ? url : null;
  } catch {
    return null;
  }
}

function avatarWrite(uid: string, dataUrl: string | null): Promise<unknown> {
  const ref = doc(db, 'users', uid, 'avatar', 'current');
  return dataUrl ? setDoc(ref, { dataUrl, updatedAt: nowIso() }) : deleteDoc(ref);
}

/** The profile without the photo bytes, for the offline cache. */
function cacheableProfile(p: UserProfile): UserProfile {
  return { ...p, photoURL: isDataUrl(p.photoURL) ? null : p.photoURL ?? null };
}

export async function getUserProfile(): Promise<UserProfile | null> {
  const user = auth.currentUser;
  if (!user) return null;
  const uid = user.uid;

  const defaultUsername = user.email
    ? user.email.split('@')[0].toLowerCase().replace(/[^a-z0-9_]/g, '_')
    : 'reader';

  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (snap.exists()) {
      const data = snap.data();
      let photoURL: string | null = data.photoURL || null;
      if (isDataUrl(photoURL)) {
        // Older builds kept the photo inline: move it to its own document once.
        const legacy = photoURL;
        void persist('profile photo', () =>
          avatarWrite(uid, legacy).then(() => setDoc(doc(db, 'users', uid), { photoURL: null, avatarUpdatedAt: nowIso() }, { merge: true }))
        );
      } else if (data.avatarUpdatedAt) {
        photoURL = await loadAvatar(uid);
      }
      const profile: UserProfile = {
        name: data.displayName || user.displayName || '',
        username: data.username || defaultUsername,
        bio: data.bio || '',
        photoURL: photoURL || (isDataUrl(user.photoURL) ? null : user.photoURL) || null,
        location: data.location || '',
        primaryLanguage: data.primaryLanguage || 'English',
        favoriteGenre: data.favoriteGenre || 'Literary Fiction',
        annualGoal: typeof data.annualGoal === 'number' ? data.annualGoal : 12,
      };
      if (auth.currentUser?.uid === uid) writeCache('profile', cacheableProfile(profile), { scope: uid });
      return profile;
    }
  } catch (err) {
    console.warn('Could not read user profile from Firestore:', errorSummary(err));
    const cached = readCache<UserProfile | null>('profile', null, { scope: uid });
    if (cached) return cached;
  }

  // Fallback if document doesn't have fields yet
  const fallback: UserProfile = {
    name: user.displayName || '',
    username: defaultUsername,
    bio: '',
    photoURL: user.photoURL || null,
    location: '',
    primaryLanguage: 'English',
    favoriteGenre: 'Literary Fiction',
    annualGoal: 12,
  };
  return fallback;
}

export async function updateUserProfile(changes: Partial<UserProfile>): Promise<UserProfile> {
  const profile = { ...changes };
  if (profile.name !== undefined) profile.name = clipText(profile.name, PROFILE_NAME_MAX);
  if (profile.username !== undefined) profile.username = clipText(profile.username, PROFILE_NAME_MAX);
  if (profile.bio !== undefined) profile.bio = clipText(profile.bio, BIO_MAX);
  if (profile.location !== undefined) profile.location = clipText(profile.location, LOCATION_MAX);
  if (profile.annualGoal !== undefined) profile.annualGoal = clampInt(profile.annualGoal || 12, 1, MAX_ANNUAL_BOOKS, 12);

  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in to update your profile.');
  const uid = user.uid;

  const now = nowIso();
  const updateAuthFields: { displayName?: string; photoURL?: string | null } = {};
  const customPhoto = isDataUrl(profile.photoURL);

  if (profile.name !== undefined) {
    updateAuthFields.displayName = profile.name.trim();
  }
  // Firebase Auth keeps only real URLs; an uploaded photo lives in users/{uid}/avatar.
  if (profile.photoURL !== undefined && !customPhoto) {
    updateAuthFields.photoURL = profile.photoURL || null;
  }

  if (Object.keys(updateAuthFields).length > 0) {
    try {
      await updateProfile(user, updateAuthFields);
    } catch (err) {
      console.warn('Could not update Firebase Auth profile:', errorSummary(err));
    }
  }

  const firestoreData: Record<string, any> = {
    updatedAt: now,
  };
  if (profile.name !== undefined) firestoreData.displayName = profile.name.trim();
  if (profile.username !== undefined) {
    firestoreData.username = profile.username.trim().replace(/^@/, '');
  }
  if (profile.bio !== undefined) firestoreData.bio = profile.bio.trim();
  if (profile.photoURL !== undefined) {
    firestoreData.photoURL = customPhoto ? null : profile.photoURL || null;
    firestoreData.avatarUpdatedAt = customPhoto ? now : null;
    const photo = customPhoto ? (profile.photoURL as string) : null;
    void persist('profile photo', () => avatarWrite(uid, photo));
  }
  if (profile.location !== undefined) firestoreData.location = profile.location.trim();
  if (profile.primaryLanguage !== undefined) firestoreData.primaryLanguage = profile.primaryLanguage;
  if (profile.favoriteGenre !== undefined) firestoreData.favoriteGenre = profile.favoriteGenre.trim();
  if (profile.annualGoal !== undefined) {
    const goalNum = Number(profile.annualGoal) || 12;
    firestoreData.annualGoal = goalNum;
    saveReadingPlan({ booksGoal: goalNum }).catch(() => {});
  }

  void persist('profile', () => setDoc(doc(db, 'users', uid), sanitizeForFirestore(firestoreData), { merge: true }));

  const updated: UserProfile = {
    name: profile.name ?? user.displayName ?? '',
    username: profile.username ? profile.username.replace(/^@/, '') : (user.email ? user.email.split('@')[0] : 'reader'),
    bio: profile.bio ?? '',
    photoURL: profile.photoURL !== undefined ? profile.photoURL : user.photoURL,
    location: profile.location ?? '',
    primaryLanguage: profile.primaryLanguage ?? 'English',
    favoriteGenre: profile.favoriteGenre ?? 'Literary Fiction',
    annualGoal: profile.annualGoal !== undefined ? Number(profile.annualGoal) : 12,
  };

  writeCache('profile', cacheableProfile(updated), { scope: uid });

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('readmood:profile-updated', {
        detail: updated,
      })
    );
    window.dispatchEvent(
      new CustomEvent('readmood:data-updated', {
        detail: { type: 'profile', updated },
      })
    );
  }

  return updated;
}

/** Resolves when every write made so far has reached the server (sign-out, tests). */
export function waitForSync(): Promise<void> {
  return waitForPendingWrites(db);
}
