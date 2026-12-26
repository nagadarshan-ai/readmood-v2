import { describe, expect, it } from 'vitest';
import { planRows } from './homeRows.ts';
import { buildTasteProfile, TasteBook } from './taste.ts';

const book = (id: string, fiction = true, language = 'English'): TasteBook => ({ id, title: `Book ${id}`, authors: [`Author ${id}`], language, categories: [], fiction });
const profile = (books: TasteBook[], rating?: number) =>
  buildTasteProfile({ shelf: books.map((b) => ({ shelf: 'finished', book: b, rating })), feedback: [] });
const session = (moodAfter: string, attrs: object) => ({ date: '2026-12-20', moodBefore: 'stressed', moodAfter, attrs });
const kannada = { language: 'Kannada', fiction: true, pageBucket: 'short', genre: 'Humour' };
const selfHelp = { language: 'English', fiction: false, pageBucket: 'medium', genre: 'Self-help' };
const helpful = [...Array(3).fill(session('calm', kannada)), ...Array(3).fill(session('stressed', selfHelp))];
const idsOf = (rows: { id: string }[]) => rows.map((r) => r.id);

describe('planning the home rows', () => {
  it('has none for a new reader', () => {
    expect(planRows(profile([]), [])).toEqual([]);
  });

  it('starts from the last finished book, in its language', () => {
    const [row, ...rest] = planRows(profile([book('a', true, 'Kannada'), book('b')]), []);
    expect(rest).toEqual([]);
    expect(row).toMatchObject({ id: 'finished', title: 'Because you finished Book a', filters: { language: 'Kannada' } });
    expect(row.request).toContain('"Book a" by Author a');
  });

  it('skips a finished book the reader rated poorly', () => {
    expect(planRows(profile([book('a')], 1), [])).toEqual([]);
  });

  it('adds what helped with a mood once Mood Memory sees a pattern', () => {
    const [row] = planRows(profile([]), helpful);
    expect(row).toMatchObject({
      id: 'helped',
      title: 'For when you feel stressed',
      subtitle: 'Short Kannada fiction has helped you unwind before.',
      filters: { language: 'Kannada', length: 'short', kind: 'fiction' },
    });
    expect(planRows(profile([]), helpful.slice(0, 2))).toEqual([]);
  });

  it('offers the other kind of book after three finished ones', () => {
    expect(idsOf(planRows(profile([book('a'), book('b')]), []))).toEqual(['finished']);
    const row = (books: TasteBook[]) => planRows(profile(books), []).find((r) => r.id === 'different')!;
    expect(row([book('a'), book('b'), book('c')])).toMatchObject({ filters: { kind: 'nonfiction' }, subtitle: 'You mostly read fiction, so here is some nonfiction.' });
    expect(row([book('a', false), book('b', false), book('c')])).toMatchObject({ filters: { kind: 'fiction' } });
    expect(row([book('a'), book('b'), book('c', false), book('d', false)]).subtitle).toBe('A change from what you usually read.');
  });

  it('keeps every request within what the API accepts', () => {
    const long = { ...book('a'), title: 'x'.repeat(400), authors: ['y'.repeat(300)] };
    expect(planRows(profile([long]), [])[0].request.length).toBeLessThanOrEqual(500);
  });
});
