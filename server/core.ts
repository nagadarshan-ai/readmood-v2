/**
 * Recommendation + quote logic shared by the Vercel serverless functions in /api
 * and the local Express dev server (server.ts). No Express or Vite imports here.
 */
import { normalizeSynopsis, toOverview } from '../shared/text.ts';
import { buildToneReason } from '../shared/moodProfile.ts';
import { fetchWithTimeout } from './net.ts';
import { HttpError } from './http.ts';
import { askSarvam, CHAT_TIMEOUT_MS, isSarvamAvailable, isSarvamConfigured, translateWithSarvam } from './sarvam.ts';
import { isSameBook } from '../shared/bookMatch.ts';
import { checkMatches, judge, PRISM_TIMEOUT_MS } from './prism.ts';
import { inBackground } from './background.ts';
import { readChipCache, writeChipCache } from './chipCache.ts';
import { isChipSearch } from '../shared/moodMemory/moods.ts';
import { getLanguage, Language, languageAskedFor, languageFromCode, LanguageName } from '../shared/languages.ts';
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

/** What a catalogue really says about a book, without the defaults the app fills in for display. */
interface CatalogueFacts {
  source: string;
  subjects: string[];
  firstPublished?: number;
  description?: string;
}
/** Kept beside the books rather than on them, so it isn't sent to the browser. */
const catalogueFacts = new WeakMap<object, CatalogueFacts>();
const factsOf = (book: object): CatalogueFacts => catalogueFacts.get(book) ?? { source: 'The library catalogue', subjects: [] };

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

  const book = {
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
  catalogueFacts.set(book, {
    source: 'Google Books',
    subjects: Array.isArray(info.categories) ? info.categories.map(String) : [],
    description: description ? description.slice(0, 600) : undefined,
  });
  return book;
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
  if (!description && Array.isArray(doc.subject) && doc.subject.length > 0) {
    description = `${title} by ${authors.join(', ')}. A compelling work exploring ${doc.subject.slice(0, 4).join(', ')}.`;
  }
  if (!description && doc.description) {
    description = typeof doc.description === 'string' ? doc.description : doc.description?.value || '';
  }
  if (!description) {
    description = `${title} by ${authors.join(', ')}${doc.first_publish_year ? `, first published in ${doc.first_publish_year}` : ''}.`;
  }
  description = normalizeSynopsis(description);

  // Only a real work key ("/works/OL123W") gives a deep link; otherwise no link.
  const workKey = typeof doc.key === 'string' && /^\/works\/OL\d+W$/.test(doc.key) ? doc.key : '';
  const keyId = workKey ? workKey.replace('/works/', '') : Math.random().toString(36).slice(2, 9);
  const categories = Array.isArray(doc.subject) && doc.subject.length > 0 ? doc.subject.slice(0, 3) : ['Fiction'];
  const rating = typeof doc.ratings_average === 'number' ? Math.round(doc.ratings_average * 10) / 10 : undefined;
  const ratingsCount = typeof doc.ratings_count === 'number' ? doc.ratings_count : undefined;
  const palette = getPalette(title + keyId);
  const infoLink = workKey ? `https://openlibrary.org${workKey}` : '';

  const book = {
    id: `ol_${keyId}`,
    title,
    authors,
    // Open Library lists a work's languages in no useful order, so call it English when it can be read in English.
    language: [language?.name, 'English' as const].find((name) => name && languages.includes(name)) ?? languages[0],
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
    source: 'open_library',
  };
  catalogueFacts.set(book, {
    source: 'The library catalogue',
    subjects: subjectsOf(doc),
    firstPublished: typeof doc.first_publish_year === 'number' ? doc.first_publish_year : undefined,
    description: doc.first_sentence ? `First sentence: ${description.slice(0, 300)}` : undefined,
  });
  return book;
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
const SHELF_SCHEMA = listSchema('books', { number: { type: 'integer' }, known: { type: 'boolean' }, reason: text });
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
  /** Titles the reader has already been shown for this mood. */
  shownTitles: string[];
  /** Titles Sarvam has already named for this search, so that a second request brings new ones. */
  named: string[];
}

/**
 * Sarvam's picks for a mood. Throws when Sarvam fails. `more` asks for a few extra books, in English searches only.
 * With `onPick`, each pick is also passed on as soon as Sarvam has written it.
 */
