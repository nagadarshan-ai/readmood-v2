/** Reading a book's reason aloud: used by the Listen button and by POST /api/speak. */

export const MAX_SPOKEN_TITLE = 200;
/** A reason is one sentence, so this is generous. It also caps what one tap can cost. */
export const MAX_SPOKEN_REASON = 500;

export type SpeechLanguage = 'en-IN' | 'hi-IN' | 'kn-IN';

const SCRIPTS: [SpeechLanguage, RegExp][] = [
  ['en-IN', /\p{Script=Latin}/gu],
  ['hi-IN', /\p{Script=Devanagari}/gu],
  ['kn-IN', /\p{Script=Kannada}/gu],
];

/**
 * The language a reason is written in, going by the script most of its letters
 * use: a Kannada reason can name an English book, and the other way round.
 * Null when that is none of the languages we read aloud.
 */
export function speechLanguage(text: string): SpeechLanguage | null {
  const letters = text.match(/\p{L}|\p{M}/gu)?.length ?? 0;
  for (const [language, script] of SCRIPTS) {
    if ((text.match(script)?.length ?? 0) > letters / 2) return language;
  }
  return null;
}

/** Whether a book's reason can be read aloud. */
export const canSpeak = (title: string, reason: string): boolean =>
  title.length <= MAX_SPOKEN_TITLE && reason.length <= MAX_SPOKEN_REASON && speechLanguage(reason) !== null;
