import { beforeEach, describe, expect, it, vi } from 'vitest';

// A plain swappable stub rather than vi.fn: vitest 5.1's spy tracking reports a
// mock's rejection as a test failure even when the code under test catches it.
let pipelineImpl: (...args: unknown[]) => Promise<unknown> = async () => ({ recommendations: [] });
const pipelineCalls: unknown[][] = [];
const pipeline = {
  mockResolvedValue: (v: unknown) => void (pipelineImpl = async () => v),
  mockImplementation: (fn: (...args: unknown[]) => Promise<unknown>) => void (pipelineImpl = fn),
  mock: { calls: pipelineCalls },
};
vi.mock('../core.ts', async (importActual) => {
  const actual = await importActual<typeof import('../core.ts')>();
  return {
    ...actual,
    getPipelineRecommendations: (...args: unknown[]) => {
      pipelineCalls.push(args);
      return pipelineImpl(...args);
    },
  };
});

// Test books in place of the real catalogue.
vi.mock('../../src/api/catalog.ts', async () => ({ CATALOG_BOOKS: [...(await import('../../tests/fixtures/books.ts')).TEST_BOOKS] }));

const { CATALOG_BOOKS } = await import('../../src/api/catalog.ts');
const { bookReason, giftPipelineRequest, isVerifiedBook, suggestGiftBooks, toSnapshot } = await import('./books.ts');
const { injectGiftMeta, renderGiftOgImage, isAppShell, fallbackShell } = await import('./preview.ts');

const gb = (id: string, title: string, extra: Record<string, unknown> = {}) => ({
  id: `gb_${id}`,
  title,
  authors: ['A. Writer'],
  language: 'English',
  categories: ['Fiction'],
  fiction: true,
  pages: 220,
  summary: 'A warm story about friendship.',
  mood: 'calm',
  prices: [{ platform: 'Amazon.in', url: 'https://amazon.in/x', price: 299, currency: 'INR' }],
  ...extra,
});

beforeEach(() => {
  pipelineCalls.length = 0;
  pipelineImpl = async () => ({ recommendations: [] });
});

describe('isVerifiedBook / toSnapshot', () => {
  it('rejects unverified placeholders', () => {
    expect(isVerifiedBook({ id: 'rec_invented', title: 'Made Up' })).toBe(false);
    expect(isVerifiedBook({ id: 'custom-book-1', title: 'Mine' })).toBe(false);
    expect(isVerifiedBook(gb('abc', 'Real'))).toBe(true);
    expect(isVerifiedBook({ id: 'test-3', title: 'The Coffee Estate' })).toBe(true);
  });

  it('keeps https store links only and computes the minimum INR price', () => {
    const s = toSnapshot(
      gb('abc', 'Real', {
        coverUrl: 'http://books.google.com/cover.jpg',
        prices: [
          { platform: 'Amazon.in', url: 'https://amazon.in/a', price: 399, currency: 'INR' },
          { platform: 'Flipkart', url: 'https://flipkart.com/a', price: 249, currency: 'INR' },
          { platform: 'Evil', url: 'javascript:alert(1)', price: 1, currency: 'INR' },
          { platform: 'Kindle', url: 'https://amazon.in/k', price: null, currency: 'INR' },
        ],
      })
    );
    expect(s.coverUrl).toBe('https://books.google.com/cover.jpg');
    expect(s.links.map((l) => l.platform)).toEqual(['Amazon.in', 'Flipkart', 'Kindle']);
    expect(s.minPrice).toBe(249);
  });

  it('writes reasons from the book only', () => {
    const s = toSnapshot(gb('abc', 'Real', { pages: 150, language: 'Tamil' }));
    expect(bookReason(s, true)).toBe('A gentle short novel in Tamil, easy to finish in an evening or two.');
  });
});

