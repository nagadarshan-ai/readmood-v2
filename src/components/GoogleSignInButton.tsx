import React, { useEffect, useRef, useState } from 'react';
import { showGoogleButton } from '../api/googleIdentity';

interface GoogleSignInButtonProps {
  /** Signs in: with the ID token from Google's button, or in Firebase's window without one. */
  onSignIn: (idToken?: string) => void;
  disabled: boolean;
  /** Also offer the reader's signed-in Google account in One Tap. */
  oneTap?: boolean;
  className: string;
}

/**
 * Google's own button. Until it loads, or where it can't (ad blockers), a plain button
 * opens Firebase's window instead, and that way stays available under Google's button.
 */
export const GoogleSignInButton: React.FC<GoogleSignInButtonProps> = ({ onSignIn, disabled, oneTap = false, className }) => {
  const holder = useRef<HTMLDivElement>(null);
  const latest = useRef(onSignIn);
  latest.current = onSignIn;
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let gone = false;
    let cleanUp: (() => void) | undefined;
    showGoogleButton(holder.current!, (token) => latest.current(token), oneTap).then(
      (fn) => {
        if (gone) return fn();
        cleanUp = fn;
        setReady(true);
      },
      () => {} // the plain button stays
    );
    return () => {
      gone = true;
      cleanUp?.();
    };
  }, [oneTap]);

  return (
    <div>
      <div ref={holder} className={`flex justify-center ${disabled ? 'pointer-events-none opacity-50' : ''}`} />
      {ready ? (
        <p className="mt-3 text-center text-xs text-[var(--color-muted)]">
          Google not opening?{' '}
          <button type="button" onClick={() => onSignIn()} disabled={disabled} className="underline text-[var(--color-ink)] cursor-pointer">
            Try another way
          </button>
        </p>
      ) : (
        <button type="button" onClick={() => onSignIn()} disabled={disabled} className={className}>
          Continue with Google
        </button>
      )}
    </div>
  );
};
