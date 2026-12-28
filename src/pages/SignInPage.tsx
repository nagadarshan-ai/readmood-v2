import React, { useState } from 'react';
import { signInWithEmail, signInWithGoogle, sendPasswordReset } from '../api';
import { UserSession } from '../api/types';
import { GoogleSignInButton } from '../components/GoogleSignInButton';
import { EMAIL_MAX, PASSWORD_MAX } from '../../shared/limits.ts';

interface SignInPageProps {
  onSuccess: (session: UserSession) => void;
  onNavigateToSignUp: () => void;
  returnTabLabel?: string;
}

export const SignInPage: React.FC<SignInPageProps> = ({
  onSuccess,
  onNavigateToSignUp,
  returnTabLabel,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Forgot password mode
  const [isForgotMode, setIsForgotMode] = useState(false);
  const [resetSent, setResetSent] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) {
      setErrorMessage('Please enter both your email and password.');
      return;
    }
    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      const session = await signInWithEmail(email, password);
      onSuccess(session);
    } catch (err) {
      setErrorMessage((err as Error).message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGoogleSignIn = async (idToken?: string) => {
    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      const session = await signInWithGoogle(idToken);
      onSuccess(session);
    } catch (err) {
      setErrorMessage((err as Error).message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) {
      setErrorMessage('Please enter your email address to receive a password reset link.');
      return;
    }
    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      await sendPasswordReset(email);
      setResetSent(true);
    } catch (err) {
      setErrorMessage((err as Error).message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="max-w-md mx-auto pt-6 sm:pt-12 pb-16 animate-in fade-in duration-200">
      {/* Return Context */}
      {returnTabLabel && (
        <p className="text-xs uppercase tracking-[0.08em] text-[var(--color-muted)] mb-3">
          Sign in required to view {returnTabLabel}
        </p>
      )}

      <h1 className="font-serif text-3xl sm:text-4xl font-bold tracking-tight text-[var(--color-ink)] mb-2">
        {isForgotMode ? 'Reset your password' : 'Sign in to your library'}
      </h1>

      <p className="text-sm text-[var(--color-muted)] mb-8 leading-relaxed">
        {isForgotMode
          ? 'Enter your account email. We will send a secure link to choose a new password.'
          : 'Welcome back. Access your saved shelves, personalized notes, and reading plans.'}
      </p>

      {/* Error / Notice State */}
      {errorMessage && (
        <div className="mb-6 p-3 rounded-[8px] border border-[var(--color-line)] bg-[var(--color-paper)] text-xs text-[var(--color-ink)] leading-relaxed">
          {errorMessage}
        </div>
      )}

      {resetSent && (
        <div className="mb-6 p-3 rounded-[8px] border border-[var(--color-line)] bg-[var(--color-paper)] text-xs text-[var(--color-ink)] leading-relaxed">
          ✓ Password reset email sent to <strong>{email}</strong>. Please check your inbox.
        </div>
      )}

      {!isForgotMode ? (
        <>
          {/* Google Sign In */}
          <GoogleSignInButton
            onSignIn={handleGoogleSignIn}
            disabled={isSubmitting}
            oneTap
            className="w-full flex items-center justify-center gap-2.5 py-2.5 px-4 rounded-[10px] border border-[var(--color-line)] bg-[var(--color-card)] hover:bg-[var(--color-line)]/30 text-sm font-medium text-[var(--color-ink)] transition-colors cursor-pointer disabled:opacity-50"
          />

          <div className="flex items-center gap-3 my-6">
            <div className="flex-1 h-px bg-[var(--color-line)]" />
            <span className="text-[11px] uppercase tracking-wider text-[var(--color-muted)]">
              or with email
            </span>
            <div className="flex-1 h-px bg-[var(--color-line)]" />
          </div>

          {/* Email / Password Form */}
          <form onSubmit={handleSubmit} className="space-y-6">
            <div>
              <label
                htmlFor="signin-email"
                className="block text-xs uppercase tracking-[0.08em] text-[var(--color-muted)] mb-1"
              >
                Email address
              </label>
              <input
                id="signin-email"
                maxLength={EMAIL_MAX}
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="reader@example.com"
                className="w-full py-2 bg-transparent border-b border-[var(--color-line)] focus:border-[var(--color-ink)] focus:outline-none text-[var(--color-ink)] text-base placeholder:text-[var(--color-muted)]/50 transition-colors"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label
                  htmlFor="signin-password"
                  className="block text-xs uppercase tracking-[0.08em] text-[var(--color-muted)]"
                >
                  Password
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setErrorMessage(null);
                    setIsForgotMode(true);
                  }}
                  className="text-xs text-[var(--color-muted)] hover:text-[#D9593D] underline transition-colors cursor-pointer"
                >
                  Forgot password?
                </button>
              </div>
              <input
                id="signin-password"
                maxLength={PASSWORD_MAX}
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full py-2 bg-transparent border-b border-[var(--color-line)] focus:border-[var(--color-ink)] focus:outline-none text-[var(--color-ink)] text-base placeholder:text-[var(--color-muted)]/50 transition-colors"
              />
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-2.5 px-4 rounded-[10px] bg-[#D9593D] hover:bg-[#c4492e] text-white text-sm font-medium transition-colors cursor-pointer disabled:opacity-50"
            >
              {isSubmitting ? 'Signing in…' : 'Sign in'}
            </button>
          </form>

          {/* Switch to Sign Up */}
          <p className="mt-8 text-center text-xs text-[var(--color-muted)]">
            Don’t have an account yet?{' '}
            <button
              type="button"
              onClick={onNavigateToSignUp}
              className="text-[var(--color-ink)] font-semibold underline hover:text-[#D9593D] cursor-pointer"
            >
              Create reader account
            </button>
          </p>
        </>
      ) : (
        /* Forgot Password Form */
        <form onSubmit={handleResetPassword} className="space-y-6">
          <div>
            <label
              htmlFor="reset-email"
              className="block text-xs uppercase tracking-[0.08em] text-[var(--color-muted)] mb-1"
            >
              Account Email
            </label>
            <input
              id="reset-email"
              maxLength={EMAIL_MAX}
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="reader@example.com"
              className="w-full py-2 bg-transparent border-b border-[var(--color-line)] focus:border-[var(--color-ink)] focus:outline-none text-[var(--color-ink)] text-base placeholder:text-[var(--color-muted)]/50 transition-colors"
            />
          </div>

          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => {
                setIsForgotMode(false);
                setResetSent(false);
                setErrorMessage(null);
              }}
              className="flex-1 py-2.5 px-4 rounded-[10px] border border-[var(--color-line)] hover:bg-[var(--color-line)]/30 text-xs font-medium text-[var(--color-ink)] transition-colors cursor-pointer"
            >
              Back to sign in
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex-1 py-2.5 px-4 rounded-[10px] bg-[#D9593D] hover:bg-[#c4492e] text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
            >
              {isSubmitting ? 'Sending…' : 'Send reset link'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
