/**
 * Admin access, checked on EVERY /api/admin/* request:
 *
 *   1. a valid Firebase ID token, checked for revocation (suspended or demoted staff are cut off),
 *   2. the custom claim role = "owner" | "admin" (set only server-side, see scripts/make-admin.ts),
 *   3. a verified email,
 *   4. a sign-in within the last 12 hours (auth_time), else 401 reauth_required,
 *   5. optionally (ADMIN_REQUIRE_MFA=true) a second factor on this sign-in.
 *
 * Signed-out callers and signed-in non-admins get the same 404 as an unknown
 * route, so the admin API doesn't advertise itself.
 */
import { HttpError, HttpRequest } from '../http.ts';
import { clientIp, rateLimit } from '../security.ts';
import { AdminMisconfiguredError, bearerToken, getAdminAuthClient } from '../firebaseAdmin.ts';

export const ADMIN_ROLES = ['owner', 'admin'] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];
export const REAUTH_AFTER_SECONDS = 12 * 60 * 60;

export interface AdminUser {
  uid: string;
  role: AdminRole;
  email: string | null;
  mfa: boolean;
  authTime: number;
}

export const NOT_FOUND = () => new HttpError(404, 'Not found.', 'not_found');

export function isAdminRole(v: unknown): v is AdminRole {
  return v === 'owner' || v === 'admin';
}

export async function requireAdmin(req: HttpRequest, opts: { owner?: boolean } = {}): Promise<AdminUser> {
  // Before any token work: a per-IP cap on admin traffic (the dashboard makes a handful of calls per view).
  await rateLimit({ key: `admin-ip:${clientIp(req)}`, limit: 120, windowSeconds: 600, local: true });
  const token = bearerToken(req.headers);
  if (!token) throw NOT_FOUND();
  let auth;
  try {
    auth = await getAdminAuthClient();
  } catch (err) {
    if (err instanceof AdminMisconfiguredError) {
      throw new HttpError(500, 'Something went wrong on our side. Please try again.', 'server_misconfigured');
    }
    throw err;
  }
  let decoded;
  try {
    decoded = await auth.verifyIdToken(token, true);
  } catch {
    throw NOT_FOUND();
  }
  const role = decoded.role;
  if (!isAdminRole(role)) throw NOT_FOUND();
  if (decoded.email_verified !== true) {
    throw new HttpError(403, 'Verify your email address to use the admin dashboard.', 'email_unverified');
  }
  const authTime = Number(decoded.auth_time) || 0;
  if (Date.now() / 1000 - authTime > REAUTH_AFTER_SECONDS) {
    throw new HttpError(401, 'Please sign in again to continue.', 'reauth_required');
  }
  const mfa = Boolean(decoded.firebase?.sign_in_second_factor);
  if (process.env.ADMIN_REQUIRE_MFA === 'true' && !mfa) {
    throw new HttpError(403, 'Sign in with your second factor to use the admin dashboard.', 'mfa_required');
  }
  if (opts.owner && role !== 'owner') {
    throw new HttpError(403, 'Only owners can do this.', 'owner_only');
  }
  return { uid: decoded.uid, role, email: decoded.email ?? null, mfa, authTime };
}
