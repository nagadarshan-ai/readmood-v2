/**
 * Gift books: trusted snapshots, verification and "for someone else" suggestions.
 *
 * Only real books are ever offered: the app's own catalogue, or volumes
 * verified against Google Books / Open Library. The pipeline's unverified
 * placeholders (ids starting "rec_") are dropped.
 *
 * Reasons are written from the book alone, never from the situation, because
 * the recipient sees them.
 */
import { CATALOG_BOOKS } from '../../src/api/catalog.ts';
import { getMoodFallbackRecommendations } from '../../src/api/moodFallback.ts';
import { toOverview } from '../../shared/text.ts';
import { DEFAULT_FILTERS, DiscoverFilters } from '../../shared/filters.ts';
import { GiftBookSnapshot, GiftLanguage, GiftStoreLink, SuggestedBook } from '../../shared/gifts/config.ts';
import { classifySituation, COMFORT_AVOID, SituationSignals } from '../../shared/gifts/safety.ts';
import { getPipelineRecommendations, googleBooksUrl, normalizeGoogleBooksVolume } from '../core.ts';
import { httpsUrl } from '../../shared/safeUrl.ts';

type AnyBook = Record<string, any>;

const TONE: Record<string, string> = {
  calm: 'Gentle',
  motivated: 'Uplifting',
  reflective: 'Thoughtful',
  funny: 'Witty',
  emotional: 'Heartfelt',
};

const HEX = /^#[0-9a-fA-F]{3,8}$/;
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function isVerifiedBook(book: AnyBook | undefined | null): boolean {
  if (!book || typeof book.id !== 'string' || !str(book.title, 200)) return false;
  if (book.id.startsWith('rec_')) return false; // unverified placeholder
  return book.id.startsWith('gb_') || book.id.startsWith('ol_') || CATALOG_BOOKS.some((b) => b.id === book.id);
}

/** Builds the frozen snapshot stored on a gift. Input is any normalised book object. */
export function toSnapshot(book: AnyBook): GiftBookSnapshot {
  const links: GiftStoreLink[] = [];
  const seen = new Set<string>();
  for (const p of Array.isArray(book.prices) ? book.prices : []) {
    const url = httpsUrl(p?.url);
    const platform = str(p?.platform, 40);
    if (!url || !platform || seen.has(platform)) continue;
    seen.add(platform);
    const price = typeof p.price === 'number' && Number.isFinite(p.price) && p.price > 0 ? Math.round(p.price) : null;
    links.push({ platform, url, price, currency: str(p.currency, 4) || 'INR' });
    if (links.length >= 6) break;
  }
  const prices = links.filter((l) => l.price !== null && l.currency === 'INR').map((l) => l.price as number);
  const pages = typeof book.pages === 'number' && book.pages > 0 && !book.pagesEstimated ? Math.round(book.pages) : null;
  return {
    id: str(book.id, 120),
    title: str(book.title, 200),
    authors: (Array.isArray(book.authors) ? book.authors : []).map((a: unknown) => str(a, 100)).filter(Boolean).slice(0, 3),
    coverUrl: httpsUrl(book.coverUrl),
    language: str(book.language, 30) || 'English',
    pages,
    tone: TONE[book.mood] || 'Thoughtful',
    synopsis: toOverview(str(book.summary, 2000)).slice(0, 320),
    links,
    minPrice: prices.length ? Math.min(...prices) : null,
    coverBgColor: HEX.test(book.coverBgColor) ? book.coverBgColor : '#2F4858',
    coverTextColor: HEX.test(book.coverTextColor) ? book.coverTextColor : '#FFFFFF',
  };
}

/** One neutral line about the book itself — safe for the recipient to read. */
export function bookReason(s: GiftBookSnapshot, fiction: boolean | undefined): string {
  const tone = s.tone.toLowerCase();
  const noun = fiction === false ? 'nonfiction read' : s.pages && s.pages < 200 ? 'short novel' : 'novel';
  const lang = s.language && s.language !== 'English' ? ` in ${s.language}` : '';
  const length = !s.pages
    ? 'to read at your own pace'
    : s.pages < 200
      ? 'easy to finish in an evening or two'
      : s.pages <= 400
        ? 'good company for a week or so'
        : 'one to sink into slowly';
  const article = /^[aeiou]/.test(tone) ? 'An' : 'A';
  return `${article} ${tone} ${noun}${lang}, ${length}.`;
}

