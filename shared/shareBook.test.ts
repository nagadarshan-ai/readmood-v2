import { describe, expect, it } from 'vitest';
import { cardColors,
  cardFileName,
  opening, contrast, coverPath, hexColor, mainColor, postHref, shareMessage, type Rgb } from './shareBook.ts';

describe('shareMessage', () => {
  it('says what was read, then the reader’s own thoughts', () => {
    expect(shareMessage('Malgudi Days', false)).toBe('I just read Malgudi Days!\n\nTracked on ReadMood.');
    expect(shareMessage('Malgudi Days', false, ' Loved it. ')).toBe('I just read Malgudi Days!\n\nLoved it.\n\nTracked on ReadMood.');
  });

  it('doesn’t say "just" about a book read before ReadMood', () => {
    expect(shareMessage('Malgudi Days', true)).toBe('I read Malgudi Days!\n\nTracked on ReadMood.');
  });
});

it('opens each site with the whole message', () => {
  for (const site of ['WhatsApp', 'LinkedIn', 'X'] as const) {
    expect(new URL(postHref(site, 'Tea & books\n\n#1')).searchParams.get('text')).toBe('Tea & books\n\n#1');
  }
});

describe('the card’s colours', () => {
  it('keep the words easy to read for any cover', () => {
    for (let r = 0; r <= 255; r += 51) {
      for (let g = 0; g <= 255; g += 51) {
        for (let b = 0; b <= 255; b += 51) {
          const { band, ink, accent } = cardColors([r, g, b]);
          expect(contrast(band, hexColor(ink)), `ink on ${band}, from ${[r, g, b]}`).toBeGreaterThan(5);
          // Large letters.
          expect(contrast(band, hexColor(accent)), `accent on ${band}, from ${[r, g, b]}`).toBeGreaterThan(3);
        }
      }
    }
  });

  const pixels = (...groups: [Rgb, number][]) => groups.flatMap(([c, n]) => Array.from({ length: n }, () => [...c, 255]).flat());

  it('come from the strongest colour, not from black, white or a stray dot', () => {
    expect(mainColor(pixels([[0, 0, 0], 500], [[255, 255, 255], 300], [[40, 80, 200], 200]))).toEqual([40, 80, 200]);
    const plain = mainColor(pixels([[250, 250, 250], 1000]));
    expect(mainColor(pixels([[250, 250, 250], 999], [[255, 0, 0], 1]))).toEqual(plain);
  });
});

describe('coverPath', () => {
  it.each([
    [{ coverUrl: 'https://books.google.com/books/content?id=zyTCAlFPjgYC&printsec=frontcover&img=1&zoom=1' }, '/api/cover?gb=zyTCAlFPjgYC'],
    [{ coverUrl: 'https://covers.openlibrary.org/b/id/8231856-M.jpg' }, '/api/cover?ol=8231856'],
    [{ coverUrl: 'https://covers.openlibrary.org/b/isbn/9780143039655-L.jpg?default=false' }, '/api/cover?isbn=9780143039655'],
    [{ isbn: '978-0-14-303965-5' }, '/api/cover?isbn=9780143039655'],
    [{ coverUrl: 'https://evil.example/b/id/1-M.jpg' }, null],
    [{ coverUrl: 'https://books.google.com.evil.example/books/content?id=zyTCAlFPjgYC' }, null],
    [{ coverUrl: 'https://books.google.com/books/content?id=../../x' }, null],
    [{ isbn: 'SAVED-gb_abc' }, null],
    [{}, null],
  ])('%j → %s', (from, path) => expect(coverPath(from)).toBe(path));
});

describe('cardFileName', () => {
  it('names the file after the book', () => {
    expect(cardFileName('Bhagavad-Gita As It Is')).toBe('readmood-bhagavad-gita-as-it-is.png');
    expect(cardFileName('ಮಲೆಗಳಲ್ಲಿ ಮದುಮಗಳು')).toBe('readmood-ಮಲೆಗಳಲ್ಲಿ-ಮದುಮಗಳು.png');
    expect(cardFileName('???')).toBe('readmood-book.png');
  });
});

describe('opening', () => {
  it('uses the reader’s name when there is one', () => {
    expect(opening(false, ' Asha ')).toBe('Asha just read');
    expect(opening(true, '')).toBe('I read');
  });
});
