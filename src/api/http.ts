/**
 * Small shared helpers for calling our own /api routes from the browser.
 *
 * Deliberately Firebase-free: the gift recipient page (giftsPublic.ts) uses it
 * and must not pull Firebase into its chunk. Callers that need a signed-in
 * user pass it in.
 */

/** Anything with Firebase's `getIdToken()` (a firebase/auth `User`). */
interface TokenSource {
  getIdToken(): Promise<string>;
}

/** `Authorization: Bearer <ID token>` for a signed-in user. */
export async function authHeader(user: TokenSource): Promise<{ Authorization: string }> {
  return { Authorization: `Bearer ${await user.getIdToken()}` };
}

/** POST a JSON body. Adds `Content-Type: application/json`; other options pass straight to fetch. */
export function postJson(path: string, body: unknown, init: Omit<RequestInit, 'method' | 'body'> = {}): Promise<Response> {
  return fetch(path, {
    ...init,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
    body: JSON.stringify(body),
  });
}

/** The JSON body of a response, or `{}` when there is none or it isn't JSON. */
export function readJson<T = Record<string, any>>(res: Response): Promise<T> {
  return res.json().catch(() => ({}) as T);
}