describe('suggestGiftBooks', () => {
  it('returns only verified books, never invented ones', async () => {
    pipeline.mockResolvedValue({
      recommendations: [
        { book: { id: 'rec_madeup', title: 'Invented Title', authors: ['Nobody'] } },
        { book: gb('one', 'One') },
        { book: gb('two', 'Two') },
        { book: gb('three', 'Three') },
      ],
    });
    const r = await suggestGiftBooks({ situation: 'a birthday gift for a thriller fan' });
    expect(r.suggestions.map((s) => s.book.id)).toEqual(['gb_one', 'gb_two', 'gb_three']);
    expect(r.signals).toEqual({ comfort: false, crisis: false });
  });

  it('is comfort-first: drops bleak books for grief', async () => {
    pipeline.mockResolvedValue({
      recommendations: [
        { book: gb('war', 'The Long War', { summary: 'A brutal war novel of death and tragedy.' }) },
        { book: gb('kind', 'Kind Days') },
      ],
    });
    const r = await suggestGiftBooks({ situation: 'her mother passed away' });
    expect(r.signals.comfort).toBe(true);
    const ids = r.suggestions.map((s) => s.book.id);
    expect(ids).toContain('gb_kind');
    expect(ids).not.toContain('gb_war');
    expect(r.suggestions).toHaveLength(3); // topped up from the catalogue
    for (const s of r.suggestions) expect(`${s.book.title} ${s.book.synopsis}`).not.toMatch(/\b(tragedy|death|war)\b/i);
  });

  it('does not send crisis text to the pipeline at all', async () => {
    pipeline.mockResolvedValue({ recommendations: [] });
    const situation = 'my friend Ravi says he wants to die';
    const r = await suggestGiftBooks({ situation });
    expect(r.signals.crisis).toBe(true);
    const sent = String(pipeline.mock.calls[0][0]);
    expect(sent).not.toContain('Ravi');
    expect(sent).toBe(giftPipelineRequest(situation, r.signals));
    expect(r.suggestions).toHaveLength(3);
  });

  it('falls back to the catalogue when the pipeline fails, honouring language', async () => {
    pipeline.mockImplementation(async () => {
      throw new Error('down');
    });
    const r = await suggestGiftBooks({ situation: 'loves gentle stories', language: 'Kannada' });
    expect(r.suggestions.length).toBe(3);
    expect(r.suggestions[0].book.language).toBe('Kannada');
  });

  it('suggests nothing, without failing, while the catalogue is empty and nothing live is found', async () => {
    const books = CATALOG_BOOKS.splice(0);
    try {
      expect((await suggestGiftBooks({ situation: 'loves gentle stories' })).suggestions).toEqual([]);
    } finally {
      CATALOG_BOOKS.push(...books);
    }
  });
});

describe('link preview', () => {
  it('injects escaped OG tags and removes the site defaults', () => {
    const shell = `<html><head><title>ReadMood</title><meta property="og:title" content="Site" /><meta name="twitter:card" content="x" /><link rel="canonical" href="/" /></head><body></body></html>`;
    const html = injectGiftMeta(shell, {
      title: 'A book picked for you by <Asha>',
      description: 'Tap to unwrap your gift on ReadMood',
      image: 'https://x/api/og/gift/abc',
      url: 'https://x/g/abc',
    });
    expect(html).toContain('<meta property="og:title" content="A book picked for you by &lt;Asha&gt;" />');
    expect(html).toContain('<meta name="robots" content="noindex, nofollow" />');
    expect(html).not.toContain('content="Site"');
    expect(html).not.toContain('rel="canonical"');
    expect(html.match(/og:title/g)).toHaveLength(1);
  });

  it('accepts only the real app shell, never a login or error page', () => {
    const built = '<!doctype html><html><head><script type="module" crossorigin src="/assets/index-M4rK0yzs.js"></script></head><body><div id="root"></div></body></html>';
    const dev = '<html><head></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>';
    const vercelLogin = '<html><head><script src="/_next/static/immutable/chunks/a.js" async=""></script></head><body><div id="__next"></div></body></html>';
    expect(isAppShell(built)).toBe(true);
    expect(isAppShell(dev)).toBe(true);
    expect(isAppShell(vercelLogin)).toBe(false);
    expect(isAppShell('')).toBe(false);
  });

  it('fallback page hands browsers to /?g=<id> without scripts, and keeps OG tags', () => {
    const page = fallbackShell('abc_DEF-123"><x');
    expect(page).not.toMatch(/<script/i);
    expect(page).toContain('http-equiv="refresh"');
    expect(page).toContain('url=/?g=abc_DEF-123%22%3E%3Cx');
    const html = injectGiftMeta(page, { title: 'A book picked for you by Meera', description: 'd', image: 'https://x/i.png', url: 'https://x/g/a' });
    expect(html).toContain('<meta property="og:title" content="A book picked for you by Meera" />');
  });

  it('renders a 1200×630 PNG under 300 KB', async () => {
    const image = await renderGiftOgImage({ senderName: 'Meera', recipientName: 'Asha', city: 'Bengaluru', createdAt: '2026-11-06T10:00:00Z' });
    const png = Buffer.from(await image.arrayBuffer());
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(630);
    expect(png.length).toBeLessThan(300 * 1024);
  }, 30_000);
});
