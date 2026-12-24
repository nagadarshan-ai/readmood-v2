/**
 * External links must be https. `http://` is upgraded; anything else
 * (javascript:, data:, relative paths, garbage) gives null.
 */
export function httpsUrl(u: unknown): string | null {
  if (typeof u !== 'string') return null;
  const url = u.trim().replace(/^http:\/\//i, 'https://');
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}
