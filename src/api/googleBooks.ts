import { Book, MoodType } from './types';
import { normalizeSynopsis } from '../../shared/text.ts';

/**
 * Sanitizes book cover URLs from Google Books:
 * - Upgrades insecure http:// to https://
 * - Strips &edge=curl which creates unnatural distortions and slow rendering
 * - Ensures zoom parameter is optimized
 */
export function sanitizeGoogleCoverUrl(url?: string): string | undefined {
  if (!url || typeof url !== 'string') return undefined;
  let clean = url.trim();
  if (clean.startsWith('http://')) {
    clean = 'https://' + clean.slice(7);
  }
  // Remove curling effect to make covers flat and high-clarity
  clean = clean.replace(/&edge=curl/gi, '');
  return clean;
}

/**
 * Deterministically generates a complementary color palette for books
 * ensuring instant visual appeal while images are loading or if image is missing.
 */
const PALETTES = [
  { bg: '#23372B', text: '#F6F1E7', accent: '#E8B431' }, // Forest & Ochre
  { bg: '#8C3D29', text: '#FAF5EE', accent: '#F4A261' }, // Terracotta
  { bg: '#1E2F40', text: '#F0F4F8', accent: '#64B5F6' }, // Midnight Navy
  { bg: '#3D2F45', text: '#F8F4FA', accent: '#E58AA6' }, // Mulberry
  { bg: '#2C3E35', text: '#EDF5F0', accent: '#A3B18A' }, // Sage Dusk
  { bg: '#6B4226', text: '#FFF8F0', accent: '#DDB892' }, // Warm Leather
  { bg: '#1D3557', text: '#F1FAEE', accent: '#E63946' }, // Deep Atlantic
  { bg: '#3A3335', text: '#FDF0D5', accent: '#C6AC8F' }, // Espresso
];

function getBookPalette(seed: string): { bg: string; text: string; accent: string } {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = seed.charCodeAt(i) + ((hash << 5) - hash);
  }
  const index = Math.abs(hash) % PALETTES.length;
  return PALETTES[index];
}

/**
 * Convert a Google Books API volume object into the app's internal Book model
 */
export function normalizeGoogleBook(item: any, fallbackMood: MoodType = 'reflective'): Book {
  const info = item.volumeInfo || {};
  const id = item.id || `gb_${Math.random().toString(36).substring(2, 9)}`;
  const title = info.title || 'Untitled Book';
  const authors: string[] = Array.isArray(info.authors) && info.authors.length > 0
    ? info.authors
    : ['Unknown Author'];

  // Identify ISBN if available
  let isbn = '';
  if (Array.isArray(info.industryIdentifiers)) {
    const isbn13 = info.industryIdentifiers.find((i: any) => i.type === 'ISBN_13');
    const isbn10 = info.industryIdentifiers.find((i: any) => i.type === 'ISBN_10');
    isbn = isbn13?.identifier || isbn10?.identifier || '';
  }

  // Cover image with HTTPS upgrade
  const rawCover = info.imageLinks?.thumbnail || info.imageLinks?.smallThumbnail;
  const coverUrl = sanitizeGoogleCoverUrl(rawCover);

  // Categories
  const categories: string[] = Array.isArray(info.categories) && info.categories.length > 0
    ? info.categories
    : ['Literature & Fiction'];

  // Language normalization
  let language: 'English' | 'Hindi' | 'Kannada' | 'Tamil' = 'English';
  const langCode = (info.language || 'en').toLowerCase();
  if (langCode === 'hi') language = 'Hindi';
  else if (langCode === 'kn') language = 'Kannada';
  else if (langCode === 'ta') language = 'Tamil';

  // Fiction detection
  const textCorpus = `${title} ${categories.join(' ')} ${info.description || ''}`.toLowerCase();
  const fiction = !textCorpus.includes('nonfiction') &&
    !textCorpus.includes('biography') &&
    !textCorpus.includes('memoir') &&
    !textCorpus.includes('history') &&
    !textCorpus.includes('science');

  // Mood detection from content
  let mood: MoodType = fallbackMood;
  if (textCorpus.includes('humor') || textCorpus.includes('satire') || textCorpus.includes('funny') || textCorpus.includes('comedy')) {
    mood = 'funny';
  } else if (textCorpus.includes('calm') || textCorpus.includes('peace') || textCorpus.includes('spiritual') || textCorpus.includes('mindful')) {
    mood = 'calm';
  } else if (textCorpus.includes('emotional') || textCorpus.includes('love') || textCorpus.includes('loss') || textCorpus.includes('heartbreak') || textCorpus.includes('grief')) {
    mood = 'emotional';
  } else if (textCorpus.includes('motivat') || textCorpus.includes('success') || textCorpus.includes('action') || textCorpus.includes('courage') || textCorpus.includes('habits')) {
    mood = 'motivated';
  }

  const cleanDescription = normalizeSynopsis(info.description);
  const summary = cleanDescription || `${title} by ${authors.join(', ')} offers an engaging exploration across ${categories[0] || 'literature'}.`;

  const palette = getBookPalette(title + id);
  // Canonical page for this volume (info.infoLink is http:// and carries search params).
  const infoLink = `https://books.google.com/books?id=${encodeURIComponent(item.id)}`;
  const previewUrl = infoLink;
  const query = encodeURIComponent(`${title} ${authors[0] || ''}`.trim());
  // Only Google Play's own price is real data (saleInfo); other stores get a search link.
  const retail = item.saleInfo?.retailPrice;
  const playPrice = typeof retail?.amount === 'number' ? retail.amount : null;
  const playCurrency = retail?.currencyCode === 'INR' || !retail?.currencyCode ? '₹' : `${retail.currencyCode} `;

  return {
    id,
    title,
    authors,
    language,
    categories,
    fiction,
    pages: typeof info.pageCount === 'number' && info.pageCount > 0 ? info.pageCount : 280,
    isbn,
    summary,
    themes: categories.slice(0, 3),
    prices: [
      { platform: 'Kindle', format: 'eBook', price: null, currency: '₹', lastChecked: '', url: `https://www.amazon.in/s?k=${query}&i=digital-text` },
      {
        platform: 'Google Play Books',
        format: 'eBook',
        price: playPrice,
        currency: playCurrency,
        lastChecked: playPrice !== null ? 'Live from Google Books' : '',
        url: infoLink,
      },
      { platform: 'Audible', format: 'Audiobook', price: null, currency: '₹', lastChecked: '', url: `https://www.audible.in/search?keywords=${query}` },
      { platform: 'Flipkart', format: 'Print', price: null, currency: '₹', lastChecked: '', url: `https://www.flipkart.com/search?q=${query}` },
      { platform: 'Amazon.in', format: 'Print', price: null, currency: '₹', lastChecked: '', url: `https://www.amazon.in/s?k=${query}&i=stripbooks` },
      { platform: 'Open Library', format: 'eBook', price: null, currency: '₹', lastChecked: '', url: `https://openlibrary.org/search?q=${query}` },
    ],
    previewUrl,
    infoLink,
    mood,
    coverBgColor: palette.bg,
    coverTextColor: palette.text,
    coverAccentColor: palette.accent,
    coverUrl,
    rating: typeof info.averageRating === 'number' ? info.averageRating : undefined,
    ratingsCount: typeof info.ratingsCount === 'number' ? info.ratingsCount : undefined,
  };
}
