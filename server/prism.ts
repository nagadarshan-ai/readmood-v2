/**
 * Sarvam Prism (https://docs.sarvam.ai/api/token-factory/models/sarvam-prism)
 * checks each book 105B suggested before the reader sees it: does it suit the
 * request, and is the reason given for it true? Prism writes nothing; it
 * answers yes/no questions with the probability of yes.
 *
 * On trial: only test searches use it so far, and only to see its scores.
 *
 * The search never depends on it: when Prism is slow, refuses or answers
 * nonsense, checkMatches() returns null and the books are shown unchecked.
 */
import { errorSummary } from '../shared/redact.ts';

const DECISIONS_URL = 'https://api.sarvam.ai/v2/systemone';
const MODEL = 'sarvam-prism';
/** The most a reader waits for the check. */
export const PRISM_TIMEOUT_MS = 3_000;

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
  details: { subjects: string[]; firstPublished?: number; description?: string };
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

/** One check per book, in the same order, or null when Prism can't answer in time. */
export async function checkMatches(
  request: { mood: string; avoid: string[] },
  books: BookToCheck[],
  timeoutMs: number
): Promise<MatchCheck[] | null> {
  if (books.length === 0 || Date.now() < pausedUntil) return null;

  const state = {
    reader_request: request.mood,
    topics_to_avoid: request.avoid,
    books: Object.fromEntries(
      books.map(({ title, authors, details }, i) => [
        `book_${i + 1}`,
        { title, authors, subjects: details.subjects, first_published: details.firstPublished, description: details.description },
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

  try {
    const res = await fetch(DECISIONS_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'api-subscription-key': process.env.SARVAM_API_KEY?.trim() ?? '' },
      body: JSON.stringify({ model: MODEL, state, questions }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      console.error(`[prism] HTTP ${res.status}`);
      if (PAUSE_MS[res.status]) pausedUntil = Date.now() + PAUSE_MS[res.status];
      return null;
    }
    const answers = (await res.json())?.answers;
    const checks = books.map((_, i) => ({
      fits: probability(answers?.[`fits_${i + 1}`]),
      reasonTrue: probability(answers?.[`reason_${i + 1}`]),
    }));
    if (checks.some((c) => c.fits !== undefined)) return checks;
    console.error('[prism] answer had no usable probabilities');
    return null;
  } catch (err) {
    // A JSON parse error can quote the answer, so only its kind is logged.
    console.error('[prism]', err instanceof SyntaxError ? 'answer was not valid JSON' : errorSummary(err));
    return null;
  }
}

/** The bar for acting on an answer. */
interface Bar {
  /** Below this chance of fitting, the book is removed. */
  remove: number;
  /** Below this chance of being true, the reason is replaced with catalogue facts. */
  doubt: number;
}
const ENGLISH_BAR: Bar = { remove: 0.2, doubt: 0.35 };
/** Prism is less sure in Indian languages, so there it has to be nearly certain. */
const CAREFUL_BAR: Bar = { remove: 0.05, doubt: 0.15 };

export type Verdict = { keep: false } | { keep: true; matchLabel?: 'Strong match' | 'Good match' | 'Worth a look'; doubtReason: boolean };

/** What to do with one book. Without an answer about fit there is no label to give. */
export function judge({ fits, reasonTrue }: MatchCheck, careful: boolean): Verdict {
  const bar = careful ? CAREFUL_BAR : ENGLISH_BAR;
  if (fits !== undefined && fits < bar.remove) return { keep: false };
  return {
    keep: true,
    matchLabel: fits === undefined ? undefined : fits >= 0.8 ? 'Strong match' : fits >= 0.5 ? 'Good match' : 'Worth a look',
    doubtReason: reasonTrue !== undefined && reasonTrue < bar.doubt,
  };
}
