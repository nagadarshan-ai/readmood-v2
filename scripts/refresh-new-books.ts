/**
 * Rebuilds server/newBooks.data.ts: recent books Sarvam may choose from, with
 * their details from Open Library. Run it, read the diff, then commit it:
 *
 *   npx tsx scripts/refresh-new-books.ts
 *
 * It also keeps the Hindi and Kannada shelves (their most-read books). These are
 * committed lists, not lookups per search, because Open Library takes up to 10 s
 * to sort a language's books.
 *
 * English is chosen by how many Open Library readers saved a book. Hindi and
 * Kannada have too few readers there for that, and most of what it dates 2023 or
 * later is a scan or reprint of an older book, an exam guide or a broken title.
 * So those are picked by hand: to add a book, find it on openlibrary.org and put
 * the id from its address (OL…W) in HAND_PICKED.
 */
import { writeFileSync } from 'node:fs';
import { shelfDocs } from '../server/core.ts';
import { getLanguage, languageFromCode, LanguageName } from '../shared/languages.ts';

const YEAR = new Date().getFullYear();
const MOST_READ = 70;
const MIN_READERS = 40;

const HAND_PICKED: Partial<Record<LanguageName, string[]>> = {
  Hindi: [
    'OL45587048W', // Tension Mat Le Yaar, Divya Prakash Dubey
    'OL45587050W', // Yaar Papa, Divya Prakash Dubey
    'OL42309028W', // विश्वबंधु भारत, S. Jaishankar
    'OL42309046W', // प्रतीक्षा शिव की, Vikram Sampath
    'OL38735128W', // Ramayana Unravelled, Ami Ganatra
    'OL38734921W', // Mahabharata Unravelled, Ami Ganatra
    'OL37978802W', // Ghost of Silent Hills, Anita Krishan
    'OL43654507W', // Krishna Prabhav, Devrishi
    'OL43664172W', // Ram Rajyabhishek, Devrishi
    'OL43656569W', // Shakari, P Narahari and Devrishi
    'OL42551738W', // Karna, Kevin Missal
    'OL38075056W', // Mohabbat ki Dukaan, Yashwant Vyas
    'OL42317416W', // Antariksh Ki Billi, Neelesh Makwane
  ],
  Kannada: [
    'OL47128971W', // ಅನಾಮಧೇಯ ಗೀರುಗಳು, Nizam Golipadpu
    'OL42308942W', // Anger, Dada Bhagwan
    'OL43349644W', // Bijapura Diary, Ayshwarya Revadkar
  ],
};

/** English books readers saved that aren't ones to recommend for a mood, or are listed wrongly. */
const LEFT_OUT = new Set([
  'OL42573327W', // Its title was replaced with spam
  'OL44071772W', // Titled after its series
  'OL42434087W', // Box set
  'OL42340680W', // Volume 13 of a series
  'OL42436048W', // Software manual
  'OL45181199W', // Report
  'OL43113687W', // Self-published, few details
  'OL42455033W', // Explicit
  'OL42441559W', // Explicit
]);

const NOT_FOR_MOODS =
  /\b(cbse|neet|jee|eajee|mcq|exam\w*|question bank|class \d+|textbook|workbook|grammar|dictionary|journal|calendar|colou?ring|summary|study guide|erotic\w*|smut|spicy|dark romance|bdsm)\b/i;

const FIELDS =
  'key,title,author_name,cover_i,ratings_average,ratings_count,readinglog_count,subject,first_publish_year,language,number_of_pages_median,editions,editions.key,editions.title,editions.language,editions.cover_i';

async function retry<T>(get: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await get();
    } catch (err) {
      if (attempt === 4) throw err;
      await new Promise((resolve) => setTimeout(resolve, 1_500 * attempt));
    }
  }
}

