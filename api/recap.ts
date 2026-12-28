// Vercel serverless function: POST /api/recap
import { MAX_RECAP_BODY_BYTES, recapHandler } from '../server/recap.ts';
import { withMetrics } from '../server/analytics/metrics.ts';
import { guarded } from '../server/guard.ts';

export default guarded(withMetrics('recap', recapHandler), { maxBodyBytes: MAX_RECAP_BODY_BYTES });
