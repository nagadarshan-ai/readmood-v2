/**
 * Bookprint: a picture made from a reader's book, mood and pages, which they post from
 * their own account. What a Bookprint says, and the shape of its fingerprint, live
 * here; src/bookprint draws it.
 */
import { getMood, type MoodId } from './moodMemory/moods.ts';

/** Printed on every picture. */
export const SITE_HOST = 'readmood-v2.vercel.app';

/** The reader's own words, added to the ready-made message. */
export const THOUGHTS_MAX = 300;

/** WhatsApp, LinkedIn and X all show this shape large. */
export const WIDE_PICTURE = { width: 1200, height: 630 } as const;

export const BOOKPRINT_KINDS = ['mood', 'finished', 'reader'] as const;
export type BookprintKind = (typeof BOOKPRINT_KINDS)[number];

export interface BookprintBook {
  title: string;
  authors: string[];
  pages: number | null;
  coverUrl?: string;
  isbn?: string;
  coverBgColor?: string;
  coverTextColor?: string;
}

/**
 * Only what the reader chose to show. Anything hidden is null here, so it can't reach
 * the picture, the message or the pattern of the print.
 */
export type Bookprint = { name: string | null } & (
  | { kind: 'mood'; book: BookprintBook; mood: MoodId | null }
  /** `earlier`: read before ReadMood, so the message doesn't say "just". */
  | { kind: 'finished'; book: BookprintBook; minutes: number | null; earlier: boolean }
  | { kind: 'reader'; books: number | null; minutes: number | null; mood: MoodId | null; languages: string[] }
);

/** A public link made before the picture went straight into the post. They still work until turned off. */
export interface BookprintLink {
  id: string;
  kind: BookprintKind;
  title: string | null;
  createdAt: string;
}

