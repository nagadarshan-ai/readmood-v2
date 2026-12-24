import { Book } from '../api/types';

export interface BookLink {
  url: string;
  source: 'Open Library' | 'Google Books';
  /** Accessible name / tooltip that names the actual destination. */
  label: string;
}

const OPEN_LIBRARY_WORK = /^\/(works\/OL\d+W|books\/OL\d+M)(\/[^?#]*)?$/;

function parse(url?: string): URL | null {
  if (!url || typeof url !== 'string') return null;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed : null;
  } catch {
    return null;
  }
}

/** Returns a canonical deep link for one specific book, or null for homepages and searches. */
function toDeepLink(url?: string): Omit<BookLink, 'label'> | null {
  const parsed = parse(url);
  if (!parsed) return null;
  const host = parsed.hostname.replace(/^www\./, '');

  if (host === 'openlibrary.org') {
    const match = parsed.pathname.match(OPEN_LIBRARY_WORK);
    return match ? { url: `https://openlibrary.org/${match[1]}`, source: 'Open Library' } : null;
  }

  // books.google.com/books?id=…, books.google.co.in/books?id=…, play.google.com/store/books/details?id=…
  const volumeId = parsed.searchParams.get('id');
  const isGoogleBooks =
    (/^books\.google\.[a-z.]+$/.test(host) && parsed.pathname.startsWith('/books')) ||
    (host === 'play.google.com' && parsed.pathname === '/store/books/details');
  if (isGoogleBooks && volumeId && /^[\w-]{6,}$/.test(volumeId)) {
    return { url: `https://books.google.com/books?id=${encodeURIComponent(volumeId)}`, source: 'Google Books' };
  }
  // books.google.com/books/edition/_/VOLUME_ID
  const edition = host.startsWith('books.google.') && parsed.pathname.match(/^\/books\/edition\/[^/]+\/([\w-]{6,})$/);
  if (edition) {
    return { url: `https://books.google.com/books?id=${edition[1]}`, source: 'Google Books' };
  }
  return null;
}

/** Ids from our own normalisers carry the source key: gb_<volumeId>, ol_<OL…W>. */
function fromId(id: string): Omit<BookLink, 'label'> | null {
  if (id.startsWith('gb_') && /^[\w-]{6,}$/.test(id.slice(3))) {
    return { url: `https://books.google.com/books?id=${id.slice(3)}`, source: 'Google Books' };
  }
  if (/^ol_OL\d+W$/.test(id)) {
    return { url: `https://openlibrary.org/works/${id.slice(3)}`, source: 'Open Library' };
  }
  return null;
}

/**
 * The "Read more" destination for a book: a page about this specific work on
 * Open Library or Google Books. Returns null when we only have a homepage or
 * search URL, in which case the button should be hidden.
 */
export function getBookLink(book: Pick<Book, 'id' | 'title' | 'infoLink' | 'previewUrl'>): BookLink | null {
  const link = toDeepLink(book.infoLink) || toDeepLink(book.previewUrl) || fromId(book.id || '');
  if (!link) return null;
  return { ...link, label: `Read more about “${book.title}” on ${link.source} (opens in a new tab)` };
}
