// POST /api/events (anonymous product events), GET /api/events?route=reader-id, and
// POST /api/auth/email (rewritten to ?route=auth-email): branded account emails, and
// POST /api/feedback (rewritten to ?route=feedback): answers from the /feedback form.
// One function for all of them (Hobby plan: max 12 functions per deployment).
import { eventsHandler } from '../server/analytics/handlers.ts';
import { authEmailHandler } from '../server/email/authEmail.ts';
import { cspReportHandler } from '../server/cspReport.ts';
import { feedbackHandler } from '../server/feedback.ts';
import { withMetrics } from '../server/analytics/metrics.ts';
import { queryParam, type HttpHandler } from '../server/http.ts';
import { guarded } from '../server/guard.ts';

const router: HttpHandler = (req, res) => {
  const route = queryParam(req, 'route');
  if (route === 'auth-email') return authEmailHandler(req, res);
  if (route === 'csp-report') return cspReportHandler(req, res);
  if (route === 'feedback') return feedbackHandler(req, res);
  return eventsHandler(req, res);
};

export default guarded(withMetrics('events', router));

export const config = { runtime: 'nodejs' };
