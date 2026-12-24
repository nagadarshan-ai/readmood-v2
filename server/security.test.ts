/**
 * Auth helper: misconfiguration is a 500 (our fault), token problems are a 401
 * (the caller's), and a valid token passes. firebase-admin/auth is mocked, so
 * no network and no real credentials.
 */
import { generateKeyPairSync } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const verifyIdToken = vi.fn();
const verifyAppCheckToken = vi.fn();
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken }) }));
vi.mock('firebase-admin/app-check', () => ({ getAppCheck: () => ({ verifyToken: verifyAppCheckToken }) }));

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const ACCOUNT = { type: 'service_account', project_id: 'demo-readmood', client_email: 'sa@demo-readmood.iam.gserviceaccount.com', private_key: PEM };

const ENV_KEYS = ['FIREBASE_SERVICE_ACCOUNT', 'FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST', 'APPCHECK_ENFORCE', 'FIREBASE_PROJECT_ID'];
const saved: Record<string, string | undefined> = {};

/** Fresh module graph per test: firebaseAdmin caches the app for the instance's life. */
async function load(env: Record<string, string> = {}) {
  for (const k of ENV_KEYS) delete process.env[k];
  Object.assign(process.env, env);
  vi.resetModules();
  const { deleteApp, getApps } = await import('firebase-admin/app');
  await Promise.all(getApps().map((a) => deleteApp(a)));
  return { ...(await import('./security.ts')), ...(await import('./firebaseAdmin.ts')) };
}

const bearer = (t = 'header.payload.signature') => ({ headers: { authorization: `Bearer ${t}` } });

async function errorOf(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    return e as { status: number; code: string; message: string };
  }
  throw new Error('expected a rejection');
}

beforeEach(() => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  verifyIdToken.mockReset();
  verifyAppCheckToken.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => {
  for (const k of ENV_KEYS) (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]));
  vi.restoreAllMocks();
});

describe('requireUser', () => {
  it('missing credentials → 500 server_misconfigured, and the token is never checked', async () => {
    const { requireUser } = await load();
    const err = await errorOf(requireUser(bearer()));
    expect(err.status).toBe(500);
    expect(err.code).toBe('server_misconfigured');
    expect(err.message).not.toMatch(/sign in/i);
    expect(verifyIdToken).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('FIREBASE_SERVICE_ACCOUNT is missing'));
  });

  it('unparseable credentials → 500 server_misconfigured', async () => {
    const { requireUser } = await load({ FIREBASE_SERVICE_ACCOUNT: 'not json, not base64 json' });
    const err = await errorOf(requireUser(bearer()));
    expect(err).toMatchObject({ status: 500, code: 'server_misconfigured' });
  });

  it('a credential error raised while verifying → 500 server_misconfigured', async () => {
    const { requireUser } = await load({ FIREBASE_SERVICE_ACCOUNT: JSON.stringify(ACCOUNT) });
    verifyIdToken.mockRejectedValue(Object.assign(new Error('Must initialize app with a cert credential'), { code: 'auth/invalid-credential' }));
    expect(await errorOf(requireUser(bearer()))).toMatchObject({ status: 500, code: 'server_misconfigured' });
  });

  it('no Authorization header → 401', async () => {
    const { requireUser } = await load({ FIREBASE_SERVICE_ACCOUNT: JSON.stringify(ACCOUNT) });
    expect(await errorOf(requireUser({ headers: {} }))).toMatchObject({ status: 401, code: 'unauthenticated' });
  });

  it.each(['auth/argument-error', 'auth/id-token-expired', 'auth/id-token-revoked', 'auth/user-disabled'])('bad token (%s) → 401', async (code) => {
    const { requireUser } = await load({ FIREBASE_SERVICE_ACCOUNT: JSON.stringify(ACCOUNT) });
    verifyIdToken.mockRejectedValue(Object.assign(new Error('nope'), { code }));
    expect(await errorOf(requireUser(bearer()))).toMatchObject({ status: 401, code: 'unauthenticated' });
  });

  it('an unexpected server-side failure → 500, not 401', async () => {
    const { requireUser } = await load({ FIREBASE_SERVICE_ACCOUNT: JSON.stringify(ACCOUNT) });
    verifyIdToken.mockRejectedValue(Object.assign(new Error('socket hang up'), { code: 'auth/internal-error' }));
    expect(await errorOf(requireUser(bearer()))).toMatchObject({ status: 500, code: 'internal' });
  });

  it('valid token → the verified user', async () => {
    const { requireUser, requireVerifiedUser } = await load({ FIREBASE_SERVICE_ACCOUNT: JSON.stringify(ACCOUNT) });
    verifyIdToken.mockResolvedValue({ uid: 'u1', email: 'a@b.c', email_verified: true, name: 'Asha K', firebase: { sign_in_provider: 'google.com' } });
    await expect(requireUser(bearer('tok'))).resolves.toMatchObject({ uid: 'u1', emailVerified: true, signInProvider: 'google.com' });
    await expect(requireVerifiedUser(bearer('tok'))).resolves.toMatchObject({ uid: 'u1' });
    expect(verifyIdToken).toHaveBeenCalledWith('tok');
  });

  it('accepts base64 credentials', async () => {
    const { requireUser } = await load({ FIREBASE_SERVICE_ACCOUNT: Buffer.from(JSON.stringify(ACCOUNT)).toString('base64') });
    verifyIdToken.mockResolvedValue({ uid: 'u2', email_verified: false });
    await expect(requireUser(bearer())).resolves.toMatchObject({ uid: 'u2' });
  });
});

