/**
 * Gift a Mood — sender-side API client (signed-in reader).
 */
import { auth } from './firebase';
import type { Book, BookLanguage, MoodType } from './types';
import type { GiftBookSnapshot, GiftLanguage, PublicGift, SentGift, SuggestResponse } from '../../shared/gifts/config.ts';
import type { MoodId } from '../../shared/moodMemory/moods.ts';
import { clearPendingClaim, giftFetch, GiftApiError, PendingGiftClaim } from './giftsPublic';
import { addToShelf, updateShelf } from './index';
import { authHeader } from './http';

export { GiftApiError };

async function authHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new GiftApiError(401, 'unauthenticated', 'Please sign in to send a gift.');
  return authHeader(user);
}

export async function suggestGiftBooks(input: { situation: string; recipientName?: string; language?: GiftLanguage; bookId?: string }) {
  return giftFetch<SuggestResponse>('/api/gifts/suggest', { method: 'POST', body: input, headers: await authHeaders() });
}

export async function createGift(input: {
  draftId: string;
  bookIndex: number;
  moodTag: MoodId;
  note: string;
  recipientName: string;
  senderName?: string;
  senderCity?: string;
}) {
  return giftFetch<{ giftId: string; url: string; gift: PublicGift }>('/api/gifts', {
    method: 'POST',
    body: input,
    headers: await authHeaders(),
  });
}

export async function listSentGifts(): Promise<SentGift[]> {
  return (await giftFetch<{ gifts: SentGift[] }>('/api/gifts', { headers: await authHeaders() })).gifts;
}

export async function revokeGift(giftId: string): Promise<void> {
  await giftFetch(`/api/gifts/${encodeURIComponent(giftId)}/revoke`, { method: 'POST', body: {}, headers: await authHeaders() });
}

/** Account deletion: revoke every gift and delete private gift data. */
export async function purgeMyGiftData(): Promise<void> {
  await giftFetch('/api/gifts', { method: 'DELETE', headers: await authHeaders() });
}

export function giftUrl(giftIdOrPath: string): string {
  const path = giftIdOrPath.startsWith('/g/') ? giftIdOrPath : `/g/${giftIdOrPath}`;
  return `${window.location.origin}${path}`;
}

const TONE_TO_MOOD: Record<string, MoodType> = {
  Gentle: 'calm',
  Uplifting: 'motivated',
  Thoughtful: 'reflective',
  Witty: 'funny',
  Heartfelt: 'emotional',
};

/** Turns a gift's frozen snapshot into a Book the library can store. */
export function snapshotToBook(s: GiftBookSnapshot): Book {
  return {
    id: s.id,
    title: s.title,
    authors: s.authors.length ? s.authors : ['Unknown author'],
    language: (['English', 'Hindi', 'Kannada', 'Tamil'].includes(s.language) ? s.language : 'English') as BookLanguage,
    categories: [],
    fiction: true,
    pages: s.pages ?? 300,
    pagesEstimated: s.pages === null,
    isbn: '',
    summary: s.synopsis,
    themes: [],
    prices: s.links.map((l) => ({
      platform: l.platform as Book['prices'][number]['platform'],
      format: 'Print',
      price: l.price,
      currency: l.currency,
      lastChecked: '',
      url: l.url,
      isEstimate: true,
    })),
    previewUrl: '',
    mood: TONE_TO_MOOD[s.tone] ?? 'reflective',
    coverBgColor: s.coverBgColor,
    coverTextColor: s.coverTextColor,
    coverUrl: s.coverUrl ?? undefined,
  };
}

/** After sign-up: add the gifted book to Want to read with a "Gifted by" tag. */
export async function claimPendingGift(pending: PendingGiftClaim): Promise<Book> {
  const book = snapshotToBook(pending.book);
  await addToShelf(book, 'want_to_read');
  await updateShelf(book.id, { giftedBy: pending.senderName, giftId: pending.giftId });
  clearPendingClaim();
  // Counts the recipient sign-up; failure here must not undo the shelf add.
  try {
    await giftFetch(`/api/gifts/${encodeURIComponent(pending.giftId)}/claim`, { method: 'POST', body: {}, headers: await authHeaders() });
  } catch {}
  return book;
}
