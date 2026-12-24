/**
 * Strips personal data and secrets from text before it is logged: email
 * addresses, bearer tokens / JWTs, Google API keys, private keys, and reader
 * ids in Firestore paths. Used for error messages from Firestore, SMTP and
 * Google APIs, which can echo these back.
 */
const RULES: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[private-key]'],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [token]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, '[jwt]'],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, '[api-key]'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]'],
  [/\b(users|giftsPrivate|notifications|reader_ids|admin_roles)\/[A-Za-z0-9_-]{6,}/g, '$1/[id]'],
  [/([?&](key|token|oobCode|apiKey|access_token|id_token)=)[^&\s]+/gi, '$1[redacted]'],
];

export function redact(text: string): string {
  return RULES.reduce((t, [re, rep]) => t.replace(re, rep), text);
}

/** "Name: message" of an error, redacted and shortened, for logs. */
export function errorSummary(err: unknown, max = 200): string {
  const e = err as { name?: string; code?: string | number; message?: string } | null;
  const name = e?.name || 'Error';
  const code = e?.code !== undefined ? ` [${String(e.code).slice(0, 40)}]` : '';
  const message = typeof e?.message === 'string' ? redact(e.message).slice(0, max) : '';
  return `${name}${code}${message ? `: ${message}` : ''}`;
}
