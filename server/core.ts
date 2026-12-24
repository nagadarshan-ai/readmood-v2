/**
 * Recommendation + quote logic shared by the Vercel serverless functions in /api
 * and the local Express dev server (server.ts). No Express or Vite imports here.
 */
import { normalizeSynopsis, toOverview } from '../shared/text.ts';
import { buildToneReason } from '../shared/moodProfile.ts';
import { fetchWithTimeout } from './net.ts';
import { HttpError } from './http.ts';
import { askSarvam, isSarvamAvailable, isSarvamConfigured } from './sarvam.ts';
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

const LANGUAGE_BY_CODE: Record<string, string> = {
  en: 'English',
  eng: 'English',
  hi: 'Hindi',
  hin: 'Hindi',
  kn: 'Kannada',
  kan: 'Kannada',
  ta: 'Tamil',
  tam: 'Tamil',
};

function languageFromCode(code?: string | string[]): string {
  const first = Array.isArray(code) ? code[0] : code;
  return LANGUAGE_BY_CODE[(first || 'en').toLowerCase()] || 'English';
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
    language: languageFromCode(info.language),
    availableLanguages: [languageFromCode(info.language)],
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

// Normalize Open Library search item
function normalizeOpenLibraryDoc(doc: any): any | null {
  if (!doc || !doc.title) return null;
  const title = (doc.title || '').trim();
  const authors: string[] = Array.isArray(doc.author_name) && doc.author_name.length > 0
    ? doc.author_name
    : ['Unknown Author'];

  // Cover from cover_i
  let coverUrl: string | undefined = undefined;
  if (doc.cover_i) {
    coverUrl = `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg`;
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

  return {
    id: `ol_${keyId}`,
    title,
    authors,
    language: languageFromCode(doc.language),
    availableLanguages: Array.isArray(doc.language)
      ? [...new Set(doc.language.map((code: string) => LANGUAGE_BY_CODE[code]).filter(Boolean))]
      : [languageFromCode(doc.language)],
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
}

// ----------------------------------------------------
// 12-BOOK MOOD PICKER & GOOGLE BOOKS VERIFICATION
// Sarvam 105B picks 12 real books for the mood, Google Books verifies them
// ----------------------------------------------------
interface BookPick {
  title: string;
  author: string;
  reason: string;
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
const QUOTES_SCHEMA = listSchema('quotes', {
  quote: text,
  author: text,
  book: text,
  mood: { type: 'string', enum: ['calm', 'reflective', 'energize', 'romantic', 'curious'] },
});

/** Sarvam is set up but didn't answer: a temporary failure, unlike having no books at all. */
const picksUnavailable = () =>
  new HttpError(503, 'Recommendations are unavailable right now. Please try again in a minute.', 'picks_unavailable');

/** True when nothing can supply a book: no Sarvam key and an empty catalogue. */
export function hasNoBooksYet(): boolean {
  return !isSarvamConfigured() && CATALOG_BOOKS.length === 0;
}

/** Sarvam's picks for a mood; none without a key. Throws when Sarvam is set up but fails. */
async function get12MoodBooks(
  mood: string,
  avoid: string[] = [],
  shownBookIds: string[] = [],
  filters: DiscoverFilters = DEFAULT_FILTERS
): Promise<BookPick[]> {
  if (!isSarvamConfigured()) return [];
  if (!isSarvamAvailable()) throw picksUnavailable();

  const prompt = `You are an expert literary curator.
Reader's requested mood: "${mood}"
Excluded topics or genres: ${avoid.join(', ') || 'none'}
Previously shown book titles to avoid repeating: ${shownBookIds.slice(-20).join(', ') || 'none'}
Hard requirements for every book: ${describeFiltersForPrompt(filters) || 'none'}

Pick 12 real, published, widely acclaimed books that match this exact mood and emotional intent.
For each book, write one concise sentence explaining how it fits this specific mood.
Give the exact book title, the author's name, and that sentence as the reason.
Return ONLY compact JSON: {"books": [{"title": "...", "author": "...", "reason": "..."}]}`;

  const answer = await askSarvam(prompt, {
    name: 'book_picks',
    schema: BOOKS_SCHEMA,
    isComplete: ({ books }) => Array.isArray(books) && books.length >= 6,
  });
  const books = answer?.books;
  if (Array.isArray(books)) {
    const picks = books
      .map((item: any) => ({
        title: String(item?.title || '').trim(),
        author: String(item?.author || '').trim(),
        reason: String(item?.reason || buildToneReason(undefined, mood)).trim(),
      }))
      .filter((pick) => pick.title && pick.author);
    if (picks.length > 0) return picks.slice(0, 12); // a few good picks beat an error
  }

  throw picksUnavailable();
}

async function verifyBookWithGoogleBooks(
  title: string,
  author: string,
  reason: string
): Promise<any | null> {
  const encTitle = encodeURIComponent(title.trim());
  const encAuthor = encodeURIComponent(author.trim());
  const gbUrl = googleBooksUrl(`volumes?q=intitle:${encTitle}+inauthor:${encAuthor}&printType=books&maxResults=1`);

  try {
    const res = await fetchWithTimeout(gbUrl, 4000);
    if (!res.ok) return null;
    const data = await res.json();
    let rawItem = Array.isArray(data.items) && data.items.length > 0 ? data.items[0] : null;

    if (!rawItem) {
      // Try by title only
      const resFallback = await fetch(
        googleBooksUrl(`volumes?q=intitle:${encTitle}&printType=books&maxResults=1`)
      );
      if (resFallback.ok) {
        const dataFallback = await resFallback.json();
        if (Array.isArray(dataFallback.items) && dataFallback.items.length > 0) {
          rawItem = dataFallback.items[0];
        }
      }
    }

    if (!rawItem) return null;
    const vol = normalizeGoogleBooksVolume(rawItem);
    if (!vol) return null;

    // Filter out study guides / summaries
    const badTerms = ['summary', 'study guide', 'workbook', 'sparknotes', 'cliffsnotes', 'analysis of', 'box set'];
    const titleLower = vol.title.toLowerCase();
    if (badTerms.some((t) => titleLower.includes(t))) return null;
    if (vol.rating && vol.rating < 3.5) return null;

    return {
      book: vol,
      matchLabel: 'Strong match',
      reason,
      whyItFits: [reason],
      twoLineOverview: toOverview(vol.summary),
    };
  } catch {
    return null;
  }
}

async function verifyBookWithOpenLibrary(
  title: string,
  author: string,
  reason: string
): Promise<any | null> {
  const encTitle = encodeURIComponent(title.trim());
  const encAuthor = encodeURIComponent(author.trim());
  const olUrl = `https://openlibrary.org/search.json?title=${encTitle}&author=${encAuthor}&limit=1&fields=key,title,author_name,cover_i,ratings_average,ratings_count,first_sentence,subject,first_publish_year,language,number_of_pages_median`;
  try {
    const res = await fetchWithTimeout(olUrl, 4000);
    if (!res.ok) return null;
    const data = await res.json();
    if (!Array.isArray(data.docs) || data.docs.length === 0) return null;
    const doc = normalizeOpenLibraryDoc(data.docs[0]);
    if (!doc) return null;
    return {
      book: doc,
      matchLabel: 'Good match',
      reason,
      whyItFits: [reason],
      twoLineOverview: toOverview(doc.summary),
    };
  } catch {
    return null;
  }
}

export async function pickAndVerify12Books(
  mood: string,
  avoid: string[] = [],
  shownBookIds: string[] = [],
  filters: DiscoverFilters = DEFAULT_FILTERS
): Promise<any[]> {
  const picks = await get12MoodBooks(mood, avoid, shownBookIds, filters);

  const verifiedPromises = picks.map(async (pick) => {
    let result = await verifyBookWithGoogleBooks(pick.title, pick.author, pick.reason);
    if (!result) {
      result = await verifyBookWithOpenLibrary(pick.title, pick.author, pick.reason);
    }
    if (!result) {
      // Build volume with elegant typography cover
      const palette = getPalette(pick.title + pick.author);
      const bookObj = {
        id: `rec_${encodeURIComponent(pick.title.toLowerCase().replace(/[^a-z0-9]/g, ''))}`,
        title: pick.title,
        authors: [pick.author],
        language: 'English',
        categories: ['Literature & Fiction'],
        fiction: true,
        pages: 280,
        isbn: '',
        summary: normalizeSynopsis(`${pick.title} by ${pick.author}. ${pick.reason}`),
        themes: ['Literature'],
        prices: generatePlatformPrices(pick.title, pick.author),
        // Not verified against a catalogue, so there is no specific work to link to.
        previewUrl: '',
        infoLink: '',
        mood: 'reflective',
        coverBgColor: palette.bg,
        coverTextColor: palette.text,
        coverAccentColor: palette.accent,
        source: 'google_books',
      };
      result = {
        book: bookObj,
        matchLabel: 'Strong match',
        reason: pick.reason,
        whyItFits: [pick.reason],
        twoLineOverview: toOverview(pick.reason),
      };
    }
    return result;
  });

  const settled = await Promise.allSettled(verifiedPromises);
  const results: any[] = [];
  const seenIds = new Set<string>(shownBookIds);

  for (const s of settled) {
    if (s.status === 'fulfilled' && s.value && s.value.book) {
      if (!matchesFilters(s.value.book, filters)) continue;
      const bId = s.value.book.id;
      if (!seenIds.has(bId)) {
        seenIds.add(bId);
        results.push(s.value);
      }
    }
  }

  return results.slice(0, 12);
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

export interface PipelinePayload {
  success: boolean;
  needsClarification: boolean;
  recommendations: any[];
  candidateCount: number;
  /** True when there is nothing to recommend from yet, as opposed to nothing matching. */
  noBooksYet: boolean;
  cached?: boolean;
}

/** Sarvam 105B picks 12 real books for the mood; Google Books / Open Library verify them. */
export async function getPipelineRecommendations(
  userRequest: string,
  avoid: string[] = [],
  shownBookIds: string[] = [],
  filters: DiscoverFilters = DEFAULT_FILTERS
): Promise<PipelinePayload> {
  const cacheKey = `${userRequest.trim().toLowerCase()}__avoid_${[...avoid].sort().join(',')}__f_${filtersKey(filters)}`;
  const cached = pipelineCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return { ...cached.data, cached: true };
  }

  const recommendations = await pickAndVerify12Books(userRequest, avoid, shownBookIds, filters);
  const payload: PipelinePayload = {
    success: true,
    needsClarification: false,
    recommendations,
    candidateCount: recommendations.length,
    noBooksYet: hasNoBooksYet(),
  };

  if (recommendations.length > 0) {
    pipelineCache.set(cacheKey, { data: payload, timestamp: Date.now() });
  }
  return payload;
}
