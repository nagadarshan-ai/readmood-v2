import type { Book, BookRecommendation, MatchStrength } from './types';
import { CATALOG_BOOKS } from './catalog.ts';
import { buildBookReason, buildMoodProfile, MoodProfile } from '../../shared/moodProfile.ts';
import { toOverview } from '../../shared/text.ts';

export interface ScoredBook {
  book: Book;
  score: number;
}

function countHits(haystack: string, keywords: string[]): number {
  return keywords.reduce((n, k) => (haystack.includes(k) ? n + 1 : n), 0);
}

/**
 * Score one catalogue book against a mood profile using its mood, themes,
 * categories, summary and page count. Higher is a better fit.
 */
export function scoreBookForMood(book: Book, profile: MoodProfile): number {
  let score = 0;

  // 1. Catalogue mood vs. requested mood (strongest signal).
  score += (profile.moodWeights[book.mood] ?? 0) * 2;

  // 2. Themes and categories are curated, so they count more than summary words;
  //    the primary mood's topic words count more than secondary ones.
  const tagText = [...book.themes, ...book.categories].join(' ').toLowerCase();
  score += Math.min(countHits(tagText, profile.keywords), 3) * 2.5;
  score += Math.min(countHits(tagText, profile.secondaryKeywords), 2) * 1;
  const allKeywords = [...profile.keywords, ...profile.secondaryKeywords];
  score += Math.min(countHits(book.summary.toLowerCase(), allKeywords), 2) * 0.5;

  // 3. Length: short reads for "fast-paced" or "tired", long ones for "immersive".
  const pages = book.pages || 300;
  if (profile.length === 'short') {
    if (pages <= 250) score += 3;
    else if (pages <= 320) score += 1.5;
    else if (pages >= 450) score -= 4;
  } else if (profile.length === 'long') {
    if (pages >= 450) score += 2;
    else if (pages <= 200) score -= 1;
  }

  // 4. Energy: high-energy moods favour brisk, spirited books; low-energy ones favour calm, light reads.
  if (profile.energy === 'high') {
    if (book.mood === 'motivated' || book.mood === 'funny') score += 1.5;
    if (pages <= 300) score += 1;
  } else if (profile.energy === 'low') {
    if (book.mood === 'calm' || book.mood === 'funny') score += 1.5;
    // Don't penalise emotional books when the request itself asks for emotion (e.g. romance).
    if (book.mood === 'emotional' && (profile.moodWeights.emotional ?? 0) <= 0) score -= 1;
    if (pages <= 280) score += 1;
  }

  // 5. Small tie-breaker for well-rated titles.
  if (book.rating) score += (book.rating - 3.5) * 0.2;
  return score;
}

function labelFor(score: number, rank: number, best: number): MatchStrength {
  if (rank === 0 || score >= Math.max(5, best * 0.8)) return 'Strong match';
  if (score >= Math.max(2, best * 0.45)) return 'Good match';
  return 'Worth a look';
}

export interface MoodFallbackOptions {
  avoid?: string[];
  excludeIds?: Set<string> | string[];
  /** Optional hard filters, applied before scoring. */
  filter?: (book: Book) => boolean;
  limit?: number;
  catalog?: Book[];
}

/**
 * Offline picks: rank the local catalogue for the user's mood text when the
 * live recommendations API fails or times out.
 */
export function getMoodFallbackRecommendations(moodText: string, options: MoodFallbackOptions = {}): BookRecommendation[] {
  const profile = buildMoodProfile(moodText);
  const avoid = (options.avoid || []).map((a) => a.trim().toLowerCase()).filter(Boolean);
  const exclude = new Set(options.excludeIds || []);
  const catalog = options.catalog || CATALOG_BOOKS;
  const limit = options.limit ?? 5;

  const eligible = catalog.filter((book) => {
    if (options.filter && !options.filter(book)) return false;
    if (avoid.length > 0) {
      const text = `${book.title} ${book.authors.join(' ')} ${book.categories.join(' ')} ${book.themes.join(' ')}`.toLowerCase();
      if (avoid.some((a) => text.includes(a))) return false;
    }
    return true;
  });

  // Prefer books not shown yet, but never return an empty list just because everything was seen.
  const unseen = eligible.filter((b) => !exclude.has(b.id));
  const pool = unseen.length >= Math.min(limit, eligible.length) ? unseen : eligible;

  const ranked: ScoredBook[] = pool
    .map((book) => ({ book, score: scoreBookForMood(book, profile) }))
    .sort((a, b) => b.score - a.score || a.book.pages - b.book.pages);

  const best = ranked[0]?.score ?? 0;
  return ranked.slice(0, limit).map(({ book, score }, rank) => ({
    book,
    matchLabel: labelFor(score, rank, best),
    reason: buildBookReason(book, profile),
    whyItFits: [
      book.pages <= 250 ? `Short read · ${book.pages} pages` : `${book.pages} pages`,
      book.themes[0] ? `Themes of ${book.themes[0].toLowerCase()}` : book.categories[0],
    ].filter(Boolean),
    twoLineOverview: toOverview(book.summary),
  }));
}
