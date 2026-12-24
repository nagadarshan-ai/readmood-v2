import { describe, expect, it } from 'vitest';
import { checkNewPassword, friendlyActionError, parseActionParams, passwordStrength, safeContinueUrl } from './authAction';

const CODE = 'kLJUY_HFHeSUVS5Bkyjmuxww-AAAGhy72EDw';

describe('parseActionParams', () => {
  it('reads a valid reset link', () => {
    expect(parseActionParams(`?mode=resetPassword&oobCode=${CODE}&apiKey=x&lang=en`)).toEqual({
      mode: 'resetPassword',
      oobCode: CODE,
      continueUrl: null,
    });
  });
  it('rejects unknown modes and bad codes', () => {
    expect(parseActionParams(`?mode=deleteEverything&oobCode=${CODE}`)).toBeNull();
    expect(parseActionParams('?mode=resetPassword')).toBeNull();
    expect(parseActionParams('?mode=resetPassword&oobCode=<script>')).toBeNull();
  });
});

describe('safeContinueUrl', () => {
  const origin = 'https://readmood-v2.vercel.app';
  it('keeps same-origin paths', () => {
    expect(safeContinueUrl('https://readmood-v2.vercel.app/library?x=1', origin)).toBe('/library?x=1');
    expect(safeContinueUrl('/settings', origin)).toBe('/settings');
  });
  it('drops other origins and junk', () => {
    expect(safeContinueUrl('https://evil.example/phish', origin)).toBeNull();
    expect(safeContinueUrl('//evil.example', origin)).toBeNull();
    expect(safeContinueUrl('javascript:alert(1)', origin)).toBeNull();
    expect(safeContinueUrl(null, origin)).toBeNull();
  });
});

describe('checkNewPassword', () => {
  it('enforces length, non-blank and match', () => {
    expect(checkNewPassword('short', 'short').ok).toBe(false);
    expect(checkNewPassword('        ', '        ').ok).toBe(false);
    expect(checkNewPassword('longenough1', 'longenough2').message).toMatch(/match/);
    expect(checkNewPassword('longenough1', 'longenough1')).toEqual({ ok: true, message: null });
  });
});

describe('passwordStrength', () => {
  it('scores from 0 to 4', () => {
    expect(passwordStrength('')).toBe(0);
    expect(passwordStrength('abc')).toBe(1);
    expect(passwordStrength('Reading-Is-Fun-42')).toBe(4);
  });
});

describe('friendlyActionError', () => {
  it('maps known codes and falls back safely', () => {
    expect(friendlyActionError('auth/expired-action-code').title).toMatch(/expired/);
    expect(friendlyActionError('auth/something-new').title).toBe('Something went wrong');
    expect(friendlyActionError(undefined).title).toBe('Something went wrong');
  });
});
