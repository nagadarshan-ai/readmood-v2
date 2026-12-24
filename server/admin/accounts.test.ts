import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendPasswordResetEmail } from './accounts.ts';

const reply = (status: number, body: unknown) => vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));

describe('sendPasswordResetEmail (Firebase standard email)', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    for (const k of ['FIREBASE_AUTH_EMULATOR_HOST', 'SMTP_USER', 'SMTP_PASS']) delete process.env[k];
    process.env.FIREBASE_WEB_API_KEY = 'test-key';
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    process.env = { ...saved };
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('asks Firebase to send PASSWORD_RESET with the web API key', async () => {
    const fetchMock = reply(200, {});
    vi.stubGlobal('fetch', fetchMock);
    await sendPasswordResetEmail('a@example.com');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=test-key');
    expect(JSON.parse(String(init!.body))).toEqual({ requestType: 'PASSWORD_RESET', email: 'a@example.com' });
  });

  it('names the missing variable when the key is not set', async () => {
    delete process.env.FIREBASE_WEB_API_KEY;
    await expect(sendPasswordResetEmail('a@example.com')).rejects.toMatchObject({ status: 503, code: 'reset_unconfigured', message: expect.stringContaining('FIREBASE_WEB_API_KEY') });
  });

  it('tells a wrong or restricted key apart from other failures, and logs no email or key', async () => {
    vi.stubGlobal('fetch', reply(400, { error: { status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.' } }));
    await expect(sendPasswordResetEmail('a@example.com')).rejects.toMatchObject({ code: 'reset_key_rejected' });
    vi.stubGlobal('fetch', reply(403, { error: { status: 'PERMISSION_DENIED', message: 'Requests from referer <empty> are blocked.' } }));
    await expect(sendPasswordResetEmail('a@example.com')).rejects.toMatchObject({ code: 'reset_key_rejected' });
    vi.stubGlobal('fetch', reply(400, { error: { message: 'TOO_MANY_ATTEMPTS_TRY_LATER : a@example.com' } }));
    await expect(sendPasswordResetEmail('a@example.com')).rejects.toMatchObject({ code: 'reset_failed' });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toMatch(/example\.com|test-key/);
  });
});
