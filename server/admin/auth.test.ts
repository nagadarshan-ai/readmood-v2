/**
 * Every /api/admin/* route refuses signed-out callers and non-admins, and
 * requires a verified email and a recent sign-in. firebase-admin is mocked.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Decoded = { uid: string; role?: string; email?: string; email_verified?: boolean; auth_time: number; firebase?: { sign_in_second_factor?: string } };
const tokens = new Map<string, Decoded>();
const verifyIdToken = vi.fn(async (t: string, _checkRevoked?: boolean) => {
  const d = tokens.get(t);
  if (!d) throw Object.assign(new Error('bad token'), { code: 'auth/argument-error' });
  return d;
});
const db = { collection: vi.fn(() => { throw new Error('Firestore must not be touched before the role check'); }) };

vi.mock('../firebaseAdmin.ts', () => ({
  AdminMisconfiguredError: class extends Error {},
  bearerToken: (h: Record<string, string> | undefined) => h?.authorization?.replace(/^Bearer\s+/i, '') || null,
  getAdminAuthClient: async () => ({ verifyIdToken }),
  getAdminFirestore: async () => db,
  adminSelfCheck: async () => ({ firebaseAdminInitialized: true, canVerifyTokens: true }),
  isFirebaseAdminConfigured: () => true,
  isFirestoreDatabaseIdSet: () => true,
  checkRequestToken: async () => ({ status: 'missing' }),
}));
vi.mock('../core.ts', () => ({ isGeminiConfigured: () => false, isGoogleBooksKeyConfigured: () => false }));

const { ADMIN_ROUTE_HANDLERS, adminRouter } = await import('./handlers.ts');
const { requireAdmin } = await import('./auth.ts');

const now = () => Math.floor(Date.now() / 1000);
function call(handler: any, opts: { method: string; token?: string; route?: string; body?: unknown }) {
  const out: { status: number; body: any } = { status: 0, body: undefined };
  const res: any = {
    status(c: number) {
      out.status = c;
      return res;
    },
    json(b: unknown) {
      out.body = b;
      return b;
    },
    send(b: unknown) {
      out.body = b;
      return b;
    },
    setHeader() {},
  };
  const headers: Record<string, string> = opts.token ? { authorization: `Bearer ${opts.token}` } : {};
  return Promise.resolve(handler({ method: opts.method, headers, query: { route: opts.route || '', days: '30' }, body: opts.body }, res)).then(() => out);
}

beforeEach(() => {
  tokens.clear();
  verifyIdToken.mockClear();
  tokens.set('reader', { uid: 'u1', email: 'reader@example.com', email_verified: true, auth_time: now() });
  tokens.set('fake-role', { uid: 'u2', role: 'superuser', email_verified: true, auth_time: now() });
  tokens.set('admin-unverified', { uid: 'u3', role: 'admin', email_verified: false, auth_time: now() });
  tokens.set('admin-stale', { uid: 'u4', role: 'admin', email_verified: true, auth_time: now() - 13 * 3600 });
  tokens.set('admin', { uid: 'u5', role: 'admin', email: 'ad@example.com', email_verified: true, auth_time: now() - 60 });
  tokens.set('owner', { uid: 'u6', role: 'owner', email: 'ow@example.com', email_verified: true, auth_time: now() - 60 });
});

const ROUTES = Object.keys(ADMIN_ROUTE_HANDLERS);
const methodFor = (route: string) => (['lookup', 'account', 'rollup'].includes(route) ? 'POST' : 'GET');

describe('every /api/admin route', () => {
  it.each(ROUTES)('%s: signed-out → 404', async (route) => {
    const r = await call(adminRouter, { method: methodFor(route), route });
    expect(r.status).toBe(404);
  });

  it.each(ROUTES)('%s: invalid token → 404', async (route) => {
    const r = await call(adminRouter, { method: methodFor(route), route, token: 'forged' });
    expect(r.status).toBe(404);
  });

  it.each(ROUTES)('%s: signed-in reader without a role → 404', async (route) => {
    const r = await call(adminRouter, { method: methodFor(route), route, token: 'reader' });
    expect(r.status).toBe(404);
  });

  it.each(ROUTES)('%s: unknown role value → 404', async (route) => {
    const r = await call(adminRouter, { method: methodFor(route), route, token: 'fake-role' });
    expect(r.status).toBe(404);
  });

  it.each(ROUTES)('%s: admin with unverified email → 403', async (route) => {
    const r = await call(adminRouter, { method: methodFor(route), route, token: 'admin-unverified' });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('email_unverified');
  });

  it.each(ROUTES)('%s: admin signed in > 12 h ago → 401 reauth_required', async (route) => {
    const r = await call(adminRouter, { method: methodFor(route), route, token: 'admin-stale' });
    expect(r.status).toBe(401);
    expect(r.body.code).toBe('reauth_required');
  });

  it('unknown admin route → 404', async () => {
    expect((await call(adminRouter, { method: 'GET', route: 'export-all-readers', token: 'owner' })).status).toBe(404);
  });
});

describe('requireAdmin', () => {
  const req = (token: string) => ({ headers: { authorization: `Bearer ${token}` } });

  it('checks the token for revocation every time', async () => {
    await requireAdmin(req('admin'));
    expect(verifyIdToken).toHaveBeenCalledWith('admin', true);
  });

  it('owner-only actions refuse admins', async () => {
    await expect(requireAdmin(req('admin'), { owner: true })).rejects.toMatchObject({ status: 403, code: 'owner_only' });
    await expect(requireAdmin(req('owner'), { owner: true })).resolves.toMatchObject({ role: 'owner' });
  });

  it('roles/audit/rollup (owner only) refuse admins', async () => {
    expect((await call(adminRouter, { method: 'GET', route: 'roles', token: 'admin' })).status).toBe(403);
    expect((await call(adminRouter, { method: 'GET', route: 'audit', token: 'admin' })).status).toBe(403);
    expect((await call(adminRouter, { method: 'POST', route: 'rollup', token: 'admin' })).status).toBe(403);
  });

  it('requires a second factor when ADMIN_REQUIRE_MFA=true', async () => {
    process.env.ADMIN_REQUIRE_MFA = 'true';
    try {
      await expect(requireAdmin(req('admin'))).rejects.toMatchObject({ status: 403, code: 'mfa_required' });
      tokens.set('admin-mfa', { ...tokens.get('admin')!, firebase: { sign_in_second_factor: 'totp' } });
      await expect(requireAdmin(req('admin-mfa'))).resolves.toMatchObject({ mfa: true });
    } finally {
      delete process.env.ADMIN_REQUIRE_MFA;
    }
  });
});
