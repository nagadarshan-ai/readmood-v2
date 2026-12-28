/**
 * Web Push: the server's key pair, and sending one message to one browser.
 *
 * The keys are made once, on first use, and kept in serverKeys/webPush, which no
 * browser can read (firestore.rules denies everything it doesn't name). Changing
 * them would silence every reader's reminders until they turn them on again.
 */
import type { Firestore } from 'firebase-admin/firestore';
import { generateVAPIDKeys, sendNotification } from 'web-push';
import { PRODUCTION_ORIGIN } from '../guard.ts';
import type { PushMessage } from '../../shared/reminders.ts';

export interface PushDevice {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface PushKeys {
  publicKey: string;
  privateKey: string;
}

/** The browsers' own push services. The server posts to nothing else, whatever address it is given. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^(.+\.)?push\.services\.mozilla\.com$/, /^(.+\.)?push\.apple\.com$/, /^(.+\.)?notify\.windows\.com$/];

export function isPushEndpoint(value: string): boolean {
  try {
    const { protocol, hostname, port, username } = new URL(value);
    return protocol === 'https:' && !port && !username && PUSH_HOSTS.some((h) => h.test(hostname));
  } catch {
    return false;
  }
}

export async function pushKeys(db: Firestore): Promise<PushKeys> {
  const ref = db.collection('serverKeys').doc('webPush');
  return db.runTransaction(async (tx) => {
    const saved = (await tx.get(ref)).data() as PushKeys | undefined;
    if (saved) return saved;
    const made = generateVAPIDKeys();
    tx.create(ref, { ...made });
    return made;
  });
}

/** `gone`: the browser no longer accepts messages, so the device can be forgotten. */
export type PushResult = 'sent' | 'gone' | 'failed';
export type SendPush = (device: PushDevice, message: PushMessage, keys: PushKeys) => Promise<PushResult>;

export const sendPush: SendPush = async (device, message, keys) => {
  if (!isPushEndpoint(device.endpoint)) return 'gone';
  try {
    await sendNotification(device, JSON.stringify(message), {
      vapidDetails: { subject: PRODUCTION_ORIGIN, ...keys },
      TTL: 4 * 3600, // a reminder for tonight is no use tomorrow
      timeout: 8000,
    });
    return 'sent';
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 404 || status === 410) return 'gone';
    // Never the endpoint: it identifies the reader's browser.
    console.error('[reminders] push failed:', status ?? (err as Error)?.name);
    return 'failed';
  }
};
