/**
 * Firebase Admin for the API: verifies Firebase ID tokens and reads a reader's
 * own data server-side. Initialised once per instance, lazily, so routes that
 * don't need it pay nothing.
 *
 * Env:
 *   FIREBASE_SERVICE_ACCOUNT   The service-account key file's JSON, either pasted as-is
 *                              (one line or many) or base64-encoded. Required in production:
 *                              without it, signed-in gift routes answer 500 server_misconfigured.
 *   FIREBASE_PROJECT_ID        optional; defaults to the service account's project_id.
 *   FIRESTORE_DATABASE_ID      the named Firestore database. Defaults to the app's database
 *                              so local dev works; set it explicitly in Vercel.
 */
import type { App } from 'firebase-admin/app';
import type { Firestore } from 'firebase-admin/firestore';
import { errorSummary } from '../shared/redact.ts';

// Same values as firebase-applet-config.json (not imported: JSON imports are fragile in serverless ESM).
const DEFAULT_PROJECT_ID = 'demo-readmood-v2';
const DEFAULT_DATABASE_ID = 'readmood-v2';
const APP_NAME = 'readmood-api';

export interface ServiceAccount {
  project_id?: string;
  client_email: string;
  private_key: string;
}

export type ServiceAccountResult =
  | { ok: true; account: ServiceAccount }
  | { ok: false; reason: 'missing' | 'invalid_json' | 'missing_fields' };

/**
 * Parses FIREBASE_SERVICE_ACCOUNT: raw JSON or base64 JSON. Restores private_key
 * newlines that were stored as the two characters "\n".
 */
export function parseServiceAccount(raw: string | undefined): ServiceAccountResult {
  const value = raw?.trim();
  if (!value) return { ok: false, reason: 'missing' };
  let parsed: Partial<ServiceAccount>;
  try {
    const json = value.startsWith('{') ? value : Buffer.from(value, 'base64').toString('utf8');
    parsed = JSON.parse(json);
  } catch {
    return { ok: false, reason: 'invalid_json' };
  }
  if (typeof parsed?.client_email !== 'string' || typeof parsed?.private_key !== 'string') {
    return { ok: false, reason: 'missing_fields' };
  }
  return {
    ok: true,
    account: {
      project_id: typeof parsed.project_id === 'string' ? parsed.project_id : undefined,
      client_email: parsed.client_email,
      private_key: parsed.private_key.replace(/\\n/g, '\n'),
    },
  };
}

function usingEmulators(): boolean {
  return Boolean(process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST);
}

/** Thrown when the server itself is not set up to verify users or reach Firestore. */
export class AdminMisconfiguredError extends Error {
  constructor(public reason: string) {
    super(`Firebase Admin is not configured: ${reason}`);
    this.name = 'AdminMisconfiguredError';
  }
}

interface AdminState {
  app: App;
  hasCredentials: boolean;
}

let appPromise: Promise<AdminState> | null = null;

async function initAdminApp(): Promise<AdminState> {
  const { initializeApp, getApps, cert } = await import('firebase-admin/app');
  const parsed = parseServiceAccount(process.env.FIREBASE_SERVICE_ACCOUNT);
  if (!parsed.ok && parsed.reason !== 'missing') {
    // Never log the value itself.
    console.error(`[firebase-admin] FIREBASE_SERVICE_ACCOUNT is set but unusable (${parsed.reason}). Expected the key file's JSON, raw or base64.`);
  }
  const account = parsed.ok ? parsed.account : null;
  const projectId = process.env.FIREBASE_PROJECT_ID || account?.project_id || DEFAULT_PROJECT_ID;
  // Reuse the app across invocations of a warm instance (and across hot reloads).
  const existing = getApps().find((a) => a.name === APP_NAME);
  const app =
    existing ??
    initializeApp(
      account
        ? { projectId, credential: cert({ projectId, clientEmail: account.client_email, privateKey: account.private_key }) }
        : { projectId },
      APP_NAME
    );
  // The emulators need no credentials.
  return { app, hasCredentials: Boolean(account) || usingEmulators() };
}

async function getAdminApp(): Promise<AdminState> {
  if (!appPromise) {
    appPromise = initAdminApp().catch((err) => {
      appPromise = null; // let the next request retry
      console.error('[firebase-admin] initialisation failed:', errorSummary(err));
      throw new AdminMisconfiguredError('initialisation failed');
    });
  }
  return appPromise;
}

/** The app, but only when it has credentials. Otherwise AdminMisconfiguredError. */
async function requireCredentialedApp(): Promise<App> {
  const { app, hasCredentials } = await getAdminApp();
  if (!hasCredentials) {
    console.error('[firebase-admin] FIREBASE_SERVICE_ACCOUNT is missing or invalid: cannot serve signed-in requests.');
    throw new AdminMisconfiguredError('no credentials');
  }
  return app;
}

export function isFirebaseAdminConfigured(): boolean {
  return parseServiceAccount(process.env.FIREBASE_SERVICE_ACCOUNT).ok || usingEmulators();
}

export function isFirestoreDatabaseIdSet(): boolean {
  return Boolean(process.env.FIRESTORE_DATABASE_ID?.trim());
}

export function firestoreDatabaseId(): string {
  return process.env.FIRESTORE_DATABASE_ID?.trim() || DEFAULT_DATABASE_ID;
}

