import React, { useState, useEffect, useMemo } from 'react';
import { Book as BookIcon } from 'lucide-react';
import { sanitizeGoogleCoverUrl } from '../api/googleBooks';

export type BookCoverSize = 'sm' | 'md' | 'lg';

interface BookCoverProps {
  title: string;
  authors: string[];
  coverBgColor?: string;
  coverTextColor?: string;
  coverAccentColor?: string;
  coverUrl?: string;
  size?: BookCoverSize;
  className?: string;
  isbn?: string;
}

// Global in-memory cache to ensure images that have already loaded display instantaneously
const loadedImageCache = new Set<string>();

export const BookCover: React.FC<BookCoverProps> = ({
  title,
  authors,
  coverBgColor = '#2F6B4F',
  coverTextColor = '#F6F1E7',
  coverAccentColor = '#E8B431',
  coverUrl,
  isbn,
  size = 'md',
  className = '',
}) => {
  // Generate candidate URLs with priority:
  // 1. Sanitized high-quality HTTPS coverUrl (no curling distortion)
  // 2. Open Library ISBN fallback (if valid ISBN)
  const candidateUrls = useMemo(() => {
    const urls: string[] = [];
    if (coverUrl && coverUrl.trim().length > 0) {
      const sanitized = sanitizeGoogleCoverUrl(coverUrl.trim());
      if (sanitized) urls.push(sanitized);

      // If it's a Google Books URL with zoom=1, also try zoom=2 for extra sharpness
      if (sanitized && sanitized.includes('books.google.com') && sanitized.includes('zoom=')) {
        const higherRes = sanitized.replace(/zoom=[0-9]/, 'zoom=1');
        if (!urls.includes(higherRes)) urls.push(higherRes);
      }
    }

    if (isbn) {
      const cleanIsbn = isbn.replace(/[^0-9X]/gi, '');
      if (cleanIsbn.length >= 10) {
        const olUrl = `https://covers.openlibrary.org/b/isbn/${cleanIsbn}-L.jpg?default=false`;
        if (!urls.includes(olUrl)) {
          urls.push(olUrl);
        }
      }
    }
    return urls;
  }, [coverUrl, isbn]);

  const [candidateIndex, setCandidateIndex] = useState(0);
  const currentUrl = candidateUrls[candidateIndex];

  const [imageLoaded, setImageLoaded] = useState<boolean>(() => {
    return currentUrl ? loadedImageCache.has(currentUrl) : false;
  });
  const [hasExhaustedCandidates, setHasExhaustedCandidates] = useState(candidateUrls.length === 0);

  // Sync state on URL change
  useEffect(() => {
    setCandidateIndex(0);
    if (candidateUrls.length === 0) {
      setHasExhaustedCandidates(true);
      setImageLoaded(false);
    } else {
      setHasExhaustedCandidates(false);
      setImageLoaded(loadedImageCache.has(candidateUrls[0]));
    }
  }, [candidateUrls]);

  const handleImageError = () => {
    if (candidateIndex + 1 < candidateUrls.length) {
      const nextIdx = candidateIndex + 1;
      setCandidateIndex(nextIdx);
      setImageLoaded(loadedImageCache.has(candidateUrls[nextIdx]));
    } else {
      setHasExhaustedCandidates(true);
      setImageLoaded(false);
    }
  };

  const handleImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    // Check if Open Library returned a 1x1 transparent spacer or invalid image
    if (img.naturalWidth <= 1 || img.naturalHeight <= 1) {
      handleImageError();
    } else {
      if (currentUrl) {
        loadedImageCache.add(currentUrl);
      }
      setImageLoaded(true);
    }
  };

  const dimensions = {
    sm: 'w-[72px] h-[104px]',
    md: 'w-[110px] h-[160px] sm:w-[124px] sm:h-[180px]',
    lg: 'w-[180px] h-[260px] sm:w-[220px] sm:h-[320px]',
  };

  const titleSizes = {
    sm: 'text-[11px] leading-tight line-clamp-3',
    md: 'text-sm sm:text-base leading-snug line-clamp-4',
    lg: 'text-xl sm:text-2xl leading-tight line-clamp-5',
  };

  const authorSizes = {
    sm: 'text-[9px] line-clamp-1',
    md: 'text-[11px] line-clamp-1',
    lg: 'text-xs line-clamp-2',
  };

  const authorDisplay = authors && authors.length > 0 ? authors.join(', ') : 'Unknown Author';

  return (
    <div
      className={`relative ${dimensions[size]} rounded-[6px] overflow-hidden border border-black/15 shadow-[0_3px_10px_rgba(0,0,0,0.12)] shrink-0 select-none bg-[var(--color-card)] ${className}`}
      style={{
        backgroundColor: coverBgColor,
        color: coverTextColor,
      }}
    >
      {/* 
        Instant Visual Background:
        Displays editorial typography immediately so there is never an ugly blank rectangle
        while the high-resolution network image is loading.
      */}
      <div className="absolute inset-0 p-3 flex flex-col justify-between overflow-hidden">
        {/* Book spine highlight / crease */}
        <div className="absolute left-0 top-0 bottom-0 w-2.5 bg-gradient-to-r from-black/25 via-white/10 to-transparent pointer-events-none z-10" />

        {/* Decorative top publisher stamp / accent rule */}
        <div className="relative pl-1.5 flex items-center justify-between border-b border-current/20 pb-1.5">
          <span
            style={{ color: coverTextColor }}
            className="text-[9px] uppercase tracking-widest font-mono font-medium"
          >
            ReadMood
          </span>
          <BookIcon className="w-2.5 h-2.5 opacity-60" strokeWidth={1.5} />
        </div>

        {/* Title in Fraunces serif */}
        <div className="relative pl-1.5 my-auto py-1">
          <h4 className={`font-serif font-semibold tracking-tight ${titleSizes[size]}`}>
            {title}
          </h4>
        </div>

        {/* Author in crisp small type at base */}
        <div className="relative pl-1.5 border-t border-current/20 pt-1.5">
          <p className={`font-sans tracking-wide uppercase font-medium opacity-85 ${authorSizes[size]}`}>
            {authorDisplay}
          </p>
        </div>
      </div>

      {/* 
        Live High-Clarity Image Layer:
        Fades in smoothly once verified & loaded without jarring layout shift
      */}
      {currentUrl && !hasExhaustedCandidates && (
        <img
          key={currentUrl}
          src={currentUrl}
          alt={`Cover of ${title} by ${authorDisplay}`}
          referrerPolicy="no-referrer"
          decoding="async"
          loading="lazy"
          onLoad={handleImageLoad}
          onError={handleImageError}
          className={`absolute inset-0 w-full h-full object-cover z-20 transition-opacity duration-300 ${
            imageLoaded ? 'opacity-100' : 'opacity-0'
          }`}
          style={{ imageRendering: 'auto' }}
        />
      )}

      {/* Book spine overlay on top of image */}
      <div className="absolute left-0 top-0 bottom-0 w-2.5 bg-gradient-to-r from-black/30 via-white/10 to-transparent pointer-events-none z-30" />
    </div>
  );
};
