/** Bookprint links: signed-in reader's API client. */
import { auth } from './firebase';
import { GiftApiError, giftFetch } from './giftsPublic';
import { authHeader } from './http';
import type { BookprintLink } from '../../shared/bookprint.ts';

async function headers(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new GiftApiError(401, 'unauthenticated', 'Please sign in to see your Bookprint links.');
  return authHeader(user);
}

export const bookprintUrl = (id: string) => `${window.location.origin}/b/${id}`;

export async function listBookprints(): Promise<BookprintLink[]> {
  return (await giftFetch<{ links: BookprintLink[] }>('/api/bookprints', { headers: await headers() })).links;
}

export async function deleteBookprint(id: string): Promise<void> {
  await giftFetch(`/api/bookprints/${encodeURIComponent(id)}`, { method: 'DELETE', headers: await headers() });
}

/** Account deletion. */
export async function deleteAllBookprints(): Promise<void> {
  await giftFetch('/api/bookprints', { method: 'DELETE', headers: await headers() });
}
