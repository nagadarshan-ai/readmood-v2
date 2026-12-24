// Vercel serverless function: GET /api/health
import { healthHandler } from '../server/handlers.ts';
import { guarded } from '../server/guard.ts';

export default guarded(healthHandler);

// firebase-admin needs Node.js APIs; never run this on the Edge runtime.
export const config = { runtime: 'nodejs' };
