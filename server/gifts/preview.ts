/**
 * Link previews for /g/:giftId. WhatsApp's crawler doesn't run JS, so:
 *   - GET /g/:giftId           (Vercel: rewritten to /api/g/:giftId) → the SPA shell with gift OG tags
 *   - GET /api/og/gift/:giftId → 1200×630 PNG via @vercel/og
 *
 * Previews show only the sender's first name and the recipient's name. Never the
 * book, the note or the situation, so the surprise stays inside.
 */
import { ImageResponse } from '@vercel/og';
import { GiftIdSchema } from '../../shared/gifts/schemas.ts';
import { postmarkText } from '../../shared/gifts/config.ts';
import { apiRoute, HttpRequest, HttpResponse, queryParam } from '../http.ts';
import { clientIp, rateLimit } from '../security.ts';
import { getGift, isAvailable, GiftDoc } from './service.ts';
import { escapeHtml } from '../../shared/format.ts';

// ---------------------------------------------------------------------------
// Helpers

export function requestOrigin(req: HttpRequest): string {
  const configured = process.env.APP_URL?.trim();
  if (configured && /^https:\/\/[^/]+/.test(configured)) return configured.replace(/\/+$/, '');
  const h = req.headers || {};
  const pick = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || '';
  const host = pick(h['x-forwarded-host']) || pick(h.host) || 'localhost:3000';
  const proto = pick(h['x-forwarded-proto']).split(',')[0] || (/^(localhost|127\.)/.test(host) ? 'http' : 'https');
  return `${proto}://${host}`;
}

