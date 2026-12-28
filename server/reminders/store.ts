/**
 * readingReminders/{uid}: a reader's daily target, the browsers that asked for
 * reminders, and the reading time they put in Google Calendar. Read and written only by the server.
 */
import type { Firestore } from 'firebase-admin/firestore';
import { DEFAULT_TARGET_MINUTES } from '../../shared/reminders.ts';
import type { PushDevice } from './push.ts';

export interface CalendarTime {
  /** The Google calendar ReadMood made. Useless without the reader's permission, which isn't kept. */
  id: string;
  /** HH:MM on the reader's clock. */
  time: string;
  minutes: number;
}

export interface ReminderDoc {
  minutes: number;
  devices: PushDevice[];
  /** The last day a reminder was sent, so a repeated run sends nothing twice. */
  lastSentDay: string | null;
  calendar: CalendarTime | null;
}

const MAX_DEVICES = 5;

export const reminderDocs = (db: Firestore) => db.collection('readingReminders');

export const asReminder = (data: Partial<ReminderDoc> | undefined): ReminderDoc => ({
  minutes: data?.minutes ?? DEFAULT_TARGET_MINUTES,
  devices: data?.devices ?? [],
  lastSentDay: data?.lastSentDay ?? null,
  calendar: data?.calendar ?? null,
});

export interface ReminderChange {
  minutes?: number;
  add?: PushDevice;
  remove?: string[];
  /** null: no longer in their calendar. */
  calendar?: CalendarTime | null;
}

export async function changeReminder(db: Firestore, uid: string, { minutes, add, remove = [], calendar }: ReminderChange): Promise<ReminderDoc> {
  const ref = reminderDocs(db).doc(uid);
  return db.runTransaction(async (tx) => {
    const now = asReminder((await tx.get(ref)).data());
    const kept = now.devices.filter((d) => d.endpoint !== add?.endpoint && !remove.includes(d.endpoint));
    const next = {
      ...now,
      minutes: minutes ?? now.minutes,
      devices: (add ? [...kept, add] : kept).slice(-MAX_DEVICES),
      calendar: calendar === undefined ? now.calendar : calendar,
    };
    tx.set(ref, next);
    return next;
  });
}
