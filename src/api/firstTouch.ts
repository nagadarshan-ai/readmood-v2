/**
 * First-touch acquisition source, kept in localStorage until sign-up. No
 * Firebase here: main.tsx calls captureFirstTouch() before choosing a bundle,
 * and the gift recipient bundle must stay small.
 */
import type { SignupSource } from '../../shared/analytics/events.ts';

const FIRST_TOUCH_KEY = 'readmood_first_touch';

/** Call once at startup. Stores only a category (gift / invite / direct / other), never a URL. */
export function captureFirstTouch(): void {
  try {
    if (localStorage.getItem(FIRST_TOUCH_KEY)) return;
    const params = new URLSearchParams(window.location.search);
    const ref = params.get('ref');
    let source: SignupSource = 'direct';
    if (/^\/g\//.test(window.location.pathname) || params.has('g') || params.get('gift') === 'claim' || ref === 'gift') source = 'gift';
    else if (params.has('invite') || ref === 'invite') source = 'invite';
    else if (ref || params.has('utm_source')) source = 'other';
    else if (document.referrer) {
      try {
        if (new URL(document.referrer).origin !== window.location.origin) source = 'other';
      } catch {}
    }
    localStorage.setItem(FIRST_TOUCH_KEY, source);
  } catch {}
}

export function firstTouchSource(): SignupSource {
  try {
    const v = localStorage.getItem(FIRST_TOUCH_KEY);
    if (v === 'gift' || v === 'invite' || v === 'direct' || v === 'other') return v;
  } catch {}
  return 'direct';
}

