/**
 * Gift a Mood data layer (firebase-admin only; clients never touch gifts/*).
 *
 *   gifts/{giftId}                       public-by-link gift (served only through toPublicGift)
 *   users/{uid}/giftsPrivate/{giftId}    { situation } — never returned by any public endpoint
 *   users/{uid}/notifications/{id}       opened / thanked / replied
 *   giftDrafts/{draftId}                 server-held suggestions between steps 2 and 4 (1 day)
 *   giftClaims/{hash}                    one per (reader, gift) "Add to my shelf"
 *   reports/{hash}                       one per (IP, gift)
 *   adminNotifications/{id}              auto-hidden gifts
 *   giftStats/totals, giftStats/{date}   counts only
 */
import { randomBytes } from 'node:crypto';
import type { DocumentReference, Firestore, Transaction } from 'firebase-admin/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import {
  GIFT_EXPIRY_DAYS,
  GiftBookSnapshot,
  PublicGift,
  Reaction,
  REPORTS_TO_HIDE,
  SentGift,
  SuggestedBook,
} from '../../shared/gifts/config.ts';
import { getMood, MoodId } from '../../shared/moodMemory/moods.ts';
import { HttpError } from '../http.ts';
import { getAdminFirestore } from '../firebaseAdmin.ts';
import { hashKey } from '../security.ts';
import { utcDay } from '../../shared/format.ts';

export interface GiftDoc {
  giftId: string;
  senderUid: string;
  senderDisplayName: string;
  senderCity: string | null;
  recipientName: string;
  moodTag: MoodId;
  bookSnapshot: GiftBookSnapshot;
  reason: string;
  note: string;
  status: 'active' | 'revoked';
  hidden: boolean;
  reportCount: number;
  createdAt: string;
  expiresAt: string;
  openedAt: string | null;
  reaction: Reaction | null;
  reactedAt: string | null;
  reply: string | null;
  repliedAt: string | null;
}

export interface DraftDoc {
  uid: string;
  situation: string;
  recipientName: string;
  suggestions: SuggestedBook[];
  comfort: boolean;
  crisis: boolean;
  createdAt: string;
  expiresAt: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;
export const GIFT_NOT_FOUND = new HttpError(404, "This gift isn't available anymore.", 'gift_not_found');

export async function db(): Promise<Firestore> {
  const store = await getAdminFirestore();
  if (!store) throw new HttpError(503, 'Gifts are not available right now.', 'gifts_unconfigured');
  return store;
}

/** 18 random bytes → 24-char URL-safe id. */
export function newId(): string {
  return randomBytes(18).toString('base64url');
}

export function isAvailable(g: GiftDoc | undefined, now = new Date()): g is GiftDoc {
  return Boolean(g && g.status === 'active' && !g.hidden && g.expiresAt > now.toISOString());
}

/** The only shape a recipient (or crawler) ever sees. */
export function toPublicGift(g: GiftDoc): PublicGift {
  return {
    giftId: g.giftId,
    senderName: g.senderDisplayName,
    senderCity: g.senderCity,
    recipientName: g.recipientName,
    moodTag: g.moodTag,
    moodPhrase: getMood(g.moodTag).giftPhrase,
    book: g.bookSnapshot,
    reason: g.reason,
    note: g.note,
    createdAt: g.createdAt,
    opened: Boolean(g.openedAt),
    reaction: g.reaction,
    replied: Boolean(g.reply),
  };
}

export function toSentGift(g: GiftDoc, now = new Date()): SentGift {
  return {
    giftId: g.giftId,
    url: `/g/${g.giftId}`,
    recipientName: g.recipientName,
    moodTag: g.moodTag,
    book: {
      title: g.bookSnapshot.title,
      authors: g.bookSnapshot.authors,
      coverUrl: g.bookSnapshot.coverUrl,
      coverBgColor: g.bookSnapshot.coverBgColor,
      coverTextColor: g.bookSnapshot.coverTextColor,
    },
    createdAt: g.createdAt,
    expiresAt: g.expiresAt,
    status: g.status,
    hidden: Boolean(g.hidden),
    expired: g.expiresAt <= now.toISOString(),
    openedAt: g.openedAt,
    reaction: g.reaction,
    reply: g.reply,
  };
}

// ---------------------------------------------------------------------------
// Stats: counts only. Never notes, names or situations.

export type StatField = 'created' | 'opened' | 'reactions' | 'replies' | 'signups' | 'reports' | 'revoked' | 'hiddenByReports';

export function bumpStats(tx: Transaction | null, store: Firestore, fields: Partial<Record<StatField, number>>, now = new Date()) {
  const inc = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, FieldValue.increment(v ?? 1)]));
  const day = utcDay(now);
  const refs = [store.collection('giftStats').doc('totals'), store.collection('giftStats').doc(day)];
  for (const ref of refs) {
    if (tx) tx.set(ref, inc, { merge: true });
    else void ref.set(inc, { merge: true }).catch(() => {});
  }
}

