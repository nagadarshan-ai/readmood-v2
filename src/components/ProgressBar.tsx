import React from 'react';

interface ProgressBarProps {
  value: number;
  max?: number;
  label?: string;
  subtext?: string;
  color?: 'ink' | 'terracotta' | 'forest' | 'cobalt';
  showPercentage?: boolean;
  className?: string;
}

export const ProgressBar: React.FC<ProgressBarProps> = ({
  value,
  max = 100,
  label,
  subtext,
  color = 'ink',
  showPercentage = true,
  className = '',
}) => {
  const percentage = Math.min(100, Math.max(0, Math.round((value / max) * 100)));

  const barColors = {
    ink: 'bg-[var(--color-ink)]',
    terracotta: 'bg-[#D9593D]',
    forest: 'bg-[#2F6B4F]',
    cobalt: 'bg-[#3B5BDB]',
  };

  return (
    <div className={`w-full ${className}`}>
      {(label || showPercentage || subtext) && (
        <div className="flex items-center justify-between text-xs mb-1.5 font-medium">
          {label && <span className="text-[var(--color-ink)]">{label}</span>}
          {subtext && <span className="text-[var(--color-muted)] font-normal">{subtext}</span>}
          {showPercentage && (
            <span className="font-mono tabular-nums text-[var(--color-muted)]">
              {percentage}%
            </span>
          )}
        </div>
      )}

      <div
        role="progressbar"
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-label={label || 'Reading progress'}
        className="w-full h-2 bg-[var(--color-line)]/60 rounded-full overflow-hidden p-0.5 border border-[var(--color-line)]"
      >
        <div
          style={{ width: `${percentage}%` }}
          className={`h-full rounded-full transition-all duration-300 ease-out ${barColors[color]}`}
        />
      </div>
    </div>
  );
};
