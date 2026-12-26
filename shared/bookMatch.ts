/**
 * Is this catalogue entry the book Sarvam named? Sarvam can invent titles and
 * catalogues answer loosely, so both the title and the author have to agree.
 *
 * Indian-language books are listed either in their own script or in Latin
 * letters, spelled many ways ("Kārvālō", "Karvalo", "Godāna", "Godaan"), so
 * Latin names are compared by a rough phonetic key.
 */

export interface NamedBook {
  /** The same title in each script or language it is known by. */
  titles: string[];
  authors: string[];
}

const isLatin = (s: string) => /\p{Script=Latin}/u.test(s);

function words(s: string): string[] {
  return s.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
}

/** One word reduced to a spelling-tolerant key. Other scripts only lose invisible joiners and the nukta. */
function key(word: string): string {
  if (!isLatin(word)) return word.normalize('NFC').replace(/[\u200c\u200d\u093c\u09bc\u0a3c\u0abc\u0b3c]/g, '');
  return word
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/zh/g, 'l') // Tamil and Malayalam ḻ
    .replace(/([bcdgjkpst])h/g, '$1')
    .replace(/ee|ai|y/g, 'i') // Bhyrappa / Bhairappa
    .replace(/oo/g, 'u')
    .replace(/w/g, 'v')
    .replace(/z/g, 'j')
    .replace(/(.)\1+/g, '$1')
    .replace(/(?<=.{3})a$/, ''); // Godāna / Godan
}

/** 1 for identical strings, 0 for nothing in common (edit distance over length). */
function similarity(a: string, b: string): number {
  const [s, t] = [[...a], [...b]];
  if (!s.length || !t.length) return 0;
  let row = t.map((_, i) => i + 1);
  s.forEach((ch, i) => {
    let diagonal = i;
    let left = i + 1;
    row = row.map((above, j) => {
      left = Math.min(above + 1, left + 1, diagonal + (ch === t[j] ? 0 : 1));
      diagonal = above;
      return left;
    });
  });
  return 1 - row[row.length - 1] / Math.max(s.length, t.length);
}

/** The title without its subtitle: "Frankenstein; or, The Modern Prometheus" → "Frankenstein". */
const mainTitle = (title: string) => title.split(/\s*[:;(\[/=]|\s[-–—]\s/)[0];

function closeTitles(a: string, b: string): boolean {
  const [x, y] = [words(a).map(key), words(b).map(key)];
  // "Part 1" and "Part 2" are one letter apart but different books.
  const numbers = (list: string[]) => list.filter((w) => /^\p{N}+$/u.test(w)).join(' ');
  if (numbers(x) && numbers(y) && numbers(x) !== numbers(y)) return false;
  return similarity(x.join(''), y.join('')) >= 0.8;
}

function sameTitle(a: string, b: string): boolean {
  if (isLatin(a) !== isLatin(b)) return false;
  if (closeTitles(a, b)) return true;
  // Only one of them gives the subtitle. Two different subtitles are two different books.
  const [mainA, mainB] = [mainTitle(a), mainTitle(b)];
  return (mainA === a) !== (mainB === b) && closeTitles(mainA, mainB);
}

function sameAuthor(a: string, b: string): boolean {
  if (isLatin(a) !== isLatin(b)) return false;
  // Initials say little, so compare the longer parts of the name when there are any,
  // and all of them run together ("Ananthamurthy" / "Anantha Murthy").
  const parts = (s: string) => {
    const all = words(s).map(key);
    const long = all.filter((w) => [...w].length >= 3);
    return long.length ? [...long, long.join('')] : all;
  };
  const theirs = parts(b);
  return parts(a).some((w) => theirs.some((t) => similarity(w, t) >= 0.8));
}

export function isSameBook(a: NamedBook, b: NamedBook): boolean {
  return (
    a.titles.some((x) => b.titles.some((y) => sameTitle(x, y))) &&
    a.authors.some((x) => b.authors.some((y) => sameAuthor(x, y)))
  );
}

/**
 * The same writer, strictly enough to tell the reader so: the whole name has to
 * agree, not just one part of it. "R. K. Narayan" matches "R.K. Narayan" and
 * "Rasipuram Krishnaswamy Narayan", but not "Jayaprakash Narayan". One initial
 * is too little to go on: "J. Smith" could be John or Jane.
 */
export function isSameWriter(a: string, b: string): boolean {
  if (isLatin(a) !== isLatin(b)) return false;
  const [x, y] = [a, b].map((name) => words(name).map(key));
  if (x.length === 0 || y.length === 0) return false;
  if (similarity(x.join(''), y.join('')) >= 0.9) return true;
  const isInitial = (w: string) => [...w].length === 1;
  return (
    x.length === y.length &&
    x.length >= 3 &&
    x.every((w, i) => {
      if (i < x.length - 1 && (isInitial(w) || isInitial(y[i]))) return w[0] === y[i][0];
      return similarity(w, y[i]) >= 0.9;
    })
  );
}
