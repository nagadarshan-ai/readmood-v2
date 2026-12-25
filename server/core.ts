/**
 * Recommendation + quote logic shared by the Vercel serverless functions in /api
 * and the local Express dev server (server.ts). No Express or Vite imports here.
 */
import { normalizeSynopsis, toOverview } from '../shared/text.ts';
import { buildToneReason } from '../shared/moodProfile.ts';
import { fetchWithTimeout } from './net.ts';
import { HttpError } from './http.ts';
import { askSarvam, CHAT_TIMEOUT_MS, isSarvamAvailable, isSarvamConfigured, translateWithSarvam } from './sarvam.ts';
import { isSameBook } from './bookMatch.ts';
import { isNewRelease } from '../shared/newRelease.ts';
import { getLanguage, Language, languageAskedFor, languageFromCode, LanguageName } from '../shared/languages.ts';
import { classifySituation, COMFORT_THEMES_TO_AVOID, isDarkForComfort } from '../shared/gifts/safety.ts';
import { NEW_BOOKS, SHELVES } from './newBooks.data.ts';
import { CATALOG_BOOKS } from '../src/api/catalog.ts';
import {
  DEFAULT_FILTERS,
  DiscoverFilters,
  describeFiltersForPrompt,
  filtersKey,
  matchesFilters,
} from '../shared/filters.ts';

// In-memory cache for API search queries and pipeline responses (30-minute TTL)
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const pipelineCache = new Map<string, { data: any; timestamp: number }>();

export function isGoogleBooksKeyConfigured(): boolean {
  return Boolean(process.env.GOOGLE_BOOKS_API_KEY);
}

/**
 * Google Books URL with the optional API key appended. Without a key, requests
 * share an anonymous per-IP quota, which serverless IPs exhaust quickly.
 */
export function googleBooksUrl(pathAndQuery: string): string {
  const key = process.env.GOOGLE_BOOKS_API_KEY;
  const base = `https://www.googleapis.com/books/v1/${pathAndQuery}`;
  return key ? `${base}&key=${encodeURIComponent(key)}` : base;
}

// Deterministic cover colors
const PALETTES = [
  { bg: '#23372B', text: '#F6F1E7', accent: '#E8B431' },
  { bg: '#8C3D29', text: '#FAF5EE', accent: '#F4A261' },
  { bg: '#1E2F40', text: '#F0F4F8', accent: '#64B5F6' },
  { bg: '#3D2F45', text: '#F8F4FA', accent: '#E58AA6' },
  { bg: '#2C3E35', text: '#EDF5F0', accent: '#A3B18A' },
  { bg: '#6B4226', text: '#FFF8F0', accent: '#DDB892' },
  { bg: '#1D3557', text: '#F1FAEE', accent: '#E63946' },
];

function getPalette(seed: string) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = seed.charCodeAt(i) + ((hash << 5) - hash);
  }
  return PALETTES[Math.abs(hash) % PALETTES.length];
}

// Normalize title + author for robust candidate deduplication

/**
 * Store links for a book. We have no live price feed, so prices are null and the
 * UI shows "Check price" instead of inventing numbers. Each link is a title+author
 * search on that store.
 */
function generatePlatformPrices(title: string, author: string, googleBooksLink?: string): any[] {
  const q = encodeURIComponent(`${title} ${author || ''}`.trim());
  const store = (platform: string, format: string, url: string) => ({
    platform,
    format,
    price: null,
    currency: '₹',
    lastChecked: '',
    url,
  });
  return [
    store('Kindle', 'eBook', `https://www.amazon.in/s?k=${q}&i=digital-text`),
    store('Google Play Books', 'eBook', googleBooksLink || `https://play.google.com/store/search?q=${q}&c=books`),
    store('Audible', 'Audiobook', `https://www.audible.in/search?keywords=${q}`),
    store('Flipkart', 'Print', `https://www.flipkart.com/search?q=${q}`),
    store('Amazon.in', 'Print', `https://www.amazon.in/s?k=${q}&i=stripbooks`),
    store('Open Library', 'eBook', `https://openlibrary.org/search?q=${q}`),
  ];
}

const NONFICTION_HINTS = /\b(nonfiction|non-fiction|biography|autobiography|memoir|history|science|self-help|psychology|philosophy|business|essays?|travel|religion|health|true crime|politics|economics|education)\b/i;

function looksLikeFiction(categories: string[], title: string): boolean {
  const text = `${categories.join(' ')} ${title}`;
  if (/\bfiction\b/i.test(text) && !/non-?fiction/i.test(text)) return true;
  return !NONFICTION_HINTS.test(text);
}

