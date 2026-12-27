/**
 * Sharing a finished book: the words on the card and in the post, the card's colours,
 * and where it is posted. src/share draws the card and opens the sites.
 *
 * ReadMood tracks the books people read. Nobody reads a book on it, so no wording may say so.
 */

/** The reader's own words, added to the ready-made message. */
export const THOUGHTS_MAX = 300;

export interface SharedBook {
  title: string;
  authors: string[];
  coverUrl?: string;
  isbn?: string;
  coverBgColor?: string;
  coverTextColor?: string;
}

export const TITLE_MAX = 120;
export const NAME_MAX = 30;

/** `earlier`: read before the reader joined ReadMood, so not "just" now. */
export const opening = (earlier: boolean, name = '') => `${name.trim() || 'I'} ${earlier ? 'read' : 'just read'}`;

export const SIGNATURE = 'Tracked on ReadMood';

/** The whole post. It has no link: the card names ReadMood too. */
export function shareMessage(title: string, earlier: boolean, thoughts = ''): string {
  return [`${opening(earlier)} ${title.trim()}!`, thoughts.trim(), `${SIGNATURE}.`].filter(Boolean).join('\n\n');
}

export const cardFileName = (title: string) =>
  `readmood-${title.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'book'}.png`;

export const CARD_DESIGNS = [
  { id: 'cover', label: 'Big cover' },
  { id: 'words', label: 'Your words' },
  { id: 'pocket', label: 'Library pocket' },
] as const;
export type CardDesign = (typeof CARD_DESIGNS)[number]['id'];

export const PLATFORMS = ['WhatsApp', 'Instagram', 'LinkedIn', 'X'] as const;
export type Platform = (typeof PLATFORMS)[number];

/** Opens each site's own "new post" screen. The reader still presses Post or Send. */
export function postHref(platform: Exclude<Platform, 'Instagram'>, message: string): string {
  const text = encodeURIComponent(message);
  if (platform === 'WhatsApp') return `https://wa.me/?text=${text}`;
  if (platform === 'X') return `https://x.com/intent/tweet?text=${text}`;
  // Not documented by LinkedIn, whose official address takes a link and no message.
  return `https://www.linkedin.com/feed/?shareActive=true&text=${text}`;
}

// ---------------------------------------------------------------------------
// The card takes its colour from the cover.

export type Rgb = [r: number, g: number, b: number];

/** Null takes the colour from the cover. */
export const CARD_COLORS: { label: string; color: Rgb | null }[] = [
  { label: 'From the cover', color: null },
  { label: 'Forest', color: [47, 107, 79] },
  { label: 'Cobalt', color: [59, 91, 219] },
  { label: 'Mustard', color: [232, 180, 49] },
  { label: 'Rose', color: [240, 170, 190] },
];

export interface CardColors {
  ground: Rgb;
  /** The lower part, a shade darker, that the words sit on. */
  band: Rgb;
  ink: string;
  accent: string;
}

const LIGHT_INK = { ink: '#FFFFFF', accent: '#F7C65B' };
const DARK_INK = { ink: '#1B1A17', accent: '#8E2412' };
/** For a cover with no colour in it. */
const PLAIN: Rgb = [47, 107, 79];

function toHsl([r, g, b]: Rgb): [h: number, s: number, l: number] {
  const [x, y, z] = [r / 255, g / 255, b / 255];
  const max = Math.max(x, y, z);
  const min = Math.min(x, y, z);
  const d = max - min;
  const l = (max + min) / 2;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === x ? ((y - z) / d + 6) % 6 : max === y ? (z - x) / d + 2 : (x - y) / d + 4;
  return [h * 60, s, l];
}

function fromHsl(h: number, s: number, l: number): Rgb {
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [channel(0), channel(8), channel(4)];
}

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((c) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const darker = (c: Rgb) => c.map((v) => Math.round(v * 0.87)) as Rgb;

/** The cover's own hue, made calm, then moved away from the ink until the words read well. */
export function cardColors(cover: Rgb): CardColors {
  const [h, s, l] = toHsl(cover);
  const light = l > 0.55;
  const { ink, accent } = light ? DARK_INK : LIGHT_INK;
  const calm = Math.min(s, light ? 0.6 : 0.5);
  let level = light ? Math.max(l, 0.66) : Math.min(Math.max(l, 0.24), 0.42);
  let ground = fromHsl(h, calm, level);
  while (contrast(darker(ground), hexColor(ink)) < 6.5 || contrast(darker(ground), hexColor(accent)) < 3.5) {
    level += light ? 0.01 : -0.01;
    ground = fromHsl(h, calm, level);
  }
  return { ground, band: darker(ground), ink, accent };
}

/** The colour that stands out most on a cover, from its RGBA pixels. */
export function mainColor(pixels: ArrayLike<number>): Rgb {
  const groups = new Map<number, { weight: number; sum: Rgb }>();
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    const rgb: Rgb = [pixels[i], pixels[i + 1], pixels[i + 2]];
    const [h, s, l] = toHsl(rgb);
    // Black, white and grey say little about a cover.
    if (l < 0.12 || l > 0.93 || s < 0.15) continue;
    const key = Math.floor(h / 30) * 2 + (l > 0.55 ? 1 : 0);
    const group = groups.get(key) ?? { weight: 0, sum: [0, 0, 0] as Rgb };
    const weight = s * (1 - Math.abs(2 * l - 1));
    group.weight += weight;
    rgb.forEach((c, n) => (group.sum[n] += c * weight));
    groups.set(key, group);
  }
  const best = [...groups.values()].sort((a, b) => b.weight - a.weight)[0];
  // A few stray coloured pixels don't make a colour.
  if (!best || best.weight < pixels.length / 4 / 100) return PLAIN;
  return best.sum.map((c) => Math.round(c / best.weight)) as Rgb;
}

export function hexColor(hex?: string): Rgb {
  const [, r, g, b] = hex?.match(/^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i) ?? [];
  return r ? [parseInt(r, 16), parseInt(g, 16), parseInt(b, 16)] : PLAIN;
}

// ---------------------------------------------------------------------------
// Covers. Google Books doesn't let a page draw its pictures into a new one, so the
// card gets them through GET /api/cover, which takes only these ids, never an address.

export const COVER_IDS = {
  /** Google Books volume id. */
  gb: /^[\w-]{6,40}$/,
  /** Open Library cover number. */
  ol: /^\d{1,12}$/,
  isbn: /^(\d{9}[\dX]|\d{13})$/,
} as const;

/** The /api/cover address for a book, or null when it has no cover we know how to fetch. */
export function coverPath(book: Pick<SharedBook, 'coverUrl' | 'isbn'>): string | null {
  const path = (key: keyof typeof COVER_IDS, id: string | null | undefined) =>
    id && COVER_IDS[key].test(id) ? `/api/cover?${key}=${id}` : null;
  let found: string | null = null;
  try {
    const url = new URL(book.coverUrl || '');
    if (/^books\.google\.(com?\.[a-z]{2}|[a-z]{2,3})$/.test(url.hostname)) found = path('gb', url.searchParams.get('id'));
    if (url.hostname === 'covers.openlibrary.org') {
      const [, kind, id] = url.pathname.match(/^\/b\/(id|isbn)\/([^/]+?)(?:-[SML])?\.jpg$/) ?? [];
      found = path(kind === 'isbn' ? 'isbn' : 'ol', id);
    }
  } catch {
    // No cover address, or not a real one: try the ISBN.
  }
  return found ?? path('isbn', book.isbn?.replace(/[\s-]/g, '').toUpperCase());
}
