/**
 * /admin entry. Small on purpose: decides between the normal 404 page, a
 * "confirm it's you" screen, and the dashboard (a separate lazy chunk).
 *
 * The role claim is read here only to choose what to render. The server checks
 * token, role, verified email and sign-in age on every API call regardless.
 */
import React, { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { EmailAuthProvider, onAuthStateChanged, reauthenticateWithCredential, reauthenticateWithPopup, User } from 'firebase/auth';
import { auth, googleProvider } from '../api/firebase';
import { NotFoundPage } from '../pages/NotFoundPage';
import { isSecondFactorRequired, resolveSecondFactor } from '../api/mfa';
import { adminApi, AdminApiError, Me } from './adminApi';
import { decideAdminGate } from '../../shared/admin/gate.ts';
import './admin.css';
import { PASSWORD_MAX } from '../../shared/limits.ts';

const AdminDashboard = lazy(() => import('./AdminDashboard'));


type State =
  | { kind: 'loading' }
  | { kind: 'not_found' }
  | { kind: 'reauth'; user: User }
  | { kind: 'unverified' }
  | { kind: 'ready'; user: User; me: Me };

export const AdminGate: React.FC = () => {
  const [state, setState] = useState<State>({ kind: 'loading' });

  const check = useCallback(async (user: User | null, forceRefresh = false) => {
    if (!user) return setState({ kind: 'not_found' });
    const decision = decideAdminGate(await user.getIdTokenResult(forceRefresh));
    if (decision === 'not_found') return setState({ kind: 'not_found' });
    if (decision === 'reauth') return setState({ kind: 'reauth', user });
    try {
      const me = await adminApi.me();
      setState({ kind: 'ready', user, me });
    } catch (err) {
      const code = (err as AdminApiError)?.code;
      if (code === 'reauth_required') setState({ kind: 'reauth', user });
      else if (code === 'email_unverified') setState({ kind: 'unverified' });
      else setState({ kind: 'not_found' });
    }
  }, []);

  useEffect(() => {
    document.title = 'Admin · ReadMood';
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return onAuthStateChanged(auth, (u) => void check(u));
  }, [check]);

  switch (state.kind) {
    case 'loading':
      return <div className="rm-admin rm-center"><p className="rm-muted">Loading…</p></div>;
    case 'not_found':
      return <NotFoundPage />;
    case 'unverified':
      return (
        <div className="rm-admin rm-center">
          <div className="rm-card rm-narrow">
            <h1 className="rm-h2">Verify your email first</h1>
            <p className="rm-muted">Admin access needs a verified email address. Open the link we emailed you, then reload this page.</p>
          </div>
        </div>
      );
    case 'reauth':
      return <Reauth user={state.user} onDone={() => check(auth.currentUser, true)} />;
    case 'ready':
      return (
        <Suspense fallback={<PageSkeleton />}>
          <AdminDashboard user={state.user} me={state.me} onReauthRequired={() => setState({ kind: 'reauth', user: state.user })} />
        </Suspense>
      );
  }
};

/**
 * Grey card shapes while the dashboard chunk loads. Shown only once the server
 * has confirmed the role, so signed-out visitors never see an admin-shaped page.
 */
const PageSkeleton: React.FC = () => {
  const bar = (h: number, w: string) => <span className="rm-skel" style={{ height: h, width: w }} />;
  const card = (tiles: number, i: number) => (
    <div key={i} className="rm-card">
      {bar(26, '35%')}
      {bar(14, '60%')}
      <div className="rm-stats">
        {Array.from({ length: tiles }, (_, t) => (
          <div key={t} className="rm-stat">
            {bar(12, '60%')}
            {bar(34, '45%')}
            {bar(12, '70%')}
          </div>
        ))}
      </div>
    </div>
  );
  return (
    <div className="rm-admin rm-skel-page" role="status" aria-label="Loading the dashboard">
      <div className="rm-topbar">
        <div className="rm-topbar-inner">{bar(28, '160px')}</div>
      </div>
      <div className="rm-shell" aria-hidden="true">
        <div className="rm-nav" />
        <div className="rm-main">{[4, 4, 5].map(card)}</div>
      </div>
    </div>
  );
};

/** Re-authenticate (sign-ins older than 12 hours). Password or Google, plus the second factor if enrolled. */
const Reauth: React.FC<{ user: User; onDone: () => void }> = ({ user, onDone }) => {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const usesPassword = user.providerData.some((p) => p.providerId === 'password');
  const usesGoogle = user.providerData.some((p) => p.providerId === 'google.com');

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn().catch((err) => (isSecondFactorRequired(err) ? resolveSecondFactor(err) : Promise.reject(err)));
      onDone();
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      setError(code.includes('wrong-password') || code.includes('invalid-credential') ? 'That password is not right.' : (err as Error)?.message || 'Could not confirm. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rm-admin rm-center">
      <div className="rm-card rm-narrow">
        <h1 className="rm-h2">Confirm it’s you</h1>
        <p className="rm-muted">For safety, the admin dashboard asks you to sign in again every 12 hours.</p>
        {usesPassword && user.email && (
          <form
            className="rm-stack"
            onSubmit={(e) => {
              e.preventDefault();
              void run(() => reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email!, password)));
            }}
          >
            <label className="rm-label" htmlFor="rm-reauth-pw">Password</label>
            <input id="rm-reauth-pw" maxLength={PASSWORD_MAX} className="rm-input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            <button className="rm-btn rm-btn-primary" disabled={busy || !password}>Continue</button>
          </form>
        )}
        {usesGoogle && (
          <button className="rm-btn" disabled={busy} onClick={() => void run(() => reauthenticateWithPopup(user, googleProvider))}>
            Continue with Google
          </button>
        )}
        {error && <p className="rm-error" role="alert">{error}</p>}
      </div>
    </div>
  );
};