export function readingTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h} hr` : '', m || !h ? `${m} min` : ''].filter(Boolean).join(' ');
}

export const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------------------
// The message

export const MESSAGE_LANGUAGES = [
  { id: 'en', name: 'English' },
  { id: 'hi', name: 'हिन्दी' },
  { id: 'kn', name: 'ಕನ್ನಡ' },
] as const;
export type MessageLanguage = (typeof MESSAGE_LANGUAGES)[number]['id'];

/** Whole phrases that don't depend on the reader's gender. */
const FELT: Record<Exclude<MessageLanguage, 'en'>, Record<MoodId, string>> = {
  hi: {
    stressed: 'मन में तनाव था',
    anxious: 'मन में बेचैनी थी',
    sad: 'मन उदास था',
    tired: 'बहुत थकान थी',
    bored: 'बोरियत हो रही थी',
    calm: 'मन शांत था',
    content: 'मन खुश था',
    inspired: 'मन में नया जोश था',
  },
  kn: {
    stressed: 'ನನಗೆ ಒತ್ತಡವಾಗಿತ್ತು',
    anxious: 'ನನಗೆ ಆತಂಕವಾಗಿತ್ತು',
    sad: 'ಮನಸ್ಸಿಗೆ ಬೇಸರವಾಗಿತ್ತು',
    tired: 'ನನಗೆ ತುಂಬಾ ದಣಿವಾಗಿತ್ತು',
    bored: 'ನನಗೆ ಬೋರ್ ಆಗಿತ್ತು',
    calm: 'ಮನಸ್ಸು ಶಾಂತವಾಗಿತ್ತು',
    content: 'ಮನಸ್ಸು ಖುಷಿಯಾಗಿತ್ತು',
    inspired: 'ಮನಸ್ಸಿನಲ್ಲಿ ಹೊಸ ಉತ್ಸಾಹವಿತ್ತು',
  },
};

const TIME: Record<MessageLanguage, (minutes: number) => string> = {
  en: readingTime,
  hi: (min) => [min >= 60 && `${Math.floor(min / 60)} घंटे`, (min % 60 || min < 60) && `${min % 60} मिनट`].filter(Boolean).join(' '),
  kn: (min) => [min >= 60 && `${Math.floor(min / 60)} ಗಂಟೆ`, (min % 60 || min < 60) && `${min % 60} ನಿಮಿಷ`].filter(Boolean).join(' '),
};

/** The ready-made part, and a question to end on when the reader adds no thoughts. */
interface Words {
  opening: string;
  question: string;
}

function moodWords(title: string, mood: MoodId | null, lang: MessageLanguage): Words {
  if (lang === 'hi') {
    return mood
      ? { opening: `${FELT.hi[mood]}, इसलिए मेरी अगली किताब है ${title}।`, question: 'ऐसे दिन आप क्या पढ़ते हैं?' }
      : { opening: `मेरी अगली किताब है ${title}।`, question: 'इसके बाद क्या पढ़ूँ?' };
  }
  if (lang === 'kn') {
    return mood
      ? { opening: `${FELT.kn[mood]}. ಅದಕ್ಕೆ ನನ್ನ ಮುಂದಿನ ಪುಸ್ತಕ ${title}.`, question: 'ಇಂಥ ದಿನ ನೀವು ಏನು ಓದುತ್ತೀರಿ?' }
      : { opening: `ನನ್ನ ಮುಂದಿನ ಪುಸ್ತಕ ${title}.`, question: 'ಇದರ ನಂತರ ಏನು ಓದಲಿ?' };
  }
  return mood
    ? { opening: `I felt ${getMood(mood).label.toLowerCase()}, so my next read is ${title}.`, question: 'What do you read when you feel this way?' }
    : { opening: `My next read is ${title}.`, question: 'What should I read after it?' };
}

function finishedWords({ title, pages }: BookprintBook, minutes: number | null, earlier: boolean, lang: MessageLanguage): Words {
  const time = minutes ? TIME[lang](minutes) : '';
  if (lang === 'hi') {
    const facts = pages && time ? ` ${time} में ${pages} पन्ने।` : pages ? ` ${pages} पन्ने।` : time ? ` ${time} की पढ़ाई।` : '';
    return { opening: `${earlier ? `मैंने ${title} पढ़ी है!` : `मैंने अभी-अभी ${title} पढ़ी!`}${facts}`, question: 'अब क्या पढ़ूँ?' };
  }
  if (lang === 'kn') {
    const facts = pages && time ? ` ಓದಿದ ಸಮಯ ${time}, ಒಟ್ಟು ${pages} ಪುಟ.` : pages ? ` ಒಟ್ಟು ${pages} ಪುಟ.` : time ? ` ಓದಿದ ಸಮಯ ${time}.` : '';
    return { opening: `${earlier ? `ನಾನು ${title} ಓದಿದ್ದೇನೆ!` : `ನಾನು ಈಗಷ್ಟೇ ${title} ಓದಿದೆ!`}${facts}`, question: 'ಮುಂದೆ ಏನು ಓದಲಿ?' };
  }
  const count = pages ? counted(pages, 'page', 'pages') : '';
  const facts = count && time ? ` ${count} in ${time}.` : count ? ` ${count}.` : time ? ` ${time} of reading.` : '';
  return { opening: `I ${earlier ? 'read' : 'just read'} ${title}!${facts}`, question: 'What should I read next?' };
}

function readerWords(books: number | null, minutes: number | null, lang: MessageLanguage): Words {
  const time = minutes ? TIME[lang](minutes >= 60 ? minutes - (minutes % 60) : minutes) : '';
  if (lang === 'hi') {
    const facts = [books && `${books} ${books === 1 ? 'किताब' : 'किताबें'}`, time && `${time} की पढ़ाई`].filter(Boolean).join(', ');
    return { opening: facts ? `अब तक ${facts}।` : 'यह है मेरा Bookprint।', question: 'आप कैसे पाठक हैं?' };
  }
  if (lang === 'kn') {
    const facts = [books && `${books} ಪುಸ್ತಕ`, time && `${time} ಓದು`].filter(Boolean).join(', ');
    return { opening: facts ? `ಇಲ್ಲಿಯವರೆಗೆ ${facts}.` : 'ಇದು ನನ್ನ Bookprint.', question: 'ನೀವು ಎಂಥ ಓದುಗರು?' };
  }
  const facts = [books && counted(books, 'book', 'books'), time && `${time} of reading`].filter(Boolean).join(' and ');
  return { opening: facts ? `${facts} so far.` : 'This is me as a reader.', question: 'What kind of reader are you?' };
}

/**
 * ReadMood tracks the books people read and recommends books for their mood. Nobody reads
 * a book on it, so no wording may say so.
 */
const SIGNATURE: Record<MessageLanguage, { tracked: string; recommended: string; forMyMood: string }> = {
  en: { tracked: 'Tracked on ReadMood.', recommended: 'Recommended by ReadMood.', forMyMood: 'Recommended for my mood by ReadMood.' },
  hi: { tracked: 'ReadMood पर ट्रैक किया।', recommended: 'ReadMood का सुझाव।', forMyMood: 'मेरे मूड के लिए ReadMood का सुझाव।' },
  kn: { tracked: 'ReadMood ನಲ್ಲಿ ಟ್ರ್ಯಾಕ್ ಮಾಡಿದ್ದು.', recommended: 'ReadMood ಸೂಚಿಸಿದ ಪುಸ್ತಕ.', forMyMood: 'ನನ್ನ ಮೂಡ್‌ಗೆ ReadMood ಸೂಚಿಸಿದ ಪುಸ್ತಕ.' },
};

export function messageWords(print: Bookprint, lang: MessageLanguage): Words & { signature: string } {
  const words =
    print.kind === 'mood'
      ? moodWords(print.book.title, print.mood, lang)
      : print.kind === 'finished'
        ? finishedWords(print.book, print.minutes, print.earlier, lang)
        : readerWords(print.books, print.minutes, lang);
  const about = print.kind !== 'mood' ? 'tracked' : print.mood ? 'forMyMood' : 'recommended';
  return { ...words, signature: `${SIGNATURE[lang][about]} #Bookprint` };
}

