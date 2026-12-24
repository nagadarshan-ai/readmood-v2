/**
 * POST /api/csp-report (rewritten to /api/events?route=csp-report).
 *
 * Browsers send Content-Security-Policy violation reports here. We log one
 * line per report with the directive and the blocked origin only: no query
 * strings, no page content, nothing about the reader. Read them in the Vercel
 * logs (search "[csp]") before switching the policy from Report-Only to enforced.
 */
import { apiRoute, type HttpRequest } from './http.ts';
import { clientIp, rateLimit } from './security.ts';

/** Only scheme + host (or a keyword such as "inline" / "eval"); never paths or query strings. */
export function originOnly(value: unknown): string {
  if (typeof value !== 'string' || !value) return '';
  if (!value.includes(':') || /^(inline|eval|self|data|blob|wasm-eval|trusted-types-sink)$/.test(value)) return value.slice(0, 40);
  try {
    const u = new URL(value);
    return u.protocol === 'data:' || u.protocol === 'blob:' ? u.protocol : `${u.protocol}//${u.host}`;
  } catch {
    return value.split(/[?#]/)[0].slice(0, 80);
  }
}

function pathOnly(value: unknown): string {
  if (typeof value !== 'string') return '';
  try {
    return new URL(value).pathname.replace(/^\/g\/[^/]+/, '/g/:id').slice(0, 80);
  } catch {
    return '';
  }
}

function parse(req: HttpRequest): Record<string, unknown>[] {
  let body: unknown = req.body;
  if (Buffer.isBuffer(body)) body = body.toString('utf8');
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      return [];
    }
  }
  // Old format: { "csp-report": {...} }. Reporting API: [{ type: "csp-violation", body: {...} }].
  if (Array.isArray(body)) return body.filter((r) => r?.type === 'csp-violation').map((r) => r.body || {});
  if (body && typeof body === 'object' && 'csp-report' in body) return [(body as Record<string, any>)['csp-report'] || {}];
  return [];
}

export const cspReportHandler = apiRoute({
  POST: async (req, res) => {
    await rateLimit({ key: `csp:${clientIp(req)}`, limit: 60, windowSeconds: 600, local: true });
    for (const r of parse(req).slice(0, 10)) {
      const directive = String(r['effective-directive'] || r.effectiveDirective || r['violated-directive'] || '').split(' ')[0].slice(0, 40);
      const blocked = originOnly(r['blocked-uri'] ?? r.blockedURL);
      const page = pathOnly(r['document-uri'] ?? r.documentURL);
      console.warn(`[csp] ${directive} blocked ${blocked || '(none)'} on ${page || '(unknown)'}`);
    }
    return res.status(204).send('');
  },
});
