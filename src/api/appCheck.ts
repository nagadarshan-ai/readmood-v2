/**
 * Firebase App Check (reCAPTCHA v3), initialised lazily and only when a site
 * key is configured: VITE_APPCHECK_SITE_KEY, or recaptchaSiteKey in
 * firebase-applet-config.json. Without a key, requests simply carry no token
 * (the API accepts that unless APPCHECK_ENFORCE=true).
 *
 * Deliberately independent of ./firebase so the recipient page doesn't load
 * Auth or Firestore.
 */
import firebaseConfig from '../../firebase-applet-config.json';

type TokenGetter = () => Promise<string | null>;
let getter: Promise<TokenGetter> | null = null;

function siteKey(): string {
  const fromEnv = (import.meta as any).env?.VITE_APPCHECK_SITE_KEY as string | undefined;
  return (fromEnv || (firebaseConfig as { recaptchaSiteKey?: string }).recaptchaSiteKey || '').trim();
}

function init(): Promise<TokenGetter> {
  if (!getter) {
    getter = (async () => {
      const key = siteKey();
      if (!key) return async () => null;
      const [{ getFirebaseApp }, { initializeAppCheck, getToken, ReCaptchaV3Provider }] = await Promise.all([
        import('./firebaseApp'),
        import('firebase/app-check'),
      ]);
      const app = getFirebaseApp();
      const appCheck = initializeAppCheck(app, { provider: new ReCaptchaV3Provider(key), isTokenAutoRefreshEnabled: true });
      return async () => {
        try {
          return (await getToken(appCheck, false)).token;
        } catch {
          return null;
        }
      };
    })().catch(() => async () => null);
  }
  return getter;
}

/** Headers to add to API calls: `{ 'X-Firebase-AppCheck': token }` or `{}`. */
export async function appCheckHeaders(): Promise<Record<string, string>> {
  const token = await (await init())();
  return token ? { 'X-Firebase-AppCheck': token } : {};
}