/** Canonical Google Books page for one volume (never a search URL). */
export function googleBooksVolumeUrl(volumeId: string): string {
  return `https://books.google.com/books?id=${encodeURIComponent(volumeId)}`;
}

// Normalize Google Books volume
export function normalizeGoogleBooksVolume(item: any): any | null {
  if (!item || !item.id) return null;
  const info = item.volumeInfo || {};
  const title = (info.title || '').trim();
  if (!title) return null;

  const authors: string[] = Array.isArray(info.authors) && info.authors.length > 0
    ? info.authors
    : ['Unknown Author'];

  const description = normalizeSynopsis(info.description);

  // Cover URL
  let coverUrl: string | undefined = info.imageLinks?.thumbnail || info.imageLinks?.smallThumbnail;
  if (coverUrl) {
    if (coverUrl.startsWith('http://')) {
      coverUrl = 'https://' + coverUrl.slice(7);
    }
    coverUrl = coverUrl.replace(/&edge=curl/gi, '');
  }

  const categories: string[] = Array.isArray(info.categories) && info.categories.length > 0
    ? info.categories
    : ['Literature & Fiction'];

  const rating = typeof info.averageRating === 'number' ? info.averageRating : undefined;
  const ratingsCount = typeof info.ratingsCount === 'number' ? info.ratingsCount : undefined;
  const palette = getPalette(title + item.id);
  const infoLink = googleBooksVolumeUrl(item.id);

  return {
    id: `gb_${item.id}`,
    title,
    authors,
    language: languageFromCode(info.language || 'en'),
    availableLanguages: [languageFromCode(info.language || 'en')],
    categories,
    fiction: looksLikeFiction(categories, title),
    pages: typeof info.pageCount === 'number' && info.pageCount > 0 ? info.pageCount : 280,
    pagesEstimated: !(typeof info.pageCount === 'number' && info.pageCount > 0),
    isbn: '',
    summary: description,
    themes: categories.slice(0, 3),
    prices: generatePlatformPrices(title, authors[0], infoLink),
    previewUrl: infoLink,
    infoLink,
    mood: 'reflective',
    coverBgColor: palette.bg,
    coverTextColor: palette.text,
    coverAccentColor: palette.accent,
    coverUrl,
    rating,
    ratingsCount,
    source: 'google_books',
  };
}

/**
 * Normalize an Open Library search item. With `language`, the entry is shown as
 * its edition in that language (title and cover), when Open Library sent one.
 */
function normalizeOpenLibraryDoc(doc: any, language?: Language): any | null {
  if (!doc || !doc.title) return null;
  const edition = language ? editionIn(doc, language) : undefined;
  const title = String(edition?.title || doc.title).trim();
  const languages = [...new Set((Array.isArray(doc.language) ? doc.language : ['eng']).map((code: unknown) => languageFromCode(String(code))))];
  const authors: string[] = Array.isArray(doc.author_name) && doc.author_name.length > 0
    ? doc.author_name
    : ['Unknown Author'];

  // Cover from cover_i
  let coverUrl: string | undefined = undefined;
  const coverId = edition?.cover_i || doc.cover_i;
  if (coverId) {
    coverUrl = `https://covers.openlibrary.org/b/id/${coverId}-M.jpg`;
  }

  // Summary / Description
  let description = '';
  if (doc.first_sentence) {
    description = Array.isArray(doc.first_sentence)
      ? doc.first_sentence[0]
      : typeof doc.first_sentence === 'object'
      ? doc.first_sentence.value
      : doc.first_sentence;
  }
  if (!description && doc.description) {
    description = typeof doc.description === 'string' ? doc.description : doc.description?.value || '';
  }
  if (!description && Array.isArray(doc.subject) && doc.subject.length > 0) {
    description = `${title} by ${authors.join(', ')}. A compelling work exploring ${doc.subject.slice(0, 4).join(', ')}.`;
  }
  if (!description) {
    description = `${title} by ${authors.join(', ')}${doc.first_publish_year ? `, first published in ${doc.first_publish_year}` : ''}.`;
  }
  description = normalizeSynopsis(description);

  // Only a real work key ("/works/OL123W") gives a deep link; otherwise no link.
  const workKey = typeof doc.key === 'string' && /^\/works\/OL\d+W$/.test(doc.key) ? doc.key : '';
  const keyId = workKey ? workKey.replace('/works/', '') : Math.random().toString(36).slice(2, 9);
  // "Serie:Cerulean_Chronicles" is a librarian's tag, not a subject.
  const subjects = (Array.isArray(doc.subject) ? doc.subject : []).filter((s: unknown) => typeof s === 'string' && !/^\w+:\S/.test(s));
  const categories = subjects.length > 0 ? subjects.slice(0, 3) : ['Fiction'];
  const rating = typeof doc.ratings_average === 'number' ? Math.round(doc.ratings_average * 10) / 10 : undefined;
  const ratingsCount = typeof doc.ratings_count === 'number' ? doc.ratings_count : undefined;
  const palette = getPalette(title + keyId);
  const infoLink = workKey ? `https://openlibrary.org${workKey}` : '';

  return {
    id: `ol_${keyId}`,
    title,
    authors,
    // The list is alphabetical by code, so a book in English and others can start with any of them.
    language: language && languages.includes(language.name) ? language.name : languages.includes('English') ? 'English' : languages[0],
    availableLanguages: languages,
    categories,
    fiction: looksLikeFiction(categories, title),
    pages: doc.number_of_pages_median || doc.number_of_pages || 300,
    pagesEstimated: !(doc.number_of_pages_median || doc.number_of_pages),
    isbn: '',
    summary: description,
    themes: categories.slice(0, 3),
    prices: generatePlatformPrices(title, authors[0]),
    previewUrl: infoLink,
    infoLink,
    mood: 'reflective',
    coverBgColor: palette.bg,
    coverTextColor: palette.text,
    coverAccentColor: palette.accent,
    coverUrl,
    rating,
    ratingsCount,
    firstPublished: typeof doc.first_publish_year === 'number' ? doc.first_publish_year : undefined,
    source: 'open_library',
  };
}

