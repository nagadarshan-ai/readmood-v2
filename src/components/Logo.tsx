import React from 'react';

interface LogoProps {
  className?: string;
  onClick?: () => void;
}

/**
 * Plain text wordmark "ReadMood" in Fraunces with a small bookmark-shaped mark.
 * Centralized in one component for maintainability.
 */
export const Logo: React.FC<LogoProps> = ({ className = '', onClick }) => {
  return (
    <div
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={(e) => {
        if (onClick && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onClick();
        }
      }}
      className={`inline-flex items-center gap-2 group cursor-pointer select-none ${className}`}
      aria-label="ReadMood Home"
    >
      {/* Flat print-like bookmark mark. No background here, or it fills the notch. Same shape as public/favicon.svg. */}
      <div className="relative w-5 h-6.5 transition-transform group-hover:-translate-y-0.5 duration-150">
        <svg
          viewBox="0 0 20 26"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="w-full h-full text-[#D9593D]"
        >
          <path
            d="M0 0H20V26L10 19L0 26V0Z"
            fill="currentColor"
          />
        </svg>
      </div>

      {/* Wordmark in Fraunces serif */}
      <span className="font-serif text-2xl font-bold tracking-tight text-[var(--color-ink)]">
        Read<span className="text-[#D9593D] italic font-normal">Mood</span>
      </span>
    </div>
  );
};
