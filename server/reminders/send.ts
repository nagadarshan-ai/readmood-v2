/**
 * GET /api/cron/remind, run by Vercel Cron every evening (vercel.json "crons"): sends
 * one reminder to each reader who asked for them and hasn't met today's target.
 */
import type { Firestore } from 'firebase-admin/firestore';
import { errorSummary } from '../../shared/redact.ts';
import { utcDay } from '../../shared/format.ts';
import { addDays } from '../../shared/analytics/events.ts';
import { reminderFor, STREAK_WINDOW_DAYS, type DatedSession } from '../../shared/reminders.ts';
import { requireCron } from '../analytics/cron.ts';
import { recordJobRun } from '../analytics/rollupJob.ts';
import { apiRoute } from '../http.ts';
import { pushKeys, sendPush, type PushKeys, type SendPush } from './push.ts';
import { asReminder, changeReminder, reminderDocs, type ReminderDoc } from './store.ts';

/** Readers handled at the same time. */
const AT_ONCE = 25;

async function remindReader(db: Firestore, uid: string, reminder: ReminderDoc, today: string, keys: PushKeys, send: SendPush): Promise<boolean> {
  const sessions = await db.collection('users').doc(uid).collection('sessions').where('date', '>=', addDays(today, -STREAK_WINDOW_DAYS)).get();
  const message = reminderFor(sessions.docs.map((d) => d.data() as DatedSession), reminder.minutes, today);
  if (!message) return false;
  // Marked first: a run repeated by Vercel must not remind anyone twice.
  await reminderDocs(db).doc(uid).update({ lastSentDay: today });
  const results = await Promise.all(reminder.devices.map((d) => send(d, message, keys)));
  const gone = reminder.devices.filter((_, i) => results[i] === 'gone').map((d) => d.endpoint);
  if (gone.length > 0) await changeReminder(db, uid, { remove: gone });
  return results.includes('sent');
}

/** Session days are UTC days (shared/format.ts), and so is "today" here: in the Indian evening they are the same day. */
export async function sendReminders(db: Firestore, now = new Date(), send: SendPush = sendPush): Promise<{ sent: number; failed: number }> {
  const today = utcDay(now);
  const keys = await pushKeys(db);
  const due = (await reminderDocs(db).get()).docs
    .map((d) => ({ uid: d.id, reminder: asReminder(d.data() as Partial<ReminderDoc>) }))
    .filter(({ reminder }) => reminder.devices.length > 0 && reminder.lastSentDay !== today);
  const out = { sent: 0, failed: 0 };
  for (let i = 0; i < due.length; i += AT_ONCE) {
    const results = await Promise.allSettled(due.slice(i, i + AT_ONCE).map(({ uid, reminder }) => remindReader(db, uid, reminder, today, keys, send)));
    for (const r of results) {
      if (r.status === 'fulfilled') out.sent += r.value ? 1 : 0;
      else {
        out.failed += 1; // one reader's trouble never stops the others
        console.error('[reminders] reader skipped:', errorSummary(r.reason));
      }
    }
  }
  return out;
}

export const remindCronHandler = apiRoute({
  GET: async (req, res) => {
    const db = await requireCron(req, 'reminders');
    const started = Date.now();
    const record = (error: string | null) =>
      recordJobRun(db, {
        job: 'reminders',
        trigger: 'cron',
        status: error ? 'error' : 'ok',
        startedAt: new Date(started).toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - started,
        lastDay: null,
        error,
      });
    try {
      const result = await sendReminders(db);
      await record(result.failed ? `${result.failed} readers skipped` : null);
      return res.status(200).json({ ok: true, ...result });
    } catch (err) {
      await record(errorSummary(err, 160));
      throw err;
    }
  },
});