/** The whole post. There is no link in it: the picture has the site's address. */
export function bookprintMessage(print: Bookprint, lang: MessageLanguage, thoughts = ''): string {
  const { opening, question, signature } = messageWords(print, lang);
  return `${opening} ${thoughts.trim() || question}\n\n${signature}`;
}

// ---------------------------------------------------------------------------
// Where it is posted

export const PLATFORMS = ['WhatsApp', 'Instagram', 'LinkedIn', 'X'] as const;
export type Platform = (typeof PLATFORMS)[number];

/** Opens each app's own "new post" screen. The reader still presses Post or Send. */
export function postHref(platform: Exclude<Platform, 'Instagram'>, message: string): string {
  const text = encodeURIComponent(message);
  if (platform === 'WhatsApp') return `https://wa.me/?text=${text}`;
  if (platform === 'X') return `https://x.com/intent/tweet?text=${text}`;
  // Not documented by LinkedIn, whose official address takes a link and no message.
  return `https://www.linkedin.com/feed/?shareActive=true&text=${text}`;
}

/** What a link's page and preview say. The mood is only ever in the picture. */
export function linkText(kind: BookprintKind, title: string | null): { heading: string; title: string } {
  if (kind === 'mood') return { heading: 'A friend found this book on ReadMood', title: title || 'A book for my mood' };
  if (kind === 'finished') return { heading: 'A friend finished this book', title: title || 'A book I finished' };
  return { heading: 'A friend tracks their reading on ReadMood', title: 'What kind of reader are you?' };
}

// ---------------------------------------------------------------------------
// The fingerprint

/** 0 is smooth, 1 is jagged. */
const ROUGHNESS: Record<MoodId, number> = {
  stressed: 1,
  anxious: 0.8,
  inspired: 0.45,
  sad: 0.3,
  bored: 0.2,
  tired: 0.15,
  content: 0.05,
  calm: 0,
};

export interface PrintShape {
  seed: string;
  roughness: number;
  /** Gap between ridges, as a share of the print's width: a long book has tighter ridges. */
  spacing: number;
}