// ----------------------------------------------------
// MOOD PICKER & CATALOGUE CHECK
// Sarvam 105B picks books for the mood. Only books found in Google Books or
// Open Library are shown, because the model can invent titles.
// ----------------------------------------------------
interface BookPick {
  title: string;
  author: string;
  reason: string;
  /** Latin-letter spellings, for Indian-language books: many catalogues list only those. */
  titleLatin?: string;
  authorLatin?: string;
}

const text = { type: 'string' };
/** JSON Schema for `{ [key]: [{ ...fields }] }`: the root of a structured answer must be an object. */
const listSchema = (key: string, fields: Record<string, object>) => ({
  type: 'object',
  properties: {
    [key]: {
      type: 'array',
      items: { type: 'object', properties: fields, required: Object.keys(fields), additionalProperties: false },
    },
  },
  required: [key],
  additionalProperties: false,
});
const BOOKS_SCHEMA = listSchema('books', { title: text, author: text, reason: text });
const INDIAN_BOOKS_SCHEMA = listSchema('books', { title: text, titleLatin: text, author: text, authorLatin: text, reason: text });
const SHELF_SCHEMA = listSchema('books', { number: { type: 'integer' }, reason: text });
const QUOTES_SCHEMA = listSchema('quotes', {
  quote: text,
  author: text,
  book: text,
  mood: { type: 'string', enum: ['calm', 'reflective', 'energize', 'romantic', 'curious'] },
});

/** Sarvam is set up but didn't answer: a temporary failure, unlike having no books at all. */
const picksUnavailable = () =>
  new HttpError(503, 'Recommendations are unavailable right now. Please try again in a minute.', 'picks_unavailable');

/** Sarvam answered, but no pick could be checked because the book catalogues didn't respond. */
const catalogueUnavailable = () =>
  new HttpError(503, 'We couldn’t check any books right now. Please try again in a minute.', 'catalogue_unavailable');

/** True when nothing can supply a book: no Sarvam key and an empty catalogue. */
export function hasNoBooksYet(): boolean {
  return !isSarvamConfigured() && CATALOG_BOOKS.length === 0;
}

/** What one search needs to know while its books are picked and checked. */
interface Search {
  mood: string;
  avoid: string[];
  shownBookIds: string[];
  filters: DiscoverFilters;
  /** The Indian language asked for, by the filter or in the request; undefined for any other search. */
  language?: Language;
  /** Language 105B writes the reasons in. */
  reasonsIn: string;
  /** Epoch ms by which the answer has to be ready. */
  deadline: number;
}

