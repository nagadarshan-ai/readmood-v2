/**
 * Two-step sign-in (TOTP authenticator apps) for accounts that turned it on,
 * in practice only admins. Needs TOTP enabled for the Firebase project
 * (Firebase Authentication with Identity Platform). Readers never see this.
 */
import {
  getMultiFactorResolver,
  multiFactor,
  MultiFactorError,
  TotpMultiFactorGenerator,
  TotpSecret,
  User,
  UserCredential,
} from 'firebase/auth';
import { auth } from './firebase';

export function isSecondFactorRequired(err: unknown): err is MultiFactorError {
  return (err as { code?: string })?.code === 'auth/multi-factor-auth-required';
}

/**
 * Finishes a sign-in (or re-authentication) that stopped at the second factor.
 * `askCode` returns the 6-digit code, or null to cancel.
 */
export async function resolveSecondFactor(
  err: MultiFactorError,
  askCode: () => Promise<string | null> | string | null = () => window.prompt('Enter the 6-digit code from your authenticator app')
): Promise<UserCredential> {
  const resolver = getMultiFactorResolver(auth, err);
  const hint = resolver.hints.find((h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID);
  if (!hint) throw new Error('This account uses a second factor this app does not support yet.');
  const code = (await askCode())?.replace(/\s+/g, '');
  if (!code) throw new Error('Sign-in cancelled.');
  return resolver.resolveSignIn(TotpMultiFactorGenerator.assertionForSignIn(hint.uid, code));
}

export function hasTotp(user: User): boolean {
  return multiFactor(user).enrolledFactors.some((f) => f.factorId === TotpMultiFactorGenerator.FACTOR_ID);
}

/** Step 1 of enrolling: a secret to add to an authenticator app. */
export async function startTotpEnrollment(user: User): Promise<{ secret: TotpSecret; key: string; url: string }> {
  const session = await multiFactor(user).getSession();
  const secret = await TotpMultiFactorGenerator.generateSecret(session);
  return { secret, key: secret.secretKey, url: secret.generateQrCodeUrl(user.email || 'ReadMood admin', 'ReadMood') };
}

/** Step 2: confirm with a code from the app. */
export async function finishTotpEnrollment(user: User, secret: TotpSecret, code: string): Promise<void> {
  const assertion = TotpMultiFactorGenerator.assertionForEnrollment(secret, code.replace(/\s+/g, ''));
  await multiFactor(user).enroll(assertion, 'Authenticator app');
}
