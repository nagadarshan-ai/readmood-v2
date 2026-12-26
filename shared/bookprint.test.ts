import { describe, expect, it } from 'vitest';
import { MOODS } from './moodMemory/moods.ts';
import { bookprintMessage, coverPath, MESSAGE_LANGUAGES, postHref, printShape, readingTime, ridges, type Bookprint } from './bookprint.ts';

const book = { title: 'Malgudi Days', authors: ['R. K. Narayan'], pages: 256 };
const mood: Bookprint = { kind: 'mood', name: null, book, mood: 'stressed' };
const finished: Bookprint = { kind: 'finished', name: null, book, minutes: 390, earlier: false };
const reader: Bookprint = { kind: 'reader', name: null, books: 24, minutes: 3910, mood: 'calm', languages: ['English'] };

describe('bookprintMessage', () => {
  it('says what the reader felt and read', () => {
    expect(bookprintMessage(mood, 'en')).toBe('I felt stressed, so my next read is Malgudi Days. What do you read when you feel this way?\n\nRecommended for my mood by ReadMood. #Bookprint');
    expect(bookprintMessage(finished, 'en')).toBe('I just read Malgudi Days! 256 pages in 6 hr 30 min. What should I read next?\n\nTracked on ReadMood. #Bookprint');
    expect(bookprintMessage(reader, 'en')).toBe('24 books and 65 hr of reading so far. What kind of reader are you?\n\nTracked on ReadMood. #Bookprint');
  });

  it('leaves out what is hidden, in every language', () => {
    for (const { id } of MESSAGE_LANGUAGES) {
      const plain = bookprintMessage({ ...mood, mood: null }, id);
      for (const { id: feeling } of MOODS) expect(plain).not.toBe(bookprintMessage({ ...mood, mood: feeling }, id));
      expect(plain).toContain('Malgudi Days');
      expect(bookprintMessage({ ...finished, book: { ...book, pages: null }, minutes: null }, id)).not.toMatch(/\d/);
      expect(bookprintMessage({ ...reader, books: null, minutes: null }, id)).not.toMatch(/\d/);
    }
    expect(bookprintMessage({ ...mood, mood: null }, 'en')).not.toMatch(/felt|feel/i);
  });

  it('puts the reader’s own thoughts in place of the question', () => {
    expect(bookprintMessage(finished, 'en', ' Loved every page. ')).toBe('I just read Malgudi Days! 256 pages in 6 hr 30 min. Loved every page.\n\nTracked on ReadMood. #Bookprint');
  });

  it('says they read a book only when they did', () => {
    expect(bookprintMessage(mood, 'en')).not.toMatch(/I (just )?read/);
    expect(bookprintMessage({ ...finished, earlier: true }, 'en')).toContain('I read Malgudi Days!');
  });

  it('has no link', () => {
    for (const { id } of MESSAGE_LANGUAGES) for (const print of [mood, finished, reader]) expect(bookprintMessage(print, id)).not.toMatch(/https?:|vercel/);
  });
});

it('opens each site with the whole message', () => {
  for (const site of ['WhatsApp', 'LinkedIn', 'X'] as const) {
    expect(new URL(postHref(site, 'Tea & books\n\n#Bookprint')).searchParams.get('text')).toBe('Tea & books\n\n#Bookprint');
  }
});

describe('the fingerprint', () => {
  const draw = (print: Bookprint, who = 'reader-1') => ridges(printShape(print, who), 330, 470);

  it('is the same every time, and different for another reader, book or mood', () => {
    expect(draw(mood)).toEqual(draw(mood));
    for (const other of [draw(mood, 'reader-2'), draw({ ...mood, mood: 'calm' }), draw({ ...mood, book: { ...book, title: 'Gora' } })]) {
      expect(other).not.toEqual(draw(mood));
    }
  });

  it('stays inside its box, clear of the middle', () => {
    for (const { id } of MOODS) {
      for (const [x, y] of draw({ ...mood, mood: id }).flat()) {
        expect(Math.hypot((x - 165) / 165, (y - 235) / 235)).toBeLessThanOrEqual(1);
        expect(Math.hypot((x - 165) / 165, (y - 235) / 235)).toBeGreaterThan(0.5);
      }
    }
  });

  it('has tighter ridges for a longer book', () => {
    const at = (pages: number) => printShape({ ...finished, book: { ...book, pages } }, 'r').spacing;
    expect(at(900)).toBeLessThan(at(100));
  });
});

it.each([[5, '5 min'], [60, '1 hr'], [1290, '21 hr 30 min']])('%d minutes is %s', (m, text) => expect(readingTime(m)).toBe(text));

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