/** Sarvam's picks for a mood. Throws when Sarvam fails. */
async function askForPicks({ mood, avoid, shownBookIds, filters, language, reasonsIn, deadline }: Search): Promise<BookPick[]> {
  const wanted = language
    ? `Pick up to 12 real, published books that match this exact mood and emotional intent and can be read in ${language.name}.
Prefer books first written in ${language.name}; well-known translations into ${language.name} are fine too.
Only name books you are certain exist. If you know fewer than 12, give fewer. Never invent a title.
For each book give: "title", the ${language.name} edition's title in its own script; "titleLatin", that title in Latin letters; "author", in the same script as the title; "authorLatin", the author in Latin letters; "reason".`
    : `Pick 12 real, published, widely acclaimed books that match this exact mood and emotional intent.
Give the exact book title, the author's name, and the reason.`;

  const prompt = `You are an expert literary curator.
Reader's requested mood: "${mood}"
Excluded topics or genres: ${avoid.join(', ') || 'none'}
Previously shown book titles to avoid repeating: ${shownBookIds.slice(-20).join(', ') || 'none'}
Hard requirements for every book: ${describeFiltersForPrompt(filters) || 'none'}

${wanted}
The reason is one concise sentence in ${reasonsIn} explaining how the book fits this specific mood.
Return ONLY compact JSON: {"books": [{"title": "...", ${language ? '"titleLatin": "...", "author": "...", "authorLatin": "..."' : '"author": "..."'}, "reason": "..."}]}`;

  const answer = await askSarvam(prompt, {
    name: 'book_picks',
    schema: language ? INDIAN_BOOKS_SCHEMA : BOOKS_SCHEMA,
    timeoutMs: chatTimeout(deadline),
    // A small literature can honestly give a short list; anything else is worth asking again.
    isComplete: ({ books }) => Array.isArray(books) && (Boolean(language) || books.length >= 6),
  });
  const books = answer?.books;
  if (Array.isArray(books)) {
    const picks = books
      .map((item: any) => ({
        title: String(item?.title || '').trim(),
        author: String(item?.author || '').trim(),
        reason: String(item?.reason || buildToneReason(undefined, mood)).trim(),
        titleLatin: String(item?.titleLatin || '').trim() || undefined,
        authorLatin: String(item?.authorLatin || '').trim() || undefined,
      }))
      .filter((pick) => pick.title && pick.author);
    if (language || picks.length > 0) return picks.slice(0, 12); // a few good picks beat an error
  }
  throw picksUnavailable();
}

/** Time kept for the book catalogues after Sarvam has answered. */
const CHECK_MS = 9_000;
const GOOGLE_TIMEOUT_MS = 4_000;
/** Open Library often takes 3-7 seconds to list books by language. */
const OPEN_LIBRARY_TIMEOUT_MS = 8_000;
const chatTimeout = (deadline: number, keepMs = CHECK_MS) =>
  Math.min(CHAT_TIMEOUT_MS, Math.max(1_000, deadline - Date.now() - keepMs));

/** JSON from a book catalogue. Throws when it doesn't answer, unlike an answer with no books in it. */
async function catalogueJson(url: string, timeoutMs: number, deadline: number): Promise<any> {
  const get = () => {
    const ms = Math.min(timeoutMs, deadline - Date.now());
    if (ms <= 0) throw new Error('Out of time');
    return fetchWithTimeout(url, ms);
  };
  // Open Library drops a connection now and then: try once more, but not after a timeout.
  const res = await get().catch((err) => {
    if (err?.name === 'AbortError') throw err;
    return get();
  });
  if (!res.ok) throw new Error(`Catalogue answered ${res.status}`);
  return res.json();
}

const openLibraryDocs = async (params: string, deadline: number): Promise<any[]> => {
  const docs = (await catalogueJson(`https://openlibrary.org/search.json?${params}`, OPEN_LIBRARY_TIMEOUT_MS, deadline))?.docs;
  return Array.isArray(docs) ? docs : [];
};

const NOT_THE_BOOK = ['summary', 'study guide', 'workbook', 'sparknotes', 'cliffsnotes', 'analysis of', 'box set'];

const asNamedBook = (pick: BookPick) => ({
  titles: [pick.title, pick.titleLatin].filter((t): t is string => Boolean(t)),
  authors: [pick.author, pick.authorLatin].filter((a): a is string => Boolean(a)),
});

async function findInGoogleBooks(pick: BookPick, { filters, language, deadline }: Search): Promise<any | null> {
  const enc = (s: string) => encodeURIComponent(s.trim());
  // Google knows only the two-letter codes; for other languages matchesFilters() decides.
  const restrict = language?.code.length === 2 ? `&langRestrict=${language.code}` : '';
  const queries = language
    ? [`${enc(pick.title)}+${enc(pick.author)}`, ...(pick.titleLatin ? [`${enc(pick.titleLatin)}+${enc(pick.authorLatin || pick.author)}`] : [])]
    : [`intitle:${enc(pick.title)}+inauthor:${enc(pick.author)}`];
  const answers = await Promise.all(
    queries.map((q) => catalogueJson(googleBooksUrl(`volumes?q=${q}&printType=books&maxResults=5${restrict}`), GOOGLE_TIMEOUT_MS, deadline))
  );
  for (const item of answers.flatMap((a) => (Array.isArray(a?.items) ? a.items : []))) {
    const book = normalizeGoogleBooksVolume(item);
    if (!book || !isSameBook(asNamedBook(pick), { titles: [book.title], authors: book.authors })) continue;
    if (NOT_THE_BOOK.some((t) => book.title.toLowerCase().includes(t))) continue;
    if (book.rating && book.rating < 3.5) continue;
    if (matchesFilters(book, filters)) return book;
  }
  return null;
}

