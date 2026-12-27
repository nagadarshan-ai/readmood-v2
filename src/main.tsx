import { createRoot } from 'react-dom/client';
import './index.css';
import { captureFirstTouch } from './api/firstTouch';

// Ensure light theme only
if (typeof document !== 'undefined') {
  document.documentElement.classList.remove('dark');
  try {
    localStorage.removeItem('readmood_theme');
  } catch {
    // ignore
  }
}

// Acquisition source for the sign-up event (category only; no third-party trackers).
captureFirstTouch();

const root = createRoot(document.getElementById('root')!);
// "/g/<id>" is the gift link; "/?g=<id>" is the server's fallback hand-off for the same page.
const giftId =
  window.location.pathname.match(/^\/g\/([A-Za-z0-9_-]{1,64})\/?$/)?.[1] ??
  new URLSearchParams(window.location.search).get('g')?.match(/^[A-Za-z0-9_-]{1,64}$/)?.[0];

if (/^\/admin\/?$/.test(window.location.pathname)) {
  // Admin dashboard: its own lazy chunks, never loaded on reader pages. The gate
  // shows the normal 404 page to anyone who isn't an admin.
  import('./admin/AdminGate').then(({ AdminGate }) => root.render(<AdminGate />));
} else if (/^\/auth\/action\/?$/.test(window.location.pathname)) {
  // Firebase email links (password reset, email verification…) open ReadMood's own page.
  import('./auth/AuthActionPage').then(({ AuthActionPage }) => root.render(<AuthActionPage />));
} else if (import.meta.env.VITE_DEPLOY_ENV !== 'production' && /^\/try-share\/?$/.test(window.location.pathname)) {
  import('./TryShare').then(({ TryShare }) => root.render(<TryShare />));
} else if (giftId) {
  // Gift recipients get a small, separate bundle: no Firebase Auth or Firestore.
  import('./gift/RecipientApp').then(({ RecipientApp }) => root.render(<RecipientApp giftId={giftId} />));
} else {
  import('./App.tsx').then(({ default: App }) => root.render(<App />));
}
