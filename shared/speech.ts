/** Reading a book's reason aloud: used by the Listen button and by POST /api/speak. */

export const MAX_SPOKEN_TITLE = 200;
/** A reason is one sentence, so this is generous. It also caps what one tap can cost. */
export const MAX_SPOKEN_REASON = 500;

/** The languages Sarvam's Bulbul speaks: English and ten Indian languages. */
export type SpeechLanguage =
  | 'en-IN' | 'hi-IN' | 'bn-IN' | 'gu-IN' | 'kn-IN' | 'ml-IN' | 'mr-IN' | 'od-IN' | 'pa-IN' | 'ta-IN' | 'te-IN';

const SCRIPTS: [RegExp, SpeechLanguage][] = [
  [/\p{Script=Latin}/gu, 'en-IN'],
  [/\p{Script=Devanagari}/gu, 'hi-IN'],
  [/\p{Script=Bengali}/gu, 'bn-IN'],
  [/\p{Script=Gujarati}/gu, 'gu-IN'],
  [/\p{Script=Kannada}/gu, 'kn-IN'],
  [/\p{Script=Malayalam}/gu, 'ml-IN'],
  [/\p{Script=Oriya}/gu, 'od-IN'],
  [/\p{Script=Gurmukhi}/gu, 'pa-IN'],
  [/\p{Script=Tamil}/gu, 'ta-IN'],
  [/\p{Script=Telugu}/gu, 'te-IN'],
];

/**
 * Languages that share a script with others, by `lang` code. Nepali, Sanskrit,
 * Assamese and the rest are missing because Bulbul can't speak them, and must
 * not be read out as if they were Hindi or Bengali.
 */
const SHARED_SCRIPTS: Partial<Record<SpeechLanguage, Record<string, SpeechLanguage>>> = {
  'hi-IN': { hi: 'hi-IN', mr: 'mr-IN' },
  'bn-IN': { bn: 'bn-IN' },
};

/**
 * The language a reason is written in, going by the script most of its letters
 * use: a Kannada reason can name an English book, and the other way round. Where
 * languages share a script, `lang` (the reason's own code, "mr") tells them apart.
 * Null when Bulbul doesn't speak it.
 */
export function speechLanguage(text: string, lang?: string): SpeechLanguage | null {
  const letters = text.match(/\p{L}|\p{M}/gu)?.length ?? 0;
  const found = SCRIPTS.find(([script]) => (text.match(script)?.length ?? 0) > letters / 2)?.[1];
  if (!found) return null;
  const shared = SHARED_SCRIPTS[found];
  return shared && lang ? (shared[lang] ?? null) : found;
}

/** Whether a book's reason can be read aloud. */
export const canSpeak = (title: string, reason: string, lang?: string): boolean =>
  title.length <= MAX_SPOKEN_TITLE && reason.length <= MAX_SPOKEN_REASON && speechLanguage(reason, lang) !== null;
