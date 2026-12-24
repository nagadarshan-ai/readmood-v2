/**
 * Small formatting helpers shared by the browser, the API and emails.
 */

/** `YYYY-MM-DD` of a moment in UTC (what `toISOString().slice(0, 10)` gives). */
export function utcDay(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

/** A whole number with Indian digit grouping, e.g. 1,24,000. */
export function formatCount(n: number): string {
  return n.toLocaleString('en-IN');
}

/** Escapes text for safe use inside HTML (element content or quoted attributes). */
export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
