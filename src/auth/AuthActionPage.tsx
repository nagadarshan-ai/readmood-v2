import React, { useEffect, useState } from 'react';
import {
  applyActionCode,
  checkActionCode,
  confirmPasswordReset,
  sendPasswordResetEmail,
  verifyPasswordResetCode,
} from 'firebase/auth';
import { Check, Eye, EyeOff, KeyRound, MailCheck, ShieldCheck, TriangleAlert, Loader2 } from 'lucide-react';
import { auth } from '../api/firebase';
import { Logo } from '../components/Logo';
import {
  ActionParams,
  MIN_PASSWORD_LENGTH,
  checkNewPassword,
  friendlyActionError,
  parseActionParams,
  passwordStrength,
} from '../../shared/authAction';
import { PASSWORD_MAX } from '../../shared/limits.ts';

/**
 * ReadMood's own page for Firebase email links (password reset, email verification,
 * email recovery, 2-step removal). Firebase's "custom action URL" points here:
 * https://<site>/auth/action?mode=…&oobCode=…
 */

type View =
  | { kind: 'checking' }
  | { kind: 'reset_form'; email: string }
  | { kind: 'confirm'; mode: 'recoverEmail' | 'revertSecondFactorAddition'; email: string }
  | { kind: 'done'; icon: 'key' | 'mail' | 'shield'; title: string; body: React.ReactNode; offerReset?: string }
  | { kind: 'error'; title: string; body: string };

const codeOf = (err: unknown) => (err as { code?: string })?.code;

// Read the link once, then strip the one-time code from the address bar and history.
const initialParams: ActionParams | null =
  typeof window === 'undefined' ? null : parseActionParams(window.location.search);
if (typeof window !== 'undefined' && window.location.search) {
  window.history.replaceState(null, '', window.location.pathname);
}

