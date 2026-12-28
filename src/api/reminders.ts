/** Evening reading reminders for this browser (server/reminders sends them). */
import { auth } from './firebase';
import { authHeader, postJson, readJson } from './http';

/** The daily reading time in the reader's Google Calendar (googleCalendar.ts). */
export interface CalendarTime {
  id: string;
  time: string;
  minutes: number;
}

interface Saved {
  minutes: number;
  devices: string[];
  calendar: CalendarTime | null;
}

export interface ReminderState {
  minutes: number;
  /** This browser gets reminders. */
  on: boolean;
  calendar: CalendarTime | null;
  publicKey: string;
}

/** iPhones and iPads allow notifications only once ReadMood is on the Home Screen. */
export function reminderSupport(): 'ok' | 'add-to-home-screen' | 'unsupported' {
  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) return 'ok';
  const apple = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return apple ? 'add-to-home-screen' : 'unsupported';
}

async function subscription(): Promise<PushSubscription | null> {
  if (reminderSupport() !== 'ok') return null;
  return (await (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription()) ?? null;
}

async function answer<T>(res: Response): Promise<T> {
  const body = await readJson<T & { error?: string }>(res);
  if (!res.ok) throw new Error(body.error || 'Something went wrong. Please try again.');
  return body;
}

async function headers() {
  if (!auth.currentUser) throw new Error('Please sign in again.');
  return authHeader(auth.currentUser);
}

const change = async (body: object) => answer<Saved>(await postJson('/api/reminders', body, { headers: await headers() }));

export async function loadReminder(): Promise<ReminderState> {
  const [saved, sub] = await Promise.all([
    fetch('/api/reminders', { headers: await headers() }).then((r) => answer<Saved & { publicKey: string }>(r)),
    subscription(),
  ]);
  return { minutes: saved.minutes, publicKey: saved.publicKey, calendar: saved.calendar, on: Boolean(sub && saved.devices.includes(sub.endpoint)) };
}

/** Asks the browser's permission, so call it straight from a tap. */
export async function turnOnReminder(minutes: number, publicKey: string): Promise<void> {
  if ((await Notification.requestPermission()) !== 'granted') {
    throw new Error('Notifications are blocked for ReadMood. Allow them in your browser’s settings for this site, then try again.');
  }
  await navigator.serviceWorker.register('/sw.js');
  const { pushManager } = await navigator.serviceWorker.ready;
  // One left by another account or an older key can't be reused.
  await (await pushManager.getSubscription())?.unsubscribe();
  const sub = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey }).catch(() => {
    throw new Error('This browser couldn’t turn on notifications. Please try again, or use another browser.');
  });
  const { endpoint, keys } = sub.toJSON();
  try {
    await change({ minutes, add: { endpoint, keys } });
  } catch (err) {
    await sub.unsubscribe();
    throw err;
  }
}

export async function turnOffReminder(): Promise<void> {
  const sub = await subscription();
  if (!sub) return;
  await change({ remove: sub.endpoint });
  await sub.unsubscribe();
}

export async function saveTarget(minutes: number): Promise<void> {
  await change({ minutes });
}

/** Remembers what is in the reader's calendar, with the target it was made from. */
export async function saveCalendar(calendar: CalendarTime | null, minutes?: number): Promise<void> {
  await change({ calendar, minutes });
}

/** At sign-out: the next person on this device must not get this reader's reminders. The server drops it at its next send. */
export async function forgetThisBrowser(): Promise<void> {
  await subscription()
    .then((sub) => sub?.unsubscribe())
    .catch(() => {});
}

/** Account deletion. */
export async function deleteReminders(): Promise<void> {
  await answer(await fetch('/api/reminders', { method: 'DELETE', headers: await headers() }));
}
