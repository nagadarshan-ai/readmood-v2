/** Bookprint links: signed-in reader's API client. */
import { auth } from './firebase';
import { GiftApiError, giftFetch } from './giftsPublic';
import { authHeader } from './http';
import type { BookprintKind, BookprintLink } from '../../shared/bookprint.ts';

async function headers(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new GiftApiError(401, 'unauthenticated', 'Please sign in to share your Bookprint.');
  return authHeader(user);
}

const toBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

export const bookprintUrl = (id: string) => `${window.location.origin}/b/${id}`;

/** Makes the picture public at its own link, and gives the link's id. */
export async function createBookprint(kind: BookprintKind, title: string | null, picture: Blob): Promise<string> {
  const body = { kind, title, picture: await toBase64(picture) };
  return (await giftFetch<{ id: string }>('/api/bookprints', { method: 'POST', body, headers: await headers() })).id;
}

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
