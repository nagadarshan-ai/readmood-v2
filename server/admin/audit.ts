/**
 * audit_log: append-only record of admin actions. Written only here (server),
 * never updated or deleted by the app; clients have no access at all.
 */
import type { Firestore } from 'firebase-admin/firestore';
import { maskEmail } from '../analytics/ids.ts';

export const AUDIT_ACTIONS = [
  'role_grant',
  'role_remove',
  'lookup',
  'suspend',
  'reactivate',
  'reset_password',
  'delete',
  'export',
  'rollup_run',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export interface AuditEntry {
  adminUid: string;
  adminEmailMasked: string | null;
  action: AuditAction;
  /** The reader's readerId (never a uid or email), or null. */
  targetReaderId: string | null;
  at: string;
  /** Short machine word only: ok | not_found | refused | <period> … never free text. */
  result: string;
}

export async function appendAudit(
  db: Firestore,
  admin: { uid: string; email: string | null },
  action: AuditAction,
  targetReaderId: string | null,
  result = 'ok'
): Promise<void> {
  const entry: AuditEntry = {
    adminUid: admin.uid,
    adminEmailMasked: maskEmail(admin.email),
    action,
    targetReaderId,
    at: new Date().toISOString(),
    result: result.slice(0, 40),
  };
  await db.collection('audit_log').add(entry);
}

export async function listAudit(db: Firestore, limit = 200): Promise<AuditEntry[]> {
  const snap = await db.collection('audit_log').orderBy('at', 'desc').limit(limit).get();
  return snap.docs.map((d) => {
    const e = d.data() as AuditEntry;
    return {
      adminUid: e.adminUid,
      adminEmailMasked: e.adminEmailMasked ?? null,
      action: e.action,
      targetReaderId: e.targetReaderId ?? null,
      at: e.at,
      result: e.result,
    };
  });
}
