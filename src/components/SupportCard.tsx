import React from 'react';
import { HeartHandshake, Phone } from 'lucide-react';
import { READER_SUPPORT, SUPPORT_LINE } from '../../shared/gifts/safety.ts';
import { languageAskedFor } from '../../shared/languages.ts';

/** Helpline shown above the books when a search suggests the reader may harm themselves. */
export const SupportCard: React.FC<{ query: string }> = ({ query }) => {
  const language = languageAskedFor(query);
  const support = language === 'Hindi' || language === 'Kannada' ? READER_SUPPORT[language] : READER_SUPPORT.English;
  return (
    <aside
      role="note"
      lang={support.lang}
      className="flex gap-3 p-4 sm:p-5 rounded-[12px] bg-[var(--color-card)] border border-[#2F6B4F]/40"
    >
      <HeartHandshake className="w-5 h-5 mt-0.5 shrink-0 text-[#2F6B4F]" strokeWidth={1.75} aria-hidden="true" />
      <div className="space-y-3 text-sm leading-relaxed text-[var(--color-ink)]">
        <p>{support.text}</p>
        <a
          href={`tel:${SUPPORT_LINE.phone}`}
          className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-full bg-[#2F6B4F] text-white font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)] focus-visible:ring-offset-2"
        >
          <Phone className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
          {support.call}
        </a>
      </div>
    </aside>
  );
};
