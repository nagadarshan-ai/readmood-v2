import React from 'react';
import { MatchStrength } from '../api/types';

interface MatchLabelProps {
  match: MatchStrength;
  className?: string;
}

const DESCRIPTIONS: Record<MatchStrength, string> = {
  'Strong match': 'Fits your mood closely',
  'Good match': 'Fits most of what you asked for',
  'Worth a look': 'A looser fit you might still enjoy',
};

/**
 * Editorial match label: "Strong match", "Good match", "Worth a look".
 * Ban on percentages (never "94% match"). Unboxed, clean typography with subtle indicator dot.
 * Focusable so keyboard and screen-reader users can reach the explanation in the tooltip.
 */
export const MatchLabel: React.FC<MatchLabelProps> = ({ match, className = '' }) => {
  const configs: Record<MatchStrength, { dotColor: string; textColor: string }> = {
    'Strong match': {
      dotColor: 'bg-[#D9593D]',
      textColor: 'text-[#B8432A] dark:text-[#E26F56]',
    },
    'Good match': {
      dotColor: 'bg-[#2F6B4F]',
      textColor: 'text-[#2F6B4F] dark:text-[#3D8463]',
    },
    'Worth a look': {
      dotColor: 'bg-[#6B665B]',
      textColor: 'text-[var(--color-muted)]',
    },
  };

  const current = configs[match] || configs['Worth a look'];
  const description = DESCRIPTIONS[match] || DESCRIPTIONS['Worth a look'];

  return (
    <span
      tabIndex={0}
      title={description}
      onClick={(e) => e.stopPropagation()}
      className={`inline-flex items-center gap-1.5 text-xs font-medium tracking-wide uppercase rounded-[4px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)] focus-visible:ring-offset-2 ${current.textColor} ${className}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${current.dotColor} shrink-0`} aria-hidden="true" />
      <span className="sr-only">Match strength: </span>
      <span>{match}</span>
      <span className="sr-only">. {description}.</span>
    </span>
  );
};
