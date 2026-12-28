/**
 * /api/reminders, for the signed-in reader:
 *   GET      their target, which browsers get reminders, the reading time in their calendar, and the key to subscribe with
 *   POST     { minutes?, add?, remove?, calendar? }. A browser is added only once a first message reached it.
 *   DELETE   forget everything (account deletion)
 */
import { z } from 'zod';
import { apiRoute, HttpError, readJsonBody, type HttpRequest } from '../http.ts';
import { getAdminFirestore } from '../firebaseAdmin.ts';
import { enforceAppCheck, rateLimit, requireUser } from '../security.ts';
import { MAX_TARGET_MINUTES, MIN_TARGET_MINUTES } from '../../shared/reminders.ts';
import { isPushEndpoint, pushKeys, sendPush } from './push.ts';
import { asReminder, changeReminder, reminderDocs, type ReminderDoc } from './store.ts';

const endpoint = z.string().max(1000);
const minutesField = z.number().int().min(MIN_TARGET_MINUTES).max(MAX_TARGET_MINUTES);
const changeSchema = z.object({
  minutes: minutesField.optional(),
  add: z
    .object({
      endpoint: endpoint.refine(isPushEndpoint, 'This browser’s notifications aren’t supported.'),
      keys: z.object({ p256dh: z.string().regex(/^[\w-]{80,100}$/), auth: z.string().regex(/^[\w-]{16,32}$/) }),
    })
    .optional(),
  remove: endpoint.optional(),
  calendar: z
    .object({ id: z.string().min(1).max(300), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), minutes: minutesField })
    .nullable()
    .optional(),
});

async function reader(req: HttpRequest) {
  await enforceAppCheck(req);
  const { uid } = await requireUser(req);
  await rateLimit({ key: `reminders:${uid}`, limit: 60, windowSeconds: 3600 });
  const db = await getAdminFirestore();
  if (!db) throw new HttpError(500, 'Something went wrong on our side. Please try again.', 'server_misconfigured');
  return { uid, db };
}

const view = ({ minutes, devices, calendar }: ReminderDoc) => ({ minutes, devices: devices.map((d) => d.endpoint), calendar });

export const remindersHandler = apiRoute({
  GET: async (req, res) => {
    const { uid, db } = await reader(req);
    const [saved, { publicKey }] = await Promise.all([reminderDocs(db).doc(uid).get(), pushKeys(db)]);
    return res.status(200).json({ ...view(asReminder(saved.data())), publicKey });
  },
  POST: async (req, res) => {
    const { uid, db } = await reader(req);
    const { minutes, add, remove, calendar } = changeSchema.parse(readJsonBody(req));
    if (add) {
      const hello = { title: 'Reading reminders are on', body: 'You’ll hear from us in the evening on days you haven’t reached your target.' };
      if ((await sendPush(add, hello, await pushKeys(db))) !== 'sent') {
        throw new HttpError(502, 'We couldn’t reach this browser with a notification. Please try again.', 'push_failed');
      }
    }
    return res.status(200).json(view(await changeReminder(db, uid, { minutes, add, remove: remove ? [remove] : [], calendar })));
  },
  DELETE: async (req, res) => {
    const { uid, db } = await reader(req);
    await reminderDocs(db).doc(uid).delete();
    return res.status(200).json({ ok: true });
  },
});
