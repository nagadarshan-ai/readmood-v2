/**
 * What /admin shows, from the signed-in user's ID-token claims. Only a UI
 * decision: the server re-checks everything on every /api/admin call.
 */
export const REAUTH_AFTER_MS = 12 * 60 * 60 * 1000;

export type GateDecision = 'not_found' | 'reauth' | 'check_server';

export function decideAdminGate(
  token: { claims: Record<string, unknown>; authTime: string } | null,
  now: number = Date.now()
): GateDecision {
  if (!token) return 'not_found';
  const role = token.claims.role;
  if (role !== 'owner' && role !== 'admin') return 'not_found';
  const authTime = Date.parse(token.authTime);
  if (!Number.isFinite(authTime) || now - authTime > REAUTH_AFTER_MS) return 'reauth';
  return 'check_server';
}