const OPEN_LIBRARY_FIELDS =
  'key,title,author_name,cover_i,ratings_average,ratings_count,first_sentence,subject,first_publish_year,language,number_of_pages_median';
const EDITION_FIELDS = 'editions,editions.key,editions.title,editions.language,editions.cover_i';

/** The edition Open Library matched, if it really is in `language`. */
function editionIn(doc: any, language: Language): any | undefined {
  return doc?.editions?.docs?.find(
    (e: any) => Array.isArray(e?.language) && e.language.some((code: unknown) => languageFromCode(String(code)) === language.name)
  );
}

const inOpenLibrary = (language: Language) => `language:${language.sourceCodes[0]}`;

/** The pick among Open Library's results, preferring an entry with a cover. */
function matchDoc(pick: BookPick, docs: any[], filters: DiscoverFilters, language?: Language): any | null {
  const books = docs
    .filter((doc) => {
      const titles = [doc?.title, language && editionIn(doc, language)?.title].filter((t): t is string => typeof t === 'string');
      const authors = Array.isArray(doc?.author_name) ? doc.author_name.map(String) : [];
      return isSameBook(asNamedBook(pick), { titles, authors });
    })
    .map((doc) => normalizeOpenLibraryDoc(doc, language))
    .filter((book) => book && matchesFilters(book, filters));
  return books.find((book) => book.coverUrl) ?? books[0] ?? null;
}

async function findInOpenLibrary(pick: BookPick, { filters, deadline }: Search): Promise<any | null> {
  const params = `title=${encodeURIComponent(pick.title)}&author=${encodeURIComponent(pick.author)}&limit=5&fields=${OPEN_LIBRARY_FIELDS}`;
  return matchDoc(pick, await openLibraryDocs(params, deadline), filters);
}

/** An everyday Latin spelling as libraries write it, without accents: "Mookajjiya" → "Mukajjiya". */
const libraryLatin = (title: string) =>
  title.toLowerCase().replace(/oo/g, 'u').replace(/ee/g, 'i').replace(/aa/g, 'a').replace(/zh/g, 'l').replace(/w/g, 'v');

/** Everything Open Library lists in a language under any of the picks' titles: one request for all of them. */
async function docsForPicks(picks: BookPick[], language: Language, deadline: number): Promise<any[]> {
  const titles = picks
    .flatMap((pick) => asNamedBook(pick).titles.flatMap((t) => [...new Set([t, libraryLatin(t)])]))
    .map((t) => t.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim())
    .filter(Boolean);
  if (titles.length === 0) return [];
  const query = `${inOpenLibrary(language)} AND (${titles.map((t) => `title:(${t})`).join(' OR ')})`;
  return openLibraryDocs(`q=${encodeURIComponent(query)}&limit=100&fields=${OPEN_LIBRARY_FIELDS},${EDITION_FIELDS}`, deadline);
}

const recommendation = (book: any, matchLabel: string, reason: string) => ({
  book,
  matchLabel,
  reason,
  whyItFits: [reason],
  twoLineOverview: toOverview(book.summary),
});

/** The first catalogue that has the pick, or null when neither does. Throws when that couldn't be settled. */
async function firstMatch(...lookups: (() => Promise<any | null>)[]): Promise<any | null> {
  let failure: unknown;
  for (const lookup of lookups) {
    try {
      const rec = await lookup();
      if (rec) return rec;
    } catch (err) {
      failure = err;
    }
  }
  if (failure) throw failure;
  return null;
}

/** Sarvam's own picks that a catalogue confirms. */
async function checkedPicks(search: Search): Promise<any[]> {
  const picks = await askForPicks(search);
  const { language, filters, deadline } = search;
  const listed = language && docsForPicks(picks, language, deadline);
  listed?.catch(() => {}); // each pick reports it below
  const checks = await Promise.allSettled(
    picks.map((pick) => {
      const inGoogle = async () => {
        const book = await findInGoogleBooks(pick, search);
        return book && recommendation(book, 'Strong match', pick.reason);
      };
      const inOpenLibraryToo = async () => {
        const book = listed ? matchDoc(pick, await listed, filters, language) : await findInOpenLibrary(pick, search);
        return book && recommendation(book, 'Good match', pick.reason);
      };
      // Open Library has far more Indian-language books and answers for all the picks at once.
      return language ? firstMatch(inOpenLibraryToo, inGoogle) : firstMatch(inGoogle, inOpenLibraryToo);
    })
  );
  const found = checks.flatMap((c) => (c.status === 'fulfilled' && c.value ? [c.value] : []));
  if (found.length === 0 && checks.some((c) => c.status === 'rejected')) throw catalogueUnavailable();
  return found;
}

