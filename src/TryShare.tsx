/** Temporary page for the pull request's preview: tries sharing without an account. Not for merging. */
import React, { useState } from 'react';
import { Check, Share } from 'lucide-react';
import { openShareBook } from './api';
import type { ShelfItem } from './api/types';
import { BookCover } from './components/BookCover';
import { Button } from './components/Button';
import { Logo } from './components/Logo';
import { ShareBook } from './share/ShareBook';

const sample = (gb: string, isbn: string, title: string, author: string, pages: number, coverBgColor: string): ShelfItem => ({
  id: gb,
  bookId: `gb_${gb}`,
  shelf: 'finished',
  finishedHow: 'read_here',
  pagesRead: pages,
  totalPages: pages,
  minutesRead: 0,
  lastUpdated: 'Just now',
  book: {
    id: `gb_${gb}`, title, authors: [author], language: 'English', categories: [], fiction: true, pages, isbn, summary: '', themes: [], prices: [], previewUrl: '', mood: 'calm', coverBgColor, coverTextColor: '#F6F1E7',
    coverUrl: gb ? `https://books.google.com/books/content?id=${gb}&printsec=frontcover&img=1&zoom=1` : undefined,
  },
});

const BOOKS = [
  sample('dqRETZRkGCcC', '9780143039655', 'Malgudi Days', 'R. K. Narayan', 256, '#2F6B4F'),
  sample('dSA3hsIq5dsC', '9789171495341', 'Bhagavad-Gita As It Is', 'A. C. Bhaktivedanta Swami Prabhupada', 896, '#1F3A5F'),
  sample('CbouDwAAQBAJ', '9780143130727', 'Ikigai', 'Héctor García and Francesc Miralles', 208, '#1F3A5F'),
  sample('', '', 'A book with no cover', 'Sample Author', 180, '#8C3A24'),
];

export const TryShare: React.FC = () => {
  const [finished, setFinished] = useState<string[]>([]);
  return (
    <main className="mx-auto max-w-2xl px-4 py-8 space-y-5">
      <Logo />
      <div>
        <h1 className="font-serif text-3xl font-bold">Try the Share button</h1>
        <p className="mt-2 text-[var(--color-muted)]">These are sample books, and you don’t need to sign in. Nothing is saved. A post is real only if you press Post or Send on the other site.</p>
      </div>
      {BOOKS.map((item) => {
        const book = item.book!;
        const done = finished.includes(book.title);
        return (
          <section key={book.title} className="flex gap-4 rounded-[12px] bg-[var(--color-card)] border border-[var(--color-line)] p-4">
            <BookCover {...book} size="sm" />
            <div className="min-w-0 flex-1 flex flex-col">
              <h2 className="font-serif text-lg font-bold">{book.title}</h2>
              <p className="text-sm text-[var(--color-muted)]">{book.authors.join(', ')}</p>
              <div className="mt-auto pt-4 flex flex-wrap gap-2">
                {done ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 text-sm text-[#2F6B4F] font-semibold mr-2"><Check className="w-4 h-4" /> Finished</span>
                    <Button variant="secondary" size="sm" icon={<Share className="w-3.5 h-3.5" strokeWidth={1.5} />} onClick={() => openShareBook(item)}>Share</Button>
                  </>
                ) : (
                  <Button size="sm" onClick={() => { setFinished([...finished, book.title]); openShareBook(item, true); }}>Mark as finished</Button>
                )}
              </div>
            </div>
          </section>
        );
      })}
      <ShareBook />
    </main>
  );
};
