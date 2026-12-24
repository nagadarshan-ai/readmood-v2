import React, { useState } from 'react';
import { BookOpen } from 'lucide-react';
import type { GiftBookSnapshot } from '../../shared/gifts/config.ts';
import { postmarkText } from '../../shared/gifts/config.ts';

export type EnvelopePhase = 'sealed' | 'opening' | 'rising';

/** Real cover with a typographic fallback (title on the book's palette). */
export const GiftCover: React.FC<{
  book: Pick<GiftBookSnapshot, 'title' | 'authors' | 'coverUrl' | 'coverBgColor' | 'coverTextColor'>;
  width: number;
  height: number;
  className?: string;
  eager?: boolean;
}> = ({ book, width, height, className = '', eager = false }) => {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const showImage = Boolean(book.coverUrl) && !failed;
  return (
    <div
      className={`relative overflow-hidden rounded-[6px] shadow-[0_8px_18px_rgba(27,26,23,0.18)] shrink-0 ${className}`}
      style={{ width, height, background: book.coverBgColor, color: book.coverTextColor }}
    >
      {/* Typographic cover always underneath, so there's never an empty block while the image loads. */}
      <div
        className="absolute inset-0 flex flex-col justify-between p-[10%]"
        aria-label={showImage && loaded ? undefined : `Cover of ${book.title}`}
        role={showImage && loaded ? undefined : 'img'}
        aria-hidden={showImage && loaded ? true : undefined}
      >
        <span className="f-serif font-bold leading-tight overflow-hidden" style={{ fontSize: Math.max(8, width / 8) }}>
          {book.title}
        </span>
        <span className="uppercase tracking-wider opacity-80 truncate" style={{ fontSize: Math.max(6, width / 16) }}>
          {book.authors[0] || ''}
        </span>
      </div>
      {showImage && (
        <img
          src={book.coverUrl!}
          alt={`Cover of ${book.title}`}
          width={width}
          height={height}
          referrerPolicy="no-referrer"
          loading={eager ? 'eager' : 'lazy'}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className="absolute inset-0 w-full h-full object-cover transition-opacity duration-300"
          style={{ opacity: loaded ? 1 : 0 }}
        />
      )}
      <span className="absolute inset-y-0 left-0 w-[6%] bg-black/15" aria-hidden="true" />
    </div>
  );
};

const Folds: React.FC = () => (
  <svg className="env-folds" viewBox="0 0 320 220" width="320" height="220" aria-hidden="true" style={{ borderRadius: 12, overflow: 'hidden' }}>
    <path d="M0 8 L150 122 L0 220 Z" fill="#E6DAC4" />
    <path d="M320 8 L170 122 L320 220 Z" fill="#E1D4BC" />
    <path d="M0 220 L160 102 L320 220 Z" fill="#EBE1CE" />
  </svg>
);

export const WaxSeal: React.FC<{ className?: string; style?: React.CSSProperties }> = ({ className = 'env-seal', style }) => (
  <div className={className} style={style} aria-hidden="true">
    <div className="env-seal-ring f-serif">RM</div>
  </div>
);

interface EnvelopeProps {
  recipientName: string;
  senderCity: string | null;
  createdAt: string;
  book?: GiftBookSnapshot;
  phase?: EnvelopePhase;
}

/**
 * 320×220 envelope. Layers, back to front: back → flap → card → pocket folds →
 * decorations → wax seal. The flap and card animate via `phase`.
 */
export const Envelope: React.FC<EnvelopeProps> = ({ recipientName, senderCity, createdAt, book, phase = 'sealed' }) => (
  <div className="env" data-phase={phase} role="img" aria-label={`A sealed envelope addressed to ${recipientName}`}>
    <div className="env-back" />
    <div className="env-flap" />
    <div className="env-card">
      {book && <GiftCover book={book} width={56} height={82} eager />}
      <div className="min-w-0">
        <p className="f-hand text-[26px] leading-none text-[var(--g-ink)]">For {recipientName}</p>
        <p className="text-[11px] text-[var(--g-muted)] mt-1">A book, with a note</p>
      </div>
    </div>
    <Folds />
    <div className="env-deco">
      <span className="env-to f-hand absolute text-[var(--g-ink)]">To {recipientName}</span>
      <span className="env-postmark absolute">{postmarkText(senderCity, createdAt)}</span>
      <span className="env-stamp absolute">
        <span className="w-[30px] h-[38px] rounded-[2px] bg-[var(--g-accent)] flex items-center justify-center">
          <BookOpen className="w-4 h-4 text-[#FFF8EF]" strokeWidth={1.75} />
        </span>
      </span>
    </div>
    <WaxSeal />
  </div>
);

/** Small sealed envelope for the share screen and the gifts list. */
export const MiniEnvelope: React.FC = () => (
  <div className="env-mini" aria-hidden="true">
    <svg viewBox="0 0 88 60" width="88" height="60">
      <rect width="88" height="60" rx="6" fill="#DDCFB6" />
      <path d="M0 3 L41 33 L0 60 Z" fill="#E6DAC4" />
      <path d="M88 3 L47 33 L88 60 Z" fill="#E1D4BC" />
      <path d="M0 60 L44 28 L88 60 Z" fill="#EBE1CE" />
      <path d="M3 0 H85 Q88 0 86 3 L48 33 Q44 37 40 33 L2 3 Q0 0 3 0 Z" fill="#D3C2A3" />
      <circle cx="44" cy="31" r="10" fill="#B8472C" />
      <circle cx="44" cy="31" r="7" fill="none" stroke="rgba(255,248,239,0.5)" strokeWidth="1" />
    </svg>
  </div>
);
