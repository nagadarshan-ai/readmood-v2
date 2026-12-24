/**
 * Recommendation + quote logic shared by the Vercel serverless functions in /api
 * and the local Express dev server (server.ts). No Express or Vite imports here.
 */
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { normalizeSynopsis, toOverview } from '../shared/text.ts';
import { buildToneReason } from '../shared/moodProfile.ts';
import { fetchWithTimeout } from './net.ts';
import {
  DEFAULT_FILTERS,
  DiscoverFilters,
  describeFiltersForPrompt,
  filtersKey,
  matchesFilters,
} from '../shared/filters.ts';

// Circuit breaker to avoid hammering Gemini when free-tier rate limit (429 quota) is reached
let geminiRateLimitedUntil = 0;

function isGeminiRateLimited(): boolean {
  return Date.now() < geminiRateLimitedUntil;
}

function setGeminiRateLimitBackoff(seconds: number = 45) {
  geminiRateLimitedUntil = Date.now() + seconds * 1000;
}

// In-memory cache for API search queries and pipeline responses (30-minute TTL)
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const pipelineCache = new Map<string, { data: any; timestamp: number }>();

export function isGeminiConfigured(): boolean {
  const apiKey = process.env.GEMINI_API_KEY;
  return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
}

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

// Helper to instantiate Gemini SDK on the server using GEMINI_API_KEY
function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!isGeminiConfigured() || !apiKey) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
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

// Resilient Gemini model caller: supports gemini-2.5-flash, gemini-3.8-flash with fallback
async function invokeGeminiWithFallback(
  ai: GoogleGenAI,
  prompt: string,
  config: {
    thinkingLevel?: ThinkingLevel;
    responseMimeType?: string;
    systemInstruction?: string;
    temperature?: number;
    preferredModel?: string;
  } = {}
) {
  const modelsToTry = Array.from(
    new Set([
      ...(config.preferredModel ? [config.preferredModel] : []),
      'gemini-2.5-flash',
      'gemini-3.8-flash',
      'gemini-3.1-flash-lite',
      'gemini-flash-latest',
    ])
  );
  let lastErr: any = null;

  for (const model of modelsToTry) {
    try {
      const callConfig: Record<string, any> = {
        responseMimeType: config.responseMimeType || 'application/json',
      };
      if (config.systemInstruction) {
        callConfig.systemInstruction = config.systemInstruction;
      }
      if (typeof config.temperature === 'number') {
        callConfig.temperature = config.temperature;
      }
      if (model === 'gemini-3.8-flash') {
        callConfig.thinkingConfig = { thinkingLevel: config.thinkingLevel || ThinkingLevel.LOW };
      } else if (model === 'gemini-2.5-flash') {
        callConfig.thinkingConfig = { thinkingBudget: 0 };
      } else if (model === 'gemini-3.1-flash-lite') {
        callConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.MINIMAL };
      }

      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: callConfig,
      });
      return response;
    } catch (err: any) {
      lastErr = err;
      const status = err?.status || err?.code;
      const msg = typeof err?.message === 'string' ? err.message : '';
      if (
        status === 404 ||
        status === 400 ||
        msg.includes('404') ||
        msg.includes('400') ||
        msg.includes('NOT_FOUND') ||
        msg.includes('INVALID_ARGUMENT') ||
        msg.includes('not found') ||
        msg.includes('no longer available')
      ) {
        continue;
      }
      throw err;
    }
  }

  throw lastErr;
}

// ----------------------------------------------------
// 12-BOOK MOOD PICKER & GOOGLE BOOKS VERIFICATION
// Gemini picks 12 real books for the mood, Google Books verifies them
// ----------------------------------------------------
interface GeminiBookPick {
  title: string;
  author: string;
  reason: string;
}

