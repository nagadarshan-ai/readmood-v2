import type { Book, BookPrice } from './types';
import { normalizeSynopsis } from '../../shared/text.ts';

/**
 * The app's own book catalogue. Empty for now: the original books were removed
 * and a new dataset is on its way. Add its books here and Discover, gifts and
 * the Library's "Pick from Catalog" list all use them. Prices entered here count
 * as estimates (see toCatalogPrice).
 */
const CATALOG_SOURCE: Book[] = [];

const STORE_SEARCH: Record<string, (q: string) => string> = {
  'Amazon.in': (q) => `https://www.amazon.in/s?k=${q}&i=stripbooks`,
  Kindle: (q) => `https://www.amazon.in/s?k=${q}&i=digital-text`,
  Flipkart: (q) => `https://www.flipkart.com/search?q=${q}`,
  Audible: (q) => `https://www.audible.in/search?keywords=${q}`,
  'Google Play Books': (q) => `https://play.google.com/store/search?q=${q}&c=books`,
  'Open Library': (q) => `https://openlibrary.org/search?q=${q}`,
};

function toCatalogPrice(price: BookPrice, book: Book): BookPrice {
  const query = encodeURIComponent(`${book.title} ${book.authors[0] || ''}`.trim());
  const search = STORE_SEARCH[price.platform];
  return {
    ...price,
    url: search ? search(query) : price.url,
    lastChecked: '',
    isEstimate: price.price !== null,
  };
}

export const CATALOG_BOOKS: Book[] = CATALOG_SOURCE.map((book) => ({
  ...book,
  summary: normalizeSynopsis(book.summary),
  prices: book.prices.map((p) => toCatalogPrice(p, book)),
}));
