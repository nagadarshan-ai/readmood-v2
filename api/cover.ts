// Vercel serverless function: GET /api/cover
import { coverHandler } from '../server/cover.ts';
import { withMetrics } from '../server/analytics/metrics.ts';
import { guarded } from '../server/guard.ts';

export default guarded(withMetrics('cover', coverHandler));
