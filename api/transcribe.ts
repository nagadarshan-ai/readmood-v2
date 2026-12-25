// Vercel serverless function: POST /api/transcribe
import { transcribeHandler } from '../server/transcribe.ts';
import { withMetrics } from '../server/analytics/metrics.ts';
import { guarded } from '../server/guard.ts';
import { MAX_VOICE_BYTES } from '../shared/voice.ts';

export default guarded(withMetrics('transcribe', transcribeHandler), { maxBodyBytes: MAX_VOICE_BYTES });