export const AuthActionPage: React.FC = () => {
  const [params] = useState(initialParams);
  const [view, setView] = useState<View>({ kind: 'checking' });

  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);

  useEffect(() => {
    document.title =
      params?.mode === 'resetPassword' ? 'Choose a new password · ReadMood' : 'Your account · ReadMood';
    if (!params) {
      setView({
        kind: 'error',
        title: 'This link isn’t complete',
        body: 'Open the link straight from your email. If it still doesn’t work, request a new one.',
      });
      return;
    }
    let cancelled = false;
    const run = async () => {
      try {
        switch (params.mode) {
          case 'resetPassword': {
            const email = await verifyPasswordResetCode(auth, params.oobCode);
            if (!cancelled) setView({ kind: 'reset_form', email });
            break;
          }
          case 'verifyEmail':
          case 'verifyAndChangeEmail': {
            // Email scanners don't run JavaScript, so applying on load is safe here.
            await applyActionCode(auth, params.oobCode);
            await auth.currentUser?.reload().catch(() => undefined);
            if (!cancelled)
              setView({
                kind: 'done',
                icon: 'mail',
                title: params.mode === 'verifyEmail' ? 'Your email is confirmed' : 'Your new email is confirmed',
                body:
                  params.mode === 'verifyEmail'
                    ? 'Welcome to ReadMood. Your shelves, notes and mood picks are ready for you.'
                    : 'Use your new email address the next time you sign in.',
              });
            break;
          }
          case 'recoverEmail':
          case 'revertSecondFactorAddition': {
            const info = await checkActionCode(auth, params.oobCode);
            if (!cancelled) setView({ kind: 'confirm', mode: params.mode, email: info.data.email ?? '' });
            break;
          }
        }
      } catch (err) {
        if (!cancelled) setView({ kind: 'error', ...friendlyActionError(codeOf(err)) });
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [params]);

  const continueHref = params?.continueUrl ?? '/';

  return (
    <main className="min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)] flex flex-col">
      <header className="px-4 sm:px-8 pt-6 sm:pt-8">
        <a href="/" aria-label="Go to ReadMood" className="inline-block">
          <Logo />
        </a>
      </header>

      <div className="flex-1 flex items-start sm:items-center justify-center px-4 py-10 sm:py-16">
        <section
          className="w-full max-w-md rounded-[18px] border border-[var(--color-line)] bg-[var(--color-card)] p-6 sm:p-9 shadow-[0_1px_0_rgba(27,26,23,0.04),0_12px_32px_-18px_rgba(27,26,23,0.25)] animate-in fade-in duration-200"
          aria-live="polite"
        >
          <div className="h-1 w-14 rounded-full bg-[#E8B431] mb-6" aria-hidden="true" />

          {view.kind === 'checking' && (
            <div className="py-8 flex flex-col items-center text-center gap-3">
              <Loader2 className="w-6 h-6 animate-spin text-[#D9593D]" aria-hidden="true" />
              <p className="text-sm text-[var(--color-muted)]">Checking your link…</p>
            </div>
          )}

          {view.kind === 'reset_form' && params && (
            <ResetForm
              email={view.email}
              oobCode={params.oobCode}
              onDone={() =>
                setView({
                  kind: 'done',
                  icon: 'key',
                  title: 'Your password is updated',
                  body: (
                    <>
                      You can now sign in to ReadMood as <strong className="text-[var(--color-ink)]">{view.email}</strong>{' '}
                      with your new password.
                    </>
                  ),
                })
              }
              onError={(code) => setView({ kind: 'error', ...friendlyActionError(code) })}
            />
          )}

          {view.kind === 'confirm' && params && (
            <ConfirmAction
              mode={view.mode}
              email={view.email}
              oobCode={params.oobCode}
              onDone={(v) => setView(v)}
              onError={(code) => setView({ kind: 'error', ...friendlyActionError(code) })}
            />
          )}

          {view.kind === 'done' && (
            <div>
              <StatusIcon tone="success">
                {view.icon === 'key' ? <KeyRound className="w-5 h-5" /> : view.icon === 'mail' ? <MailCheck className="w-5 h-5" /> : <ShieldCheck className="w-5 h-5" />}
              </StatusIcon>
              <h1 className="font-serif text-2xl sm:text-3xl font-bold tracking-tight mb-2">{view.title}</h1>
              <p className="text-sm text-[var(--color-muted)] leading-relaxed mb-7">{view.body}</p>
              <PrimaryLink href={continueHref}>{view.icon === 'key' ? 'Sign in to ReadMood' : 'Continue to ReadMood'}</PrimaryLink>
              {view.offerReset && <SendResetButton email={view.offerReset} />}
            </div>
          )}

          {view.kind === 'error' && (
            <div>
              <StatusIcon tone="warn">
                <TriangleAlert className="w-5 h-5" />
              </StatusIcon>
              <h1 className="font-serif text-2xl sm:text-3xl font-bold tracking-tight mb-2">{view.title}</h1>
              <p className="text-sm text-[var(--color-muted)] leading-relaxed mb-7">{view.body}</p>
              <PrimaryLink href="/">Go to ReadMood</PrimaryLink>
              <p className="mt-4 text-xs text-[var(--color-muted)] text-center">
                Need a new password link? Use <span className="text-[var(--color-ink)] font-medium">Forgot password?</span> on the sign-in page.
              </p>
            </div>
          )}
        </section>
      </div>

      <footer className="px-4 pb-8 text-center text-xs text-[var(--color-muted)] leading-relaxed">
        Books for every mood, across Indian literature and global classics.
        <br />
        This page is part of ReadMood. We will never ask for your password by email.
      </footer>
    </main>
  );
};

const ResetForm: React.FC<{
  email: string;
  oobCode: string;
  onDone: () => void;
  onError: (code: string | undefined) => void;
}> = ({ email, oobCode, onDone, onError }) => {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const strength = passwordStrength(password);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = checkNewPassword(password, confirm);
    if (!check.ok) return setMessage(check.message);
    setMessage(null);
    setBusy(true);
    try {
      await confirmPasswordReset(auth, oobCode, password);
      onDone();
    } catch (err) {
      const code = codeOf(err);
      setBusy(false);
      // Keep the form for fixable problems; everything else ends the flow.
      if (code === 'auth/weak-password' || code === 'auth/network-request-failed' || code === 'auth/too-many-requests') {
        setMessage(friendlyActionError(code).body);
      } else onError(code);
    }
  };

  const inputClass =
    'w-full py-2 pr-10 bg-transparent border-b border-[var(--color-line)] focus:border-[var(--color-ink)] focus:outline-none text-[var(--color-ink)] text-base placeholder:text-[var(--color-muted)]/50 transition-colors';
  const labelClass = 'block text-xs uppercase tracking-[0.08em] text-[var(--color-muted)] mb-1';
  const strengthLabel = ['', 'Weak', 'Okay', 'Good', 'Strong'][strength];
  const strengthColor = ['', '#D9593D', '#E8B431', '#2F6B4F', '#2F6B4F'][strength];

  return (
    <form onSubmit={submit} noValidate>
      <p className="text-xs uppercase tracking-[0.08em] text-[var(--color-muted)] mb-2">Password reset</p>
      <h1 className="font-serif text-2xl sm:text-3xl font-bold tracking-tight mb-2">Choose a new password</h1>
      <p className="text-sm text-[var(--color-muted)] leading-relaxed mb-7">
        For your ReadMood account <strong className="text-[var(--color-ink)] break-all">{email}</strong>.
      </p>

      {/* Lets password managers save the new password against the right account. */}
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />

      <div className="space-y-6">
        <div>
          <label htmlFor="new-password" className={labelClass}>New password</label>
          <div className="relative">
            <input
              id="new-password"
              maxLength={PASSWORD_MAX}
              type={show ? 'text' : 'password'}
              autoComplete="new-password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
              aria-describedby="password-strength"
              className={inputClass}
            />
            <button
              type="button"
              onClick={() => setShow((s) => !s)}
              className="absolute right-0 top-1/2 -translate-y-1/2 p-1.5 text-[var(--color-muted)] hover:text-[var(--color-ink)] cursor-pointer"
              aria-label={show ? 'Hide password' : 'Show password'}
            >
              {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          <div id="password-strength" className="mt-2 flex items-center gap-2" aria-live="polite">
            <div className="flex-1 grid grid-cols-4 gap-1" aria-hidden="true">
              {[1, 2, 3, 4].map((i) => (
                <span
                  key={i}
                  className="h-1 rounded-full transition-colors"
                  style={{ background: i <= strength ? strengthColor : 'var(--color-line)' }}
                />
              ))}
            </div>
            <span className="text-[11px] w-12 text-right text-[var(--color-muted)]">{strengthLabel}</span>
          </div>
        </div>

        <div>
          <label htmlFor="confirm-password" className={labelClass}>Confirm new password</label>
          <div className="relative">
            <input
              id="confirm-password"
              maxLength={PASSWORD_MAX}
              type={show ? 'text' : 'password'}
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="Type it again"
              className={inputClass}
            />
            {confirm && confirm === password && (
              <Check className="absolute right-1.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#2F6B4F]" aria-label="Passwords match" />
            )}
          </div>
        </div>
      </div>

      {message && (
        <div role="alert" className="mt-6 p-3 rounded-[8px] border border-[#D9593D]/40 bg-[#D9593D]/5 text-xs text-[var(--color-ink)] leading-relaxed">
          {message}
        </div>
      )}

      <button
        type="submit"
        disabled={busy}
        className="mt-7 w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-[10px] bg-[#D9593D] hover:bg-[#c4492e] text-white text-sm font-medium transition-colors cursor-pointer disabled:opacity-60"
      >
        {busy && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
        {busy ? 'Saving…' : 'Save new password'}
      </button>
      <p className="mt-4 text-[11px] text-[var(--color-muted)] text-center leading-relaxed">
        Tip: a short phrase of a few words is easy to remember and hard to guess.
      </p>
    </form>
  );
};

const ConfirmAction: React.FC<{
  mode: 'recoverEmail' | 'revertSecondFactorAddition';
  email: string;
  oobCode: string;
  onDone: (v: View) => void;
  onError: (code: string | undefined) => void;
}> = ({ mode, email, oobCode, onDone, onError }) => {
  const [busy, setBusy] = useState(false);
  const isRecover = mode === 'recoverEmail';

  const go = async () => {
    setBusy(true);
    try {
      await applyActionCode(auth, oobCode);
      onDone(
        isRecover
          ? {
              kind: 'done',
              icon: 'mail',
              title: 'Your email is restored',
              body: (
                <>
                  Your sign-in email is back to <strong className="text-[var(--color-ink)] break-all">{email}</strong>. To keep
                  your account safe, we recommend choosing a new password too.
                </>
              ),
              offerReset: email,
            }
          : {
              kind: 'done',
              icon: 'shield',
              title: '2-step verification removed',
              body: 'The extra sign-in step that was added has been removed. Please reset your password if you didn’t add it.',
              offerReset: email || undefined,
            },
      );
    } catch (err) {
      onError(codeOf(err));
    }
  };

  return (
    <div>
      <StatusIcon tone="warn">
        {isRecover ? <MailCheck className="w-5 h-5" /> : <ShieldCheck className="w-5 h-5" />}
      </StatusIcon>
      <h1 className="font-serif text-2xl sm:text-3xl font-bold tracking-tight mb-2">
        {isRecover ? 'Undo the email change?' : 'Remove 2-step verification?'}
      </h1>
      <p className="text-sm text-[var(--color-muted)] leading-relaxed mb-7">
        {isRecover ? (
          <>
            This changes your ReadMood sign-in email back to{' '}
            <strong className="text-[var(--color-ink)] break-all">{email}</strong>. Do this if you didn’t make the change yourself.
          </>
        ) : (
          'This removes the extra sign-in step that was just added to your ReadMood account. Do this only if you didn’t add it.'
        )}
      </p>
      <button
        type="button"
        onClick={go}
        disabled={busy}
        className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-[10px] bg-[#D9593D] hover:bg-[#c4492e] text-white text-sm font-medium transition-colors cursor-pointer disabled:opacity-60"
      >
        {busy && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
        {isRecover ? 'Yes, restore my email' : 'Yes, remove it'}
      </button>
      <a href="/" className="mt-3 block text-center text-xs text-[var(--color-muted)] hover:text-[#D9593D] underline">
        No, keep things as they are
      </a>
    </div>
  );
};

const SendResetButton: React.FC<{ email: string }> = ({ email }) => {
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
  const send = async () => {
    setState('sending');
    try {
      await sendPasswordResetEmail(auth, email);
      setState('sent');
    } catch {
      setState('failed');
    }
  };
  return (
    <div className="mt-3 text-center">
      {state === 'sent' ? (
        <p className="text-xs text-[#2F6B4F]">✓ We sent a password reset link to {email}.</p>
      ) : (
        <button
          type="button"
          onClick={send}
          disabled={state === 'sending'}
          className="text-xs text-[var(--color-ink)] font-semibold underline hover:text-[#D9593D] cursor-pointer disabled:opacity-60"
        >
          {state === 'sending' ? 'Sending…' : state === 'failed' ? 'Couldn’t send. Try again' : 'Send me a password reset link'}
        </button>
      )}
    </div>
  );
};

const StatusIcon: React.FC<{ tone: 'success' | 'warn'; children: React.ReactNode }> = ({ tone, children }) => (
  <div
    className={`w-11 h-11 rounded-full flex items-center justify-center mb-5 ${
      tone === 'success' ? 'bg-[#2F6B4F]/10 text-[#2F6B4F]' : 'bg-[#D9593D]/10 text-[#D9593D]'
    }`}
    aria-hidden="true"
  >
    {children}
  </div>
);

const PrimaryLink: React.FC<{ href: string; children: React.ReactNode }> = ({ href, children }) => (
  <a
    href={href}
    className="w-full inline-flex items-center justify-center py-2.5 px-4 rounded-[10px] bg-[#1B1A17] hover:opacity-90 text-[#FFF8EF] text-sm font-medium transition-opacity"
  >
    {children}
  </a>
);

export default AuthActionPage;
