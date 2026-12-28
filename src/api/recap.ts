/** "Tell me what you read": asks for questions and the recap, and keeps the recap in the reader's session. */
import { doc, updateDoc } from 'firebase/firestore';
import { auth, db } from './firebase';
import { authHeader, postJson, readJson } from './http';
import { patchLocalSession } from './moodMemory';
import { persist } from './syncStatus';
import type { Recap, RecapAnswer } from '../../shared/recap.ts';

const TIMEOUT_MS = 25_000;

interface RecapBook {
  title: string;
  author?: string;
}

async function send<T>(body: object, signal: AbortSignal): Promise<T> {
  let res: Response;
  try {
    const user = auth.currentUser;
    res = await postJson('/api/recap', body, {
      headers: user ? await authHeader(user) : {},
      signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
    });
  } catch {
    throw new Error('We couldn’t reach ReadMood. Check your connection and try again.');
  }
  const data = await readJson<T & { error?: string }>(res);
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
}

/** Two more questions about what the reader just said, in their language. */
export const fetchFollowUps = (book: RecapBook, first: RecapAnswer, signal: AbortSignal) =>
  send<{ questions: string[]; lang?: string }>({ step: 'questions', book, answers: [first] }, signal);

/** A short recap of the reader's answers. Rejects with a message that can be shown to the reader. */
export const fetchRecap = (book: RecapBook, answers: RecapAnswer[], signal: AbortSignal) =>
  send<Recap>({ step: 'recap', book, answers }, signal);

/** Replaces the notes of a saved session. */
export function saveSessionNotes(sessionId: string, notes: string): void {
  patchLocalSession(sessionId, (s) => ({ ...s, notes }));
  window.dispatchEvent(new CustomEvent('readmood:data-updated', { detail: { type: 'session-notes', sessionId } }));
  const user = auth.currentUser;
  if (user) void persist('recap', () => updateDoc(doc(db, 'users', user.uid, 'sessions', sessionId), { notes }));
}
