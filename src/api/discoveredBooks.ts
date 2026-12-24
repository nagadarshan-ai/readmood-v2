import { Book } from './types';
import { readCache, writeCache } from './readerCache';

/**
 * Book details seen in Discover, kept so a book can be opened again offline.
 * A per-account cache (readmood:<uid>:discoveredBooks), not account data.
 */
export function getDiscoveredBooks(): Book[] {
  const list = readCache<unknown>('discoveredBooks', []);
  return Array.isArray(list) ? (list as Book[]) : [];
}

export function saveDiscoveredBooks(books: Book[]): void {
  if (!books || books.length === 0) return;
  const map = new Map<string, Book>();
  getDiscoveredBooks().forEach((b) => {
    if (b && b.id) map.set(b.id, b);
  });
  books.forEach((b) => {
    if (b && b.id) map.set(b.id, b);
  });
  if (!writeCache('discoveredBooks', Array.from(map.values()).slice(-500))) {
    console.warn('Could not save discovered books (storage full or unavailable).');
  }
}

export function saveDiscoveredBook(book: Book): void {
  if (book && book.id) {
    saveDiscoveredBooks([book]);
  }
}