describe('enforceAppCheck', () => {
  it('missing App Check token on a signed-in route is allowed and logged; the ID token still decides', async () => {
    const { enforceAppCheck, requireUser } = await load({ FIREBASE_SERVICE_ACCOUNT: JSON.stringify(ACCOUNT) });
    await expect(enforceAppCheck({ headers: {} }, { signedIn: true })).resolves.toBeUndefined();
    expect(console.info).toHaveBeenCalledWith(expect.stringContaining('no App Check token'));
    // Neither App Check nor an ID token: rejected.
    expect(await errorOf(requireUser({ headers: {} }))).toMatchObject({ status: 401 });
  });

  it('an invalid App Check token is rejected', async () => {
    const { enforceAppCheck } = await load({ FIREBASE_SERVICE_ACCOUNT: JSON.stringify(ACCOUNT) });
    verifyAppCheckToken.mockRejectedValue(Object.assign(new Error('bad'), { code: 'app-check/invalid-argument' }));
    expect(await errorOf(enforceAppCheck({ headers: { 'x-firebase-appcheck': 'x' } }))).toMatchObject({ status: 401, code: 'app_check_failed' });
  });

  it('APPCHECK_ENFORCE=true rejects a missing App Check token', async () => {
    const { enforceAppCheck } = await load({ FIREBASE_SERVICE_ACCOUNT: JSON.stringify(ACCOUNT), APPCHECK_ENFORCE: 'true' });
    expect(await errorOf(enforceAppCheck({ headers: {} }, { signedIn: true }))).toMatchObject({ status: 401, code: 'app_check_missing' });
  });
});

describe('parseServiceAccount', () => {
  it('reads raw JSON and base64 JSON and restores escaped newlines', async () => {
    const { parseServiceAccount } = await load();
    const escaped = JSON.stringify({ ...ACCOUNT, private_key: PEM.replace(/\n/g, '\\n') });
    for (const raw of [JSON.stringify(ACCOUNT), Buffer.from(JSON.stringify(ACCOUNT)).toString('base64'), escaped]) {
      const r = parseServiceAccount(raw);
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.account.private_key).toBe(PEM);
    }
  });

  it('reports why a value is unusable', async () => {
    const { parseServiceAccount } = await load();
    expect(parseServiceAccount(undefined)).toEqual({ ok: false, reason: 'missing' });
    expect(parseServiceAccount('{oops')).toEqual({ ok: false, reason: 'invalid_json' });
    expect(parseServiceAccount('{"project_id":"x"}')).toEqual({ ok: false, reason: 'missing_fields' });
  });
});