const SHELF_TTL_MS = 6 * 60 * 60_000;
const shelfCache = new Map<string, { books: any[]; timestamp: number }>();

const LITERATURE = 'subject:(fiction OR stories OR novel OR poetry OR drama OR literature)';
const SHELF_SIZE = 60;
/** A language with fewer literature entries than this gets its other books too. */
const SMALL_SHELF = 20;

/**
 * Books Open Library lists in a language, most-read first, with those first
 * written in it (so listed in only a language or two) ahead of world classics.
 */
export async function shelfDocs(language: Language, deadline: number): Promise<any[]> {
  const list = (query: string) =>
    openLibraryDocs(`q=${encodeURIComponent(query)}&sort=readinglog&limit=100&fields=${OPEN_LIBRARY_FIELDS},${EDITION_FIELDS}`, deadline);
  let docs = await list(`${inOpenLibrary(language)} AND ${LITERATURE}`);
  if (docs.length < SMALL_SHELF) docs = [...docs, ...(await list(inOpenLibrary(language)))];

  const byKey = new Map(docs.filter((d) => Array.isArray(d?.author_name) && /^\/works\/OL\d+W$/.test(d?.key)).map((d) => [d.key, d]));
  const isLocal = (d: any) => Array.isArray(d.language) && d.language.length <= 2;
  const all = [...byKey.values()];
  return [...all.filter(isLocal), ...all.filter((d) => !isLocal(d))].slice(0, SHELF_SIZE);
}

/** The shelf kept in newBooks.data.ts, or else looked up, which can take Open Library 8 s. */
async function languageShelf(language: Language, deadline: number): Promise<any[]> {
  const cached = shelfCache.get(language.name);
  if (cached && Date.now() - cached.timestamp < SHELF_TTL_MS) return cached.books;
  const docs = SHELVES[language.name] ?? (await shelfDocs(language, deadline));
  const books = docs.map((d) => normalizeOpenLibraryDoc(d, language));
  shelfCache.set(language.name, { books, timestamp: Date.now() });
  return books;
}

/** Recent books kept in newBooks.data.ts, as they read in `language`. */
const newBooksIn = (language: Language): any[] => (NEW_BOOKS[language.name] ?? []).map((doc) => normalizeOpenLibraryDoc(doc, language));

/** The language's new books, then for an Indian language the ones Open Library readers save most. */
async function shelfFor({ language, deadline }: Search): Promise<any[]> {
  if (!language) return newBooksIn(getLanguage('English')!);
  const fresh = newBooksIn(language);
  try {
    const known = new Set(fresh.map((book) => book.id));
    return [...fresh, ...(await languageShelf(language, deadline)).filter((book) => !known.has(book.id))];
  } catch (err) {
    if (fresh.length === 0) throw err;
    return fresh;
  }
}

/** One line of the list Sarvam chooses from. New books say what they are about: it may never have heard of them. */
function shelfLine(book: any, index: number): string {
  const about = isNewRelease(book) ? `, NEW ${book.firstPublished}` : '';
  const line = `${index + 1}. ${book.title} by ${book.authors.slice(0, 2).join(', ')} (${book.categories.join(', ')}${about})`;
  return isNewRelease(book) ? `${line}: ${book.summary.slice(0, 160)}` : line;
}

/**
 * The other way round: Sarvam chooses for the mood from books a catalogue really
 * lists. This is how it recommends books newer than its own knowledge, and books
 * in languages it knows less well.
 */
async function picksFromShelf(search: Search): Promise<any[]> {
  const shelf = (await shelfFor(search)).filter(
    (book) => matchesFilters(book, search.filters) && !search.shownBookIds.includes(book.id)
  );
  if (shelf.length === 0) return [];

  const prompt = `You are an expert literary curator.
Reader's requested mood: "${search.mood}"
Excluded topics or genres: ${search.avoid.join(', ') || 'none'}

These are real books available in ${search.language?.name ?? 'English'}:
${shelf.map(shelfLine).join('\n')}

Choose up to 8 that suit this mood, best first. Books marked NEW came out recently: include up to 4 of them if they truly suit the mood.
Leave out any book you can't judge from what you know or what is listed; choosing few or none is fine.
For each, give its number and one concise sentence in ${search.reasonsIn} explaining how it fits this mood.
Return ONLY compact JSON: {"books": [{"number": 1, "reason": "..."}]}`;

  const chosen = (await askSarvam(prompt, { name: 'shelf_picks', schema: SHELF_SCHEMA, timeoutMs: chatTimeout(search.deadline, 2_000) }))?.books;
  if (!Array.isArray(chosen)) throw picksUnavailable();
  return chosen.slice(0, 8).flatMap((c: any) => {
    const book = shelf[Number(c?.number) - 1];
    const reason = String(c?.reason || '').trim();
    return book && reason ? [recommendation(book, 'Good match', reason)] : [];
  });
}

