/**
 * Gift a Mood — recipient-side API client (no account, no Firebase Auth/Firestore).
 */
import type { PublicGift, Reaction } from '../../shared/gifts/config.ts';
import { appCheckHeaders } from './appCheck';
import { readJson } from './http';

export class GiftApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public field?: string
  ) {
    super(message);
  }
}

export const SERVER_ERROR_MESSAGE = 'Something went wrong on our side. Please try again.';

export async function giftFetch<T>(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<T> {
  const headers: Record<string, string> = { ...(await appCheckHeaders()), ...(init.headers || {}) };
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method || 'GET',
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      referrerPolicy: 'no-referrer',
    });
  } catch {
    throw new GiftApiError(0, 'network', "You seem to be offline. Please check your connection and try again.");
  }
  const data = await readJson(res);
  if (!res.ok) {
    // Server-side failures are never the reader's fault: don't relay a message that
    // tells them to sign in again. no_suggestions keeps its own, more helpful, wording.
    if (res.status >= 500 && data.code !== 'no_suggestions') {
      throw new GiftApiError(res.status, data.code || 'server_error', SERVER_ERROR_MESSAGE);
    }
    throw new GiftApiError(res.status, data.code || 'error', data.error || 'Something went wrong. Please try again.', data.field);
  }
  return data as T;
}

const enc = encodeURIComponent;

export const fetchPublicGift = (giftId: string) => giftFetch<{ gift: PublicGift }>(`/api/gifts/${enc(giftId)}`).then((r) => r.gift);
export const markGiftOpened = (giftId: string) => giftFetch<{ ok: boolean }>(`/api/gifts/${enc(giftId)}/open`, { method: 'POST', body: {} });
export const sendGiftReaction = (giftId: string, reaction: Reaction) =>
  giftFetch<{ ok: boolean }>(`/api/gifts/${enc(giftId)}/react`, { method: 'POST', body: { reaction } });
export const sendGiftReply = (giftId: string, reply: string) =>
  giftFetch<{ ok: boolean }>(`/api/gifts/${enc(giftId)}/reply`, { method: 'POST', body: { reply } });
export const reportGift = (giftId: string, reason: 'harassment' | 'explicit' | 'spam' | 'other', details?: string) =>
  giftFetch<{ ok: boolean }>(`/api/gifts/${enc(giftId)}/report`, { method: 'POST', body: { reason, details } });

// ---- Hand-off from the recipient page to the main app ("Add to my shelf")

const PENDING_KEY = 'readmood_pending_gift_v1';

export interface PendingGiftClaim {
  giftId: string;
  senderName: string;
  book: PublicGift['book'];
  savedAt: string;
}

export function savePendingClaim(gift: PublicGift): void {
  try {
    const pending: PendingGiftClaim = { giftId: gift.giftId, senderName: gift.senderName, book: gift.book, savedAt: new Date().toISOString() };
    localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  } catch {}
}

export function readPendingClaim(): PendingGiftClaim | null {
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    const parsed = raw ? (JSON.parse(raw) as PendingGiftClaim) : null;
    // Hand-offs older than a day are dropped.
    if (!parsed?.giftId || Date.now() - new Date(parsed.savedAt).getTime() > 24 * 60 * 60 * 1000) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearPendingClaim(): void {
  try {
    localStorage.removeItem(PENDING_KEY);
  } catch {}
}
