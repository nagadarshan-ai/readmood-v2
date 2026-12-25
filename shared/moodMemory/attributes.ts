/**
 * Book attributes snapshotted onto each reading session at write time, so
 * insights never need to join against the catalogue (books can vanish from
 * local caches, Google Books ids change, etc.).
 *
 * The allowed values here are mirrored in firestore.rules (isSessionAttrs).
 */
import { LANGUAGE_NAMES, LanguageName } from '../languages.ts';

export type SessionLanguage = LanguageName | 'Other';
export const SESSION_LANGUAGES: readonly SessionLanguage[] = [...LANGUAGE_NAMES, 'Other'];

/** <200 pages, 200–400 pages, >400 pages. */
export const PAGE_BUCKETS = ['short', 'medium', 'long'] as const;
export type PageBucket = (typeof PAGE_BUCKETS)[number];

export const GENRES = [
  'Self-help',
  'Poetry',
  'Mythology',
  'Romance',
  'Mystery & Thriller',
  'Fantasy & Sci-fi',
  'Humour',
  'Memoir & Biography',
  'History',
  'Philosophy',
  'Spirituality',
  'Science & Nature',
  'Classics',
  'Literary Fiction',
  'General Nonfiction',
] as const;
export type Genre = (typeof GENRES)[number];

export interface SessionAttrs {
  language: SessionLanguage;
  fiction: boolean;
  pageBucket: PageBucket;
  genre: Genre;
}

export interface BookLike {
  language?: string;
  fiction?: boolean;
  pages?: number;
  categories?: string[];
}

export function pageBucketFor(pages: number | undefined): PageBucket {
  const p = Number(pages) || 0;
  if (p > 0 && p < 200) return 'short';
  if (p > 400) return 'long';
  return 'medium';
}

/** Ordered: the first rule that matches a category wins, so specific genres beat broad ones. */
const GENRE_RULES: [RegExp, Genre][] = [
  [/self[- ]?help|personal growth|motivation|productivity|habits/i, 'Self-help'],
  [/poetry|poems|verse/i, 'Poetry'],
  [/myth|epic retelling|purana|ramayana|mahabharata/i, 'Mythology'],
  [/romance|love stor/i, 'Romance'],
  [/mystery|thriller|crime|detective|suspense/i, 'Mystery & Thriller'],
  [/fantasy|science fiction|sci-?fi|speculative/i, 'Fantasy & Sci-fi'],
  [/humou?r|satire|comedy|comic/i, 'Humour'],
  [/memoir|biograph|autobiograph/i, 'Memoir & Biography'],
  [/histor/i, 'History'],
  [/philosoph|essays/i, 'Philosophy'],
  [/spiritual|religio|mystic/i, 'Spirituality'],
  [/science|nature/i, 'Science & Nature'],
  [/classic/i, 'Classics'],
  [/fiction|novel|literature|drama|realism/i, 'Literary Fiction'],
];

/** Primary genre: scan the book's categories in order and return the first recognised genre. */
export function primaryGenreFor(book: BookLike): Genre {
  for (const raw of book.categories || []) {
    const category = String(raw || '');
    for (const [re, genre] of GENRE_RULES) {
      if (re.test(category)) return genre;
    }
  }
  return book.fiction === false ? 'General Nonfiction' : 'Literary Fiction';
}

export function languageFor(language: string | undefined): SessionLanguage {
  return (SESSION_LANGUAGES as readonly string[]).includes(language || '') ? (language as SessionLanguage) : 'Other';
}

export function snapshotBookAttrs(book: BookLike): SessionAttrs {
  return {
    language: languageFor(book.language),
    fiction: book.fiction !== false,
    pageBucket: pageBucketFor(book.pages),
    genre: primaryGenreFor(book),
  };
}

export function isSessionAttrs(value: unknown): value is SessionAttrs {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    (SESSION_LANGUAGES as readonly unknown[]).includes(v.language) &&
    typeof v.fiction === 'boolean' &&
    (PAGE_BUCKETS as readonly unknown[]).includes(v.pageBucket) &&
    (GENRES as readonly unknown[]).includes(v.genre)
  );
}
