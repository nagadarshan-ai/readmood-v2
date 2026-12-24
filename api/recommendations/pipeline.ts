// Vercel serverless function: POST /api/recommendations/pipeline
import { pipelineHandler } from '../../server/handlers.ts';
import { withMetrics } from '../../server/analytics/metrics.ts';
import { guarded } from '../../server/guard.ts';

export default guarded(withMetrics('pipeline', pipelineHandler), { maxBodyBytes: 64 * 1024 });