/** Takes from each list in turn, so the first books shown include some of both. */
function inTurn<T>(lists: T[][]): T[] {
  const longest = Math.max(0, ...lists.map((l) => l.length));
  return Array.from({ length: longest }, (_, i) => lists.flatMap((l) => l.slice(i, i + 1))).flat();
}

/** Translates English reasons in one request. They stay in English if that fails or time is short. */
async function translateReasons(recs: any[], language: Language, deadline: number): Promise<any[] | null> {
  const timeLeft = deadline - Date.now();
  if (recs.length === 0 || timeLeft < 1_500) return null;
  const lines = recs.map((r) => r.reason.replace(/\s+/g, ' ')).join('\n');
  const translated = (await translateWithSarvam(lines, 'en-IN', language.sarvamCode, Math.min(4_000, timeLeft)))
    ?.split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (translated?.length !== recs.length) return null;
  return recs.map((r, i) => ({ ...r, reason: translated[i], whyItFits: [translated[i]] }));
}

/** The Indian language to find books in: the filter's, or with no filter the one the request asks for. */
function searchLanguage(userRequest: string, filters: DiscoverFilters): LanguageName | undefined {
  if (filters.language === 'any') return languageAskedFor(userRequest);
  return filters.language === 'English' ? undefined : filters.language;
}

/** Under the 25 s the browser waits (src/api/pipeline.ts). */
const ANSWER_MS = 23_500;

export async function pickAndVerify12Books(
  userRequest: string,
  avoid: string[] = [],
  shownBookIds: string[] = [],
  filters: DiscoverFilters = DEFAULT_FILTERS,
  { localReasons = true }: PickOptions = {}
): Promise<any[]> {
  if (!isSarvamConfigured()) return [];
  if (!isSarvamAvailable()) throw picksUnavailable();

  const deadline = Date.now() + ANSWER_MS;
  const name = searchLanguage(userRequest, filters);
  const language = name && getLanguage(name);
  // Reasons follow the reader: the filter's language, or the one they wrote in.
  const writesLocally = /(?!\p{Script=Latin})\p{L}/u.test(userRequest);
  const reasonsLocal = Boolean(language) && localReasons && (filters.language !== 'any' || writesLocally);

  // 105B doesn't read every language, so a mood typed in one of the others goes to it in English.
  let mood = userRequest;
  if (language && !language.chat && writesLocally) {
    mood = (await translateWithSarvam(mood, language.sarvamCode, 'en-IN', 3_000)) ?? mood;
  }
  const search: Search = {
    mood,
    avoid,
    shownBookIds,
    filters: language ? { ...filters, language: language.name } : filters,
    language,
    reasonsIn: reasonsLocal && language?.chat ? `${language.name}, in its own script` : 'English',
    deadline,
  };

  // Either way of finding books can fail on its own; only both failing is an error.
  const lists = await Promise.allSettled([checkedPicks(search), picksFromShelf(search)]);
  const found = inTurn(lists.map((l) => (l.status === 'fulfilled' ? l.value : [])));
  const failure = lists.find((l) => l.status === 'rejected');
  if (found.length === 0 && failure) throw failure.reason;

  const results: any[] = [];
  for (const rec of found) {
    const repeat = results.some(
      ({ book }) =>
        book.id === rec.book.id ||
        isSameBook({ titles: [book.title], authors: book.authors }, { titles: [rec.book.title], authors: rec.book.authors })
    );
    if (!repeat && !shownBookIds.includes(rec.book.id)) results.push(rec);
  }
  const recs = results.slice(0, 12);

  if (!language || !reasonsLocal) return recs;
  const local = language.chat ? recs : await translateReasons(recs, language, deadline);
  return local?.map((r) => ({ ...r, reasonLang: language.code })) ?? recs;
}

// ----------------------------------------------------
// CALM QUOTE CAROUSEL ENDPOINT: POST /api/quotes
// Sarvam 105B picks 10 short accurate quotes under 20 words from well-known books
// ----------------------------------------------------
interface LiteraryQuote {
  quote: string;
  author: string;
  book: string;
  mood: string;
}

