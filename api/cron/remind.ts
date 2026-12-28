// GET /api/cron/remind — daily Vercel Cron: evening reading reminders.
import { remindCronHandler } from '../../server/reminders/send.ts';
import { guarded } from '../../server/guard.ts';

export default guarded(remindCronHandler);

export const config = { runtime: 'nodejs' };
