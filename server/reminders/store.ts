/**
 * readingReminders/{uid}: a reader's daily target and the browsers that asked for
 * reminders. Read and written only by the server.
 */
import type { Firestore } from 'firebase-admin/firestore';
import { DEFAULT_TARGET_MINUTES } from '../../shared/reminders.ts';
import type { PushDevice } from './push.ts';

export interface ReminderDoc {
  minutes: number;
  devices: PushDevice[];
  /** The last day a reminder was sent, so a repeated run sends nothing twice. */
  lastSentDay: string | null;
}

const MAX_DEVICES = 5;

export const reminderDocs = (db: Firestore) => db.collection('readingReminders');

export const asReminder = (data: Partial<ReminderDoc> | undefined): ReminderDoc => ({
  minutes: data?.minutes ?? DEFAULT_TARGET_MINUTES,
  devices: data?.devices ?? [],
  lastSentDay: data?.lastSentDay ?? null,
});

export interface ReminderChange {
  minutes?: number;
  add?: PushDevice;
  remove?: string[];
}

export async function changeReminder(db: Firestore, uid: string, { minutes, add, remove = [] }: ReminderChange): Promise<ReminderDoc> {
  const ref = reminderDocs(db).doc(uid);
  return db.runTransaction(async (tx) => {
    const now = asReminder((await tx.get(ref)).data());
    const kept = now.devices.filter((d) => d.endpoint !== add?.endpoint && !remove.includes(d.endpoint));
    const next = { ...now, minutes: minutes ?? now.minutes, devices: (add ? [...kept, add] : kept).slice(-MAX_DEVICES) };
    tx.set(ref, next);
    return next;
  });
}
