// Vercel serverless function: POST /api/speak
import { speakHandler } from '../server/speak.ts';
import { withMetrics } from '../server/analytics/metrics.ts';
import { guarded } from '../server/guard.ts';

export default guarded(withMetrics('speak', speakHandler));