/** For /api/health: booleans only, never values. Constructs clients but makes no network calls. */
export async function adminSelfCheck(): Promise<{ firebaseAdminInitialized: boolean; canVerifyTokens: boolean }> {
  try {
    const { app, hasCredentials } = await getAdminApp();
    let canVerifyTokens = false;
    try {
      const { getAuth } = await import('firebase-admin/auth');
      canVerifyTokens = Boolean(getAuth(app)) && hasCredentials;
    } catch {
      canVerifyTokens = false;
    }
    return { firebaseAdminInitialized: hasCredentials, canVerifyTokens };
  } catch {
    return { firebaseAdminInitialized: false, canVerifyTokens: false };
  }
}

export interface VerifiedToken {
  uid: string;
  name?: string;
  email?: string;
  emailVerified: boolean;
  signInProvider?: string;
}

function headerValue(headers: Record<string, unknown> | undefined, name: string): string | null {
  if (!headers) return null;
  const raw = headers[name] ?? headers[name.toLowerCase()];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' ? value : null;
}

/** Auth error codes that mean "this token is no good", i.e. the caller's problem. */
const TOKEN_ERROR_CODES = new Set([
  'auth/argument-error', // malformed, bad signature, wrong aud/iss, no kid
  'auth/id-token-expired',
  'auth/id-token-revoked',
  'auth/invalid-id-token',
  'auth/user-disabled',
  'auth/user-not-found',
  'auth/session-cookie-expired',
]);

export type TokenCheck =
  | { status: 'ok'; user: VerifiedToken }
  | { status: 'missing' }
  | { status: 'invalid'; code: string }
  | { status: 'misconfigured' }
  | { status: 'error'; code: string };

/**
 * Verifies `Authorization: Bearer <Firebase ID token>` and says why it failed:
 * missing / invalid (the caller's fault) versus misconfigured / error (ours).
 */
export async function checkRequestToken(headers: Record<string, unknown> | undefined): Promise<TokenCheck> {
  const match = headerValue(headers, 'authorization')?.match(/^Bearer\s+(.+)$/i);
  if (!match) return { status: 'missing' };
  let app: App;
  try {
    app = await requireCredentialedApp();
  } catch {
    return { status: 'misconfigured' };
  }
  try {
    const { getAuth } = await import('firebase-admin/auth');
    const decoded = await getAuth(app).verifyIdToken(match[1].trim());
    if (!decoded.uid) return { status: 'invalid', code: 'no_uid' };
    return {
      status: 'ok',
      user: {
        uid: decoded.uid,
        name: typeof decoded.name === 'string' ? decoded.name : undefined,
        email: decoded.email,
        emailVerified: decoded.email_verified === true,
        signInProvider: decoded.firebase?.sign_in_provider,
      },
    };
  } catch (err) {
    const code = String((err as { code?: unknown })?.code || (err as Error)?.name || 'unknown');
    if (TOKEN_ERROR_CODES.has(code)) return { status: 'invalid', code };
    // Credential, project, network or import problems: ours, not the reader's. Code only, never the token.
    console.error('[firebase-admin] ID token verification failed for a server-side reason:', code, errorSummary(err));
    return { status: code.includes('credential') || code.startsWith('app/') ? 'misconfigured' : 'error', code };
  }
}

/** Verified claims, or null for any failure. For optional personalisation only. */
export async function verifyRequestToken(headers: Record<string, unknown> | undefined): Promise<VerifiedToken | null> {
  const result = await checkRequestToken(headers);
  return result.status === 'ok' ? result.user : null;
}

/** Reads `Authorization: Bearer <Firebase ID token>` and returns the verified uid, or null. */
export async function verifyRequestUid(headers: Record<string, unknown> | undefined): Promise<string | null> {
  return (await verifyRequestToken(headers))?.uid ?? null;
}

/**
 * Verifies `X-Firebase-AppCheck`. 'valid' / 'invalid', 'missing' when no token was
 * sent, or 'misconfigured' when the server can't check it.
 */
export async function checkAppCheckHeader(
  headers: Record<string, unknown> | undefined
): Promise<'valid' | 'invalid' | 'missing' | 'misconfigured'> {
  const token = headerValue(headers, 'x-firebase-appcheck');
  if (!token) return 'missing';
  let app: App;
  try {
    app = await requireCredentialedApp();
  } catch {
    return 'misconfigured';
  }
  try {
    const { getAppCheck } = await import('firebase-admin/app-check');
    await getAppCheck(app).verifyToken(token);
    return 'valid';
  } catch (err) {
    const code = String((err as { code?: unknown })?.code || 'unknown');
    if (code.includes('credential') || code.startsWith('app/')) {
      console.error('[firebase-admin] App Check verification failed for a server-side reason:', code);
      return 'misconfigured';
    }
    return 'invalid';
  }
}

/** Admin Firestore for the app's named database, or null when there are no credentials. */
export async function getAdminFirestore(): Promise<Firestore | null> {
  const { app, hasCredentials } = await getAdminApp();
  if (!hasCredentials) return null;
  const { getFirestore } = await import('firebase-admin/firestore');
  return getFirestore(app, firestoreDatabaseId());
}

/** firebase-admin Auth for the app; AdminMisconfiguredError without credentials. */
export async function getAdminAuthClient(): Promise<import('firebase-admin/auth').Auth> {
  const app = await requireCredentialedApp();
  const { getAuth } = await import('firebase-admin/auth');
  return getAuth(app);
}

/** The raw `Authorization: Bearer` token, or null. */
export function bearerToken(headers: Record<string, unknown> | undefined): string | null {
  const match = headerValue(headers, 'authorization')?.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}
