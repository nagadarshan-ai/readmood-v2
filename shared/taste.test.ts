import { describe, expect, it } from 'vitest';
import { aboutYou, buildTasteProfile, canShowEarly, keepInPlace, rankForReader, TasteBook, tasteFit, TasteInput } from './taste.ts';

const book = (id: string, title: string, author: string, categories = ['Literature & Fiction'], more: Partial<TasteBook> = {}): TasteBook => ({
  id,
  title,
  authors: [author],
  language: 'English',
  categories,
  fiction: true,
  pages: 280,
  pagesEstimated: true,
  ...more,
});
const malgudi = book('m', 'Malgudi Days', 'R. K. Narayan');
const swami = book('s', 'Swami and Friends', 'R.K. Narayan');
const joke = (n: number) => book(`j${n}`, ['Three Men in a Boat', 'Right Ho, Jeeves', 'Cold Comfort Farm'][n], `Writer ${'XYZ'[n]}`, ['Humour']);
const plain = (id: string, title: string, author: string) => book(id, title, author);
const profile = (shelf: TasteInput['shelf'], feedback: TasteInput['feedback'] = []) => buildTasteProfile({ shelf, feedback });
const finished = (b: TasteBook, rating?: number) => ({ shelf: 'finished', book: b, rating });
const rank = (books: TasteBook[], p: ReturnType<typeof profile>) => rankForReader(books.map((b) => ({ book: b })), p);
const ids = (r: ReturnType<typeof rank>) => r.recommendations.map((x) => x.book.id);

describe('taste profile', () => {
  it('learns from finished, rated and abandoned books', () => {
    expect(tasteFit(swami, profile([finished(malgudi, 5)]))).toBeGreaterThan(tasteFit(swami, profile([finished(malgudi)])));
    expect(tasteFit(swami, profile([finished(malgudi, 1)]))).toBeLessThan(0);
    expect(tasteFit(swami, profile([{ shelf: 'did_not_finish', book: malgudi }]))).toBeLessThan(0);
    expect(profile([{ shelf: 'want_to_read', book: malgudi }]).liking.size).toBe(0);
  });

  it('learns from "Fits my mood" answers with only a title and author to go on', () => {
    const answer = (fits: boolean) => profile([], [{ bookId: 'm', bookTitle: 'Malgudi Days', bookAuthor: 'R. K. Narayan', fits }]);
    expect(tasteFit(swami, answer(true))).toBeGreaterThan(0);
    expect(tasteFit(swami, answer(false))).toBeLessThan(0);
  });
});

describe('order of results', () => {
  it('leaves a new reader’s list alone', () => {
    const recs = [{ book: malgudi }, { book: swami }];
    expect(rankForReader(recs, profile([]))).toEqual({ recommendations: recs, personal: false });
  });

  it('moves up books to the reader’s taste, but the mood still counts most', () => {
    const list = [plain('a', 'Alpha', 'Ann One'), plain('b', 'Bravo', 'Bea Two'), swami, plain('d', 'Delta', 'Dee Four')];
    expect(ids(rank(list, profile([finished(malgudi, 5)])))).toEqual(['a', 's', 'b', 'd']);
    const long = [...'abcdefghijk'].map((c) => plain(c, `Title ${c.repeat(5)}`, `Name ${c.repeat(6)}`));
    expect(ids(rank([...long, swami], profile([finished(malgudi)])))[0]).toBe('a');
  });

  it('puts books already finished last', () => {
    expect(ids(rank([malgudi, plain('a', 'Alpha', 'Ann One')], profile([finished(malgudi, 5)])))).toEqual(['a', 'm']);
  });

  it('spreads out books by one author', () => {
    const guide = book('g', 'The Guide', 'R. K. Narayan');
    const list = [swami, guide, plain('a', 'Alpha', 'Ann One'), plain('b', 'Bravo', 'Bea Two')];
    expect(ids(rank(list, profile([finished(joke(0))])))).toEqual(['s', 'a', 'g', 'b']);
  });

  it('counts Prism’s label only when Prism checked the book', () => {
    const recs = (fitChecked: boolean) => [
      { book: plain('a', 'Alpha', 'Ann One'), matchLabel: 'Worth a look', fitChecked },
      { book: plain('b', 'Bravo', 'Bea Two'), matchLabel: 'Strong match', fitChecked },
      ...['c', 'd', 'e'].map((c) => ({ book: plain(c, `Title ${c.repeat(5)}`, `Name ${c.repeat(6)}`) })),
    ];
    const p = profile([finished(joke(0))]);
    expect(rankForReader(recs(true), p).recommendations[0].book.id).toBe('b');
    expect(rankForReader(recs(false), p).recommendations[0].book.id).toBe('a');
  });
});

describe('reasons about the reader', () => {
  it('names a finished book by the same author', () => {
    expect(aboutYou(swami, profile([finished(malgudi)]))).toBe('You finished Malgudi Days, by the same author.');
  });

  it('says nothing about a book they disliked, or the same book again', () => {
    expect(aboutYou(swami, profile([finished(malgudi, 1)]))).toBeUndefined();
    expect(aboutYou(swami, profile([finished(malgudi)], [{ bookId: 'm', bookTitle: 'Malgudi Days', fits: false }]))).toBeUndefined();
    expect(aboutYou({ ...malgudi, id: 'other-edition' }, profile([finished(malgudi)]))).toBeUndefined();
  });

  it('doesn’t confuse writers who share a surname, or unknown ones', () => {
    expect(aboutYou(book('x', 'Prison Diary', 'Jayaprakash Narayan'), profile([finished(malgudi)]))).toBeUndefined();
    expect(aboutYou(book('x', 'Alpha', 'Unknown Author'), profile([finished(book('y', 'Bravo', 'Unknown Author'))]))).toBeUndefined();
  });

  it('counts a genre from two finished books, but not a vague one', () => {
    expect(aboutYou(joke(2), profile([finished(joke(0)), finished(joke(1))]))).toBe('You’ve finished 2 books in this genre: humour.');
    expect(aboutYou(joke(2), profile([finished(joke(0))]))).toBeUndefined();
    expect(aboutYou(swami, profile([finished(plain('a', 'Alpha', 'Ann One')), finished(plain('b', 'Bravo', 'Bea Two'))]))).toBeUndefined();
  });
});

describe('books shown while a search is still running', () => {
  it('waits with a finished book or one the reader is unlikely to enjoy', () => {
    const reader = profile([finished(malgudi, 5), finished(joke(0), 1)]);
    expect([swami, malgudi, joke(1)].map((b) => canShowEarly(b, reader))).toEqual([true, false, false]);
    expect(canShowEarly(joke(1), profile([]))).toBe(true);
  });

  it('leaves books where they are, with their latest details, and adds the others once', () => {
    const list = keepInPlace([{ book: swami, note: '' }], [{ book: malgudi, note: '' }, { book: swami, note: 'new' }, { book: { ...swami, id: 'other' }, note: '' }]);
    expect(list.map((r) => [r.book.id, r.note])).toEqual([['s', 'new'], ['m', '']]);
  });
});
