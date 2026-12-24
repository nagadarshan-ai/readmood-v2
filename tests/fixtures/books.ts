/**
 * Made-up books for tests, so no test depends on what is in the real catalogue.
 * Also loaded in the browser by tests/e2e/readerData.e2e.mjs, so types only.
 */
import type { Book, BookLanguage, MoodType } from '../../src/api/types.ts';

const book = (id: string, title: string, language: BookLanguage, mood: MoodType, pages: number): Book => ({
  id: `test-${id}`,
  title,
  authors: ['Test Author'],
  language,
  categories: ['Literary Fiction'],
  fiction: true,
  pages,
  isbn: '',
  summary: `${title} is a gentle story about friendship and small kindnesses.`,
  themes: ['Friendship'],
  mood,
  prices: [{ platform: 'Amazon.in', format: 'Print', price: 250, currency: '₹', lastChecked: '', url: 'https://www.amazon.in/s?k=test', isEstimate: true }],
  previewUrl: '',
  coverBgColor: '#2F6B4F',
  coverTextColor: '#F6F1E7',
});

export const TEST_BOOKS: Book[] = [
  book('1', 'The Paper Lantern', 'English', 'calm', 180),
  book('2', 'Monsoon Letters', 'Tamil', 'calm', 220),
  book('3', 'The Coffee Estate', 'Kannada', 'funny', 160),
  book('4', 'Nine Quiet Rooms', 'Hindi', 'reflective', 300),
];
