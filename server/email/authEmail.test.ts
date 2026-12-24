import { describe, expect, it } from 'vitest';
import { authEmailHandler, siteUrlFor } from './authEmail.ts';

const req = (host: string, extra: Record<string, string> = {}) => ({ headers: { host, 'x-forwarded-proto': 'https', ...extra } }) as any;

describe('siteUrlFor', () => {
  it('prefers APP_URL', () => {
    expect(siteUrlFor(req('evil.example'), { APP_URL: 'https://readmood.app/' })).toBe('https://readmood.app');
  });
  it('accepts the default site and listed hosts', () => {
    expect(siteUrlFor(req('readmood-v2.vercel.app'), {})).toBe('https://readmood-v2.vercel.app');
    expect(siteUrlFor(req('readmood.app'), { AUTH_EMAIL_HOSTS: 'readmood.app, www.readmood.app' })).toBe('https://readmood.app');
  });
  it('never uses an attacker-chosen host', () => {
    expect(siteUrlFor(req('evil.example'), {})).toBe('https://readmood-v2.vercel.app');
    expect(siteUrlFor(req('readmood-v2.vercel.app', { 'x-forwarded-host': 'evil.example' }), {})).toBe('https://readmood-v2.vercel.app');
    expect(siteUrlFor(req('localhost:3000'), { VERCEL: '1' })).toBe('https://readmood-v2.vercel.app');
  });
});

describe('authEmailHandler', () => {
  it('answers 503 email_unconfigured without SMTP so the client falls back to Firebase', async () => {
    const saved = { u: process.env.SMTP_USER, p: process.env.SMTP_PASS };
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    let status = 0;
    let body: any;
    const res: any = {
      setHeader() {},
      status(c: number) {
        status = c;
        return res;
      },
      json(b: unknown) {
        body = b;
        return res;
      },
      send() {
        return res;
      },
    };
    await authEmailHandler({ method: 'POST', headers: {}, body: { kind: 'reset', email: 'a@b.co' } } as any, res);
    expect(status).toBe(503);
    expect(body.code).toBe('email_unconfigured');
    if (saved.u) process.env.SMTP_USER = saved.u;
    if (saved.p) process.env.SMTP_PASS = saved.p;
  });
});
