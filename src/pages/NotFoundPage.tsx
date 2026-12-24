import React, { useEffect } from 'react';

/** Plain "page not found". Also what non-admins see at /admin, so it gives nothing away. */
export const NotFoundPage: React.FC = () => {
  useEffect(() => {
    document.title = 'Page not found · ReadMood';
  }, []);
  return (
    <main className="min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)] flex items-center justify-center p-6">
      <div className="max-w-sm text-center space-y-4">
        <p className="font-serif text-2xl font-bold tracking-tight">ReadMood</p>
        <div className="w-8 h-px bg-[#D9593D] mx-auto" />
        <h1 className="font-serif text-xl">We couldn’t find that page.</h1>
        <p className="text-sm text-[var(--color-muted)]">The link may be old, or the page may have moved.</p>
        <a
          href="/"
          className="inline-block mt-2 px-4 py-2 rounded-[10px] bg-[#1B1A17] text-[#FFF8EF] text-sm font-medium hover:opacity-90"
        >
          Go to ReadMood
        </a>
      </div>
    </main>
  );
};

export default NotFoundPage;
