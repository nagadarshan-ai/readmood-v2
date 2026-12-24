// All Gift a Mood endpoints in one function (Hobby plan: max 12 functions per deployment).
// vercel.json rewrites map the public URLs here; see server/gifts/router.ts.
import { giftRouter } from '../server/gifts/router.ts';
import { withMetrics } from '../server/analytics/metrics.ts';
import { guarded } from '../server/guard.ts';

export default guarded(withMetrics('gifts', giftRouter));

// firebase-admin needs Node.js APIs; never run this on the Edge runtime.
export const config = { runtime: 'nodejs' };
