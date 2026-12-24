/**
 * Local production server only (server.ts with NODE_ENV=production): applies
 * the "headers" rules from vercel.json so local runs send the same security
 * headers as Vercel.
 *
 *   LOCAL_CSP_ENFORCE=1   send the Report-Only CSP as an enforced CSP (to test it)
 *   FIRESTORE_EMULATOR_HOST / FIREBASE_AUTH_EMULATOR_HOST set → the emulator
 *   hosts are added to connect-src and frame-src so the app can reach them.
 */
import { readFileSync } from 'node:fs';
import type { NextFunction, Request, Response } from 'express';

interface Rule {
  source: string;
  headers: { key: string; value: string }[];
}

export function localSecurityHeaders(vercelJsonPath: string, env: NodeJS.ProcessEnv = process.env) {
  const rules: { re: RegExp; headers: Rule['headers'] }[] = (JSON.parse(readFileSync(vercelJsonPath, 'utf8')).headers as Rule[]).map((r) => ({
    re: new RegExp(`^${r.source}$`),
    headers: r.headers,
  }));
  const emulators = [env.FIRESTORE_EMULATOR_HOST, env.FIREBASE_AUTH_EMULATOR_HOST].filter(Boolean).map((h) => `http://${h}`);
  const adjust = (key: string, value: string): [string, string] => {
    if (!/^Content-Security-Policy/i.test(key)) return [key, value];
    let v = value;
    if (emulators.length) {
      v = v
        .replace(/(connect-src [^;]*)/, `$1 ${emulators.join(' ')}`)
        .replace(/(frame-src [^;]*)/, `$1 ${emulators.join(' ')}`)
        .replace(/;\s*upgrade-insecure-requests/, '');
    }
    return [env.LOCAL_CSP_ENFORCE === '1' ? 'Content-Security-Policy' : key, v];
  };
  return (req: Request, res: Response, next: NextFunction) => {
    for (const rule of rules) {
      if (!rule.re.test(req.path)) continue;
      for (const h of rule.headers) {
        const [k, v] = adjust(h.key, h.value);
        res.setHeader(k, v);
      }
    }
    next();
  };
}
