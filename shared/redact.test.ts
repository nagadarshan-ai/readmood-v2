import { describe, expect, it } from 'vitest';
import { errorSummary, redact } from './redact.ts';

// Fake values, assembled at runtime so secret scanners don't flag this file.
const FAKE_API_KEY = ['AIza', 'SyA1234567890', 'abcdefghijklmnopqrstu'].join('');
const FAKE_PEM = ['-----BEGIN', ' PRIVATE KEY-----\nMIIEv...\n-----END', ' PRIVATE KEY-----'].join('');

describe('redact', () => {
  it('removes emails, tokens, API keys, private keys and reader ids', () => {
    const raw =
      '550 rejected meera.rao@example.com; Authorization: Bearer abc.def-ghi; jwt eyJhbGciOiJSUzI1NiJ9.eyJ1aWQiOiJhIn0.sig; ' +
      `key=${FAKE_API_KEY}; path users/Xy12AbCdEfGh/shelf/b1; url https://x.test/?oobCode=SECRET123&a=1; ` +
      FAKE_PEM;
    const out = redact(raw);
    for (const leaked of ['meera.rao@example.com', 'abc.def-ghi', 'eyJhbGci', FAKE_API_KEY.slice(0, 16), 'Xy12AbCdEfGh', 'SECRET123', 'MIIEv']) {
      expect(out).not.toContain(leaked);
    }
    expect(out).toContain('users/[id]/shelf/b1');
  });

  it('errorSummary keeps the error type and a short, redacted message', () => {
    const e = Object.assign(new Error('Recipient a@b.co refused'), { code: 'EENVELOPE' });
    expect(errorSummary(e)).toBe('Error [EENVELOPE]: Recipient [email] refused');
    expect(errorSummary(null)).toBe('Error');
  });
});
