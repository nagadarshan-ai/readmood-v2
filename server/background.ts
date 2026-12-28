/** Work that may finish after the response has been sent. */
type WaitUntil = (p: Promise<unknown>) => void;

/** Vercel's waitUntil, or null when not running on Vercel. */
export function vercelWaitUntil(): WaitUntil | null {
  const ctx = (globalThis as Record<symbol, { get?: () => { waitUntil?: WaitUntil } } | undefined>)[Symbol.for('@vercel/request-context')];
  return ctx?.get?.()?.waitUntil ?? null;
}

/** Lets `work` finish after the response. It must handle its own failures. */
export function inBackground(work: Promise<unknown>): void {
  vercelWaitUntil()?.(work);
}
