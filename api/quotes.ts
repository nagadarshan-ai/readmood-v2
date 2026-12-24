// Vercel serverless function: POST /api/quotes
import { quotesHandler } from '../server/handlers.ts';
import { withMetrics } from '../server/analytics/metrics.ts';
import { guarded } from '../server/guard.ts';

export default guarded(withMetrics('quotes', quotesHandler));
