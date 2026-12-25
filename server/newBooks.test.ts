import { describe, expect, it } from 'vitest';
import { getLanguage, LanguageName } from '../shared/languages.ts';
import { NEW_BOOKS, SHELVES } from './newBooks.data.ts';

describe('newBooks.data.ts', () => {
  it.each(Object.keys(NEW_BOOKS) as LanguageName[])('%s: every book is a complete Open Library entry in that language, listed once', (name) => {
    const books = NEW_BOOKS[name]!;
    for (const book of books) {
      expect(book.key).toMatch(/^\/works\/OL\d+W$/);
      expect(book.title && book.author_name.length > 0, book.key).toBeTruthy();
      expect(book.title, book.key).not.toMatch(/[¿{}\ufffd]/);
      expect(book.language, book.key).toContain(getLanguage(name)!.sourceCodes[0]);
      expect(book.first_publish_year, book.key).toBeGreaterThanOrEqual(2023);
    }
    expect(new Set(books.map((b) => b.key)).size).toBe(books.length);
  });

  it('keeps a full shelf for Hindi and Kannada', () => {
    expect(SHELVES.Hindi).toHaveLength(60);
    expect(SHELVES.Kannada).toHaveLength(60);
  });
});