function darkForComfort(book: AnyBook): boolean {
  const text = [book.title, ...(book.categories || []), ...(book.themes || []), book.summary].join(' ');
  return COMFORT_AVOID.test(text);
}

/** Resolves a book id from the detail page to a verified book, or null. */
export async function resolveVerifiedBook(bookId: string, fetchImpl: typeof fetch = fetch): Promise<AnyBook | null> {
  const local = CATALOG_BOOKS.find((b) => b.id === bookId);
  if (local) return local;
  if (bookId.startsWith('gb_')) {
    const volumeId = bookId.slice(3);
    if (!/^[A-Za-z0-9_-]{4,40}$/.test(volumeId)) return null;
    try {
      const res = await fetchImpl(googleBooksUrl(`volumes/${encodeURIComponent(volumeId)}`), {
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return null;
      const book = normalizeGoogleBooksVolume(await res.json());
      return isVerifiedBook(book) ? book : null;
    } catch {
      return null;
    }
  }
  return null;
}

export interface SuggestInput {
  situation: string;
  language?: GiftLanguage;
  bookId?: string;
}

export interface SuggestResult {
  suggestions: SuggestedBook[];
  signals: SituationSignals;
}

const PIPELINE_TIMEOUT_MS = 18_000;

/** The text sent to the recommendation pipeline. In a crisis the raw situation is not sent at all. */
export function giftPipelineRequest(situation: string, signals: SituationSignals): string {
  if (signals.crisis) return 'gentle, comforting, hopeful books for a friend going through a very hard time';
  if (signals.comfort) {
    return `a comforting, gentle, hopeful book to gift a friend who is having a hard time (${situation}). Warm and kind, nothing bleak.`;
  }
  return `a book to gift a friend: ${situation}`;
}

export async function suggestGiftBooks(input: SuggestInput): Promise<SuggestResult> {
  const signals = classifySituation(input.situation);
  const filters: DiscoverFilters = { ...DEFAULT_FILTERS, language: input.language ?? 'any' };
  const avoid = signals.comfort ? ['tragedy', 'death', 'grief', 'violence', 'war', 'abuse', 'horror'] : [];

  const picks: AnyBook[] = [];
  const seen = new Set<string>();
  const add = (book: AnyBook | null | undefined) => {
    if (!book || !isVerifiedBook(book)) return;
    if (signals.comfort && darkForComfort(book)) return;
    const titleKey = String(book.title).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
    if (seen.has(book.id) || seen.has(titleKey)) return;
    seen.add(book.id);
    seen.add(titleKey);
    picks.push(book);
  };

  if (input.bookId) add(await resolveVerifiedBook(input.bookId));

  try {
    const live = await Promise.race([
      getPipelineRecommendations(giftPipelineRequest(input.situation, signals), avoid, [], filters, { localReasons: false }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), PIPELINE_TIMEOUT_MS)),
    ]);
    for (const rec of live?.recommendations ?? []) add(rec?.book);
  } catch {
    // Fall through to the catalogue.
  }

  if (picks.length < 3) {
    const query = signals.comfort ? 'calm, gentle and cozy, cheer me up' : input.situation;
    const byLanguage = (relaxed: boolean) =>
      getMoodFallbackRecommendations(query, {
        limit: 15,
        filter: (b) => relaxed || !input.language || b.language === input.language,
      });
    for (const rec of byLanguage(false)) add(rec.book);
    if (picks.length < 3) for (const rec of byLanguage(true)) add(rec.book);
  }

  return {
    signals,
    suggestions: picks.slice(0, 3).map((book, index) => {
      const snapshot = toSnapshot(book);
      return { index, book: snapshot, reason: bookReason(snapshot, book.fiction) };
    }),
  };
}
