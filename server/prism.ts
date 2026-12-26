/**
 * Sarvam Prism (https://docs.sarvam.ai/api/token-factory/models/sarvam-prism)
 * checks each book 105B suggested before the reader sees it: does it suit the
 * request, and is the reason given for it true? Prism writes nothing; it
 * answers yes/no questions with the probability of yes.
 *
 * In readers' searches it only checks the fit of English books (withCheckedMatches
 * in core.ts). Test searches score every book, reasons included.
 *
 * The search never depends on it: when Prism is slow, refuses or answers
 * nonsense, checkMatches() says why and the books are shown unchecked.
 */
import { errorSummary } from '../shared/redact.ts';

const DECISIONS_URL = 'https://api.sarvam.ai/v2/systemone';
const MODEL = 'sarvam-prism';
/** The most a reader waits for the check. */
export const PRISM_TIMEOUT_MS = 3_000;
const RETRY_NEEDS_MS = 1_000;

// Prism's own pause: a refusal here mustn't stop 105B from picking books.
const PAUSE_MS: Record<number, number> = {
  402: 10 * 60_000, // out of credits
  403: 10 * 60_000, // key rejected
  429: 45_000, // rate limited
};
let pausedUntil = 0;

export interface BookToCheck {
  title: string;
  authors: string[];
  /** Only what the catalogue really lists. */
  details: { language: string; subjects: string[]; firstPublished?: number; description?: string };
  /** The reason to check, or undefined when there is nothing to doubt in it. */
  reason?: string;
}

/** Probabilities from 0 to 1; undefined where Prism gave no usable answer. */
export interface MatchCheck {
  fits?: number;
  reasonTrue?: number;
}

const FITS = {
  true: 'The tone and subject of this book suit what the reader asked for.',
  false: 'The book would disappoint this reader: its tone or subject clashes with the request, or it is about a topic the reader wants to avoid.',
};
// Catalogue entries are often as thin as "Fiction", so a missing detail can't count against a reason.
const REASON_TRUE = {
  true: 'The sentence describes this very book correctly. Details the catalogue does not mention are fine if they are true of the book.',
  false: "The sentence gets the book's plot, setting, subject, form or tone wrong, or describes a different book.",
};

const probability = (answer: any): number | undefined =>
  typeof answer?.noul === 'number' && answer.noul >= 0 && answer.noul <= 1 ? answer.noul : undefined;

/** One check per book, in the same order, or why Prism gave none. */
export async function checkMatches(
  request: { mood: string; avoid: string[] },
  books: BookToCheck[],
  timeoutMs: number
): Promise<{ checks: MatchCheck[]; failed?: undefined } | { checks?: undefined; failed: string }> {
  if (books.length === 0) return { checks: [] };
  if (Date.now() < pausedUntil) return { failed: 'paused after a refusal' };

  const state = {
    reader_request: request.mood,
    topics_to_avoid: request.avoid,
    books: Object.fromEntries(
      books.map(({ title, authors, details }, i) => [
        `book_${i + 1}`,
        { title, authors, language_of_this_edition: details.language, subjects: details.subjects, first_published: details.firstPublished, description: details.description },
      ])
    ),
  };
  // The reason is quoted only in its own question, so a flattering one can't sway the answer about fit.
  const questions = Object.fromEntries(
    books.flatMap(({ title, reason }, i) => {
      const book = `book_${i + 1} ("${title}")`;
      return [
        [`fits_${i + 1}`, { type: 'noul', instructions: `Does ${book} suit reader_request? Judge from its listed details and what is known about the book.`, criteria: FITS }],
        ...(reason
          ? [[`reason_${i + 1}`, { type: 'noul', instructions: `Is this sentence true of ${book}? Judge from its listed details and what is known about the book. Sentence: "${reason}"`, criteria: REASON_TRUE }]]
          : []),
      ];
    })
  );

  const body = JSON.stringify({ model: MODEL, state, questions });
  const deadline = Date.now() + timeoutMs;
  let result = await askPrism(body, timeoutMs);
  // An answer takes about 0.2 s, so a failure that comes back quickly is worth one more try.
  const left = deadline - Date.now();
  if (result.passing && left >= RETRY_NEEDS_MS) result = await askPrism(body, left);
  if (!result.answers) return { failed: result.failed ?? 'unknown' };

  const { answers } = result;
  const checks = books.map((_, i) => ({
    fits: probability(answers[`fits_${i + 1}`]),
    reasonTrue: probability(answers[`reason_${i + 1}`]),
  }));
  return checks.some((c) => c.fits !== undefined) ? { checks } : { failed: 'answer had no usable probabilities' };
}

interface PrismResult {
  answers?: Record<string, any>;
  /** Why there is no answer. Never holds what the reader typed. */
  failed?: string;
  /** True for a failure that may be gone a moment later. */
  passing?: boolean;
}

async function askPrism(body: string, timeoutMs: number): Promise<PrismResult> {
  const fail = (failed: string, passing = false): PrismResult => {
    console.error(`[prism] ${failed}`);
    return { failed, passing };
  };
  try {
    const res = await fetch(DECISIONS_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'api-subscription-key': process.env.SARVAM_API_KEY?.trim() ?? '' },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      if (PAUSE_MS[res.status]) pausedUntil = Date.now() + PAUSE_MS[res.status];
      return fail(`HTTP ${res.status}`, res.status >= 500);
    }
    return { answers: (await res.json())?.answers ?? {} };
  } catch (err) {
    // A JSON parse error can quote the answer, so only its kind is given.
    if (err instanceof SyntaxError) return fail('answer was not valid JSON');
    const timedOut = (err as Error)?.name === 'TimeoutError';
    return fail(timedOut ? 'timed out' : errorSummary(err), !timedOut);
  }
}

/** Below this chance of fitting, a book is removed. */
const REMOVE_BELOW = 0.2;
/** Prism is less sure in Indian languages, so there it has to be nearly certain. */
const REMOVE_BELOW_CAREFUL = 0.05;

export type Verdict = { keep: false } | { keep: true; matchLabel?: 'Strong match' | 'Good match' | 'Worth a look' };

/** What to do with one book. Without an answer about fit there is no label to give. */
export function judge({ fits }: MatchCheck, careful: boolean): Verdict {
  if (fits === undefined) return { keep: true };
  if (fits < (careful ? REMOVE_BELOW_CAREFUL : REMOVE_BELOW)) return { keep: false };
  return { keep: true, matchLabel: fits >= 0.8 ? 'Strong match' : fits >= 0.5 ? 'Good match' : 'Worth a look' };
}