function notify(tx: Transaction, store: Firestore, uid: string, data: Record<string, unknown>) {
  const ref = store.collection('users').doc(uid).collection('notifications').doc();
  tx.set(ref, { ...data, read: false, createdAt: new Date().toISOString() });
}

// ---------------------------------------------------------------------------
// Drafts (step 2 → step 4)

export async function saveDraft(draft: Omit<DraftDoc, 'createdAt' | 'expiresAt'>): Promise<string> {
  const store = await db();
  const id = newId();
  const now = new Date();
  await store.collection('giftDrafts').doc(id).set({
    ...draft,
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + DAY_MS).toISOString(),
    expireAt: new Date(now.getTime() + DAY_MS), // Firestore TTL field (optional policy)
  });
  return id;
}

// ---------------------------------------------------------------------------
// Create

export interface CreateGiftInput {
  uid: string;
  draftId: string;
  bookIndex: number;
  moodTag: MoodId;
  note: string;
  recipientName: string;
  senderDisplayName: string;
  senderCity: string | null;
}

export async function createGift(input: CreateGiftInput): Promise<GiftDoc> {
  const store = await db();
  const draftRef = store.collection('giftDrafts').doc(input.draftId);
  const giftId = newId();
  const giftRef = store.collection('gifts').doc(giftId);
  const privateRef = store.collection('users').doc(input.uid).collection('giftsPrivate').doc(giftId);
  const now = new Date();

  return store.runTransaction(async (tx) => {
    const draftSnap = await tx.get(draftRef);
    const draft = draftSnap.data() as DraftDoc | undefined;
    // Same error whether the draft is missing, someone else's, or stale.
    if (!draft || draft.uid !== input.uid || draft.expiresAt <= now.toISOString()) {
      throw new HttpError(410, 'These suggestions have expired. Please start again.', 'draft_expired');
    }
    const pick = draft.suggestions.find((s) => s.index === input.bookIndex);
    if (!pick) throw new HttpError(400, 'Please pick one of the suggested books.', 'bad_book');

    const gift: GiftDoc = {
      giftId,
      senderUid: input.uid,
      senderDisplayName: input.senderDisplayName,
      senderCity: input.senderCity,
      recipientName: input.recipientName,
      moodTag: input.moodTag,
      bookSnapshot: pick.book,
      reason: pick.reason,
      note: input.note,
      status: 'active',
      hidden: false,
      reportCount: 0,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + GIFT_EXPIRY_DAYS * DAY_MS).toISOString(),
      openedAt: null,
      reaction: null,
      reactedAt: null,
      reply: null,
      repliedAt: null,
    };
    tx.set(giftRef, gift);
    tx.set(privateRef, { giftId, situation: draft.situation, createdAt: gift.createdAt });
    tx.delete(draftRef);
    bumpStats(tx, store, { created: 1 }, now);
    return gift;
  });
}

// ---------------------------------------------------------------------------
// Public reads and recipient actions

export async function getGift(giftId: string): Promise<GiftDoc | undefined> {
  const store = await db();
  return (await store.collection('gifts').doc(giftId).get()).data() as GiftDoc | undefined;
}

export async function getAvailableGift(giftId: string): Promise<GiftDoc> {
  const g = await getGift(giftId);
  if (!isAvailable(g)) throw GIFT_NOT_FOUND;
  return g;
}

async function withAvailableGift<T>(giftId: string, fn: (tx: Transaction, g: GiftDoc, ref: DocumentReference, store: Firestore) => T): Promise<T> {
  const store = await db();
  const ref = store.collection('gifts').doc(giftId);
  return store.runTransaction(async (tx) => {
    const g = (await tx.get(ref)).data() as GiftDoc | undefined;
    if (!isAvailable(g)) throw GIFT_NOT_FOUND;
    return fn(tx, g, ref, store);
  });
}

/** Sets openedAt on the first open only. Returns whether this call was the first. */
export function recordOpen(giftId: string): Promise<boolean> {
  return withAvailableGift(giftId, (tx, g, ref, store) => {
    if (g.openedAt) return false;
    tx.update(ref, { openedAt: new Date().toISOString() });
    bumpStats(tx, store, { opened: 1 });
    notify(tx, store, g.senderUid, { type: 'opened', giftId, recipientName: g.recipientName });
    return true;
  });
}

export function recordReaction(giftId: string, reaction: Reaction): Promise<void> {
  return withAvailableGift(giftId, (tx, g, ref, store) => {
    if (g.reaction) throw new HttpError(409, 'Thanks were already sent for this gift.', 'already_reacted');
    const now = new Date().toISOString();
    tx.update(ref, { reaction, reactedAt: now, openedAt: g.openedAt ?? now });
    bumpStats(tx, store, { reactions: 1, ...(g.openedAt ? {} : { opened: 1 }) });
    notify(tx, store, g.senderUid, { type: 'thanked', giftId, recipientName: g.recipientName, reaction });
  });
}

