// Pure helpers for the /auth/action page (Firebase email links land here).
// Kept free of Firebase imports so they can be unit-tested.

export type ActionMode =
  | 'resetPassword'
  | 'verifyEmail'
  | 'recoverEmail'
  | 'verifyAndChangeEmail'
  | 'revertSecondFactorAddition';

const MODES: readonly ActionMode[] = [
  'resetPassword',
  'verifyEmail',
  'recoverEmail',
  'verifyAndChangeEmail',
  'revertSecondFactorAddition',
];

export interface ActionParams {
  mode: ActionMode;
  oobCode: string;
  continueUrl: string | null;
}

/** Reads mode/oobCode from the link. Returns null for anything malformed. */
export function parseActionParams(search: string): ActionParams | null {
  const q = new URLSearchParams(search);
  const mode = q.get('mode');
  const oobCode = q.get('oobCode');
  if (!mode || !(MODES as readonly string[]).includes(mode)) return null;
  if (!oobCode || !/^[A-Za-z0-9_-]{10,512}$/.test(oobCode)) return null;
  return { mode: mode as ActionMode, oobCode, continueUrl: safeContinueUrl(q.get('continueUrl')) };
}

/** Only same-origin continue links are followed, so the page can't be used as an open redirect. */
export function safeContinueUrl(raw: string | null, origin = globalThis.location?.origin ?? ''): string | null {
  if (!raw || !origin) return null;
  try {
    const u = new URL(raw, origin);
    return u.origin === origin ? u.pathname + u.search + u.hash : null;
  } catch {
    return null;
  }
}

export const MIN_PASSWORD_LENGTH = 8;

export interface PasswordCheck {
  ok: boolean;
  message: string | null;
}

export function checkNewPassword(password: string, confirm: string): PasswordCheck {
  if (password.length < MIN_PASSWORD_LENGTH)
    return { ok: false, message: `Your password needs at least ${MIN_PASSWORD_LENGTH} characters.` };
  if (password.trim().length === 0) return { ok: false, message: 'Your password can’t be only spaces.' };
  if (password !== confirm) return { ok: false, message: 'The two passwords don’t match.' };
  return { ok: true, message: null };
}

/** 0 (empty) … 4 (strong). A gentle hint only; the rule above is what's enforced. */
export function passwordStrength(password: string): 0 | 1 | 2 | 3 | 4 {
  if (!password) return 0;
  let score = 0;
  if (password.length >= MIN_PASSWORD_LENGTH) score++;
  if (password.length >= 12) score++;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score++;
  if (/\d/.test(password) && /[^A-Za-z0-9]/.test(password)) score++;
  return Math.max(1, score) as 1 | 2 | 3 | 4;
}

/** Maps Firebase error codes to friendly copy. Never echoes raw server messages. */
export function friendlyActionError(code: string | undefined): { title: string; body: string } {
  switch (code) {
    case 'auth/expired-action-code':
      return { title: 'This link has expired', body: 'For your security, links work for a limited time. Request a new one and use it soon.' };
    case 'auth/invalid-action-code':
      return { title: 'This link has already been used', body: 'Each link works only once. If you still need to make a change, request a new link.' };
    case 'auth/user-disabled':
      return { title: 'This account is paused', body: 'Please contact ReadMood support if you think this is a mistake.' };
    case 'auth/user-not-found':
      return { title: 'We couldn’t find this account', body: 'It may have been deleted. You can create a new reader account any time.' };
    case 'auth/weak-password':
      return { title: 'Please choose a stronger password', body: `Use at least ${MIN_PASSWORD_LENGTH} characters. Mixing words, numbers and symbols helps.` };
    case 'auth/network-request-failed':
      return { title: 'You seem to be offline', body: 'Check your connection, then try again. Your link still works.' };
    case 'auth/too-many-requests':
      return { title: 'Too many attempts', body: 'Please wait a few minutes before trying again.' };
    default:
      return { title: 'Something went wrong', body: 'Please try the link again, or request a new one.' };
  }
}
