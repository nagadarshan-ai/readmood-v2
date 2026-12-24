import React from 'react';

interface SectionHeaderProps {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  className?: string;
  as?: 'h1' | 'h2' | 'h3';
}

export const SectionHeader: React.FC<SectionHeaderProps> = ({
  title,
  subtitle,
  action,
  className = '',
  as = 'h2',
}) => {
  const HeadingTag = as;

  return (
    <div
      className={`flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 border-b border-[var(--color-line)] pb-3 mb-6 ${className}`}
    >
      <div>
        <HeadingTag className="font-serif text-2xl font-bold tracking-tight text-[var(--color-ink)]">
          {title}
        </HeadingTag>
        {subtitle && (
          <p className="text-sm text-[var(--color-muted)] mt-1 font-normal leading-relaxed">
            {subtitle}
          </p>
        )}
      </div>
      {action && <div className="shrink-0 pt-1 sm:pt-0">{action}</div>}
    </div>
  );
};
