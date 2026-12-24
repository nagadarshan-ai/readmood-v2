/**
 * Admin roles live ONLY in Firebase custom claims ({ role: "owner" | "admin" }),
 * set here with firebase-admin. admin_roles/{uid} is a server-only registry so
 * owners can see who has access; it is never used to authorise anything.
 */
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { maskEmail } from '../analytics/ids.ts';
import { AdminRole, isAdminRole } from './auth.ts';

export interface RoleRow {
  emailMasked: string | null;
  role: AdminRole;
  grantedAt: string;
}

/** Sets or clears the role claim, keeping any other custom claims. Revokes sessions on removal. */
export async function setRole(
  auth: Auth,
  db: Firestore,
  uid: string,
  role: AdminRole | null,
  grantedBy: string
): Promise<void> {
  const user = await auth.getUser(uid);
  const claims = { ...(user.customClaims || {}) };
  if (role) claims.role = role;
  else delete claims.role;
  await auth.setCustomUserClaims(uid, claims);
  const ref = db.collection('admin_roles').doc(uid);
  if (role) {
    await ref.set({ emailMasked: maskEmail(user.email), role, grantedBy, grantedAt: new Date().toISOString() });
  } else {
    await ref.delete();
    // Existing ID tokens still carry the old claim for up to an hour; revoking
    // makes requireAdmin's revocation check refuse them straight away.
    await auth.revokeRefreshTokens(uid);
  }
}

export async function listRoles(db: Firestore): Promise<RoleRow[]> {
  const snap = await db.collection('admin_roles').get();
  return snap.docs
    .map((d) => d.data())
    .filter((r) => isAdminRole(r.role))
    .map((r) => ({ emailMasked: r.emailMasked ?? null, role: r.role as AdminRole, grantedAt: r.grantedAt }))
    .sort((a, b) => (a.role === b.role ? a.grantedAt.localeCompare(b.grantedAt) : a.role === 'owner' ? -1 : 1));
}
