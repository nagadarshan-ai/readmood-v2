/**
 * GET /api/cover?gb=<volume id> | ol=<cover number> | isbn=<ISBN>
 *
 * Passes on one book cover, so the browser can draw it into a share card (Google Books
 * doesn't allow that directly). Takes an id rather than an address, and follows
 * redirects only to the hosts the covers really live on.
 */
import { COVER_IDS } from '../shared/shareBook.ts';
import { apiRoute, HttpError, queryParam } from './http.ts';
import { clientIp, rateLimit } from './security.ts';

const TIMEOUT_MS = 10_000;
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_REDIRECTS = 4;
const IMAGE = /^image\/(jpeg|png|webp|gif)\b/i;
const HOSTS = /^(books\.google\.com|books\.googleusercontent\.com|covers\.openlibrary\.org|archive\.org|[a-z0-9.-]+\.archive\.org)$/;

const SOURCES: Record<keyof typeof COVER_IDS, (id: string) => string> = {
  gb: (id) => `https://books.google.com/books/content?id=${id}&printsec=frontcover&img=1&zoom=1&fife=w600`,
  ol: (id) => `https://covers.openlibrary.org/b/id/${id}-L.jpg?default=false`,
  isbn: (id) => `https://covers.openlibrary.org/b/isbn/${id}-L.jpg?default=false`,
};

const noCover = () => new HttpError(404, 'No cover found.', 'no_cover');

async function fetchCover(address: string): Promise<{ type: string; bytes: Buffer }> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let url = new URL(address);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (url.protocol !== 'https:' || !HOSTS.test(url.hostname)) throw noCover();
    const res = await fetch(url, { redirect: 'manual', signal });
    const next = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (next) {
      // Open Library's redirects can name http addresses that also answer on https.
      url = new URL(next.replace(/^http:/i, 'https:'), url);
      continue;
    }
    const type = res.headers.get('content-type') || '';
    if (!res.ok || !res.body || !IMAGE.test(type)) throw noCover();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > MAX_BYTES) throw noCover();
      chunks.push(chunk);
    }
    return { type, bytes: Buffer.concat(chunks) };
  }
  throw noCover();
}

export const coverHandler = apiRoute({
  GET: async (req, res) => {
    const key = (Object.keys(COVER_IDS) as (keyof typeof COVER_IDS)[]).find((k) => queryParam(req, k));
    const id = key ? queryParam(req, key) : '';
    if (!key || !COVER_IDS[key].test(id)) throw new HttpError(400, 'Unknown cover.', 'invalid_request');
    await rateLimit({ key: `cover:${clientIp(req)}`, limit: 60, windowSeconds: 600, local: true });

    const cover = await fetchCover(SOURCES[key](id)).catch((err) => {
      throw err instanceof HttpError ? err : noCover();
    });
    res.setHeader('Content-Type', cover.type);
    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800');
    return res.status(200).send(cover.bytes);
  },
});