export function recordReply(giftId: string, reply: string): Promise<void> {
  return withAvailableGift(giftId, (tx, g, ref, store) => {
    if (g.reply) throw new HttpError(409, 'A reply was already sent for this gift.', 'already_replied');
    tx.update(ref, { reply, repliedAt: new Date().toISOString() });
    bumpStats(tx, store, { replies: 1 });
    notify(tx, store, g.senderUid, { type: 'replied', giftId, recipientName: g.recipientName });
  });
}

/** One report per IP per gift; the 3rd report hides the gift and alerts the admin. */
export async function reportGift(giftId: string, ip: string, reason: string, details?: string): Promise<{ hidden: boolean }> {
  const store = await db();
  const reportRef = store.collection('reports').doc(hashKey(`report:${ip}:${giftId}`));
  const result = await withAvailableGift(giftId, async (tx, g, ref) => {
    if ((await tx.get(reportRef)).exists) return { hidden: false, duplicate: true, count: g.reportCount };
    const count = (g.reportCount || 0) + 1;
    const hide = count >= REPORTS_TO_HIDE;
    tx.set(reportRef, { giftId, reason, details: details || null, createdAt: new Date().toISOString() });
    tx.update(ref, { reportCount: count, ...(hide ? { hidden: true } : {}) });
    bumpStats(tx, store, { reports: 1, ...(hide ? { hiddenByReports: 1 } : {}) });
    if (hide) {
      tx.set(store.collection('adminNotifications').doc(), {
        type: 'gift_hidden_by_reports',
        giftId,
        reportCount: count,
        createdAt: new Date().toISOString(),
      });
    }
    return { hidden: hide, duplicate: false, count };
  });
  if (result.hidden) void alertAdmin(giftId, result.count);
  return { hidden: result.hidden };
}

async function alertAdmin(giftId: string, reportCount: number): Promise<void> {
  const url = process.env.ADMIN_ALERT_WEBHOOK_URL;
  if (!url || !url.startsWith('https://')) return;
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // IDs and counts only — never gift content.
      body: JSON.stringify({ text: `ReadMood: gift ${giftId} was auto-hidden after ${reportCount} reports.` }),
      signal: AbortSignal.timeout(4000),
    });
  } catch {
    console.warn('Admin alert webhook failed.');
  }
}

// ---------------------------------------------------------------------------
// Sender actions

export async function listSentGifts(uid: string): Promise<SentGift[]> {
  const store = await db();
  // Equality-only query: no composite index needed. Sorted in memory.
  const snap = await store.collection('gifts').where('senderUid', '==', uid).limit(200).get();
  const now = new Date();
  return snap.docs
    .map((d) => toSentGift(d.data() as GiftDoc, now))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Only the sender may revoke. Anyone else gets the same 404 as a missing gift. */
export async function revokeGift(uid: string, giftId: string): Promise<void> {
  const store = await db();
  const ref = store.collection('gifts').doc(giftId);
  await store.runTransaction(async (tx) => {
    const g = (await tx.get(ref)).data() as GiftDoc | undefined;
    if (!g || g.senderUid !== uid) throw GIFT_NOT_FOUND;
    if (g.status === 'revoked') return;
    tx.update(ref, { status: 'revoked', revokedAt: new Date().toISOString() });
    bumpStats(tx, store, { revoked: 1 });
  });
}

/** "Add to my shelf" after sign-up: counted once per reader per gift (not the sender). */
export async function recordClaim(uid: string, giftId: string): Promise<PublicGift> {
  const store = await db();
  const claimRef = store.collection('giftClaims').doc(hashKey(`claim:${uid}:${giftId}`));
  return withAvailableGift(giftId, async (tx, g, ref) => {
    const already = (await tx.get(claimRef)).exists;
    if (!already && g.senderUid !== uid) {
      tx.set(claimRef, { giftId, createdAt: new Date().toISOString() });
      bumpStats(tx, store, { signups: 1 });
    }
    return toPublicGift(g);
  });
}

/** Account deletion: revoke every gift and delete the private situations and notifications. */
export async function purgeSenderData(uid: string): Promise<number> {
  const store = await db();
  const gifts = await store.collection('gifts').where('senderUid', '==', uid).get();
  const priv = await store.collection('users').doc(uid).collection('giftsPrivate').get();
  const notes = await store.collection('users').doc(uid).collection('notifications').get();
  const writes: Array<(b: FirebaseFirestore.WriteBatch) => void> = [
    ...gifts.docs.map((d) => (b: FirebaseFirestore.WriteBatch) => b.update(d.ref, { status: 'revoked', note: '', reply: null })),
    ...priv.docs.map((d) => (b: FirebaseFirestore.WriteBatch) => b.delete(d.ref)),
    ...notes.docs.map((d) => (b: FirebaseFirestore.WriteBatch) => b.delete(d.ref)),
  ];
  for (let i = 0; i < writes.length; i += 400) {
    const batch = store.batch();
    writes.slice(i, i + 400).forEach((w) => w(batch));
    await batch.commit();
  }
  return gifts.size;
}
