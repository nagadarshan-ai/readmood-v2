import React, { useEffect, useState } from 'react';
import { giftFetch } from '../api/giftsPublic';
import { WIDE_PICTURE, linkText, type BookprintKind } from '../../shared/bookprint.ts';

type View = { kind: BookprintKind; title: string | null } | 'loading' | 'missing';

/** What a friend sees at /b/<id>. No account and no Firebase. */
export const BookprintPage: React.FC<{ id: string }> = ({ id }) => {
  const [view, setView] = useState<View>('loading');
  const [report, setReport] = useState<'' | 'sending' | 'sent' | 'failed'>('');
  const path = `/api/bookprints/${encodeURIComponent(id)}`;

  useEffect(() => {
    giftFetch<{ kind: BookprintKind; title: string | null }>(path).then(setView, () => setView('missing'));
  }, [path]);

  const sendReport = () => {
    setReport('sending');
    giftFetch(`${path}/report`, { method: 'POST', body: {} }).then(
      () => setReport('sent'),
      () => setReport('failed')
    );
  };

  const text = typeof view === 'object' ? linkText(view.kind, view.title) : null;

  return (
    <div className="min-h-[100dvh] bg-[var(--color-paper)] text-[var(--color-ink)]">
      <div className="mx-auto max-w-[640px] px-5 pb-12">
        <header className="py-4">
          <a href="/" aria-label="ReadMood home" className="inline-flex items-center gap-2 min-h-[44px]">
            <svg viewBox="0 0 20 26" width="16" height="21" aria-hidden="true">
              <path d="M0 0H20V26L10 19L0 26V0Z" fill="#D9593D" />
            </svg>
            <span className="font-serif text-[22px] font-bold tracking-tight">
              Read<span className="italic font-normal text-[#B8472C]">Mood</span>
            </span>
          </a>
        </header>

        {view === 'loading' ? (
          <p role="status" className="pt-16 text-center text-[var(--color-muted)]">
            Opening the Bookprint…
          </p>
        ) : (
          <main className="space-y-5">
            {text ? (
              <>
                <img
                  src={`${path}/picture`}
                  width={WIDE_PICTURE.width}
                  height={WIDE_PICTURE.height}
                  alt={`Bookprint: ${text.title}`}
                  className="w-full h-auto rounded-[12px] bg-[var(--color-line)]"
                />
                <h1 className="font-serif text-[28px] sm:text-[34px] leading-tight font-bold">{text.heading}</h1>
                <p className="text-base leading-relaxed">
                  <strong className="block">{text.title}</strong>
                  Tell ReadMood how you feel, and it finds a book for you.
                </p>
              </>
            ) : (
              <>
                <h1 className="pt-10 font-serif text-[28px] leading-tight font-bold">This Bookprint isn’t available anymore</h1>
                <p className="text-base text-[var(--color-muted)]">The reader may have turned the link off.</p>
              </>
            )}
            <a
              href="/"
              className="flex items-center justify-center min-h-[50px] px-5 rounded-[10px] bg-[#B8472C] text-[#FFFDF8] font-semibold hover:bg-[#A33D25] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)] focus-visible:ring-offset-2"
            >
              Find a book for my mood
            </a>
            {text && (
              <p className="text-center text-sm text-[var(--color-muted)]" role="status">
                {report === 'sent' ? (
                  'Thanks. We’ll take a look.'
                ) : (
                  <button type="button" onClick={sendReport} disabled={report === 'sending'} className="min-h-[44px] underline underline-offset-4 cursor-pointer">
                    {report === 'failed' ? 'That didn’t send. Try again' : 'Report this picture'}
                  </button>
                )}
              </p>
            )}
          </main>
        )}
      </div>
    </div>
  );
};
