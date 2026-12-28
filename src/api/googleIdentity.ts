/**
 * Google's own sign-in button and One Tap ("Continue as Asha"). They use the Google
 * accounts already signed in to this browser, so those readers don't type a password.
 * The site address must be under "Authorized JavaScript origins" of the web client.
 */
import firebaseConfig from '../../firebase-applet-config.json';

interface GoogleId {
  initialize(config: { client_id: string; callback: (res: { credential: string }) => void }): void;
  renderButton(parent: HTMLElement, options: Record<string, string | number>): void;
  prompt(): void;
  cancel(): void;
}
const googleId = () => (window as { google?: { accounts?: { id?: GoogleId } } }).google?.accounts?.id;

let loading: Promise<GoogleId> | null = null;

function loadGoogleId(): Promise<GoogleId> {
  const ready = googleId();
  if (ready) return Promise.resolve(ready);
  loading ??= new Promise<GoogleId>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      loading = null;
      script.remove();
      reject(new Error('Google sign-in could not be loaded.'));
    };
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => {
      const id = googleId();
      if (id) resolve(id);
      else fail();
    };
    script.onerror = fail;
    document.head.append(script);
  });
  return loading;
}

/**
 * Draws Google's button in `parent` and, with `oneTap`, also offers the reader's signed-in
 * account. `onToken` gets the ID token to sign in with. Returns a clean-up function.
 */
export async function showGoogleButton(
  parent: HTMLElement,
  onToken: (idToken: string) => void,
  oneTap: boolean
): Promise<() => void> {
  const id = await loadGoogleId();
  id.initialize({ client_id: firebaseConfig.oAuthClientId, callback: (res) => onToken(res.credential) });
  id.renderButton(parent, {
    theme: 'outline',
    size: 'large',
    text: 'continue_with',
    logo_alignment: 'center',
    // Google allows 200 to 400 pixels.
    width: Math.min(400, Math.max(200, parent.clientWidth)),
  });
  if (oneTap) id.prompt();
  return () => {
    id.cancel();
    parent.replaceChildren();
  };
}