/** Quotes for the carousel, or none (the carousel then stays hidden) when Sarvam can't answer. */
export async function getQuotes(mood: string, timeOfDay: string): Promise<LiteraryQuote[]> {
  if (!isSarvamAvailable()) {
    return [];
  }

  const timeInstruction =
    timeOfDay === 'morning'
      ? 'morning (energizing, awakening, hopeful)'
      : timeOfDay === 'night'
      ? 'night (calming, peaceful, restorative, reflective)'
      : 'daytime (thoughtful, reflective, serene)';

  const prompt = `You are an expert literary archivist.
Provide 10 short, poignant quotes (each strictly under 20 words) from real, well-known books.
Prefer classic public-domain authors (such as Virginia Woolf, Henry David Thoreau, Leo Tolstoy, Jane Austen, Marcus Aurelius, Emily Brontë, Charlotte Brontë, John Keats, Herman Melville, Mary Shelley, Oscar Wilde, Walt Whitman, Emily Dickinson).
Only include quotes you are completely certain are accurate.

Context:
- Time of day: ${timeInstruction}
- Current mood focus: ${mood || 'calm and reflective'}

For each quote, assign one fitting mood tag: "calm" | "reflective" | "energize" | "romantic" | "curious".

Return ONLY compact JSON with 10 items: {"quotes": [{"quote": "...", "author": "...", "book": "...", "mood": "..."}]}`;

  const quotes = (await askSarvam(prompt, { name: 'quotes', schema: QUOTES_SCHEMA, temperature: 0.4 }))?.quotes;
  if (Array.isArray(quotes)) {
    const cleanQuotes = quotes
      .slice(0, 10)
      .map((item: any) => ({
        quote: String(item?.quote || '')
          .replace(/^["'“”]|["'“”]$/g, '')
          .trim(),
        author: String(item?.author || '').trim(),
        book: String(item?.book || '').trim(),
        mood: ['calm', 'reflective', 'energize', 'romantic', 'curious'].includes(item?.mood) ? item.mood : 'reflective',
      }))
      .filter((q) => q.quote && q.author);
    if (cleanQuotes.length >= 5) return cleanQuotes;
  }
  return [];
}

export interface PickOptions {
  /** Write the reasons in the filter's language. Off for gifts, which don't show them. */
  localReasons?: boolean;
}

export interface PipelinePayload {
  success: boolean;
  needsClarification: boolean;
  recommendations: any[];
  candidateCount: number;
  /** True when there is nothing to recommend from yet, as opposed to nothing matching. */
  noBooksYet: boolean;
  /** The Indian language the books were limited to, if any. */
  language?: LanguageName;
  cached?: boolean;
}

/** What Sarvam is asked for instead of the reader's own words when those suggest they may harm themselves. */
const CRISIS_REQUEST = 'gentle, comforting, hopeful books for someone going through a very hard time';

/**
 * Sarvam 105B picks books for the mood; only those Google Books or Open Library
 * lists are returned. In a crisis the reader's words are not sent, and nothing
 * bleak comes back (the page also shows a helpline, see SupportCard).
 */
export async function getPipelineRecommendations(
  userRequest: string,
  avoid: string[] = [],
  shownBookIds: string[] = [],
  filters: DiscoverFilters = DEFAULT_FILTERS,
  options: PickOptions = {}
): Promise<PipelinePayload> {
  if (classifySituation(userRequest).crisis) {
    const language = searchLanguage(userRequest, filters);
    const gentle = await getPipelineRecommendations(CRISIS_REQUEST, [...avoid, ...COMFORT_THEMES_TO_AVOID], shownBookIds, { ...filters, language: language ?? filters.language }, options);
    const recommendations = gentle.recommendations.filter((r) => !isDarkForComfort(r.book));
    return { ...gentle, recommendations, candidateCount: recommendations.length };
  }

  const cacheKey = `${userRequest.trim().toLowerCase()}__avoid_${[...avoid].sort().join(',')}__f_${filtersKey(filters)}${options.localReasons === false ? '__en' : ''}`;
  const cached = pipelineCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return { ...cached.data, cached: true };
  }

  const recommendations = await pickAndVerify12Books(userRequest, avoid, shownBookIds, filters, options);
  const payload: PipelinePayload = {
    success: true,
    needsClarification: false,
    recommendations,
    candidateCount: recommendations.length,
    noBooksYet: hasNoBooksYet(),
    language: searchLanguage(userRequest, filters),
  };

  if (recommendations.length > 0) {
    pipelineCache.set(cacheKey, { data: payload, timestamp: Date.now() });
  }
  return payload;
}