function getDeterministic12Books(moodInput: string, _avoid: string[] = []): GeminiBookPick[] {
  const lower = moodInput.toLowerCase();

  if (lower.includes('cheer') || lower.includes('laugh') || (lower.includes('sad') && !lower.includes('cry'))) {
    return [
      { title: 'A Man Called Ove', author: 'Fredrik Backman', reason: 'A heartwarming story about community, warmth, and finding joy in unexpected places.' },
      { title: 'The House in the Cerulean Sea', author: 'TJ Klune', reason: 'A wonderfully uplifting cozy fantasy that feels like an emotional warm hug.' },
      { title: 'Hyperbole and a Half', author: 'Allie Brosh', reason: 'Hilarious, honest, and delightfully funny reflections about navigating life.' },
      { title: 'Good Omens', author: 'Neil Gaiman', reason: 'A clever, laugh-out-loud comedy about an angel and a demon preventing the apocalypse.' },
      { title: 'The Rosie Project', author: 'Graeme Simsion', reason: 'A charming, upbeat romantic comedy about love and embracing idiosyncrasies.' },
      { title: 'Eleanor Oliphant Is Completely Fine', author: 'Gail Honeyman', reason: 'A heartwarming journey of friendship, healing, and human connection.' },
      { title: "Where'd You Go, Bernadette", author: 'Maria Semple', reason: 'A sharply witty, heartwarming family comedy full of warmth.' },
      { title: 'Anxious People', author: 'Fredrik Backman', reason: 'A quirky, compassionate comedy about everyday people helping each other.' },
      { title: 'Less', author: 'Andrew Sean Greer', reason: 'A buoyant, Pulitzer Prize-winning comedy of self-discovery and love.' },
      { title: "The Hitchhiker's Guide to the Galaxy", author: 'Douglas Adams', reason: 'Brilliant cosmic wit, absurdity, and sheer philosophical humor.' },
      { title: 'Me Talk Pretty One Day', author: 'David Sedaris', reason: 'Irresistibly funny, witty autobiographical essays guaranteed to make you smile.' },
      { title: 'Guards! Guards!', author: 'Terry Pratchett', reason: 'Pure comedic brilliance and optimism disguised as a satirical fantasy.' },
    ];
  }

  if (lower.includes('cry') || lower.includes('tear') || (lower.includes('sad') && lower.includes('cry'))) {
    return [
      { title: 'A Little Life', author: 'Hanya Yanagihara', reason: 'An intensely powerful, heartbreaking exploration of trauma and brotherly love.' },
      { title: 'The Fault in Our Stars', author: 'John Green', reason: 'A deeply poignant, beautiful tearjerker about life and first love.' },
      { title: 'A Monster Calls', author: 'Patrick Ness', reason: 'A gorgeous, devastating tale of grief, love, and emotional acceptance.' },
      { title: 'The Kite Runner', author: 'Khaled Hosseini', reason: 'A profound, emotionally staggering journey of redemption and guilt.' },
      { title: 'When Breath Becomes Air', author: 'Paul Kalanithi', reason: 'An unforgettable, beautifully written memoir on mortality and meaning.' },
      { title: 'Never Let Me Go', author: 'Kazuo Ishiguro', reason: 'A hauntingly tender masterpiece about memory, love, and loss.' },
      { title: 'The Book Thief', author: 'Markus Zusak', reason: 'A breathtakingly poignant story narrated by Death about the resilience of love.' },
      { title: 'Atonement', author: 'Ian McEwan', reason: 'A shattering, brilliant novel on tragic guilt, war, and the power of narrative.' },
      { title: 'The Song of Achilles', author: 'Madeline Miller', reason: 'A devastatingly romantic, lyrical tragedy that stays with you long after.' },
      { title: 'Everything I Never Told You', author: 'Celeste Ng', reason: 'A tender, emotional exploration of familial secrets and quiet heartbreak.' },
      { title: 'Norwegian Wood', author: 'Haruki Murakami', reason: 'A melancholic, atmospheric portrait of youth, loss, and romantic grief.' },
      { title: 'Pachinko', author: 'Min Jin Lee', reason: 'A sweeping, emotionally rich multi-generational saga of hardship and love.' },
    ];
  }

  if (lower.includes('stress') || lower.includes('tired') || lower.includes('exhaust') || lower.includes('burnout')) {
    return [
      { title: 'A Psalm for the Wild-Built', author: 'Becky Chambers', reason: 'A deeply calming, restorative solace exploring purpose with a tea monk and a robot.' },
      { title: 'The Comfort Book', author: 'Matt Haig', reason: 'Gentle, short reflections and reminders that offer immediate soothing calm.' },
      { title: 'The Little Paris Bookshop', author: 'Nina George', reason: 'A slow-paced, charming literary prescription for tired souls on a floating barge.' },
      { title: 'Before the Coffee Gets Cold', author: 'Toshikazu Kawaguchi', reason: 'A peaceful, heartwarming Tokyo cafe fable about love and second chances.' },
      { title: 'The Blue Castle', author: 'L.M. Montgomery', reason: 'A delightfully cozy, liberating escape into the pine woods of Muskoka.' },
      { title: 'The Cat Who Saved Books', author: 'Sosuke Natsukawa', reason: 'A tranquil, bookish fable that celebrates the gentle quiet magic of reading.' },
      { title: 'Small Things Like These', author: 'Claire Keegan', reason: 'A quiet, luminous short novel of gentle moral beauty and warmth.' },
      { title: 'The Travelling Cat Chronicles', author: 'Hiro Arikawa', reason: 'A sweet, peaceful journey across Japan centered on companionship.' },
      { title: 'The Boy, the Mole, the Fox and the Horse', author: 'Charlie Mackesy', reason: 'Short, compassionate, beautifully illustrated reminders of kindness.' },
      { title: 'Convenience Store Woman', author: 'Sayaka Murata', reason: 'A comforting, delightfully quirky look at finding contentment on your own terms.' },
      { title: 'The Summer Book', author: 'Tove Jansson', reason: 'A peaceful, sun-warmed island sanctuary depicting an elder and granddaughter.' },
      { title: 'Peace Is Every Step', author: 'Thich Nhat Hanh', reason: 'Simple, grounding mindfulness meditations to restore internal calm.' },
    ];
  }

  if (lower.includes('bored')) {
    return [
      { title: 'Dark Matter', author: 'Blake Crouch', reason: 'A relentless, mind-bending sci-fi thriller that grabs you on page one.' },
      { title: 'The Silent Patient', author: 'Alex Michaelides', reason: 'A shocking psychological thriller packed with twists and high suspense.' },
      { title: 'Project Hail Mary', author: 'Andy Weir', reason: 'An exhilarating, fast-paced science mystery full of ingenuity and thrills.' },
      { title: 'Gone Girl', author: 'Gillian Flynn', reason: 'A razor-sharp, gripping masterpiece of psychological suspense.' },
      { title: 'Red Rising', author: 'Pierce Brown', reason: 'A high-octane, adrenaline-fueled space opera packed with fierce action.' },
      { title: 'The Martian', author: 'Andy Weir', reason: 'A gripping survival race against time that never slows down.' },
      { title: 'Verity', author: 'Colleen Hoover', reason: 'A twisted, pulse-pounding romantic thriller you cannot put down.' },
      { title: 'The 7½ Deaths of Evelyn Hardcastle', author: 'Stuart Turton', reason: 'A dazzling puzzle-box murder mystery combining high suspense.' },
      { title: 'Six of Crows', author: 'Leigh Bardugo', reason: 'A fast-paced, high-stakes impossible heist with an unforgettable crew.' },
      { title: 'The Da Vinci Code', author: 'Dan Brown', reason: 'The ultimate lightning-fast page-turner filled with codes and conspiracies.' },
      { title: 'Recursion', author: 'Blake Crouch', reason: 'A breathless, mind-scrambling thriller about memory and alternate realities.' },
      { title: 'The Girl with the Dragon Tattoo', author: 'Stieg Larsson', reason: 'A gripping, immersive mystery with relentless narrative drive.' },
    ];
  }

  if (lower.includes('lonely')) {
    return [
      { title: 'Eleanor Oliphant Is Completely Fine', author: 'Gail Honeyman', reason: 'A deeply relatable story of overcoming isolation through unexpected friendship.' },
      { title: 'The Midnight Library', author: 'Matt Haig', reason: 'A comforting fable about regrets, possibility, and finding our place in the universe.' },
      { title: 'The Elegance of the Hedgehog', author: 'Muriel Barbery', reason: 'A philosophical, tender tale of hidden souls finding companionship.' },
      { title: 'The Storied Life of A.J. Fikry', author: 'Gabrielle Zevin', reason: 'A heartwarming tribute to bookstores and how love finds us in solitary places.' },
      { title: 'The Lonely City', author: 'Olivia Laing', reason: 'A luminous, empathetic exploration of solitude and art in the modern world.' },
      { title: 'The Reading List', author: 'Sara Nisha Adams', reason: 'A moving story of an unlikely friendship sparked by library book recommendations.' },
      { title: 'The Humans', author: 'Matt Haig', reason: 'An endearing, outsider perspective on the beautiful absurdity of human connection.' },
      { title: 'Normal People', author: 'Sally Rooney', reason: 'A poignant, deeply intimate look at connection, vulnerability, and intimacy.' },
      { title: 'Klara and the Sun', author: 'Kazuo Ishiguro', reason: 'A touching story of devoted observation and the quiet longing for connection.' },
      { title: 'A Man Called Ove', author: 'Fredrik Backman', reason: 'Shows how small acts of neighborliness can break through the deepest loneliness.' },
      { title: 'The House in the Cerulean Sea', author: 'TJ Klune', reason: 'A celebration of chosen family for anyone who has ever felt cast aside.' },
      { title: 'A Gentleman in Moscow', author: 'Amor Towles', reason: 'A richly charming tale of creating an expansive, meaningful life within bounds.' },
    ];
  }

  if (lower.includes('anxious') || lower.includes('worry') || lower.includes('nervous')) {
    return [
      { title: 'The Comfort Book', author: 'Matt Haig', reason: 'Gentle, soothing fragments of hope that steady the mind during racing thoughts.' },
      { title: 'Reasons to Stay Alive', author: 'Matt Haig', reason: 'An empathetic, honest, and profoundly comforting memoir on surviving anxiety.' },
      { title: 'Braiding Sweetgrass', author: 'Robin Wall Kimmerer', reason: 'Lyrical, grounding indigenous wisdom that connects the soul to nature.' },
      { title: 'The Anthropocene Reviewed', author: 'John Green', reason: 'Affectionate, quiet essays celebrating the beauty in small everyday things.' },
      { title: 'The Tao of Pooh', author: 'Benjamin Hoff', reason: 'A delightfully simple, unstressed approach to navigating life without worry.' },
      { title: 'Bird by Bird', author: 'Anne Lamott', reason: 'A compassionate guide to taking challenges step by quiet step.' },
      { title: 'Big Magic', author: 'Elizabeth Gilbert', reason: 'Encouraging, fear-dispelling guidance on living beyond anxious perfectionism.' },
      { title: 'World of Wonders', author: 'Aimee Nezhukumatathil', reason: 'Vibrant, calming nature essays full of color, awe, and soothing curiosity.' },
      { title: 'Wintering', author: 'Katherine May', reason: 'A gentle permission slip to rest, recharge, and embrace quiet fallow periods.' },
      { title: 'How to Do Nothing', author: 'Jenny Odell', reason: 'A thoughtful, grounded perspective on reclaiming attention and finding peace.' },
      { title: 'The Book of Delights', author: 'Ross Gay', reason: 'Joyful, observational essays celebrating small moments of gratitude.' },
      { title: 'Peace Is Every Step', author: 'Thich Nhat Hanh', reason: 'Simple mindfulness practices that transform daily life into calm breathing room.' },
    ];
  }

  if (lower.includes('motivat') || lower.includes('inspire') || lower.includes('ambiti') || lower.includes('focus')) {
    return [
      { title: 'Atomic Habits', author: 'James Clear', reason: 'A practical, immensely motivating blueprint for transforming your daily habits.' },
      { title: 'Deep Work', author: 'Cal Newport', reason: 'An empowering guide on mastering focused success in a distracted world.' },
      { title: "Can't Hurt Me", author: 'David Goggins', reason: 'Raw, gritty determination that pushes mental endurance to the next level.' },
      { title: 'Shoe Dog', author: 'Phil Knight', reason: 'An honest, gripping memoir of grit, vision, and relentless entrepreneurial drive.' },
      { title: 'Mindset', author: 'Carol S. Dweck', reason: 'The groundbreaking psychology of growth and unlocking your true potential.' },
      { title: 'Grit', author: 'Angela Duckworth', reason: 'Compelling proof that passion and perseverance beat talent every time.' },
      { title: 'The War of Art', author: 'Steven Pressfield', reason: 'A fierce, uncompromising kick to break through creative resistance.' },
      { title: 'Essentialism', author: 'Greg McKeown', reason: 'The disciplined pursuit of less, doing only what truly matters.' },
      { title: "Man's Search for Meaning", author: 'Viktor Frankl', reason: 'A profound testament to the resilience of the human spirit and finding purpose.' },
      { title: 'Make Your Bed', author: 'William H. McRaven', reason: 'Simple, direct wisdom to take pride in small steps that change your world.' },
      { title: 'Start with Why', author: 'Simon Sinek', reason: 'Inspiring frameworks for leaders and creators who want to inspire others.' },
      { title: 'Drive', author: 'Daniel H. Pink', reason: 'Fascinating insights into what truly motivates us: autonomy, mastery, and purpose.' },
    ];
  }

  if (lower.includes('romantic') || lower.includes('love') || lower.includes('swoon')) {
    return [
      { title: 'Pride and Prejudice', author: 'Jane Austen', reason: 'The gold standard of witty banter, emotional tension, and timeless romance.' },
      { title: 'Book Lovers', author: 'Emily Henry', reason: 'A sharp, delightful romance for book nerds with irresistible chemistry.' },
      { title: 'The Seven Husbands of Evelyn Hugo', author: 'Taylor Jenkins Reid', reason: 'An unforgettable, glamorous epic of hidden love and lifelong devotion.' },
      { title: 'Beach Read', author: 'Emily Henry', reason: 'A touching, witty rivals-to-lovers story with genuine emotional depth.' },
      { title: 'Red, White & Royal Blue', author: 'Casey McQuiston', reason: 'An exuberant, joyous modern romance packed with humor and big heart.' },
      { title: 'Normal People', author: 'Sally Rooney', reason: 'A delicate, intoxicating story of mutual understanding between two young souls.' },
      { title: 'People We Meet on Vacation', author: 'Emily Henry', reason: 'A cozy, charming friends-to-lovers story filled with warmth and travel.' },
      { title: 'Outlander', author: 'Diana Gabaldon', reason: 'A sweeping, passionate historical fantasy romance full of high stakes.' },
      { title: 'Evvie Drake Starts Over', author: 'Linda Holmes', reason: 'A warm, mature romantic comedy about grief, friendship, and second chances.' },
      { title: "The Time Traveler's Wife", author: 'Audrey Niffenegger', reason: 'A breathtaking, bittersweet love story defying the constraints of time.' },
      { title: 'Call Me by Your Name', author: 'André Aciman', reason: 'A lush, sensual, deeply poetic ode to first love in the Italian summer.' },
      { title: 'The Song of Achilles', author: 'Madeline Miller', reason: 'A lyrical, breathtaking romance of epic proportions and devotion.' },
    ];
  }

  if (lower.includes('angry') || lower.includes('rage') || lower.includes('mad')) {
    return [
      { title: 'Yellowface', author: 'R.F. Kuang', reason: 'A razor-sharp, satirical page-turner channeling fury at publishing and identity.' },
      { title: 'Babel', author: 'R.F. Kuang', reason: 'A righteous, powerful academic fantasy dismantling colonial oppression.' },
      { title: 'The Power', author: 'Naomi Alderman', reason: 'A visceral, electrifying feminist thriller exploring what happens when power shifts.' },
      { title: 'Rage Becomes Her', author: 'Soraya Chemaly', reason: 'A validating, articulate manifesto on the power and purpose of women’s anger.' },
      { title: 'Drive Your Plow Over the Bones of the Dead', author: 'Olga Tokarczuk', reason: 'A fierce, eccentric environmental murder mystery with volcanic moral bite.' },
      { title: 'My Sister, the Serial Killer', author: 'Oyinkan Braithwaite', reason: 'A darkly comedic, razor-fast thriller with wicked bite.' },
      { title: 'Carrie', author: 'Stephen King', reason: 'The iconic, cathartic tale of righteous vengeance pushed past the breaking point.' },
      { title: 'The Girl with the Dragon Tattoo', author: 'Stieg Larsson', reason: 'A satisfying, relentless thriller where abusers face ruthless justice.' },
      { title: 'Fahrenheit 451', author: 'Ray Bradbury', reason: 'A burning, defiant critique of censorship and anti-intellectual apathy.' },
      { title: '1984', author: 'George Orwell', reason: 'The definitive anti-totalitarian rebellion against systemic lies.' },
      { title: 'Fight Club', author: 'Chuck Palahniuk', reason: 'A biting, anarchic satire of consumer alienation and aggressive frustration.' },
      { title: 'Native Son', author: 'Richard Wright', reason: 'An uncompromising, powerful indictment of systemic racial injustice.' },
    ];
  }

  return [
    { title: 'A Short History of Nearly Everything', author: 'Bill Bryson', reason: 'A delightful, witty, and wonder-filled journey through science and our universe.' },
    { title: 'Sapiens', author: 'Yuval Noah Harari', reason: 'A mind-expanding, sweeping account of human history and our rise to dominance.' },
    { title: 'Cosmos', author: 'Carl Sagan', reason: 'Lyrical, awe-inspiring, and optimistic reflections on our cosmic origins.' },
    { title: 'What If?', author: 'Randall Munroe', reason: 'Hilarious, scientifically thorough answers to absurd hypothetical questions.' },
    { title: 'The Order of Time', author: 'Carlo Rovelli', reason: 'Poetic, accessible modern physics that makes the nature of reality feel wondrous.' },
    { title: 'Entangled Life', author: 'Merlin Sheldrake', reason: 'A fascinating, mind-bending exploration of fungi and their hidden networks.' },
    { title: 'An Immense World', author: 'Ed Yong', reason: 'A dazzling safari into the secret animal senses that surround us.' },
    { title: 'Astrophysics for People in a Hurry', author: 'Neil deGrasse Tyson', reason: 'Bite-sized, engaging cosmos facts delivered with wit and clarity.' },
    { title: 'The Gene', author: 'Siddhartha Mukherjee', reason: 'A gripping, beautifully written scientific narrative of heredity and destiny.' },
    { title: 'Freakonomics', author: 'Steven Levitt & Stephen Dubner', reason: 'A playful, eye-opening investigation into the hidden incentives of daily life.' },
    { title: 'The Immortal Life of Henrietta Lacks', author: 'Rebecca Skloot', reason: 'A deeply human, moving science story of bioethics and discovery.' },
    { title: 'Six Easy Pieces', author: 'Richard Feynman', reason: 'Brilliant, joyful explanations of fundamental physics by a master teacher.' },
  ];
}

