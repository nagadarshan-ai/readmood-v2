import { BookRecommendation } from './types';
import { saveDiscoveredBooks } from './discoveredBooks';
import { getMoodFallbackRecommendations } from './moodFallback';
import { DEFAULT_FILTERS, DiscoverFilters, filtersKey, matchesFilters } from '../../shared/filters.ts';
import { isMoodId, MoodId } from '../../shared/moodMemory/moods.ts';
import { auth } from './firebase';
import { readCache, removeCache, writeCache } from './readerCache';
import { authHeader, postJson } from './http';

// In-memory set of book IDs shown during this user session to prevent repetition
const sessionShownBookIds = new Set<string>();

export function getShownBookIds(): string[] {
  return Array.from(sessionShownBookIds);
}

export function markBookAsShown(id: string): void {
  if (id) sessionShownBookIds.add(id);
}

export function markBooksAsShown(ids: string[]): void {
  ids.forEach((id) => {
    if (id) sessionShownBookIds.add(id);
  });
}

export function clearShownBookIds(): void {
  sessionShownBookIds.clear();
}

// ----------------------------------------------------
// 30-MINUTE CLIENT CACHE (MEMORY + LOCALSTORAGE)
// ----------------------------------------------------
const CLIENT_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
/** Abort the live request after this long and fall back to offline mood picks. */
const PIPELINE_TIMEOUT_MS = 25_000;
/** Fewer live results than this get topped up with catalogue picks. */
const MIN_LIVE_RESULTS = 3;
const memoryCache = new Map<string, { data: PipelineResponse; timestamp: number }>();

function buildCacheKey(request: string, avoid: string[] = []): string {
  const normReq = request.trim().toLowerCase();
  const normAvoid = [...avoid].map((a) => a.trim().toLowerCase()).sort().join(',');
  return `${normReq}__${normAvoid}`;
}

/** Per-account: results can be personalised (Mood Memory) and reveal what was searched. */
const pipeName = (key: string) => `pipe:${key}` as const;
const memKeyFor = (key: string) => `${auth.currentUser?.uid || 'visitor'}|${key}`;

export function getCachedPipelineResult(request: string, avoid: string[] = []): PipelineResponse | null {
  const key = buildCacheKey(request, avoid);

  // 1. Check in-memory cache (keyed by account too)
  const memKey = memKeyFor(key);
  const inMem = memoryCache.get(memKey);
  if (inMem && Date.now() - inMem.timestamp < CLIENT_CACHE_TTL_MS) {
    return inMem.data;
  }

  // 2. Check this account's local cache
  const parsed = readCache<{ timestamp?: number; data?: PipelineResponse } | null>(pipeName(key), null);
  if (parsed) {
    if (typeof parsed.timestamp === 'number' && parsed.data && Date.now() - parsed.timestamp < CLIENT_CACHE_TTL_MS) {
      memoryCache.set(memKey, { data: parsed.data, timestamp: parsed.timestamp });
      return parsed.data;
    }
    removeCache(pipeName(key));
  }

  return null;
}

export function setCachedPipelineResult(request: string, avoid: string[] = [], data: PipelineResponse): void {
  const key = buildCacheKey(request, avoid);
  const now = Date.now();

  memoryCache.set(memKeyFor(key), { data, timestamp: now });
  writeCache(pipeName(key), { timestamp: now, data }); // quota errors are ignored
}

export interface PipelineResponse {
  success: boolean;
  needsClarification: boolean;
  clarificationQuestion?: string | null;
  search_queries: string[];
  recommendations: BookRecommendation[];
  candidateCount?: number;
  message?: string;
  /** True when these are offline picks from the local catalogue, not live results. */
  isFallback?: boolean;
  fallbackReason?: 'error' | 'timeout' | 'empty';
  /** True when the app has no books to recommend from yet (nothing was wrong with the search). */
  noBooksYet?: boolean;
  cached?: boolean;
  /** The Indian language the server limited the books to, by the filter or from the request. */
  language?: string;
  /** True when the API re-ranked results using this reader's Mood Memory. */
  personalized?: boolean;
  timings?: {
    step1Ms?: number;
    step2Ms?: number;
    step3Ms?: number;
    step4Ms?: number;
    totalMs?: number;
  };
}

/**
 * Recommendation runner for Discover.
 * 1. Returns the 30-minute client cache when it has this request.
 * 2. Otherwise calls POST /api/recommendations/pipeline (25 s timeout).
 * 3. Fewer than 3 live results, a timeout or an error → offline picks from the
 *    app's own catalogue. While that is empty the result can be empty too:
 *    `noBooksYet` and `fallbackReason` say why.
 * `onCandidatesArrived` is called with whatever is shown.
 */