async function askForPicks(
  { mood, avoid, shownTitles, filters, language, reasonsIn, deadline, named }: Search,
  more?: { timeoutMs: number },
  onPick?: (pick: BookPick) => void
): Promise<BookPick[]> {
  const wanted = language
    ? `Pick up to 12 real, published books that match this exact mood and emotional intent and can be read in ${language.name}.
Prefer books first written in ${language.name}; well-known translations into ${language.name} are fine too.
Only name books you are certain exist. If you know fewer than 12, give fewer. Never invent a title.
For each book give: "title", the ${language.name} edition's title in its own script; "titleLatin", that title in Latin letters; "author", in the same script as the title; "authorLatin", the author in Latin letters; "reason".`
    : `Pick ${more ? MORE_PICKS : 12} real, published, widely acclaimed books that match this exact mood and emotional intent.${more ? `
These are already named, so pick other books: ${named.join('; ')}.` : ''}
Give the exact book title, the author's name, and the reason.`;

  const prompt = `You are an expert literary curator.
Reader's requested mood: "${mood}"
Excluded topics or genres: ${avoid.join(', ') || 'none'}
Previously shown book titles to avoid repeating: ${shownTitles.join('; ') || 'none'}
Hard requirements for every book: ${describeFiltersForPrompt(filters) || 'none'}

${wanted}
The reason is one concise sentence in ${reasonsIn} explaining how the book fits this specific mood. Describe the book as it really is: say only what you know to be true of it, and leave out a book that doesn't suit the mood.
Return ONLY compact JSON: {"books": [{"title": "...", ${language ? '"titleLatin": "...", "author": "...", "authorLatin": "..."' : '"author": "..."'}, "reason": "..."}]}`;

  const asPick = (item: any): BookPick => ({
    title: String(item?.title || '').trim(),
    author: String(item?.author || '').trim(),
    reason: String(item?.reason || buildToneReason(undefined, mood)).trim(),
    titleLatin: String(item?.titleLatin || '').trim() || undefined,
    authorLatin: String(item?.authorLatin || '').trim() || undefined,
  });
  const isUsable = (pick: BookPick) => Boolean(pick.title && pick.author);

  const answer = await askSarvam(prompt, {
    name: 'book_picks',
    schema: language ? INDIAN_BOOKS_SCHEMA : BOOKS_SCHEMA,
    timeoutMs: more?.timeoutMs ?? chatTimeout(deadline),
    // A small literature can honestly give a short list; anything else is worth asking again.
    isComplete: ({ books }) => Array.isArray(books) && (Boolean(language || more) || books.length >= 6),
    onItem: onPick && ((item) => isUsable(asPick(item)) && onPick(asPick(item))),
  });
  const books = answer?.books;
  if (Array.isArray(books)) {
    const picks = books.map(asPick).filter(isUsable);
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

/** What Open Library lists in a language under the picks' titles. */
async function docsForPicks(picks: BookPick[], language: Language, deadline: number): Promise<any[]> {
  const titles = picks
    .flatMap((pick) => asNamedBook(pick).titles.flatMap((t) => [...new Set([t, libraryLatin(t)])]))
    .map((t) => t.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim())
    .filter(Boolean);
  if (titles.length === 0) return [];
  const query = `${inOpenLibrary(language)} AND (${titles.map((t) => `title:(${t})`).join(' OR ')})`;
  return openLibraryDocs(`q=${encodeURIComponent(query)}&limit=40&fields=${OPEN_LIBRARY_FIELDS},${EDITION_FIELDS}`, deadline);
}

/** Picks looked up in one request. All twelve at once can take over 8 seconds; two take about 2. */
const PICKS_PER_REQUEST = 2;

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

/** Sarvam's own picks that a catalogue confirms. With `onFound`, each is also passed on as soon as it is confirmed. */
async function checkedPicks(search: Search, more?: { timeoutMs: number }, onFound?: (rec: any) => void): Promise<any[]> {
  const { language, filters, deadline } = search;
  const checks: Promise<any | null>[] = [];
  const check = (picks: BookPick[]) => {
    const listed = language && docsForPicks(picks, language, deadline);
    listed?.catch(() => {}); // each pick reports it below
    for (const pick of picks) {
      const inGoogle = async () => {
        const book = await findInGoogleBooks(pick, search);
        return book && recommendation(book, 'Strong match', pick.reason);
      };
      const inOpenLibraryToo = async () => {
        const book = language ? matchDoc(pick, await listed!, filters, language) : await findInOpenLibrary(pick, search);
        return book && recommendation(book, 'Good match', pick.reason);
      };
      // Open Library has far more Indian-language books and answers for several picks at once.
      const found = language ? firstMatch(inOpenLibraryToo, inGoogle) : firstMatch(inGoogle, inOpenLibraryToo);
      found.then((rec) => rec && onFound?.(rec)).catch(() => {}); // settled below
      checks.push(found);
    }
  };

  // Each pick is looked up as it comes, in a group of its own size.
  const groupSize = language ? PICKS_PER_REQUEST : 1;
  const named = new Set<string>();
  const waiting: BookPick[] = [];
  const add = (pick: BookPick) => {
    if (named.has(pick.title)) return;
    named.add(pick.title);
    waiting.push(pick);
    if (waiting.length === groupSize) check(waiting.splice(0));
  };
  (await askForPicks(search, more, onFound && add)).forEach(add);
  if (waiting.length > 0) check(waiting);
  search.named.push(...named);

  const settled = await Promise.allSettled(checks);
  const found = settled.flatMap((c) => (c.status === 'fulfilled' && c.value ? [c.value] : []));
  if (found.length === 0 && settled.some((c) => c.status === 'rejected')) throw catalogueUnavailable();
  return found;
}

/** With fewer books than this left, an English search asks Sarvam once more. */
const ENOUGH_BOOKS = 6;
/** A short second request, because the reader has already waited for the first. */
const MORE_PICKS = 6;
/** The most a second request may add to a search, and how much of it is for Sarvam. */
const MORE_MS = 8_000;
const MORE_CHAT_MS = 5_000;

/** A few more books for a short list, or none when they can't be had quickly. */
async function moreBooks(search: Search): Promise<any[]> {
  const deadline = Date.now() + MORE_MS;
  if (deadline > search.deadline - TRANSLATE_MS || !isSarvamAvailable()) return [];
  return checkedPicks({ ...search, deadline }, { timeoutMs: MORE_CHAT_MS }).catch(() => []); // the short list will do
}

const SHELF_TTL_MS = 6 * 60 * 60_000;
const shelfCache = new Map<string, { docs: any[]; timestamp: number }>();

const LITERATURE = 'subject:(fiction OR stories OR novel OR poetry OR drama OR literature)';

/** What Open Library files a book under, without librarians' tags such as "Serie:Malgudi". */
const subjectsOf = (doc: any): string[] =>
  (Array.isArray(doc?.subject) ? doc.subject : []).filter((s: unknown) => typeof s === 'string' && s.trim() && !/^\w+:\S/.test(s));

/** Grammars, reviews and studies of literature, which nobody reads for a mood. Studied novels and poems stay. */
function isAboutLiterature(doc: any): boolean {
  const subjects = subjectsOf(doc).join(' | ');
  if (/grammar|versification|poetics|book reviews|bibliograph|dictionar/i.test(subjects)) return true;
  return /criti?cism/i.test(subjects) && !/fiction|stories|novel|poetry|drama|biograph/i.test(subjects);
}

/** One line of the list Sarvam chooses from: everything the catalogue tells us about the book. */
function shelfLine({ doc, book }: { doc: any; book: any }, index: number): string {
  const facts = [...subjectsOf(doc).slice(0, 6), ...(doc.first_publish_year ? [`first published ${doc.first_publish_year}`] : [])];
  return `${index + 1}. ${book.title} by ${book.authors.slice(0, 2).join(', ')} (${facts.join('; ') || 'nothing more listed'})`;
}

/** The reason shown for a book Sarvam doesn't know: only what the catalogue lists. Empty when that says nothing. */
function catalogueReason({ source, subjects, firstPublished }: CatalogueFacts): string {
  if (subjects.length === 0) return '';
  const year = firstPublished ? `, first published in ${firstPublished}` : '';
  return `${source} lists this book under: ${subjects.slice(0, 3).join('; ')}${year}.`;
}

const SHELF_SIZE = 60;
/** A language with fewer literature entries than this gets its other books too. */
const SMALL_SHELF = 20;

/**
 * Books Open Library lists in a language, most-read first, with those first
 * written in it (so listed in only a language or two) ahead of world classics.
 */
async function languageShelf(language: Language, deadline: number): Promise<any[]> {
  const cached = shelfCache.get(language.name);
  if (cached && Date.now() - cached.timestamp < SHELF_TTL_MS) return cached.docs;
  const list = (query: string) =>
    openLibraryDocs(`q=${encodeURIComponent(query)}&sort=readinglog&limit=100&fields=${OPEN_LIBRARY_FIELDS}`, deadline);
  let docs = await list(`${inOpenLibrary(language)} AND ${LITERATURE}`);
  if (docs.length < SMALL_SHELF) docs = [...docs, ...(await list(inOpenLibrary(language)))];

  const byKey = new Map(docs.filter((d) => Array.isArray(d?.author_name) && /^\/works\/OL\d+W$/.test(d?.key) && !isAboutLiterature(d)).map((d) => [d.key, d]));
  const isLocal = (d: any) => Array.isArray(d.language) && d.language.length <= 2;
  const all = [...byKey.values()];
  const shelf = [...all.filter(isLocal), ...all.filter((d) => !isLocal(d))].slice(0, SHELF_SIZE);
  shelfCache.set(language.name, { docs: shelf, timestamp: Date.now() });
  return shelf;
}

/**
 * The other way round, for languages whose books Sarvam knows less well: it
 * chooses for the mood from books a catalogue really lists in that language.
 */
async function picksFromShelf(search: Search, language: Language): Promise<any[]> {
  const shelf = (await languageShelf(language, search.deadline)).map((doc) => ({ doc, book: normalizeOpenLibraryDoc(doc, language) })).filter(
    ({ book }) => matchesFilters(book, search.filters) && !search.shownBookIds.includes(book.id)
  );
  if (shelf.length === 0) return [];

  const prompt = `You are an expert literary curator.
Reader's requested mood: "${search.mood}"
Excluded topics or genres: ${search.avoid.join(', ') || 'none'}

These are real books available in ${language.name}:
${shelf.map(shelfLine).join('\n')}

Choose up to 8 that suit this mood. Leave out any book you can't judge from what you know or what is listed; choosing few or none is fine.
For each, give:
"number", its number in the list.
"known", true only if you are certain what this very book by this very author is about. Many of these are lesser-known, so false is a normal answer; never guess from the title.
"reason", if known, one concise sentence in ${search.reasonsIn} explaining how it fits this mood, saying only what is true of the book and agrees with the list. If not known, an empty string.
Return ONLY compact JSON: {"books": [{"number": 1, "known": true, "reason": "..."}, {"number": 2, "known": false, "reason": ""}]}`;

  const chosen = (await askSarvam(prompt, { name: 'shelf_picks', schema: SHELF_SCHEMA, timeoutMs: chatTimeout(search.deadline, 5_000) }))?.books;
  if (!Array.isArray(chosen)) throw picksUnavailable();
  const recs = chosen.slice(0, 8).flatMap((c: any) => {
    const listed = shelf[Number(c?.number) - 1];
    if (!listed) return [];
    const reason = (c.known === true && String(c.reason || '').trim()) || catalogueReason(factsOf(listed.book));
    return reason ? [recommendation(listed.book, 'Good match', reason)] : [];
  });
  return inTheirEditions(recs, language, search.deadline);
}

/**
 * Shows translated books under their title in the language asked for. Open Library
 * is slow to send editions for a whole shelf, so only the chosen books are looked up.
 */
async function inTheirEditions(recs: any[], language: Language, deadline: number): Promise<any[]> {
  const translated = recs.filter((r) => r.book.availableLanguages.length > 1).map((r) => r.book.id.replace('ol_', '/works/'));
  if (translated.length === 0) return recs;
  const query = `${inOpenLibrary(language)} AND key:(${translated.map((key) => `"${key}"`).join(' OR ')})`;
  const docs = await openLibraryDocs(
    `q=${encodeURIComponent(query)}&limit=${translated.length}&fields=${OPEN_LIBRARY_FIELDS},${EDITION_FIELDS}`,
    Math.min(deadline, Date.now() + 4_000)
  ).catch(() => []); // the work's own title will do
  const books = new Map(docs.map((doc) => normalizeOpenLibraryDoc(doc, language)).filter(Boolean).map((book) => [book.id, book]));
  return recs.map((r) => ({ ...r, book: books.get(r.book.id) ?? r.book }));
}

/** Time kept after the Prism check to translate reasons. */
const TRANSLATE_MS = 4_000;

/** A test search can wait longer, to see how long Prism really takes. */
const SCORING_TIMEOUT_MS = 8_000;

/**
 * Has Prism check the books against the reader's request. 'act' removes poor
 * fits and labels the other books by their fit, but only English books in an
 * English search: in Indian languages Prism still turned good books away in our
 * tests. 'score' changes nothing for any book; it adds what Prism said.
 * Without an answer in time the books stay as they are.
 */
async function withCheckedMatches(recs: any[], { mood, avoid, language, deadline }: Search, mode: PrismMode): Promise<any[]> {
  const scoring = mode === 'score';
  const englishSearch = !language && !OTHER_SCRIPT.test(mood);
  const isEnglish = (rec: any) => englishSearch && rec.book.language === 'English';
  const checked = scoring ? recs : recs.filter(isEnglish);

  const started = Date.now();
  const timeoutMs = Math.min(scoring ? SCORING_TIMEOUT_MS : PRISM_TIMEOUT_MS, deadline - started - TRANSLATE_MS);
  if (timeoutMs < 500) return recs;
  const { checks, failed } = await checkMatches(
    { mood, avoid },
    checked.map(({ book, reason }) => {
      const facts = factsOf(book);
      return {
        title: book.title,
        authors: book.authors.slice(0, 2),
        details: { language: book.language, subjects: facts.subjects.slice(0, 8), firstPublished: facts.firstPublished, description: facts.description },
        // Prism missed most wrong reasons in our tests, so readers' searches don't ask about them.
        reason: scoring && reason !== catalogueReason(facts) ? reason : undefined,
      };
    }),
    timeoutMs
  );
  const tookMs = Date.now() - started;
  if (!checks) return scoring ? recs.map((rec) => ({ ...rec, prism: { failed, tookMs } })) : recs;

  const checkOf = new Map(checked.map((rec, i) => [rec, checks[i]]));
  return recs.flatMap((rec) => {
    const check = checkOf.get(rec);
    if (!check) return [rec];
    const verdict = judge(check, !isEnglish(rec));
    if (scoring) return [{ ...rec, prism: { ...check, ...verdict, checkedReason: rec.reason, tookMs } }];
    if (!verdict.keep) return [];
    return [verdict.matchLabel ? { ...rec, matchLabel: verdict.matchLabel, fitChecked: true } : rec];
  });
}

const OTHER_SCRIPT = /(?!\p{Script=Latin})\p{L}/u;

/**
 * Every reason in its book's language, so that a Kannada book is explained, and
 * read aloud by the Listen button, in Kannada. Reasons still in English (any book
 * in a general search, or a language 105B doesn't write) are translated, one
 * request per language; they stay in English if that fails or time is short.
 */
async function localizeReasons(recs: any[], deadline: number): Promise<any[]> {
  const translated = new Map<any, string>();
  await Promise.all(
    [...new Set(recs.map((r) => r.book.language))].map(async (name) => {
      const language = name === 'English' ? undefined : getLanguage(name);
      const english = recs.filter((r) => r.book.language === name && !OTHER_SCRIPT.test(r.reason));
      const timeLeft = deadline - Date.now();
      if (!language || english.length === 0 || timeLeft < 1_500) return;
      const text = english.map((r) => r.reason.replace(/\s+/g, ' ')).join('\n');
      const lines = (await translateWithSarvam(text, 'en-IN', language.sarvamCode, Math.min(4_000, timeLeft)))
        ?.split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      if (lines && lines.length === english.length) english.forEach((r, i) => translated.set(r, lines[i]));
    })
  );
  return recs.map((r) => {
    const reason = translated.get(r) ?? r.reason;
    const language = getLanguage(r.book.language);
    return language && OTHER_SCRIPT.test(reason) ? { ...r, reason, whyItFits: [reason], reasonLang: language.code } : r;
  });
}

/** The Indian language to find books in: the filter's, or with no filter the one the request asks for. */
function searchLanguage(userRequest: string, filters: DiscoverFilters): LanguageName | undefined {
  if (filters.language === 'any') return languageAskedFor(userRequest);
  return filters.language === 'English' ? undefined : filters.language;
}

/** The recommendations in `found` that aren't in `have`, repeated, or shown to the reader before. */
function newBooks(found: any[], have: any[], shownBookIds: string[]): any[] {
  const fresh: any[] = [];
  for (const rec of found) {
    const repeat = [...have, ...fresh].some(
      ({ book }) =>
        book.id === rec.book.id ||
        isSameBook({ titles: [book.title], authors: book.authors }, { titles: [rec.book.title], authors: rec.book.authors })
    );
    if (!repeat && !shownBookIds.includes(rec.book.id)) fresh.push(rec);
  }
  return fresh;
}

/** Under the 25 s the browser waits (src/api/pipeline.ts). */
const ANSWER_MS = 23_500;

const MAX_BOOKS = 12;

export async function pickAndVerify12Books(
  userRequest: string,
  avoid: string[] = [],
  shownBookIds: string[] = [],
  filters: DiscoverFilters = DEFAULT_FILTERS,
  { localReasons = true, prism, shownTitles = [], onBooks }: PickOptions = {}
): Promise<any[]> {
  if (!isSarvamConfigured()) return [];
  if (!isSarvamAvailable()) throw picksUnavailable();

  const deadline = Date.now() + ANSWER_MS;
  const name = searchLanguage(userRequest, filters);
  const language = name && getLanguage(name);

  // 105B doesn't read every language, so a mood typed in one of the others goes to it in English.
  let mood = userRequest;
  if (language && !language.chat && OTHER_SCRIPT.test(mood)) {
    mood = (await translateWithSarvam(mood, language.sarvamCode, 'en-IN', 3_000)) ?? mood;
  }
  const search: Search = {
    mood,
    avoid,
    shownBookIds,
    shownTitles,
    filters: language ? { ...filters, language: language.name } : filters,
    language,
    reasonsIn: localReasons && language?.chat ? `${language.name}, in its own script` : 'English',
    deadline,
    named: [],
  };

  const seen: any[] = []; // every book found, with those Prism removes, so that none comes back
  const finished: Promise<any[]>[] = []; // the books to show, in order
  let count = 0;
  /** Checks a group of found books, and passes on those to show. */
  const take = async (found: any[]) => {
    const fresh = newBooks(found, seen, shownBookIds);
    seen.push(...fresh);
    const fitting = prism && fresh.length > 0 ? await withCheckedMatches(fresh, search, prism) : fresh;
    const recs = fitting.slice(0, MAX_BOOKS - count);
    count += recs.length;
    if (recs.length === 0) return;
    // Not awaited, so that a translation doesn't hold up the next books.
    const ready = localReasons ? localizeReasons(recs, deadline) : Promise.resolve(recs);
    finished.push(ready);
    if (onBooks) void ready.then(onBooks);
  };

  // While one group is being checked, the books found meanwhile form the next.
  const inbox: any[] = [];
  let working: Promise<void> | undefined;
  const takeSoon = (recs: any[]) => {
    inbox.push(...recs);
    working ??= (async () => {
      while (inbox.length > 0) await take(inbox.splice(0));
      working = undefined;
    })();
  };
  const onFound = onBooks && ((rec: any) => takeSoon([rec]));

  // Either way of finding books can fail on its own; only both failing is an error.
  const fromShelf = language && picksFromShelf(search, language);
  if (onBooks) fromShelf?.then(takeSoon).catch(() => {}); // settled below
  const lists = await Promise.allSettled([checkedPicks(search, undefined, onFound), ...(fromShelf ? [fromShelf] : [])]);
  const found = lists.flatMap((l) => (l.status === 'fulfilled' ? l.value : []));
  const failure = lists.find((l) => l.status === 'rejected');
  if (found.length === 0 && failure) throw failure.reason;

  await working;
  await take(found); // all of them, or with onBooks none that is new
  if (prism === 'act' && !language && count < ENOUGH_BOOKS) await take(await moreBooks(search));
  return (await Promise.all(finished)).flat();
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

/** See withCheckedMatches(). */
type PrismMode = 'score' | 'act';

export interface PickOptions {
  /** Off by default, for gifts: they choose from the books by their own rules. */
  prism?: PrismMode;
  /** Write the reasons in the filter's language. Off for gifts, which don't show them. */
  localReasons?: boolean;
  /** Titles of the books in `shownBookIds`, so that Sarvam can name others. */
  shownTitles?: string[];
  /** Called with books as soon as they are ready, before the whole answer is. */
  onBooks?: (recs: any[]) => void;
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

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Sarvam 105B picks books for the mood; only those Google Books or Open Library lists are returned. */
export async function getPipelineRecommendations(
  userRequest: string,
  avoid: string[] = [],
  shownBookIds: string[] = [],
  filters: DiscoverFilters = DEFAULT_FILTERS,
  options: PickOptions = {}
): Promise<PipelinePayload> {
  // A list for a reader who has seen some books already is theirs alone.
  const isShared = shownBookIds.length === 0;
  if (isShared && options.prism === 'act' && isChipSearch(userRequest)) return chipRecommendations(userRequest, avoid, filters, options);

  const cacheKey = `${userRequest.trim().toLowerCase()}__avoid_${[...avoid].sort().join(',')}__f_${filtersKey(filters)}${options.localReasons === false ? '__en' : ''}${options.prism ? `__prism_${options.prism}` : ''}`;
  const cached = isShared && pipelineCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return { ...cached.data, cached: true };
  }

  const payload = await search(userRequest, avoid, shownBookIds, filters, options);
  if (isShared && payload.recommendations.length > 0) {
    pipelineCache.set(cacheKey, { data: payload, timestamp: Date.now() });
  }
  return payload;
}

async function search(userRequest: string, avoid: string[], shownBookIds: string[], filters: DiscoverFilters, options: PickOptions): Promise<PipelinePayload> {
  const recommendations = await pickAndVerify12Books(userRequest, avoid, shownBookIds, filters, options);
  return {
    success: true,
    needsClarification: false,
    recommendations,
    candidateCount: recommendations.length,
    noBooksYet: hasNoBooksYet(),
    language: searchLanguage(userRequest, filters),
  };
}

const refreshing = new Set<string>();

/**
 * A mood chip's books: the same list for every reader, from the shared cache
 * (chipCache.ts), without the books this reader said don't fit. A list that is
 * getting old is shown at once and replaced after the response.
 */
async function chipRecommendations(chip: string, avoid: string[], filters: DiscoverFilters, options: PickOptions): Promise<PipelinePayload> {
  const wanted = (recs: any[]) => recs.filter((rec) => !avoid.some((title) => sameText(title, rec.book.title)));
  const forReader = (payload: PipelinePayload): PipelinePayload => {
    const recommendations = wanted(payload.recommendations);
    return { ...payload, recommendations, candidateCount: recommendations.length };
  };
  const key = `${chip.trim().toLowerCase()}|${filtersKey(filters)}`;
  const run = async (onBooks?: PickOptions['onBooks']) => {
    const payload = await search(chip, [], [], filters, { ...options, onBooks });
    if (payload.recommendations.length > 0) pipelineCache.set(key, { data: payload, timestamp: Date.now() });
    // A short list may only mean that a book catalogue was having trouble.
    if (payload.recommendations.length >= ENOUGH_BOOKS) inBackground(writeChipCache(key, payload));
    return payload;
  };

  const local = pipelineCache.get(key);
  if (local && Date.now() - local.timestamp < CACHE_TTL_MS) return { ...forReader(local.data), cached: true };

  const saved = await readChipCache<PipelinePayload>(key);
  if (saved) {
    if (saved.isFresh) pipelineCache.set(key, { data: saved.data, timestamp: Date.now() });
    else if (!refreshing.has(key)) {
      refreshing.add(key);
      inBackground(run().catch(() => {}).finally(() => refreshing.delete(key))); // the old list will do until then
    }
    return { ...forReader(saved.data), cached: true };
  }
  const { onBooks } = options;
  return forReader(
    await run(
      onBooks &&
        ((recs) => {
          const left = wanted(recs);
          if (left.length > 0) onBooks(left);
        })
    )
  );
}
