import { describe, expect, it } from 'vitest';
import { isSameBook, isSameWriter } from './bookMatch.ts';

const same = (titleA: string, authorA: string, titleB: string, authorB: string) =>
  isSameBook({ titles: [titleA], authors: [authorA] }, { titles: [titleB], authors: [authorB] });

describe('isSameBook', () => {
  it.each([
    ['Godaan', 'Munshi Premchand', 'Godāna', 'Premacanda'],
    ['Malegalalli Madumagalu', 'Kuvempu', 'Maleḡaḷalli madumagaḷu', 'Kuvempu'],
    ['Chemmeen', 'Thakazhi Sivasankara Pillai', 'Cemmīn', 'Takal̲i Śivaśaṅkarapiḷḷa'],
    ['गोदान', 'प्रेमचंद', 'गोदान', 'मुंशी प्रेमचंद'],
    ['Parva', 'S. L. Bhyrappa', 'Parva', 'S. L. Bhairappa'],
    ['Samskara', 'U. R. Ananthamurthy', 'Saṃskāra', 'U. R. Anantha Murthy'],
    ['Karvalo', 'K. P. Poornachandra Tejaswi', 'Kārvālō.', 'Pūrṇacandra Tējasvi'],
    ['Frankenstein', 'Mary Shelley', 'Frankenstein; or, The Modern Prometheus', 'Mary Wollstonecraft Shelley'],
    ['The Hobbit', 'J.R.R. Tolkien', 'The Hobbit', 'J. R. R. Tolkien'],
  ])('%s / %s is %s / %s', (...args) => expect(same(...args)).toBe(true));

  it.each([
    ['Dune', 'Frank Herbert', 'Dune Messiah', 'Frank Herbert'],
    ['Quiet Harbour 1', 'Some Author', 'Quiet Harbour 2', 'Some Author'],
    ['Godaan', 'Premchand', 'Gaban', 'Premchand'],
    ['Parva', 'S. L. Bhyrappa', 'Udyoga Parva Vol-I', 'S.N. Krishna Jois'],
    ['Godaan', 'Premchand', 'Godan', 'Someone Else'],
    ['गोदान', 'प्रेमचंद', 'गबन', 'प्रेमचंद'],
    ['Summary', 'X', '', ''],
  ])('%s / %s is not %s / %s', (...args) => expect(same(...args)).toBe(false));
});

describe('isSameWriter', () => {
  it.each([
    ['R. K. Narayan', 'R.K. Narayan', true],
    ['R. K. Narayan', 'Rasipuram Krishnaswamy Narayan', true],
    ['R. K. Narayan', 'Jayaprakash Narayan', false],
    ['R. K. Narayan', 'R. K. Laxman', false],
    ['J. Smith', 'Jane Smith', false],
    ['ಪೂರ್ಣಚಂದ್ರ ತೇಜಸ್ವಿ', 'ಪೂರ್ಣಚಂದ್ರ ತೇಜಸ್ವಿ', true],
    ['', '', false],
  ])('%s / %s: %s', (a, b, same) => expect(isSameWriter(a, b)).toBe(same));
});
