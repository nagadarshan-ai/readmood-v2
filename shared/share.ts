/**
 * Share cards: a picture and a ready message that readers post from their own account.
 * What each card says lives here; src/share draws it.
 */
import { getMood, type MoodId } from './moodMemory/moods.ts';

/** Printed on every card and added to every message. */
export const SITE_HOST = 'readmood-v2.vercel.app';
const SITE_URL = `https://${SITE_HOST}`;

export const SHARE_MESSAGE_MAX = 500;

export interface ShareBook {
  title: string;
  authors: string[];
  coverUrl?: string;
  isbn?: string;
  coverBgColor?: string;
  coverTextColor?: string;
}

export type ShareCard =
  /** `mood` is null when the search named no mood: the card then never mentions one. */
  | { kind: 'mood'; book: ShareBook; mood: MoodId | null; reason?: string; about?: string }
  /** `pages` and `minutes` are null when they aren't known. */
  | { kind: 'finished'; book: ShareBook; pages: number | null; minutes: number | null }
  | { kind: 'change'; book: ShareBook; before: MoodId; after: MoodId };

/** True when the reader's mood got better, the only time a mood change card is offered. */
export function feltBetter(before: MoodId | null | undefined, after: MoodId | null | undefined): boolean {
  return Boolean(before && after) && getMood(after!).valence > getMood(before!).valence;
}

/** The switch that leaves something personal off the card, or null when there is nothing to hide. */
export function hideLabel(card: ShareCard): string | null {
  if (card.kind === 'mood') return card.mood ? 'Hide my mood' : null;
  if (card.kind === 'finished') return card.minutes ? 'Hide my reading time' : null;
  return 'Hide how I felt before';
}

export function readingTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h} hr` : '', m || !h ? `${m} min` : ''].filter(Boolean).join(' ');
}

export const pagesLabel = (pages: number) => (pages === 1 ? 'page' : 'pages');

const feeling = (mood: MoodId) => getMood(mood).label.toLowerCase();

function sentence(card: ShareCard, hide: boolean): string {
  const { title } = card.book;
  if (card.kind === 'mood') {
    return card.mood && !hide
      ? `I felt ${feeling(card.mood)}, and ReadMood gave me ${title}. What do you read when you feel this way?`
      : `ReadMood gave me ${title} as my next read. What should I read after it?`;
  }
  if (card.kind === 'finished') {
    const pages = card.pages ? `${card.pages} ${pagesLabel(card.pages)}` : '';
    const time = card.minutes && !hide ? readingTime(card.minutes) : '';
    const facts = pages && time ? ` ${pages} in ${time}.` : pages || time ? ` ${pages || time} of reading.` : '';
    return `I finished ${title}!${facts} What should I read next?`;
  }
  return hide
    ? `I feel ${feeling(card.after)} after reading ${title}. Which book does that for you?`
    : `I felt ${feeling(card.before)}. After reading ${title}, I feel ${feeling(card.after)}. Which book does that for you?`;
}

export function shareMessage(card: ShareCard, hide: boolean): string {
  return `${sentence(card, hide)} #ReadMood\n${SITE_URL}`;
}

export const xPostHref = (message: string) => `https://x.com/intent/tweet?text=${encodeURIComponent(message.trim())}`;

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
export function coverPath(book: Pick<ShareBook, 'coverUrl' | 'isbn'>): string | null {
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
