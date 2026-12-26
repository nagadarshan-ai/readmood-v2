// All Bookprint endpoints in one function (Hobby plan: max 12 functions per deployment).
// vercel.json rewrites map the public URLs here; see server/bookprints.ts.
import { BOOKPRINT_BODY_BYTES, bookprintRouter } from '../server/bookprints.ts';
import { withMetrics } from '../server/analytics/metrics.ts';
import { guarded } from '../server/guard.ts';

export default guarded(withMetrics('bookprints', bookprintRouter), { maxBodyBytes: BOOKPRINT_BODY_BYTES });

// firebase-admin needs Node.js APIs; never run this on the Edge runtime.
export const config = { runtime: 'nodejs' };
