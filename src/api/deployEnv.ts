/**
 * Which deployment this bundle was built for (vite.config.ts → VITE_DEPLOY_ENV).
 * Production readers never see diagnostics; development and preview builds log
 * them to the console so problems are visible while testing.
 */
export const DEPLOY_ENV: string = import.meta.env.VITE_DEPLOY_ENV || (import.meta.env.DEV ? 'development' : 'production');

export const showDiagnostics = DEPLOY_ENV !== 'production';

const warned = new Set<string>();

/** console.warn in development / preview only; each distinct key once per page load. */
export function devWarn(key: string, ...args: unknown[]): void {
  if (!showDiagnostics || warned.has(key)) return;
  warned.add(key);
  console.warn(...args);
}