async function lookup(req: HttpRequest): Promise<GiftDoc | null> {
  const parsed = GiftIdSchema.safeParse(queryParam(req, 'giftId'));
  if (!parsed.success) return null;
  try {
    const g = await getGift(parsed.data);
    return isAvailable(g) ? g : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// HTML shell with OG tags

type ShellLoader = (req: HttpRequest, origin: string) => Promise<string>;

let shellCache: { html: string; at: number } | null = null;

/** True only for the real built app shell (not a login page, error page or redirect target). */
export function isAppShell(html: string): boolean {
  return /<div id="root">\s*<\/div>/.test(html) && /<script[^>]+type="module"[^>]+src="\/(assets|src)\//.test(html);
}

/**
 * Default (Vercel):
 *   1. dist/index.html bundled into the function (vercel.json includeFiles);
 *   2. otherwise fetch it from this deployment without following redirects, so a
 *      Deployment Protection login page can never be mistaken for the app.
 * Anything that isn't the real shell is rejected (the caller then uses the fallback page).
 */
let shellLoader: ShellLoader = async (_req, origin) => {
  if (shellCache && Date.now() - shellCache.at < 5 * 60_000) return shellCache.html;
  let html = '';
  try {
    const { readFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    html = await readFile(join(process.cwd(), 'dist', 'index.html'), 'utf8');
  } catch {
    // Not bundled: try the deployment itself.
  }
  if (!isAppShell(html)) {
    const res = await fetch(`${origin}/index.html`, { redirect: 'manual', signal: AbortSignal.timeout(4000) });
    html = res.ok ? await res.text() : '';
  }
  if (!isAppShell(html)) throw new Error('app shell unavailable');
  shellCache = { html, at: Date.now() };
  return html;
};

/** The local Express server supplies the Vite (dev) or dist (prod) shell. */
export function setSpaShellLoader(loader: ShellLoader): void {
  shellLoader = loader;
}

/**
 * Last resort when the app shell can't be loaded: crawlers still get the OG tags
 * (added by injectGiftMeta), and browsers are sent to "/?g=<id>", a plain static
 * page that main.tsx treats exactly like "/g/<id>". No script, so no CSP issue and
 * no reload loop.
 */
export function fallbackShell(giftId: string): string {
  return redirectPage(`/?g=${encodeURIComponent(giftId.slice(0, 64))}`, 'Open your gift');
}

function redirectPage(target: string, label: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><meta http-equiv="refresh" content="0;url=${escapeHtml(target)}" /></head><body><p><a href="${escapeHtml(target)}">${label}</a></p></body></html>`;
}

export interface PageMeta {
  title: string;
  description: string;
  /** 1200 × 630. */
  image: string;
  imageType?: string;
  imageAlt?: string;
  url: string;
}

export function injectGiftMeta(shell: string, meta: PageMeta): string {
  const tags = [
    `<title>${escapeHtml(meta.title)} · ReadMood</title>`,
    `<meta name="description" content="${escapeHtml(meta.description)}" />`,
    `<meta name="robots" content="noindex, nofollow" />`,
    `<meta name="referrer" content="no-referrer" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="ReadMood" />`,
    `<meta property="og:title" content="${escapeHtml(meta.title)}" />`,
    `<meta property="og:description" content="${escapeHtml(meta.description)}" />`,
    `<meta property="og:image" content="${escapeHtml(meta.image)}" />`,
    `<meta property="og:image:type" content="${meta.imageType ?? 'image/png'}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="${escapeHtml(meta.imageAlt ?? 'A sealed envelope from ReadMood')}" />`,
    `<meta property="og:url" content="${escapeHtml(meta.url)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeHtml(meta.title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(meta.description)}" />`,
    `<meta name="twitter:image" content="${escapeHtml(meta.image)}" />`,
  ].join('\n    ');
  const stripped = shell
    .replace(/<title>[\s\S]*?<\/title>/i, '')
    .replace(/<meta\s+(property|name)="(og:[^"]*|twitter:[^"]*|description|robots|referrer)"[^>]*>\s*/gi, '')
    .replace(/<link\s+rel="canonical"[^>]*>\s*/gi, '');
  return stripped.replace(/<\/head>/i, `    ${tags}\n  </head>`);
}

/** CSP for the recipient page (production only: Vite dev injects inline scripts). */
export const GIFT_PAGE_CSP = [
  "default-src 'self'",
  "script-src 'self' https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' https: data:",
  "connect-src 'self' https://*.googleapis.com https://content-firebaseappcheck.googleapis.com https://www.google.com",
  'frame-src https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/',
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  'upgrade-insecure-requests',
].join('; ');

export const giftPageHandler = apiRoute({
  GET: async (req, res) => {
    await rateLimit({ key: `gift-page:${clientIp(req)}`, limit: 300, windowSeconds: 600 });
    const origin = requestOrigin(req);
    const gift = await lookup(req);
    const giftId = queryParam(req, 'giftId');
    const meta = gift
      ? {
          title: `A book picked for you by ${gift.senderDisplayName}`,
          description: 'Tap to unwrap your gift on ReadMood',
          image: `${origin}/api/og/gift/${encodeURIComponent(gift.giftId)}`,
          url: `${origin}/g/${encodeURIComponent(gift.giftId)}`,
        }
      : {
          title: "This gift isn't available anymore",
          description: 'Find a book for your mood on ReadMood',
          image: `${origin}/og-image.png`,
          url: `${origin}/g/${encodeURIComponent(giftId.slice(0, 64))}`,
        };

    // Short CDN cache so a revoked gift's preview disappears quickly.
    return sendAppPage(req, res, { status: gift ? 200 : 404, meta, fallback: `/?g=${encodeURIComponent(giftId.slice(0, 64))}`, cache: 'public, max-age=0, s-maxage=300' });
  },
});

/** The app's own page with a link preview in it, for links people open outside the app. */
export async function sendAppPage(
  req: HttpRequest,
  res: HttpResponse,
  { status, meta, fallback, cache }: { status: number; meta: PageMeta; fallback: string; cache: string }
): Promise<unknown> {
  let shell: string;
  try {
    shell = await shellLoader(req, requestOrigin(req));
  } catch {
    shell = redirectPage(fallback, 'Open ReadMood');
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
    res.setHeader('Content-Security-Policy', GIFT_PAGE_CSP);
  }
  res.setHeader('Cache-Control', cache);
  return res.status(status).send(injectGiftMeta(shell, meta));
}

// ---------------------------------------------------------------------------
// OG image

const fontCache = new Map<string, Promise<ArrayBuffer | null>>();

/** Fetches a TTF subset from Google Fonts for just the characters we draw. */
function loadFont(family: string, axes: string, text: string): Promise<ArrayBuffer | null> {
  const key = `${family}|${axes}|${text}`;
  if (!fontCache.has(key)) {
    fontCache.set(
      key,
      (async () => {
        try {
          const cssUrl = `https://fonts.googleapis.com/css2?family=${family.replace(/ /g, '+')}:${axes}&text=${encodeURIComponent(text)}`;
          const css = await (await fetch(cssUrl, { signal: AbortSignal.timeout(4000) })).text();
          const src = css.match(/src: url\((.+?)\) format\('(opentype|truetype)'\)/)?.[1];
          if (!src) return null;
          const res = await fetch(src, { signal: AbortSignal.timeout(4000) });
          return res.ok ? await res.arrayBuffer() : null;
        } catch {
          return null;
        }
      })()
    );
  }
  return fontCache.get(key)!;
}

type El = { type: string; props: Record<string, unknown> };
const h = (type: string, style: Record<string, unknown>, ...children: unknown[]): El => ({
  type,
  props: { style, children: children.length === 1 ? children[0] : children },
});

const C = {
  paper: '#F4EFE6',
  ink: '#1B1A17',
  muted: '#5E5A51',
  accent: '#B8472C',
  back: '#DDCFB6',
  flap: '#D3C2A3',
  foldL: '#E6DAC4',
  foldR: '#E1D4BC',
  foldB: '#EBE1CE',
};

function envelopeSvg(w: number, h: number): string {
  const tipY = h * 0.56;
  const mid = w / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <rect x="0" y="0" width="${w}" height="${h}" rx="16" fill="${C.back}"/>
  <path d="M0 ${h} L0 14 L${mid - 8} ${tipY} Z" fill="${C.foldL}"/>
  <path d="M${w} ${h} L${w} 14 L${mid + 8} ${tipY} Z" fill="${C.foldR}"/>
  <path d="M0 ${h} L${mid} ${h * 0.46} L${w} ${h} Z" fill="${C.foldB}"/>
  <path d="M8 0 H${w - 8} Q${w} 0 ${w - 6} 8 L${mid + 16} ${tipY - 8} Q${mid} ${tipY + 6} ${mid - 16} ${tipY - 8} L6 8 Q0 0 8 0 Z" fill="${C.flap}"/>
</svg>`;
}

export async function renderGiftOgImage(gift: { senderName: string; recipientName: string; city: string | null; createdAt: string } | null): Promise<ImageResponse> {
  const sender = gift?.senderName || 'a friend';
  const recipient = gift?.recipientName || 'you';
  const postmark = postmarkText(gift?.city, gift?.createdAt || new Date().toISOString());
  const caveatText = `by ${sender}To ${recipient}`;
  const [fraunces, frauncesItalic, caveat, inter] = await Promise.all([
    loadFont('Fraunces', 'wght@700', 'A book picked for youReadMood'),
    loadFont('Fraunces', 'ital,wght@1,700', 'RMMood'),
    loadFont('Caveat', 'wght@700', caveatText),
    loadFont('Inter', 'wght@600', `Tap to unwrap${postmark}`),
  ]);
  const fonts = [
    fraunces && { name: 'Fraunces', data: fraunces, weight: 700 as const, style: 'normal' as const },
    frauncesItalic && { name: 'FrauncesItalic', data: frauncesItalic, weight: 700 as const, style: 'italic' as const },
    caveat && { name: 'Caveat', data: caveat, weight: 700 as const, style: 'normal' as const },
    inter && { name: 'Inter', data: inter, weight: 600 as const, style: 'normal' as const },
  ].filter(Boolean) as { name: string; data: ArrayBuffer; weight: 700 | 600; style: 'normal' | 'italic' }[];

  const EW = 480;
  const EH = 330;
  const envelope = h(
    'div',
    { display: 'flex', position: 'relative', width: EW, height: EH, boxShadow: '0 24px 48px rgba(27,26,23,0.16)', borderRadius: 16 },
    { type: 'img', props: { src: `data:image/svg+xml;utf8,${encodeURIComponent(envelopeSvg(EW, EH))}`, width: EW, height: EH, style: { position: 'absolute', top: 0, left: 0 } } },
    // To {recipient}
    h('div', { position: 'absolute', left: 30, bottom: 26, fontFamily: 'Caveat', fontSize: 40, color: C.ink, display: 'flex' }, `To ${recipient}`),
    // Stamp
    h('div', { position: 'absolute', right: 28, bottom: 24, width: 66, height: 80, border: `3px dashed ${C.muted}`, borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#FFFCF6' },
      h('div', { width: 40, height: 52, background: C.accent, borderRadius: 3, display: 'flex' })),
    // Postmark
    h('div', { position: 'absolute', left: 34, top: 140, width: 124, height: 124, borderRadius: 62, border: `3px solid rgba(94,90,81,0.55)`, transform: 'rotate(-14deg)', display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: 14, fontFamily: 'Inter', fontSize: 14, letterSpacing: 1, lineHeight: 1.35, color: 'rgba(94,90,81,0.85)' }, postmark),
    // Wax seal
    h('div', { position: 'absolute', left: EW / 2 - 44, top: EH * 0.56 - 50, width: 88, height: 88, borderRadius: 44, background: C.accent, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 6px 14px rgba(120,40,20,0.35)' },
      h('div', { width: 66, height: 66, borderRadius: 33, border: '3px solid rgba(255,248,239,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'FrauncesItalic', fontStyle: 'italic', fontSize: 30, color: '#FFF8EF' }, 'RM'))
  );

  const left = h(
    'div',
    { display: 'flex', flexDirection: 'column', justifyContent: 'center', width: 580 },
    h('div', { display: 'flex', alignItems: 'center', marginBottom: 40 },
      h('div', { width: 26, height: 34, background: '#D9593D', marginRight: 12, display: 'flex' }),
      h('div', { display: 'flex', fontFamily: 'Fraunces', fontSize: 36, color: C.ink }, 'Read',
        h('span', { fontFamily: 'FrauncesItalic', fontStyle: 'italic', color: '#D9593D' }, 'Mood'))),
    h('div', { display: 'flex', fontFamily: 'Fraunces', fontSize: 72, lineHeight: 1.05, color: C.ink, letterSpacing: -1 }, 'A book picked for you'),
    h('div', { display: 'flex', fontFamily: 'Caveat', fontSize: 64, color: C.accent, marginTop: 8 }, `by ${sender}`),
    h('div', { display: 'flex', marginTop: 36 },
      h('div', { display: 'flex', background: C.ink, color: '#FFF8EF', fontFamily: 'Inter', fontSize: 28, padding: '16px 34px', borderRadius: 999 }, 'Tap to unwrap'))
  );

  return new ImageResponse(
    h('div', { width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: C.paper, padding: '0 70px 0 80px' }, left, envelope) as any,
    { width: 1200, height: 630, fonts: fonts as any }
  );
}

export const giftOgImageHandler = apiRoute({
  GET: async (req, res) => {
    // Rendering a PNG costs ~1 s of CPU; the CDN caches real gifts, so this only bites on floods.
    await rateLimit({ key: `gift-og:${clientIp(req)}`, limit: 60, windowSeconds: 600, local: true });
    const gift = await lookup(req);
    const image = await renderGiftOgImage(
      gift ? { senderName: gift.senderDisplayName, recipientName: gift.recipientName, city: gift.senderCity, createdAt: gift.createdAt } : null
    );
    const png = Buffer.from(await image.arrayBuffer());
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400, immutable');
    res.setHeader('X-Robots-Tag', 'noindex');
    return res.status(200).send(png);
  },
});
