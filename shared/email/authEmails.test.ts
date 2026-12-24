import { describe, expect, it } from 'vitest';
import { renderAuthEmail, toReadMoodActionLink } from './authEmails.ts';

const SITE = 'https://readmood-v2.vercel.app';
const FB =
  'https://readmood-v2.firebaseapp.com/__/auth/action?mode=resetPassword&oobCode=ABCdef123_-xyz&apiKey=AIzaKEY&continueUrl=https%3A%2F%2Freadmood-v2.vercel.app%2F&lang=en';

describe('toReadMoodActionLink', () => {
  it('points the link at ReadMood and drops the API key', () => {
    const link = toReadMoodActionLink(FB, SITE);
    const u = new URL(link);
    expect(u.origin + u.pathname).toBe(`${SITE}/auth/action`);
    expect(u.searchParams.get('mode')).toBe('resetPassword');
    expect(u.searchParams.get('oobCode')).toBe('ABCdef123_-xyz');
    expect(u.searchParams.has('apiKey')).toBe(false);
  });
  it('rejects links without a code', () => {
    expect(() => toReadMoodActionLink('https://x.firebaseapp.com/__/auth/action?mode=resetPassword', SITE)).toThrow();
  });
});

describe('renderAuthEmail', () => {
  it('renders a branded reset email with html and text parts', () => {
    const r = renderAuthEmail({ kind: 'reset', link: `${SITE}/auth/action?mode=resetPassword&oobCode=abc`, email: 'reader@example.com', siteUrl: SITE });
    expect(r.subject).toBe('Reset your ReadMood password');
    expect(r.html).toContain('#D9593D');
    expect(r.html).toContain('Choose a new password');
    expect(r.html).toContain('mode=resetPassword&amp;oobCode=abc');
    expect(r.text).toContain(`${SITE}/auth/action?mode=resetPassword&oobCode=abc`);
    expect(r.html).not.toMatch(/firebaseapp|%APP_NAME%/);
  });
  it('escapes names and addresses', () => {
    const r = renderAuthEmail({ kind: 'verify', link: `${SITE}/x`, email: 'a<b>@example.com', displayName: '<img src=x onerror=alert(1)>', siteUrl: SITE });
    expect(r.html).not.toContain('<img src=x');
    expect(r.html).toContain('&lt;img');
    expect(r.subject).toBe('Confirm your email for ReadMood');
  });
});
