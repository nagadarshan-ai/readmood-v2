/**
 * Taste profile: what a reader's own books and answers say about what they
 * like, as one pure value used to order search results and to explain them.
 *
 * It comes from finished, rated and abandoned books and from the "Fits my mood" /
 * "Not my mood" answers. How reading changed their mood is scored separately, on
 * the server (moodMemory/boost.ts), and arrives as the order of the results.
 */
import { isSameBook, isSameWriter } from './bookMatch.ts';
import { Genre, pageBucketFor, primaryGenreFor } from './moodMemory/attributes.ts';
import { describeAttribute } from './moodMemory/insights.ts';

export interface TasteBook {
  id: string;
  title: string;
  authors: string[];
  language?: string;
  categories?: string[];
  fiction?: boolean;
  pages?: number;
  pagesEstimated?: boolean;
}

export interface TasteInput {
  shelf: { shelf: string; rating?: number; book?: TasteBook }[];
  /** `book` when its details are still on this device; otherwise the title and author are all we know. */
  feedback: { bookId: string; bookTitle: string; bookAuthor?: string; fits: boolean; book?: TasteBook }[];
}

export interface TasteProfile {
  /** Finished books the reader didn't dislike, in the order given. */
  enjoyed: TasteBook[];
  /** Every finished book, liked or not. */
  finished: TasteBook[];
  /** Books answered "Fits my mood". */
  fits: TasteBook[];
  /** Feature → liking, from -1 (avoid) to 1 (loves). */
  liking: Map<string, number>;
}

/** Genres our catalogues give almost any book, so they say little about taste. */
const VAGUE_GENRES = new Set<Genre>(['Literary Fiction', 'General Nonfiction']);

/** How much each kind of feature says about whether a book will please. */
const WEIGHTS = { genre: 0.8, length: 0.3, kind: 0.3, language: 0.3 };
const AUTHOR_WEIGHT = 1;

function genreOf(book: TasteBook): Genre | null {
  const genre = primaryGenreFor(book);
  return VAGUE_GENRES.has(genre) ? null : genre;
}

function features(book: TasteBook): [string, number][] {
  const genre = genreOf(book);
  const list: [string, number][] = [];
  if (genre) list.push([`genre:${genre}`, WEIGHTS.genre]);
  if (book.language) list.push([`language:${book.language}`, WEIGHTS.language]);
  if (typeof book.fiction === 'boolean') list.push([`kind:${book.fiction}`, WEIGHTS.kind]);
  if (book.pages && !book.pagesEstimated) list.push([`length:${pageBucketFor(book.pages)}`, WEIGHTS.length]);
  return list;
}

const named = (b: TasteBook) => ({ titles: [b.title], authors: b.authors });
export const sameBook = (a: TasteBook, b: TasteBook) => a.id === b.id || isSameBook(named(a), named(b));

/** What finishing, or giving up on, a book says about it. */
function shelfSignal(shelf: string, rating?: number): number {
  if (shelf === 'did_not_finish') return -0.4;
  if (shelf !== 'finished') return 0;
  if (!rating) return 0.6;
  return rating >= 4 ? 1 : rating >= 3 ? 0.3 : -0.8;
}

export function buildTasteProfile({ shelf, feedback }: TasteInput): TasteProfile {
  const totals = new Map<string, { sum: number; n: number }>();
  const add = (feature: string, signal: number) => {
    const t = totals.get(feature) ?? { sum: 0, n: 0 };
    totals.set(feature, { sum: t.sum + signal, n: t.n + 1 });
  };
  const learn = (book: TasteBook, signal: number) => {
    features(book).forEach(([feature]) => add(feature, signal));
    book.authors.forEach((author) => add(`author:${author}`, signal));
  };

  const finished: TasteBook[] = [];
  const enjoyed: TasteBook[] = [];
  const disliked = new Set(feedback.filter((f) => !f.fits).map((f) => f.bookId));
  for (const { shelf: name, rating, book } of shelf) {
    const signal = shelfSignal(name, rating);
    if (!book || signal === 0) continue;
    learn(book, signal);
    if (name === 'finished') finished.push(book);
    if (name === 'finished' && signal > 0 && !disliked.has(book.id)) enjoyed.push(book);
  }

  const fits: TasteBook[] = [];
  for (const f of feedback) {
    const book = f.book ?? { id: f.bookId, title: f.bookTitle, authors: f.bookAuthor ? [f.bookAuthor] : [] };
    learn(book, f.fits ? 0.7 : -0.7);
    if (f.fits) fits.push(book);
  }

  // Shrunk towards 0, so one book doesn't decide a reader's taste.
  const liking = new Map([...totals].map(([feature, { sum, n }]) => [feature, sum / (n + 2)]));
  return { enjoyed, finished, fits, liking };
}

