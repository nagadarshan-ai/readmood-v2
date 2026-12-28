/** "Tell me what you read": the limits and the saved form of a recap, used by the app and by POST /api/recap. */
import { MAX_SPOKEN_REASON } from './speech.ts';

/** About two minutes of talking. */
export const RECAP_ANSWER_MAX = 1500;
/** The Listen button can read this much. */
export const RECAP_MAX = MAX_SPOKEN_REASON;
export const REVISIT_MAX = 2;
export const REVISIT_ITEM_MAX = 140;

export const FIRST_QUESTION = 'What happened in the pages you just read?';
/** Asked when Sarvam can't write questions about the reader's own answer. */
export const PLAIN_FOLLOW_UPS = [
  'Which moment or idea stayed with you most?',
  'What do you want to find out next, or do differently now?',
];

export interface RecapAnswer {
  question: string;
  /** Empty when the reader skipped the question. */
  answer: string;
}

export interface Recap {
  text: string;
  /** What the reader was unsure of, to look at again. */
  revisit: string[];
  /** The recap's language code ("mr"), when known. */
  lang?: string;
}

/**
 * A recap is kept inside the session's own notes, under the reader's note:
 *
 *   My recap: You read about …
 *   Look at again: why Raju lied; the river
 *
 * The code in "My recap (mr): …" is the language, for reading it aloud in the right voice.
 */
const SAVED_RECAP = /(?:^|\n\n)My recap(?: \(([a-z]{2,3})\))?: ([^\n]+)(?:\nLook at again: ([^\n]+))?$/;

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The recap in a session's notes, if there is one. */
export function readRecap(notes: string | undefined): Recap | null {
  const match = notes?.match(SAVED_RECAP);
  if (!match) return null;
  return { text: match[2], revisit: match[3]?.split('; ') ?? [], ...(match[1] ? { lang: match[1] } : {}) };
}

/** What the reader wrote themselves, without the recap. */
export const withoutRecap = (notes: string | undefined): string => (notes ?? '').replace(SAVED_RECAP, '');

/** The notes with this recap in them, in place of an earlier one. */
export function withRecap(notes: string | undefined, { text, revisit, lang }: Recap): string {
  const own = withoutRecap(notes);
  const again = revisit.length ? `\nLook at again: ${revisit.map((r) => oneLine(r).replace(/;/g, ',')).join('; ')}` : '';
  return `${own}${own ? '\n\n' : ''}My recap${lang ? ` (${lang})` : ''}: ${oneLine(text)}${again}`;
}

/** Text of at most `max` characters, cut after its last whole sentence when it has one. */
export function clipSentences(value: string, max: number): string {
  const text = oneLine(value);
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const end = Math.max(...['.', '!', '?', '।'].map((mark) => cut.lastIndexOf(mark)));
  return end > 0 ? cut.slice(0, end + 1) : cut.trim();
}
