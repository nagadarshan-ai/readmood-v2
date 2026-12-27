import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./firebaseAdmin.ts', () => ({ getAdminFirestore: async () => null }));
const { coverHandler } = await import('./cover.ts');
const { resetMemoryRateLimits } = await import('./security.ts');

const web = vi.fn<(url: URL, init: RequestInit) => Promise<Response>>();
const picture = (type = 'image/jpeg', bytes = 20) => new Response(new Uint8Array(bytes), { headers: { 'content-type': type } });
const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });
const asked = () => web.mock.calls.map(([url]) => url.href);

async function get(query: Record<string, string>) {
  const out = { status: 0, body: undefined as any, headers: {} as Record<string, string> };
  const res = {
    status: (code: number) => ((out.status = code), res),
    json: (b: unknown) => (out.body = b),
    send: (b: unknown) => (out.body = b),
    setHeader: (name: string, value: string) => (out.headers[name] = value),
  };
  await coverHandler({ method: 'GET', query, headers: {} }, res);
  return out;
}

beforeEach(() => {
  resetMemoryRateLimits();
  web.mockReset();
  vi.stubGlobal('fetch', web);
});
afterEach(() => vi.unstubAllGlobals());

describe('GET /api/cover', () => {
  it('passes on a Google Books cover and lets it be cached', async () => {
    web.mockResolvedValueOnce(picture());
    const out = await get({ gb: 'zyTCAlFPjgYC' });
    expect([out.status, out.headers['Content-Type'], out.body.length]).toEqual([200, 'image/jpeg', 20]);
    expect(out.headers['Cache-Control']).toContain('public');
    expect(asked()[0]).toMatch(/^https:\/\/books\.google\.com\/books\/content\?id=zyTCAlFPjgYC&/);
  });

  it('follows Open Library to the Internet Archive', async () => {
    web.mockResolvedValueOnce(redirect('https://archive.org/download/x.zip/1-L.jpg')).mockResolvedValueOnce(redirect('http://ia800100.us.archive.org/x/1-L.jpg')).mockResolvedValueOnce(picture());
    expect((await get({ ol: '8231856' })).status).toBe(200);
    expect(asked()[2]).toBe('https://ia800100.us.archive.org/x/1-L.jpg');
  });

  it.each(['https://evil.example/x.jpg', 'http://169.254.169.254/latest', 'https://notarchive.org/x.jpg', 'https://localhost/x'])('never follows a redirect to %s', async (to) => {
    web.mockResolvedValueOnce(redirect(to));
    expect((await get({ ol: '1' })).status).toBe(404);
    expect(web).toHaveBeenCalledTimes(1);
  });

  it.each([[{}], [{ gb: 'https://evil.example' }], [{ gb: 'abc&x=1' }], [{ ol: '1/../2' }], [{ isbn: '12' }], [{ url: 'https://books.google.com' }]])('refuses %j', async (query) => {
    expect((await get(query as Record<string, string>)).status).toBe(400);
    expect(web).not.toHaveBeenCalled();
  });

  it('gives 404 for a page, an SVG, a huge file, an endless redirect or a failure', async () => {
    for (const answer of [picture('text/html'), picture('image/svg+xml'), picture('image/jpeg', 3 * 1024 * 1024 + 1)]) {
      web.mockResolvedValueOnce(answer);
      const out = await get({ gb: 'zyTCAlFPjgYC' });
      expect(out.status).toBe(404);
      expect(out.headers['Cache-Control']).toBe('no-store');
    }
    web.mockImplementation(async () => redirect('https://archive.org/again'));
    expect((await get({ ol: '1' })).status).toBe(404);
    web.mockRejectedValue(new Error('offline'));
    expect((await get({ ol: '2' })).status).toBe(404);
  });
});
