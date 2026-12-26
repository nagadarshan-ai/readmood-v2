import { describe, expect, it } from 'vitest';
import { MOODS } from './moodMemory/moods.ts';
import { coverPath, feltBetter, hideLabel, readingTime, shareMessage, type ShareCard } from './share.ts';

const book = { title: 'Malgudi Days', authors: ['R. K. Narayan'] };
const mood: ShareCard = { kind: 'mood', book, mood: 'stressed', reason: 'Gentle stories for a stressed evening.' };
const finished: ShareCard = { kind: 'finished', book, pages: 256, minutes: 390 };
const change: ShareCard = { kind: 'change', book, before: 'stressed', after: 'calm' };

describe('shareMessage', () => {
  it('names the book, the tag and the site', () => {
    for (const card of [mood, finished, change]) {
      const text = shareMessage(card, false);
      expect(text).toContain('Malgudi Days');
      expect(text).toContain('#ReadMood\nhttps://readmood-v2.vercel.app');
    }
  });

  it('says what the reader felt and read', () => {
    expect(shareMessage(mood, false)).toContain('I felt stressed, and ReadMood gave me Malgudi Days.');
    expect(shareMessage(finished, false)).toContain('I finished Malgudi Days! 256 pages in 6 hr 30 min.');
    expect(shareMessage(change, false)).toContain('I felt stressed. After reading Malgudi Days, I feel calm.');
  });

  it('leaves out what the reader hid', () => {
    expect(shareMessage(mood, true)).not.toMatch(/stressed|felt|feel/i);
    expect(shareMessage(finished, true)).not.toMatch(/hr|min/);
    expect(shareMessage(change, true)).not.toMatch(/stressed/i);
  });

  it('never invents a mood, pages or time', () => {
    const plain: ShareCard = { ...mood, mood: null };
    expect(shareMessage(plain, false)).not.toMatch(/felt|feel/i);
    expect(hideLabel(plain)).toBeNull();
    const earlier: ShareCard = { ...finished, minutes: null };
    expect(shareMessage(earlier, false)).toContain('I finished Malgudi Days! 256 pages of reading.');
    expect(hideLabel(earlier)).toBeNull();
    expect(shareMessage({ ...finished, pages: null, minutes: null }, false)).toContain('I finished Malgudi Days! What should');
  });
});

describe('feltBetter', () => {
  it('is only for a mood that improved', () => {
    expect(feltBetter('stressed', 'calm')).toBe(true);
    expect(feltBetter('calm', 'stressed')).toBe(false);
    for (const m of MOODS) expect(feltBetter(m.id, m.id)).toBe(false);
    expect(feltBetter(undefined, 'calm')).toBe(false);
    expect(feltBetter('stressed', null)).toBe(false);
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
