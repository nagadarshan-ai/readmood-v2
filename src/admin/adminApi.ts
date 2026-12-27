/** Thin client for /api/admin/*. Every call sends a fresh ID token; the server re-checks the role each time. */
import { auth } from '../api/firebase';
import { authHeader, readJson } from '../api/http';
import type { FeedbackEntry } from '../../shared/feedback.ts';
import type { DashboardData, Period } from '../../shared/analytics/dashboard.ts';

export class AdminApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit = {}, raw = false): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new AdminApiError(404, 'not_found', 'Not found.');
  const res = await fetch(`/api/admin/${path}`, {
    ...init,
    headers: { ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(await authHeader(user)), ...(init.headers || {}) },
  });
  if (!res.ok) {
    const body = await readJson<{ code?: string; error?: string }>(res);
    throw new AdminApiError(res.status, body.code || 'error', body.error || 'Something went wrong.');
  }
  return (raw ? res.blob() : res.json()) as Promise<T>;
}

export interface Me {
  role: 'owner' | 'admin';
  mfa: boolean;
  emailMasked: string | null;
}

export interface JobRun {
  job: 'rollup' | 'purge';
  trigger: 'cron' | 'manual' | 'backfill';
  status: 'ok' | 'error';
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  lastDay: string | null;
  error: string | null;
}

export interface StatsMeta {
  /** Newest day in the totals, or null before the first rollup. */
  dataUpTo: string | null;
  /** Raw events stored today (not yet rolled up); null if the count failed. */
  eventsToday: number | null;
  today: string;
}

export type StatsData = DashboardData & { meta: StatsMeta };

export interface HealthData {
  analyticsConfigured: boolean;
  cronSecretSet: boolean;
  minGroupSize: number;
  runs: JobRun[];
  env: Record<string, boolean>;
  firebaseAdminInitialized: boolean;
  canVerifyTokens: boolean;
  window: { from: string; to: string };
  routes: { route: string; requests: number; errorRate: number | null; p50Ms: number | null; p95Ms: number | null }[];
  jobs: Record<'rollup' | 'purge', { lastSuccessAt: string | null; lastRunAt: string | null; lastError: string | null }>;
}

export interface AccountSummary {
  readerId: string;
  maskedEmail: string | null;
  joined: string | null;
  lastActive: string | null;
  status: 'active' | 'suspended';
  isStaff: boolean;
  counts: { booksShelved: number; sessions: number; giftsSent: number };
}

export interface RoleRow {
  emailMasked: string | null;
  role: 'owner' | 'admin';
  grantedAt: string;
}

export interface AuditEntry {
  adminUid: string;
  adminEmailMasked: string | null;
  action: string;
  targetReaderId: string | null;
  at: string;
  result: string;
}

export const adminApi = {
  me: () => call<Me>('me'),
  stats: (days: Period) => call<StatsData>(`stats?days=${days}`),
  csv: (days: Period) => call<Blob>(`stats?days=${days}&format=csv`, {}, true),
  health: () => call<HealthData>('health'),
  rollupNow: () => call<{ ok: true; days: string[]; dataUpTo: string }>('rollup', { method: 'POST', body: '{}' }),
  lookup: (query: string) => call<AccountSummary>('lookup', { method: 'POST', body: JSON.stringify({ query }) }),
  account: (readerId: string, action: 'suspend' | 'reactivate' | 'reset_password' | 'delete', confirm?: string) =>
    call<AccountSummary | { ok: true; deleted: true }>('account', { method: 'POST', body: JSON.stringify({ readerId, action, ...(confirm ? { confirm } : {}) }) }),
  roles: () => call<{ roles: RoleRow[] }>('roles'),
  setRole: (email: string, role: 'admin' | 'none') => call<{ roles: RoleRow[] }>('roles', { method: 'POST', body: JSON.stringify({ email, role }) }),
  audit: () => call<{ entries: AuditEntry[] }>('audit'),
  feedback: () => call<{ entries: FeedbackEntry[] }>('feedback'),
};
