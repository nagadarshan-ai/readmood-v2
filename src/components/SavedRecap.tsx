import React from 'react';
import type { Recap } from '../../shared/recap.ts';
import { canSpeak } from '../../shared/speech.ts';
import { ListenButton } from './ListenButton';

interface SavedRecapProps {
  recap: Recap;
  bookTitle?: string;
  heading: string;
  className?: string;
}

/** A recap from "Tell me what you read", with what to look at again and a Listen button. */
export const SavedRecap: React.FC<SavedRecapProps> = ({ recap, bookTitle = '', heading, className = '' }) => (
  <div className={`p-3 rounded-[8px] bg-[#2F6B4F]/8 border border-[#2F6B4F]/20 text-[var(--color-ink)] ${className}`}>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <p className="text-xs font-semibold text-[#2F6B4F]">{heading}</p>
      {canSpeak(bookTitle, recap.text, recap.lang) && (
        <ListenButton title={bookTitle} reason={recap.text} lang={recap.lang} about="your recap" />
      )}
    </div>
    <p className="mt-1.5 text-sm leading-relaxed break-words">{recap.text}</p>
    {recap.revisit.length > 0 && (
      <p className="mt-1.5 text-xs text-[var(--color-muted)] leading-relaxed break-words">
        <span className="font-semibold">Look at again:</span> {recap.revisit.join('; ')}
      </p>
    )}
  </div>
);
