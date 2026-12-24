import { describe, expect, it } from 'vitest';
import { httpsUrl } from './safeUrl.ts';

describe('httpsUrl', () => {
  it('keeps https and upgrades http', () => {
    expect(httpsUrl('https://www.amazon.in/s?k=book')).toBe('https://www.amazon.in/s?k=book');
    expect(httpsUrl('http://books.google.com/books?id=abc')).toBe('https://books.google.com/books?id=abc');
  });
  it('rejects every other scheme and junk', () => {
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<b>x</b>', 'vbscript:x', '/relative', '//evil.example', 'ftp://x', '', 42, null, undefined]) {
      expect(httpsUrl(bad)).toBeNull();
    }
  });
});
