/**
 * Deleting analytics data: one reader's (account deletion) and everything past
 * the retention window (daily cron).
 */
import type { Firestore } from 'firebase-admin/firestore';
import { addDays, RAW_RETENTION_DAYS } from '../../shared/analytics/events.ts';
import { anonIdFor, readerIdFor } from './ids.ts';

async function deleteQuery(db: Firestore, query: FirebaseFirestore.Query, limit = 5000): Promise<number> {
  let deleted = 0;
  while (deleted < limit) {
    const snap = await query.limit(400).get();
    if (snap.empty) break;
    const batch = db.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    deleted += snap.size;
    if (snap.size < 400) break;
  }
  return deleted;
}

/**
 * Removes a reader's pseudonymous analytics: their raw events, their entries in
 * the daily digests and their reader-id mapping. Totals already in stats_daily
 * stay (they contain no ids).
 */
export async function purgeReaderAnalytics(db: Firestore, uid: string): Promise<void> {
  const anonId = anonIdFor(uid);
  const readerId = readerIdFor(uid);
  if (anonId) {
    await deleteQuery(db, db.collection('events').where('anonId', '==', anonId), 100_000);
    const digests = await db.collection('analytics_digest').get();
    const touched = digests.docs.filter((d) => d.data()?.readers?.[anonId]);
    for (let i = 0; i < touched.length; i += 400) {
      const batch = db.batch();
      touched.slice(i, i + 400).forEach((d) => {
        const readers = { ...(d.data().readers || {}) };
        delete readers[anonId];
        batch.update(d.ref, { readers });
      });
      await batch.commit();
    }
  }
  if (readerId) await db.collection('reader_ids').doc(readerId).delete();
}

/** Daily: raw events, digests, misses and API metrics older than the retention window. */
export async function purgeExpired(db: Firestore, today: string): Promise<{ events: number; digests: number; misses: number; metrics: number }> {
  const cutoff = addDays(today, -RAW_RETENTION_DAYS);
  return {
    events: await deleteQuery(db, db.collection('events').where('day', '<', cutoff), 20_000),
    digests: await deleteQuery(db, db.collection('analytics_digest').where('day', '<', cutoff)),
    misses: await deleteQuery(db, db.collection('search_misses').where('lastDay', '<', cutoff)),
    metrics: await deleteQuery(db, db.collection('api_metrics').where('day', '<', cutoff)),
  };
}