/** How well a book suits the reader's taste, from -1 to 1. */
export function tasteFit(book: TasteBook, { liking }: TasteProfile): number {
  let total = features(book).reduce((sum, [feature, weight]) => sum + weight * (liking.get(feature) ?? 0), 0);
  for (const [feature, value] of liking) {
    if (feature.startsWith('author:') && book.authors.some((a) => isSameWriter(a, feature.slice(7)))) total += AUTHOR_WEIGHT * value;
  }
  return Math.max(-1, Math.min(1, total));
}

/** One true sentence about the reader's own history with this kind of book, or none. */
export function aboutYou(book: TasteBook, { enjoyed, finished, fits }: TasteProfile): string | undefined {
  if (finished.some((b) => sameBook(b, book))) return undefined;
  const byWriter = (list: TasteBook[]) =>
    list.find((b) => !sameBook(b, book) && b.authors.some((a) => a !== 'Unknown Author' && book.authors.some((x) => isSameWriter(a, x))));

  const read = byWriter(enjoyed);
  if (read) return `You finished ${read.title}, by the same author.`;
  const liked = byWriter(fits);
  if (liked) return `You said ${liked.title} fits your mood. This is by the same author.`;

  const genre = genreOf(book);
  const alike = genre ? enjoyed.filter((b) => genreOf(b) === genre).length : 0;
  if (genre && alike >= 2) return `You’ve finished ${alike} books in this genre: ${describeAttribute('genre', genre).subject}.`;
  return undefined;
}

/**
 * Whether to show a book the moment it is found, before the rest of the list can
 * be ordered. One the reader has finished, or seems not to like, waits for that.
 */
export function canShowEarly(book: TasteBook, profile: TasteProfile): boolean {
  return !profile.finished.some((b) => sameBook(b, book)) && tasteFit(book, profile) >= 0;
}

/** The whole list, with the books already on the page left where they are. */
export function keepInPlace<T extends { book: TasteBook }>(onPage: T[], all: T[]): T[] {
  return [
    ...onPage.map((rec) => all.find((r) => r.book.id === rec.book.id) ?? rec),
    ...all.filter((rec) => !onPage.some((r) => sameBook(r.book, rec.book))),
  ];
}

export interface RankableRec {
  book: TasteBook;
  matchLabel?: string;
  /** True when Prism measured the fit, so `matchLabel` reflects it. */
  fitChecked?: boolean;
  aboutYou?: string;
}

const TASTE_WEIGHT = 0.5;
const LABEL_BONUS: Record<string, number> = { 'Strong match': 0.1, 'Worth a look': -0.1 };
const SAME_AUTHOR_PENALTY = 0.15;
const SAME_GENRE_PENALTY = 0.05;

/**
 * Orders books by one score: how well they fit the mood (the order they came in,
 * which already includes Mood Memory, and Prism's label), how well they fit the
 * reader's taste, and some variety. Books already finished go last. A reader with
 * no history gets the list back as it was, and `personal` is false.
 */
export function rankForReader<T extends RankableRec>(recs: T[], profile: TasteProfile): { recommendations: T[]; personal: boolean } {
  if (profile.liking.size === 0 || recs.length === 0) return { recommendations: recs, personal: false };

  const left = recs.map((rec, i) => ({
    rec: { ...rec, aboutYou: aboutYou(rec.book, profile) },
    genre: genreOf(rec.book),
    score:
      1 -
      (0.5 * i) / recs.length +
      (rec.fitChecked ? (LABEL_BONUS[rec.matchLabel ?? ''] ?? 0) : 0) +
      TASTE_WEIGHT * tasteFit(rec.book, profile) -
      (profile.finished.some((b) => sameBook(b, rec.book)) ? 2 : 0),
  }));

  const ranked: typeof left = [];
  while (left.length) {
    const recent = ranked.slice(-2);
    const now = left.map((c) => {
      const sameAuthor = ranked.some((r) => r.rec.book.authors.some((a) => c.rec.book.authors.some((b) => isSameWriter(a, b))));
      const sameGenre = recent.filter((r) => c.genre && r.genre === c.genre).length;
      return c.score - (sameAuthor ? SAME_AUTHOR_PENALTY : 0) - SAME_GENRE_PENALTY * sameGenre;
    });
    ranked.push(...left.splice(now.indexOf(Math.max(...now)), 1));
  }
  return { recommendations: ranked.map((r) => r.rec), personal: true };
}
