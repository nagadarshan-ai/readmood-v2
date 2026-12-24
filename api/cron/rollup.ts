// GET /api/cron/rollup — daily Vercel Cron: events → stats_daily, then deletes data past 90 days.
import { rollupCronHandler } from '../../server/analytics/cron.ts';
import { guarded } from '../../server/guard.ts';

export default guarded(rollupCronHandler);

export const config = { runtime: 'nodejs' };
