/**
 * The languages ReadMood recommends books in: English and the 22 languages of
 * the Eighth Schedule. Filters, gifts, analytics and the API all read this list.
 *
 * Mirrors config/languages.yaml (names, codes, script direction) for the app,
 * which can't ship YAML; languages.test.ts fails if the two drift.
 */

interface LanguageInfo {
  name: string;
  nativeName: string;
  /** ISO 639-1 where there is one, else 639-3: the `lang` attribute and Google Books' code. */
  code: string;
  /** Every code or name a catalogue may use. The first is Open Library's (MARC). */
  sourceCodes: readonly string[];
  /** Sarvam Translate's code. */
  sarvamCode: string;
  /** Sarvam 105B officially reads and writes it. The others go through Sarvam Translate. */
  chat: boolean;
}

export const LANGUAGES = [
  { name: 'English', nativeName: 'English', code: 'en', sourceCodes: ['eng', 'en', 'english'], sarvamCode: 'en-IN', chat: true },
  { name: 'Assamese', nativeName: 'অসমীয়া', code: 'as', sourceCodes: ['asm', 'as', 'assamese'], sarvamCode: 'as-IN', chat: false },
  { name: 'Bengali', nativeName: 'বাংলা', code: 'bn', sourceCodes: ['ben', 'bn', 'bengali', 'bangla'], sarvamCode: 'bn-IN', chat: true },
  { name: 'Bodo', nativeName: 'बड़ो', code: 'brx', sourceCodes: ['brx', 'bodo'], sarvamCode: 'brx-IN', chat: false },
  { name: 'Dogri', nativeName: 'डोगरी', code: 'doi', sourceCodes: ['doi', 'dgo', 'dogri'], sarvamCode: 'doi-IN', chat: false },
  { name: 'Gujarati', nativeName: 'ગુજરાતી', code: 'gu', sourceCodes: ['guj', 'gu', 'gujarati'], sarvamCode: 'gu-IN', chat: true },
  { name: 'Hindi', nativeName: 'हिन्दी', code: 'hi', sourceCodes: ['hin', 'hi', 'hindi'], sarvamCode: 'hi-IN', chat: true },
  { name: 'Kannada', nativeName: 'ಕನ್ನಡ', code: 'kn', sourceCodes: ['kan', 'kn', 'kannada'], sarvamCode: 'kn-IN', chat: true },
  { name: 'Kashmiri', nativeName: 'كٲشُر', code: 'ks', sourceCodes: ['kas', 'ks', 'kashmiri'], sarvamCode: 'ks-IN', chat: false },
  { name: 'Konkani', nativeName: 'कोंकणी', code: 'kok', sourceCodes: ['kok', 'gom', 'knn', 'konkani'], sarvamCode: 'kok-IN', chat: false },
  { name: 'Maithili', nativeName: 'मैथिली', code: 'mai', sourceCodes: ['mai', 'maithili'], sarvamCode: 'mai-IN', chat: false },
  { name: 'Malayalam', nativeName: 'മലയാളം', code: 'ml', sourceCodes: ['mal', 'ml', 'malayalam'], sarvamCode: 'ml-IN', chat: true },
  { name: 'Manipuri', nativeName: 'ꯃꯤꯇꯩꯂꯣꯟ', code: 'mni', sourceCodes: ['mni', 'manipuri', 'meitei', 'meetei'], sarvamCode: 'mni-IN', chat: false },
  { name: 'Marathi', nativeName: 'मराठी', code: 'mr', sourceCodes: ['mar', 'mr', 'marathi'], sarvamCode: 'mr-IN', chat: true },
  { name: 'Nepali', nativeName: 'नेपाली', code: 'ne', sourceCodes: ['nep', 'npi', 'ne', 'nepali'], sarvamCode: 'ne-IN', chat: false },
  { name: 'Odia', nativeName: 'ଓଡ଼ିଆ', code: 'or', sourceCodes: ['ori', 'ory', 'or', 'odia', 'oriya'], sarvamCode: 'od-IN', chat: true },
  { name: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ', code: 'pa', sourceCodes: ['pan', 'pa', 'punjabi', 'panjabi'], sarvamCode: 'pa-IN', chat: true },
  { name: 'Sanskrit', nativeName: 'संस्कृतम्', code: 'sa', sourceCodes: ['san', 'sa', 'sanskrit'], sarvamCode: 'sa-IN', chat: false },
  { name: 'Santali', nativeName: 'ᱥᱟᱱᱛᱟᱲᱤ', code: 'sat', sourceCodes: ['sat', 'santali', 'santhali'], sarvamCode: 'sat-IN', chat: false },
  { name: 'Sindhi', nativeName: 'سنڌي', code: 'sd', sourceCodes: ['snd', 'sd', 'sindhi'], sarvamCode: 'sd-IN', chat: false },
  { name: 'Tamil', nativeName: 'தமிழ்', code: 'ta', sourceCodes: ['tam', 'ta', 'tamil'], sarvamCode: 'ta-IN', chat: true },
  { name: 'Telugu', nativeName: 'తెలుగు', code: 'te', sourceCodes: ['tel', 'te', 'telugu'], sarvamCode: 'te-IN', chat: true },
  { name: 'Urdu', nativeName: 'اردو', code: 'ur', sourceCodes: ['urd', 'ur', 'urdu'], sarvamCode: 'ur-IN', chat: false },
] as const satisfies readonly LanguageInfo[];

export type LanguageName = (typeof LANGUAGES)[number]['name'];
export type Language = LanguageInfo & { name: LanguageName };

export const LANGUAGE_NAMES: readonly LanguageName[] = LANGUAGES.map((l) => l.name);

/**
 * The languages firestore.rules accepts in a reader's saved data. The language
 * filter for any other is kept on the device (forAccount in filters.ts), and a
 * reading session records it as 'Other'. Adding one here means changing and
 * publishing the rules first.
 */
export const ACCOUNT_LANGUAGES = ['English', 'Hindi', 'Kannada', 'Tamil'] as const satisfies readonly LanguageName[];

const BY_NAME = new Map<string, Language>(LANGUAGES.map((l) => [l.name, l]));
const BY_SOURCE_CODE = new Map<string, LanguageName>(LANGUAGES.flatMap((l) => l.sourceCodes.map((c) => [c, l.name] as const)));

export function getLanguage(name: string): Language | undefined {
  return BY_NAME.get(name);
}

export function isLanguageName(value: unknown): value is LanguageName {
  return typeof value === 'string' && BY_NAME.has(value);
}

/** A catalogue's language code ("kan", "kn", "kn-IN") as a name; 'Other' for a language not listed here. */
export function languageFromCode(code: string): LanguageName | 'Other' {
  return BY_SOURCE_CODE.get(code.toLowerCase().split('-')[0]) ?? 'Other';
}

/** "Kannada · ಕನ್ನಡ", or just "English". */
export function languageLabel({ name, nativeName }: Pick<Language, 'name' | 'nativeName'>): string {
  return name === nativeName ? name : `${name} · ${nativeName}`;
}

/** Scripts that point to one language. Devanagari, Bengali and Arabic letters are shared, so they mean the most widely read one. */
const SCRIPTS: [RegExp, LanguageName][] = [
  [/\p{Script=Devanagari}/u, 'Hindi'],
  [/\p{Script=Bengali}/u, 'Bengali'],
  [/\p{Script=Arabic}/u, 'Urdu'],
  [/\p{Script=Gujarati}/u, 'Gujarati'],
  [/\p{Script=Gurmukhi}/u, 'Punjabi'],
  [/\p{Script=Kannada}/u, 'Kannada'],
  [/\p{Script=Malayalam}/u, 'Malayalam'],
  [/\p{Script=Meetei_Mayek}/u, 'Manipuri'],
  [/\p{Script=Ol_Chiki}/u, 'Santali'],
  [/\p{Script=Oriya}/u, 'Odia'],
  [/\p{Script=Tamil}/u, 'Tamil'],
  [/\p{Script=Telugu}/u, 'Telugu'],
];

/**
 * The Indian language a request asks for without the filter: the one language it
 * names ("a Tamil novel for a rainy day"), or else the one it is written in.
 */
export function languageAskedFor(request: string): LanguageName | undefined {
  const words = new Set(request.toLowerCase().split(/[^\p{L}\p{M}]+/u));
  const named = LANGUAGES.filter((l) => words.has(l.name.toLowerCase()) || words.has(l.nativeName));
  if (named.length > 0) return named.length === 1 && named[0].name !== 'English' ? named[0].name : undefined;
  return SCRIPTS.find(([script]) => script.test(request))?.[1];
}
