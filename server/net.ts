/**
 * Outbound HTTP helpers for server code.
 */

/**
 * `fetch` that aborts if the response headers haven't arrived within `ms`.
 * The timer stops once headers arrive, so reading the body is not time-limited
 * (unlike `AbortSignal.timeout`, which also covers the body).
 */
export async function fetchWithTimeout(url: string, ms: number, init: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}