/** `reader` is the account's id: it makes two readers of one book differ, and can't be read back. */
export function printShape(print: Bookprint, reader: string): PrintShape {
  const facts =
    print.kind === 'reader'
      ? [print.books, print.minutes, print.mood, ...print.languages]
      : [print.book.title, ...print.book.authors, print.book.pages, print.kind === 'mood' ? print.mood : print.minutes];
  const pages = print.kind === 'reader' ? 300 : print.book.pages ?? 300;
  return {
    seed: [reader, print.kind, ...facts].join('|'),
    roughness: print.kind !== 'finished' && print.mood ? ROUGHNESS[print.mood] : 0,
    spacing: 0.066 - 0.02 * Math.min(1, pages / 900),
  };
}

/** Same seed, same numbers (FNV-1a into mulberry32). */
function randomFrom(seed: string): () => number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Point = [x: number, y: number];

/** The ridges, as lines of points inside a `width` × `height` box, around a clear middle. */
export function ridges({ seed, roughness, spacing }: PrintShape, width: number, height: number): Point[][] {
  const random = randomFrom(seed);
  const FULL = Math.PI * 2;
  const step = width * spacing;
  const inner = width * 0.28;
  const edge = width * 0.486;
  const phase = [random(), random(), random()].map((r) => r * FULL);
  const bend = [0.5 + random() / 2, 0.5 + random() / 2];
  const lines: Point[][] = [];
  const count = Math.floor((edge - inner) / step) + 1;
  for (let i = 0; i < count; i++) {
    const radius = inner + i * step;
    const strength = 0.35 + (0.65 * i) / Math.max(1, count - 1);
    const gaps = Array.from({ length: 1 + Math.floor(random() * 3) }, () => ({ at: random() * FULL, half: 0.1 + random() * 0.1 }));
    let line: Point[] = [];
    const end = () => {
      if (line.length > 4) lines.push(line);
      line = [];
    };
    for (let s = 0; s <= 180; s++) {
      const angle = (s / 180) * FULL;
      if (gaps.some(({ at, half }) => Math.abs(((angle - at + Math.PI * 3) % FULL) - Math.PI) < half)) {
        end();
        continue;
      }
      const wave = step * 0.28 * (1 - 0.4 * roughness) * (bend[0] * Math.sin(3 * angle + phase[0]) + bend[1] * Math.sin(2 * angle + phase[1]));
      const zigzag = roughness * step * 0.34 * (2 / Math.PI) * Math.asin(Math.sin(15 * angle + phase[2]));
      const r = Math.min(edge, radius + (wave + zigzag) * strength);
      line.push([width / 2 + r * Math.cos(angle), height / 2 + r * (height / width) * Math.sin(angle)]);
    }
    end();
  }
  return lines;
}

// ---------------------------------------------------------------------------
// Covers. Google Books doesn't let a page draw its pictures into a new one, so the
// Bookprint gets them through GET /api/cover, which takes only these ids, never an address.

export const COVER_IDS = {
  /** Google Books volume id. */
  gb: /^[\w-]{6,40}$/,
  /** Open Library cover number. */
  ol: /^\d{1,12}$/,
  isbn: /^(\d{9}[\dX]|\d{13})$/,
} as const;

/** The /api/cover address for a book, or null when it has no cover we know how to fetch. */
export function coverPath(book: Pick<BookprintBook, 'coverUrl' | 'isbn'>): string | null {
  const path = (key: keyof typeof COVER_IDS, id: string | null | undefined) =>
    id && COVER_IDS[key].test(id) ? `/api/cover?${key}=${id}` : null;
  let found: string | null = null;
  try {
    const url = new URL(book.coverUrl || '');
    if (/^books\.google\.(com?\.[a-z]{2}|[a-z]{2,3})$/.test(url.hostname)) found = path('gb', url.searchParams.get('id'));
    if (url.hostname === 'covers.openlibrary.org') {
      const [, kind, id] = url.pathname.match(/^\/b\/(id|isbn)\/([^/]+?)(?:-[SML])?\.jpg$/) ?? [];
      found = path(kind === 'isbn' ? 'isbn' : 'ol', id);
    }
  } catch {
    // No cover address, or not a real one: try the ISBN.
  }
  return found ?? path('isbn', book.isbn?.replace(/[\s-]/g, '').toUpperCase());
}