async function get12MoodBooksFromGemini(
  mood: string,
  avoid: string[] = [],
  shownBookIds: string[] = [],
  filters: DiscoverFilters = DEFAULT_FILTERS
): Promise<GeminiBookPick[]> {
  const ai = getGeminiClient();
  if (!ai || isGeminiRateLimited()) {
    return getDeterministic12Books(mood, avoid);
  }

  const prompt = `You are an expert literary curator.
Reader's requested mood: "${mood}"
Excluded topics or genres: ${avoid.join(', ') || 'none'}
Previously shown book titles to avoid repeating: ${shownBookIds.slice(-20).join(', ') || 'none'}
Hard requirements for every book: ${describeFiltersForPrompt(filters) || 'none'}

Pick 12 real, published, widely acclaimed books that match this exact mood and emotional intent.
For each book, write one concise sentence explaining how it fits this specific mood.
Return ONLY compact JSON array:
[
  {
    "title": "Exact Book Title",
    "author": "Author Name",
    "reason": "One-line sentence explaining why this book fits this mood."
  }
]`;

  try {
    const response = await invokeGeminiWithFallback(ai, prompt, {
      thinkingLevel: ThinkingLevel.LOW,
      responseMimeType: 'application/json',
    });
    const parsed = JSON.parse(response.text || '[]');
    if (Array.isArray(parsed) && parsed.length >= 6) {
      return parsed.slice(0, 12).map((item: any) => ({
        title: String(item.title || '').trim(),
        author: String(item.author || '').trim(),
        reason: String(item.reason || buildToneReason(undefined, mood)).trim(),
      }));
    }
  } catch (err: any) {
    if (err?.status === 429 || (typeof err?.message === 'string' && (err.message.includes('quota') || err.message.includes('429')))) {
      setGeminiRateLimitBackoff(45);
    }
  }

  return getDeterministic12Books(mood, avoid);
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
  const picks = await get12MoodBooksFromGemini(mood, avoid, shownBookIds, filters);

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
// Gemini picks 10 short accurate quotes under 20 words from well-known books
// ----------------------------------------------------
interface LiteraryQuote {
  quote: string;
  author: string;
  book: string;
  mood: string;
}

const DEFAULT_LITERARY_QUOTES: LiteraryQuote[] = [
  {
    quote: 'The sun is new each day.',
    author: 'Heraclitus',
    book: 'Fragments',
    mood: 'energize',
  },
  {
    quote: 'Quiet minds cannot be perplexed or frightened, but go on in fortune or misfortune.',
    author: 'Robert Louis Stevenson',
    book: 'Essays',
    mood: 'calm',
  },
  {
    quote: 'There is no charm equal to tenderness of heart.',
    author: 'Jane Austen',
    book: 'Emma',
    mood: 'romantic',
  },
  {
    quote: 'I took a deep breath and listened to the old brag of my heart.',
    author: 'Sylvia Plath',
    book: 'The Bell Jar',
    mood: 'reflective',
  },
  {
    quote: 'I would always rather be happy than dignified.',
    author: 'Charlotte Brontë',
    book: 'Jane Eyre',
    mood: 'curious',
  },
  {
    quote: 'You do not have to be good. You only have to let the soft animal of your body love what it loves.',
    author: 'Mary Oliver',
    book: 'Wild Geese',
    mood: 'calm',
  },
  {
    quote: 'Tomorrow is fresh, with no mistakes in it yet.',
    author: 'L.M. Montgomery',
    book: 'Anne of Green Gables',
    mood: 'energize',
  },
  {
    quote: 'I am no bird; and no net ensnares me; I am a free human being.',
    author: 'Charlotte Brontë',
    book: 'Jane Eyre',
    mood: 'energize',
  },
  {
    quote: 'Whatever our souls are made of, his and mine are the same.',
    author: 'Emily Brontë',
    book: 'Wuthering Heights',
    mood: 'romantic',
  },
  {
    quote: 'The soul should always stand ajar, ready to welcome the ecstatic experience.',
    author: 'Emily Dickinson',
    book: 'Poems',
    mood: 'reflective',
  },
];

export async function getQuotes(mood: string, timeOfDay: string): Promise<LiteraryQuote[]> {
  const ai = getGeminiClient();
  if (!ai || isGeminiRateLimited()) {
    return DEFAULT_LITERARY_QUOTES;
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

Return ONLY compact JSON array of 10 items:
[
  {
    "quote": "Quote text under 20 words.",
    "author": "Author Name",
    "book": "Book Title",
    "mood": "calm | reflective | energize | romantic | curious"
  }
]`;

  try {
    const response = await invokeGeminiWithFallback(ai, prompt, {
      preferredModel: 'gemini-2.5-flash',
      temperature: 0.4,
      thinkingLevel: ThinkingLevel.LOW,
      responseMimeType: 'application/json',
    });

    const parsed = JSON.parse(response.text || '[]');
    if (Array.isArray(parsed) && parsed.length > 0) {
      const cleanQuotes = parsed
        .slice(0, 10)
        .map((item: any) => ({
          quote: String(item.quote || '')
            .replace(/^["'“”]|["'“”]$/g, '')
            .trim(),
          author: String(item.author || '').trim(),
          book: String(item.book || '').trim(),
          mood: ['calm', 'reflective', 'energize', 'romantic', 'curious'].includes(item.mood)
            ? item.mood
            : 'reflective',
        }))
        .filter((q) => q.quote && q.author);

      if (cleanQuotes.length >= 5) {
        return cleanQuotes;
      }
    }
  } catch (err: any) {
    if (err?.status === 429 || (typeof err?.message === 'string' && (err.message.includes('quota') || err.message.includes('429')))) {
      setGeminiRateLimitBackoff(45);
    }
  }
  return DEFAULT_LITERARY_QUOTES;
}

export interface PipelinePayload {
  success: boolean;
  needsClarification: boolean;
  recommendations: any[];
  candidateCount: number;
  cached?: boolean;
}

/** Gemini picks 12 real books for the mood; Google Books / Open Library verify them. */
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
  };

  if (recommendations.length > 0) {
    pipelineCache.set(cacheKey, { data: payload, timestamp: Date.now() });
  }
  return payload;
}