const getJson = (url: string): Promise<any> =>
  retry(async () => {
    const res = await fetch(url, { signal: AbortSignal.timeout(45_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  });

/** The first sentences of a description, without Markdown or links. */
function shorten(description: unknown): string {
  const raw = typeof description === 'string' ? description : ((description as any)?.value ?? '');
  const plain = String(raw).split(/\n-{3,}|\(\[source/i)[0].replace(/\[([^\]]*)\](\([^)]*\)|\[[^\]]*\])/g, '$1').replace(/https?:\S+/g, '').replace(/[*_#>]+/g, '').replace(/\s+/g, ' ').trim();
  if (plain.length <= 300) return plain;
  const cut = plain.slice(0, 300);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '), cut.lastIndexOf('। '));
  return end > 80 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}…`;
}

async function search(name: LanguageName, query: string, limit: number): Promise<any[]> {
  const q = encodeURIComponent(`language:${getLanguage(name)!.sourceCodes[0]} AND ${query}`);
  const { docs } = await getJson(`https://openlibrary.org/search.json?q=${q}&sort=readinglog&limit=${limit}&fields=${FIELDS}`);
  return docs;
}

async function toEntry(doc: any, name: LanguageName) {
  const edition = doc.editions?.docs?.find((e: any) => e.language?.some((code: string) => languageFromCode(code) === name));
  const { description } = await getJson(`https://openlibrary.org${doc.key}.json`);
  const about = shorten(description);
  return {
    key: doc.key,
    // The edition's title can add a subtitle or "(B Format)"; use it only when it really is another title.
    title: String(!edition || edition.title.toLowerCase().includes(doc.title.toLowerCase()) ? doc.title : edition.title).trim(),
    author_name: [...new Set<string>(doc.author_name)].slice(0, 3),
    first_publish_year: doc.first_publish_year,
    language: doc.language,
    cover_i: edition?.cover_i ?? doc.cover_i,
    subject: (doc.subject ?? []).filter((s: string) => !/^\w+:/.test(s)).slice(0, 4),
    number_of_pages_median: doc.number_of_pages_median,
    ratings_average: doc.ratings_average,
    ratings_count: doc.ratings_count,
    // Some works are described in the language they were first written in.
    description: about && (name !== 'English' || /\bthe\b/i.test(about)) ? about : undefined,
  };
}

const chosen: [LanguageName, any[]][] = await Promise.all([
  search('English', `first_publish_year:[${YEAR - 1} TO ${YEAR}]`, 200).then((docs): [LanguageName, any[]] => [
    'English',
    docs
      .filter(
        (d) =>
          d.readinglog_count >= MIN_READERS && d.author_name?.length && d.cover_i && !LEFT_OUT.has(d.key.slice(7)) &&
          !NOT_FOR_MOODS.test([d.title, ...(d.subject ?? [])].join(' | '))
      )
      .slice(0, MOST_READ),
  ]),
  ...Object.entries(HAND_PICKED).map(async ([name, ids]): Promise<[LanguageName, any[]]> => {
    const language = name as LanguageName;
    const docs = await search(language, `key:(${ids.map((id) => `"/works/${id}"`).join(' OR ')})`, ids.length);
    const missing = ids.filter((id) => !docs.some((d) => d.key === `/works/${id}`));
    if (missing.length) console.warn(`${language}: not listed in this language:`, missing.join(', '));
    return [language, docs];
  }),
]);

const lists: string[] = [];
for (const [language, docs] of chosen) {
  const entries: any[] = [];
  for (let i = 0; i < docs.length; i += 5) entries.push(...(await Promise.all(docs.slice(i, i + 5).map((d) => toEntry(d, language)))));
  lists.push(`  ${language}: [\n${entries.map((e) => `    ${JSON.stringify(e)},`).join('\n')}\n  ],`);
  console.log(language, entries.length);
}

const shelves: string[] = [];
for (const name of ['Hindi', 'Kannada'] as const) {
  const docs = await retry(() => shelfDocs(getLanguage(name)!, Date.now() + 60_000));
  const entries = docs.map((d) => ({ ...d, subject: d.subject?.slice(0, 3), first_sentence: d.first_sentence?.slice(0, 1) }));
  shelves.push(`  ${name}: [\n${entries.map((e) => `    ${JSON.stringify(e)},`).join('\n')}\n  ],`);
  console.log(`${name} shelf`, entries.length);
}

writeFileSync(
  new URL('../server/newBooks.data.ts', import.meta.url),
  `// Generated by scripts/refresh-new-books.ts from Open Library. Don't edit by hand.
import type { LanguageName } from '../shared/languages.ts';

/** Recent books per language, in the shape of an Open Library search result. */
export const NEW_BOOKS: Partial<Record<LanguageName, any[]>> = {
${lists.join('\n')}
};

/** The most-read books in a language, new or old. */
export const SHELVES: Partial<Record<LanguageName, any[]>> = {
${shelves.join('\n')}
};
`
);