export async function runRecommendationPipeline(
  userRequest: string,
  avoid: string[] = [],
  onCandidatesArrived?: (preliminaryRecs: BookRecommendation[]) => void,
  filters: DiscoverFilters = DEFAULT_FILTERS,
  isNextBatch = false,
  /** Before-mood the query maps to; used only for signed-in readers (Mood Memory). */
  moodBefore: MoodId | null = null
): Promise<PipelineResponse> {
  const req = userRequest.trim();
  // Mood Memory results are personal: skip the shared browser cache for them.
  const personal = Boolean(moodBefore && isMoodId(moodBefore) && auth.currentUser);
  // Filters are part of the cache identity: same mood + different filters = different results.
  const cacheReq = filtersKey(filters) ? `${req}##${filtersKey(filters)}` : req;
  if (!req) {
    return {
      success: false,
      needsClarification: false,
      search_queries: [],
      recommendations: [],
      message: 'Please tell us what kind of book or mood you are in.',
    };
  }

  // 1. Check client 30-minute cache first for new searches (Instant response!)
  if (!isNextBatch && !personal) {
    const cached = getCachedPipelineResult(cacheReq, avoid);
    if (cached && Array.isArray(cached.recommendations) && cached.recommendations.length > 0) {
      if (onCandidatesArrived) {
        onCandidatesArrived(cached.recommendations);
      }
      return {
        ...cached,
        cached: true,
      };
    }
  }

  const offline = (
    fallbackReason: 'error' | 'timeout' | 'empty',
    liveFirst: BookRecommendation[] = [],
    noBooksYet = false,
    language?: string
  ): PipelineResponse => {
    // Rank the whole catalogue for this mood. Books shown for an earlier, different
    // mood are not excluded: with a small catalogue that would hide the best fits.
    const catalogPicks = getMoodFallbackRecommendations(req, {
      avoid,
      limit: 10,
      filter: (book) => matchesFilters(book, filters),
    });
    saveDiscoveredBooks(liveFirst.map((r) => r.book)); // a short list still has to open
    const liveIds = new Set(liveFirst.map((r) => r.book.id));
    const fallbackRecs = [...liveFirst, ...catalogPicks.filter((r) => !liveIds.has(r.book.id))].slice(0, 10);
    if (onCandidatesArrived && fallbackRecs.length > 0) {
      onCandidatesArrived(fallbackRecs);
    }
    return {
      success: fallbackRecs.length > 0,
      needsClarification: false,
      search_queries: [req],
      recommendations: fallbackRecs,
      isFallback: fallbackRecs.length > liveFirst.length,
      fallbackReason,
      language,
      noBooksYet: noBooksYet && fallbackRecs.length === 0,
    };
  };

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), PIPELINE_TIMEOUT_MS);

  try {
    let headers: { Authorization?: string } = {};
    if (personal) {
      // The API verifies this token and re-reads the reader's own sessions; we only send the mood id.
      try {
        headers = await authHeader(auth.currentUser!);
      } catch {
        // No token → the API simply doesn't personalise.
      }
    }
    const res = await postJson(
      '/api/recommendations/pipeline',
      {
        userRequest: req,
        avoid,
        shownBookIds: getShownBookIds(),
        filters,
        ...(personal && headers.Authorization ? { moodContext: { moodBefore } } : {}),
      },
      { headers, signal: controller.signal }
    );

    if (!res.ok) {
      throw new Error(`Server returned status ${res.status}`);
    }

    const data = await res.json();
    // The API filters too; re-check here so older or cached server responses can't leak through.
    const recommendations: BookRecommendation[] = (Array.isArray(data.recommendations) ? data.recommendations : [])
      .filter((r: BookRecommendation) => r?.book && matchesFilters(r.book, filters));

    // Nothing (or almost nothing) live matched: top up with mood-matched catalogue picks
    // rather than showing an empty or one-book page.
    if (recommendations.length < MIN_LIVE_RESULTS) {
      return offline('empty', recommendations, Boolean(data.noBooksYet), data.language);
    }

    saveDiscoveredBooks(recommendations.map((r) => r.book));
    if (onCandidatesArrived) {
      onCandidatesArrived(recommendations);
    }

    const payload: PipelineResponse = {
      success: true,
      needsClarification: false,
      search_queries: [],
      recommendations,
      candidateCount: recommendations.length,
      personalized: Boolean(data.personalized),
      language: data.language,
    };
    if (!isNextBatch && !payload.personalized) {
      setCachedPipelineResult(cacheReq, avoid, payload);
    }
    return payload;
  } catch (err: any) {
    const timedOut = err?.name === 'AbortError';
    console.warn(`Recommendation API ${timedOut ? 'timed out' : 'failed'}, showing offline mood picks:`, err);
    return offline(timedOut ? 'timeout' : 'error');
  } finally {
    clearTimeout(timeoutId);
  }
}
