/**
 * Local dev / self-hosted server. In production on Vercel this file is NOT used:
 * the same handlers are deployed as serverless functions from /api.
 */
import express, { Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { API_ROUTES } from './server/handlers.ts';
import { GIFT_PAGE_ROUTE, GIFT_ROUTES } from './server/gifts/routes.ts';
import { setSpaShellLoader } from './server/gifts/preview.ts';
import type { HttpHandler } from './server/http.ts';
import { adminRouter } from './server/admin/handlers.ts';
import { eventsHandler } from './server/analytics/handlers.ts';
import { authEmailHandler } from './server/email/authEmail.ts';
import { rollupCronHandler } from './server/analytics/cron.ts';
import { readFile } from 'fs/promises';
import { guarded } from './server/guard.ts';
import { transcribeHandler } from './server/transcribe.ts';
import { speakHandler } from './server/speak.ts';
import { coverHandler } from './server/cover.ts';
import { BOOKPRINT_BODY_BYTES, BOOKPRINT_ROUTES } from './server/bookprints.ts';
import { MAX_VOICE_BYTES } from './shared/voice.ts';
import { cspReportHandler } from './server/cspReport.ts';
import { localSecurityHeaders } from './server/localHeaders.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const port = parseInt(process.env.PORT || '3000', 10);
const isProd = process.env.NODE_ENV === 'production';

// Same limits as the Vercel functions (server/guard.ts); bad JSON gets a plain 400, never a stack trace.
app.use('/api/bookprints', express.json({ limit: BOOKPRINT_BODY_BYTES }));
app.use(express.json({ limit: '64kb', type: ['application/json', 'application/csp-report', 'application/reports+json'] }));
app.use('/api/transcribe', express.raw({ limit: MAX_VOICE_BYTES, type: 'application/octet-stream' }));
app.use((err: any, _req: Request, res: Response, next: (e?: unknown) => void) => {
  if (!err) return next();
  const status = err.type === 'entity.too.large' ? 413 : 400;
  res.status(status).json({ error: status === 413 ? 'Request is too large.' : 'Invalid JSON body.', code: status === 413 ? 'payload_too_large' : 'bad_json' });
});

for (const [routePath, handler] of Object.entries(API_ROUTES)) {
  const safe = guarded(handler as HttpHandler, routePath.endsWith('/pipeline') ? { maxBodyBytes: 64 * 1024 } : {});
  app.all(routePath, (req: Request, res: Response) => safe(req as any, res as any));
}

// Vercel exposes dynamic path segments on req.query; do the same here.
const withParams = (handler: HttpHandler, opts?: { maxBodyBytes?: number }) => {
  const safe = guarded(handler, opts);
  return (req: Request, res: Response) => {
    (req as any).query = { ...req.query, ...req.params };
    return safe(req as any, res as any);
  };
};
const plain = (handler: HttpHandler) => {
  const safe = guarded(handler);
  return (req: Request, res: Response) => safe(req as any, res as any);
};
for (const { path: routePath, handler } of GIFT_ROUTES) {
  app.all(routePath, withParams(handler));
}
app.get(GIFT_PAGE_ROUTE.path, withParams(GIFT_PAGE_ROUTE.handler));

for (const { path: routePath, handler } of Object.values(BOOKPRINT_ROUTES)) {
  app.all(routePath, withParams(handler, { maxBodyBytes: BOOKPRINT_BODY_BYTES }));
}

const safeTranscribe = guarded(transcribeHandler, { maxBodyBytes: MAX_VOICE_BYTES });
app.all('/api/transcribe', (req: Request, res: Response) => safeTranscribe(req as any, res as any));
app.all('/api/speak', plain(speakHandler));
app.all('/api/cover', plain(coverHandler));

// Analytics + admin (on Vercel: api/events.ts, api/admin-router.ts, api/cron/rollup.ts).
app.all('/api/events', plain(eventsHandler));
app.all('/api/auth/email', plain(authEmailHandler));
app.all('/api/csp-report', plain(cspReportHandler));
app.all('/api/admin/:route', withParams(adminRouter));
app.all('/api/cron/rollup', plain(rollupCronHandler));

// Unknown /api paths get a JSON 404 instead of falling through to the SPA.
app.all('/api/*', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'Not found' });
});

async function startServer() {
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    setSpaShellLoader(async (req) =>
      vite.transformIndexHtml(req.url || '/', await readFile(path.resolve(__dirname, 'index.html'), 'utf8'))
    );
    app.use(vite.middlewares);
  } else {
    // Same security headers as vercel.json (the API routes above set their own via server/guard.ts).
    app.use(localSecurityHeaders(path.resolve(__dirname, 'vercel.json')));
    setSpaShellLoader(() => readFile(path.resolve(__dirname, 'dist', 'index.html'), 'utf8'));
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`ReadMood server running at http://0.0.0.0:${port}`);
  });
}

startServer();
