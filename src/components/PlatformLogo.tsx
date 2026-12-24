import React from 'react';
import { PlatformName } from '../api/types';

interface PlatformLogoProps {
  platform: PlatformName | string;
  className?: string;
  size?: number;
}

export const PlatformLogo: React.FC<PlatformLogoProps> = ({
  platform,
  className = 'w-8 h-8',
  size = 32,
}) => {
  const norm = (platform || '').trim().toLowerCase();

  // 1. Amazon Kindle
  if (norm.includes('kindle')) {
    return (
      <div
        className={`rounded-[8px] flex items-center justify-center shrink-0 overflow-hidden shadow-xs border border-slate-700/20 bg-[#0B1728] ${className}`}
        style={{ width: size, height: size }}
        title="Amazon Kindle"
        aria-label="Kindle logo"
      >
        <svg
          viewBox="0 0 36 36"
          className="w-full h-full p-1"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          {/* Subtle night sky gradient & moon glow */}
          <circle cx="28" cy="8" r="3" fill="#00A8E1" fillOpacity="0.3" />
          <circle cx="28" cy="8" r="1.5" fill="#E2F6FC" />
          {/* Silhouette Tree with branches */}
          <path
            d="M8 32C8 28 9.5 24 11 21C11.5 20 10.5 17 9 16C7.5 15 6 12 7 9C8 6 11 4 14 5C16.5 5.8 17.5 8 19 9C20.5 10 23 9.5 25 11C27 12.5 27.5 15 26 17C25 18.3 23 18.5 22 20C21.2 21.2 22 23 23 24.5C24.2 26.2 26 28 28 32H8Z"
            fill="#050B14"
          />
          {/* Tree leaves canopy highlights in Kindle Cyan */}
          <path
            d="M14 6C17 6.5 20 9 21 12C19 11 16 11 14 12C13 10 13 8 14 6Z"
            fill="#00A8E1"
            fillOpacity="0.8"
          />
          <path
            d="M21 11C24 12 26 14 25.5 16.5C24 15.5 22 15 21 16C21 14 20.5 12.5 21 11Z"
            fill="#00A8E1"
            fillOpacity="0.6"
          />
          {/* Boy reading under tree */}
          <path
            d="M13.5 23C14.3 23 15 22.3 15 21.5C15 20.7 14.3 20 13.5 20C12.7 20 12 20.7 12 21.5C12 22.3 12.7 23 13.5 23Z"
            fill="#00A8E1"
          />
          {/* Seated torso & legs */}
          <path
            d="M12.5 23.5L14.2 26.5L12 28.5L10 28L11 25.5L12.5 23.5Z"
            fill="#00A8E1"
          />
          {/* Glowing Kindle Tablet */}
          <rect
            x="14"
            y="24"
            width="3.5"
            height="4.5"
            rx="0.5"
            transform="rotate(-25 14 24)"
            fill="#FFFFFF"
          />
          <path
            d="M14.5 25L17 23.8"
            stroke="#00A8E1"
            strokeWidth="0.8"
            strokeLinecap="round"
          />
          {/* Ground hill */}
          <path
            d="M2 33C8 30 20 30 34 33V35H2V33Z"
            fill="#00A8E1"
            fillOpacity="0.9"
          />
        </svg>
      </div>
    );
  }

  // 2. Google Play Books
  if (norm.includes('google') || norm.includes('play books')) {
    return (
      <div
        className={`rounded-[8px] flex items-center justify-center shrink-0 overflow-hidden shadow-xs border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1E293B] ${className}`}
        style={{ width: size, height: size }}
        title="Google Play Books"
        aria-label="Google Play Books logo"
      >
        <svg
          viewBox="0 0 36 36"
          className="w-full h-full p-1"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          {/* Google Play Triangle Segments */}
          {/* Blue top */}
          <path
            d="M5.5 5.2C5.2 5.6 5 6.2 5 7V29C5 29.8 5.2 30.4 5.5 30.8L18 18L5.5 5.2Z"
            fill="#00D3FF"
          />
          {/* Red bottom right corner */}
          <path
            d="M22.5 13.5L18 18L22.5 22.5L27.8 19.5C28.8 18.9 28.8 17.1 27.8 16.5L22.5 13.5Z"
            fill="#FFD200"
          />
          {/* Top-Right Red/Magenta */}
          <path
            d="M5.5 5.2L18 18L22.5 13.5L8.5 5.5C7.5 4.9 6.3 4.8 5.5 5.2Z"
            fill="#FF3A44"
          />
          {/* Bottom Green */}
          <path
            d="M5.5 30.8C6.3 31.2 7.5 31.1 8.5 30.5L22.5 22.5L18 18L5.5 30.8Z"
            fill="#00E676"
          />
          {/* Google Play Books Open Book Emblem Overlay */}
          <rect
            x="11"
            y="10.5"
            width="15"
            height="15"
            rx="3"
            fill="#01875F"
          />
          {/* Open pages in book */}
          <path
            d="M18.5 14.5C17.2 13.8 15.5 13.8 14 14.2V21C15.5 20.6 17.2 20.6 18.5 21.2M18.5 14.5C19.8 13.8 21.5 13.8 23 14.2V21C21.5 20.6 19.8 20.6 18.5 21.2M18.5 14.5V21.2"
            stroke="#FFFFFF"
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    );
  }

  // 3. Audible
  if (norm.includes('audible')) {
    return (
      <div
        className={`rounded-[8px] flex items-center justify-center shrink-0 overflow-hidden shadow-xs border border-orange-200/50 bg-[#F8991C] ${className}`}
        style={{ width: size, height: size }}
        title="Audible"
        aria-label="Audible logo"
      >
        <svg
          viewBox="0 0 36 36"
          className="w-full h-full p-1"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          {/* Center listening pulse dot */}
          <circle cx="11" cy="18" r="2.8" fill="#FFFFFF" />
          {/* Wave 1 */}
          <path
            d="M17 11.5C19.5 13.2 21 15.5 21 18C21 20.5 19.5 22.8 17 24.5"
            stroke="#FFFFFF"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          {/* Wave 2 */}
          <path
            d="M22.5 8C26 10.5 28 14 28 18C28 22 26 25.5 22.5 28"
            stroke="#FFFFFF"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          {/* Small inner wave */}
          <path
            d="M11 11V7"
            stroke="#FFFFFF"
            strokeWidth="2"
            strokeLinecap="round"
            opacity="0.3"
          />
        </svg>
      </div>
    );
  }

  // 4. Flipkart
  if (norm.includes('flipkart')) {
    return (
      <div
        className={`rounded-[8px] flex items-center justify-center shrink-0 overflow-hidden shadow-xs border border-blue-200/50 bg-[#2874F0] ${className}`}
        style={{ width: size, height: size }}
        title="Flipkart"
        aria-label="Flipkart logo"
      >
        <svg
          viewBox="0 0 36 36"
          className="w-full h-full p-1"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          {/* Yellow bag handles */}
          <path
            d="M14 11V8C14 6.3 15.3 5 17 5H19C20.7 5 22 6.3 22 8V11"
            stroke="#FFE500"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          {/* Shopping bag shape */}
          <path
            d="M9 11H27L25.2 28.5C25.1 29.3 24.4 30 23.6 30H12.4C11.6 30 10.9 29.3 10.8 28.5L9 11Z"
            fill="#FFE500"
          />
          {/* Flipkart 'f' in italic */}
          <path
            d="M19.5 14.5C18.2 14.5 16.5 15.2 16.5 17V18.5H15V20.5H16.5V26.5H19.5V20.5H21.8L22.2 18.5H19.5V17.2C19.5 16.7 19.8 16.3 20.5 16.3H22V14.5H19.5Z"
            fill="#2874F0"
          />
          {/* Speed line accents */}
          <path
            d="M12.5 16H14.5M11.5 19H14M12.5 22H14.5"
            stroke="#2874F0"
            strokeWidth="1.2"
            strokeLinecap="round"
          />
        </svg>
      </div>
    );
  }

  // 5. Amazon / Amazon.in
  if (norm.includes('amazon')) {
    return (
      <div
        className={`rounded-[8px] flex items-center justify-center shrink-0 overflow-hidden shadow-xs border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1E293B] ${className}`}
        style={{ width: size, height: size }}
        title="Amazon"
        aria-label="Amazon logo"
      >
        <svg
          viewBox="0 0 36 36"
          className="w-full h-full p-1"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          {/* Lowercase 'a' */}
          <path
            d="M17.8 9C14.2 9 12 11.2 12 14.3C12 18.5 15.3 19.5 18.5 19.5H19.2V20.4C19.2 21.6 18.2 22.5 16.6 22.5C15.1 22.5 14.1 21.8 13.8 20.8H10.8C11.3 23.3 13.4 24.8 16.7 24.8C20.2 24.8 22.4 23 22.4 20V12.7C22.4 10.3 20.7 9 17.8 9ZM19.2 15C19.2 16.3 18.3 17.2 16.8 17.2C15.3 17.2 14.5 16.3 14.5 15C14.5 13.7 15.4 12.8 16.9 12.8C18.4 12.8 19.2 13.7 19.2 15Z"
            fill="#131921"
            className="dark:fill-white"
          />
          {/* Signature Amazon Smile Arrow (curving upwards from left to right) */}
          <path
            d="M8.5 25.5C13.5 28.5 20.5 28.5 25.5 24.5"
            stroke="#FF9900"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          {/* Arrowhead */}
          <path
            d="M24 23L27 24.5L25.8 27.5"
            fill="#FF9900"
          />
        </svg>
      </div>
    );
  }

  // 6. Open Library
  if (norm.includes('open library') || norm.includes('openlibrary')) {
    return (
      <div
        className={`rounded-[8px] flex items-center justify-center shrink-0 overflow-hidden shadow-xs border border-slate-300 dark:border-slate-700 bg-[#E8F0F8] dark:bg-[#1E2E42] ${className}`}
        style={{ width: size, height: size }}
        title="Open Library"
        aria-label="Open Library logo"
      >
        <svg
          viewBox="0 0 36 36"
          className="w-full h-full p-1"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          {/* Classical Library Pediment / Roof */}
          <path
            d="M6 13L18 6L30 13H6Z"
            fill="#1D3E61"
            className="dark:fill-[#60A5FA]"
          />
          {/* Architrave bar */}
          <rect
            x="6"
            y="14"
            width="24"
            height="2"
            rx="0.5"
            fill="#1D3E61"
            className="dark:fill-[#60A5FA]"
          />
          {/* 4 Classical Columns */}
          <rect x="8" y="17" width="2.5" height="10" rx="0.5" fill="#1D3E61" className="dark:fill-[#93C5FD]" />
          <rect x="14" y="17" width="2.5" height="10" rx="0.5" fill="#1D3E61" className="dark:fill-[#93C5FD]" />
          <rect x="19.5" y="17" width="2.5" height="10" rx="0.5" fill="#1D3E61" className="dark:fill-[#93C5FD]" />
          <rect x="25.5" y="17" width="2.5" height="10" rx="0.5" fill="#1D3E61" className="dark:fill-[#93C5FD]" />
          {/* Library Steps Base */}
          <rect
            x="5"
            y="28"
            width="26"
            height="2"
            rx="0.5"
            fill="#1D3E61"
            className="dark:fill-[#60A5FA]"
          />
          <rect
            x="3"
            y="30.5"
            width="30"
            height="1.5"
            rx="0.5"
            fill="#0F243B"
            className="dark:fill-[#3B82F6]"
          />
        </svg>
      </div>
    );
  }

  // Generic platform fallback
  return (
    <div
      className={`rounded-[8px] flex items-center justify-center shrink-0 border border-[var(--color-line)] bg-[var(--color-card)] ${className}`}
      style={{ width: size, height: size }}
      title={platform}
    >
      <span className="text-xs font-bold text-[var(--color-ink)]">
        {(platform || 'B').slice(0, 2).toUpperCase()}
      </span>
    </div>
  );
};
