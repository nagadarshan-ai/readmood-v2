// All /api/admin/* endpoints in one function (Hobby plan: max 12 functions per deployment).
// vercel.json rewrites /api/admin/:route here; see server/admin/handlers.ts.
import { adminRouter } from '../server/admin/handlers.ts';
import { withMetrics } from '../server/analytics/metrics.ts';
import { guarded } from '../server/guard.ts';

export default guarded(withMetrics('admin', adminRouter));

// firebase-admin needs Node.js APIs; never run this on the Edge runtime.
export const config = { runtime: 'nodejs' };
