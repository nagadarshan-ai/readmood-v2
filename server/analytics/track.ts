/**
 * Writes anonymous events (firebase-admin only; clients can't touch events/*).
 *
 *   events/{id}              { type, day, anonId, props }  deleted after 90 days
 *   search_misses/{qhash}    { query|null, readerKeys[], readers, firstDay, lastDay }
 *                            the query text is stored only once MISS_MIN_READERS
 *                            different readers have typed it
 *
 * Tracking never breaks a feature: every function here swallows its own errors.
 * A reader who turned off usage analytics (users/{uid}/settings/privacy
 * { usageAnalytics: false }) is never recorded, whatever the client sends.
 */
import { FieldValue } from 'firebase-admin/firestore';
import {
  AnalyticsEvent,
  dayOf,
  EventType,
  MISS_MIN_READERS,
  normalizeMissQuery,
  ONCE_PER_READER,
} from '../../shared/analytics/events.ts';
import { EventProps, parseProps } from '../../shared/analytics/eventSchemas.ts';
import { getAdminFirestore } from '../firebaseAdmin.ts';
import { anonIdFor, missQueryKey, missReaderKey } from './ids.ts';
import { errorSummary } from '../../shared/redact.ts';

const OPT_OUT_TTL_MS = 60_000;
const optOutCache = new Map<string, { value: boolean; at: number }>();

export async function hasOptedOut(uid: string): Promise<boolean> {
  const hit = optOutCache.get(uid);
  if (hit && Date.now() - hit.at < OPT_OUT_TTL_MS) return hit.value;
  const db = await getAdminFirestore();
  if (!db) return true;
  const snap = await db.collection('users').doc(uid).collection('settings').doc('privacy').get();
  const value = snap.exists && snap.data()?.usageAnalytics === false;
  optOutCache.set(uid, { value, at: Date.now() });
  if (optOutCache.size > 5000) optOutCache.clear();
  return value;
}

/** Forget the cached choice (the reader just changed it). */
export function clearOptOutCache(uid?: string): void {
  if (uid) optOutCache.delete(uid);
  else optOutCache.clear();
}

export type TrackResult = 'recorded' | 'duplicate' | 'opted_out' | 'disabled' | 'invalid' | 'failed';

export interface TrackInput<T extends EventType> {
  /** null for events with no signed-in reader (e.g. a gift opened by a visitor). */
  uid: string | null;
  type: T;
  props?: EventProps<T> | Record<string, string>;
  /** search_miss only; normalised, never stored in the event. */
  query?: string;
  now?: Date;
}

export async function trackEvent<T extends EventType>(input: TrackInput<T>): Promise<TrackResult> {
  let props: Record<string, string>;
  try {
    props = parseProps(input.type, input.props ?? {}) as Record<string, string>;
  } catch {
    return 'invalid'; // strict schemas: free text or unknown props are never stored
  }
  try {
    const db = await getAdminFirestore();
    if (!db) return 'disabled';
    let anonId: string | null = null;
    if (input.uid) {
      if (await hasOptedOut(input.uid)) return 'opted_out';
      anonId = anonIdFor(input.uid);
      if (!anonId) return 'disabled';
    } else if (ONCE_PER_READER.includes(input.type)) {
      return 'failed';
    }
    const event: AnalyticsEvent = { type: input.type, day: dayOf(input.now), anonId, props };

    if (anonId && ONCE_PER_READER.includes(input.type)) {
      try {
        await db.collection('events').doc(`${input.type}_${anonId}`).create(event);
      } catch (err) {
        if ((err as { code?: number })?.code === 6) return 'duplicate'; // ALREADY_EXISTS
        throw err;
      }
    } else {
      await db.collection('events').add(event);
    }

    if (input.type === 'search_miss' && anonId && input.query) {
      await recordMiss(input.query, anonId, event.day);
    }
    return 'recorded';
  } catch (err) {
    console.warn('[analytics] event not recorded:', input.type, errorSummary(err, 120));
    return 'failed';
  }
}

/** Keeps distinct-reader counts per normalised query; reveals the text only at MISS_MIN_READERS. */
export async function recordMiss(rawQuery: string, anonId: string, day: string): Promise<void> {
  const query = normalizeMissQuery(rawQuery);
  if (!query) return;
  const id = missQueryKey(query);
  const readerKey = missReaderKey(anonId);
  const db = await getAdminFirestore();
  if (!id || !readerKey || !db) return;
  const ref = db.collection('search_misses').doc(id);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.data() as { readerKeys?: string[]; readers?: number } | undefined;
    const keys = data?.readerKeys || [];
    if (keys.includes(readerKey)) {
      tx.set(ref, { lastDay: day }, { merge: true });
      return;
    }
    const readers = (data?.readers || 0) + 1;
    tx.set(
      ref,
      {
        // Keep at most 200 reader keys: enough to rank, and the count keeps going.
        readerKeys: keys.length < 200 ? FieldValue.arrayUnion(readerKey) : keys,
        readers,
        firstDay: snap.exists ? (snap.data()!.firstDay ?? day) : day,
        lastDay: day,
        ...(readers >= MISS_MIN_READERS ? { query } : { query: null }),
      },
      { merge: true }
    );
  });
}
